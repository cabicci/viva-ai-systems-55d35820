-- Private subscription preferences only. No processor, collection, job or
-- default renewal. Read after installing the private package balance reader.
CREATE TABLE billing.package_renewal_events (
 source_line uuid NOT NULL REFERENCES billing.package_activations(source_line),
 version integer NOT NULL CHECK(version>0),
 buyer uuid NOT NULL,
 request_id uuid NOT NULL,
 choice text NOT NULL CHECK(choice IN ('accept','stop')),
 offer jsonb,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK ((choice='accept')=(offer IS NOT NULL)),
 PRIMARY KEY(source_line,version),
 UNIQUE(buyer,request_id)
);
ALTER TABLE billing.package_renewal_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON billing.package_renewal_events FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER immutable_package_renewals BEFORE UPDATE OR DELETE OR TRUNCATE ON billing.package_renewal_events
 FOR EACH STATEMENT EXECUTE FUNCTION billing.package_editor_immutable();

-- The same beneficiary can have several paid periods for a scope. Keep one
-- price per source line, and find the end of all contiguous credit per scope.
CREATE FUNCTION billing.package_renewals(who uuid,recipient uuid)
RETURNS TABLE(source_line uuid,version integer,state text,offer jsonb,components jsonb)
LANGUAGE sql SECURITY INVOKER SET search_path='' SET timezone='UTC' AS $reads$
 WITH periods AS MATERIALIZED (
   SELECT * FROM billing.package_periods(who,recipient)
 ), continuous AS (
   SELECT p.*,CASE WHEN lag(p.ends_at) OVER seq=p.starts_at THEN 0 ELSE 1 END AS boundary
   FROM periods p WHERE NOT permanent
   WINDOW seq AS (PARTITION BY p.scope_key ORDER BY p.starts_at,p.source_line,p.cycle)
 ), numbered AS (
   SELECT c.*,sum(boundary) OVER(PARTITION BY scope_key ORDER BY starts_at,source_line,cycle) AS chain
   FROM continuous c
 ), horizon AS (
   SELECT n.scope_key,n.chain,max(n.ends_at) AS until_at,bool_and(n.ends_at IS NOT NULL) AS known
   FROM numbered n GROUP BY n.scope_key,n.chain
 ), per_right AS (
   SELECT n.source_line,n.scope_key,min(n.starts_at) AS begins,
     CASE WHEN bool_and(h.known) THEN max(h.until_at) END AS until_at
   FROM numbered n JOIN horizon h USING(scope_key,chain)
   GROUP BY n.source_line,n.scope_key
 ), summary AS (
   SELECT r.source_line,
     CASE WHEN count(r.until_at)=count(*) AND count(DISTINCT r.until_at)=1 THEN min(r.until_at) END AS due_at,
     jsonb_agg(jsonb_build_object('right',r.scope_key,'startsAt',r.begins,'until',r.until_at)
        ORDER BY r.scope_key) AS components,
     array_agg(r.scope_key ORDER BY r.scope_key) AS scopes
   FROM per_right r GROUP BY r.source_line
 ), entries AS (
   SELECT t.source_line,s.due_at,s.components,s.scopes,
     jsonb_build_object('sourceLine',t.source_line,'packageId',t.package_id,'revision',t.revision,
        'beneficiaryId',t.beneficiary,'currency',t.price->>'currency','term',t.term,
        'amountMinor',line->'renewal','afterCouponMinor',line->'afterCoupon',
        'remainingDiscountedTerms',coalesce(d.periods-1,0),'dueAt',s.due_at) AS proposal,
     e.version,e.choice,e.offer AS accepted
   FROM summary s JOIN billing.package_chosen_terms t USING(source_line)
   JOIN billing.package_confirmed_prices cp USING(selection_id)
   CROSS JOIN LATERAL jsonb_array_elements(cp.terms) line
   LEFT JOIN billing.package_deals d ON d.id=(line#>>'{coupon,id}')::uuid
     AND d.revision=(line#>>'{coupon,revision}')::integer
   LEFT JOIN LATERAL (
      SELECT ev.version,ev.choice,ev.offer FROM billing.package_renewal_events ev
      WHERE ev.source_line=t.source_line AND ev.buyer=who ORDER BY ev.version DESC LIMIT 1
   ) e ON true
   -- $2 is the requested beneficiary. A coupon's optional d.recipient is unrelated.
   WHERE t.beneficiary=$2 AND t.package_id=(line->>'packageId')::uuid
     AND t.beneficiary=(line->>'beneficiaryId')::uuid AND line->>'renewal' IS NOT NULL
 ), evaluated AS (
   SELECT a.*,EXISTS(SELECT FROM entries b WHERE b.source_line<>a.source_line
     AND b.choice='accept' AND b.scopes && a.scopes AND (b.due_at IS NULL OR b.due_at>statement_timestamp())) AS overlaps
   FROM entries a
 )
 SELECT j.source_line,coalesce(j.version,0),CASE
   WHEN j.choice='stop' THEN 'stopped'
   WHEN j.due_at IS NULL THEN 'separateDates'
   WHEN j.due_at<=statement_timestamp() THEN 'ended'
   WHEN j.overlaps THEN 'covered'
   WHEN j.choice='accept' AND (j.proposal-'dueAt')=(j.accepted-'dueAt')
     AND j.due_at>=(j.accepted->>'dueAt')::timestamptz THEN 'confirmed'
   ELSE 'needsConsent' END,
   CASE WHEN NOT j.overlaps AND j.due_at>statement_timestamp() THEN j.proposal END,j.components
 FROM evaluated j;
$reads$;
REVOKE ALL ON FUNCTION billing.package_renewals(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- An explicit choice about a quoted line, never a charge. Old successful
-- request IDs are acknowledgements only: replay cannot undo a later stop.
CREATE FUNCTION billing.package_renewal_choice(
 who uuid, target uuid, expected integer, request_key uuid, decision text, seen jsonb
) RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $choice$
DECLARE
 recipient uuid;
 prior billing.package_renewal_events%ROWTYPE;
 latest billing.package_renewal_events%ROWTYPE;
 current_offer jsonb;
BEGIN
 IF who IS NULL OR target IS NULL OR request_key IS NULL OR expected IS NULL OR expected<0
   OR (decision IN ('accept','stop')) IS NOT TRUE OR (decision='accept')<>(seen IS NOT NULL)
 THEN RAISE EXCEPTION 'INVALID_RENEWAL_CHOICE'; END IF;
 SELECT t.beneficiary INTO recipient FROM billing.package_chosen_terms t
   JOIN billing.package_activations a USING(selection_id,source_line)
   JOIN billing.package_selections s ON s.id=t.selection_id
 WHERE t.source_line=target AND s.buyer=who AND t.term<>'permanent';
 IF NOT FOUND OR billing.commercial_account_allowed(who) IS NOT TRUE THEN RAISE EXCEPTION 'RENEWAL_UNAVAILABLE'; END IF;
 PERFORM pg_advisory_xact_lock(215,hashtext(recipient::text));
 SELECT * INTO prior FROM billing.package_renewal_events WHERE buyer=who AND request_id=request_key;
 IF FOUND THEN
   IF (prior.source_line,prior.version,prior.choice,prior.offer)
      IS DISTINCT FROM (target,expected+1,decision,seen) THEN RAISE EXCEPTION 'REQUEST_CHANGED'; END IF;
   RETURN prior.version;
 END IF;
 SELECT * INTO latest FROM billing.package_renewal_events WHERE source_line=target ORDER BY version DESC LIMIT 1;
 IF coalesce(latest.version,0)<>expected THEN RAISE EXCEPTION 'STALE_RENEWAL'; END IF;
 IF decision='accept' THEN
   SELECT r.offer INTO current_offer FROM billing.package_renewals(who,recipient) r WHERE r.source_line=target;
   IF current_offer IS NULL OR current_offer IS DISTINCT FROM seen OR (current_offer->>'dueAt')::timestamptz<=clock_timestamp()
     OR (latest.choice='accept' AND latest.offer=current_offer)
   THEN RAISE EXCEPTION 'RENEWAL_OFFER_CHANGED'; END IF;
 ELSIF latest.choice IS DISTINCT FROM 'accept' THEN RAISE EXCEPTION 'RENEWAL_NOT_ACTIVE';
 END IF;
 INSERT INTO billing.package_renewal_events(source_line,version,buyer,request_id,choice,offer)
 VALUES(target,expected+1,who,request_key,decision,seen);
 RETURN expected+1;
END $choice$;
REVOKE ALL ON FUNCTION billing.package_renewal_choice(uuid,uuid,integer,uuid,text,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;

-- One read for the student's dates. A second term may be covered by an
-- earlier renewal agreement, even if its own price would otherwise renew.
CREATE FUNCTION billing.package_dates(who uuid,recipient uuid,region_code text,preview_choice jsonb)
RETURNS TABLE(source_line uuid,package_id uuid,revision integer,scope_key text,cycle integer,
 starts_at timestamptz,ends_at timestamptz,paused boolean,permanent boolean,questions integer,
 after_credit boolean,free_delay boolean,as_of timestamptz,recipient_id uuid,selected_term text,
 existing_agreement boolean)
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $dates$
 WITH dates AS MATERIALIZED (
   SELECT * FROM billing.package_calendar(who,recipient,region_code,preview_choice)
 ), occupied AS (
   SELECT EXISTS(
     SELECT FROM billing.package_renewals(who,recipient) r
     JOIN billing.package_renewal_events e ON e.source_line=r.source_line AND e.version=r.version
     CROSS JOIN LATERAL jsonb_array_elements(r.components) component
     JOIN dates d ON d.scope_key=component->>'right'
     WHERE e.buyer=who AND e.choice='accept' AND r.state<>'ended' AND NOT d.permanent
   ) AS accepted
 )
 SELECT d.source_line,d.package_id,d.revision,d.scope_key,d.cycle,d.starts_at,d.ends_at,d.paused,
        d.permanent,d.questions,d.after_credit,d.free_delay,d.as_of,d.recipient_id,d.selected_term,
        CASE WHEN preview_choice IS NOT NULL THEN (SELECT accepted FROM occupied) ELSE false END
 FROM dates d;
$dates$;
REVOKE ALL ON FUNCTION billing.package_dates(uuid,uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
