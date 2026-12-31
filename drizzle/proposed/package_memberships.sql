-- Install after package_renewals. The account reader does not require access or question adapters.
-- Internal only. A reference identifies the reviewed action, never authorizes it.
CREATE FUNCTION billing.package_membership_key(who uuid,target uuid,seq integer,verb text,seen jsonb)
RETURNS text LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $key$
 SELECT encode(sha256(convert_to(jsonb_build_array(who,target,seq,verb,seen)::text,'UTF8')),'hex');
$key$;
REVOKE ALL ON FUNCTION billing.package_membership_key(uuid,uuid,integer,text,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;

-- The caller supplies a session principal and one authorized recipient. Only
-- the trusted reader receives these rows. Even on an empty account this does
-- not pin a choice, create a reservation or allocate an allowance period.
CREATE FUNCTION billing.package_memberships(who uuid,recipient uuid)
RETURNS SETOF jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' SET timezone='UTC' AS $members$
 WITH items AS MATERIALIZED (
   SELECT t.*,p.label,a.activated_at,
     billing.package_membership_key(who,t.source_line,0,'line',NULL) AS ref
   FROM billing.package_selections s
   JOIN billing.package_confirmed_prices cp ON cp.selection_id=s.id
   JOIN billing.package_chosen_terms t ON t.selection_id=s.id
   LEFT JOIN billing.package_path_labels p ON p.selection_id=s.id AND p.beneficiary=t.beneficiary
   LEFT JOIN billing.package_activations a ON (a.selection_id,a.source_line)=(s.id,t.source_line)
   WHERE s.buyer=who AND t.beneficiary=recipient
     AND billing.package_recipient_ok(who,recipient,t.document) IS TRUE
 ), dates AS MATERIALIZED (
   SELECT * FROM billing.package_dates(who,recipient,NULL,NULL)
 ), calendars AS (
   SELECT d.source_line,jsonb_agg(to_jsonb(d) ORDER BY d.scope_key,d.cycle) AS parts
   FROM dates d GROUP BY d.source_line
 ), next_quota AS (
   SELECT DISTINCT ON (d.source_line) d.source_line,d.cycle,d.questions,d.paused,d.starts_at,d.as_of
   FROM dates d WHERE d.questions>0 AND (d.ends_at IS NULL OR d.ends_at>d.as_of)
   ORDER BY d.source_line,d.cycle
 ), eligible AS MATERIALIZED (
   SELECT i.source_line,k.id,k.display_name
   FROM items i JOIN public.kids_profiles k ON k.parent_id=who
   WHERE billing.package_is_family(i.document) AND i.activated_at IS NOT NULL
     AND curriculum_private.child_allowed(who,k.id) IS TRUE
 ), claims AS (
   SELECT q.*,NULL::uuid AS profile
   FROM next_quota q JOIN items i USING(source_line)
   WHERE NOT billing.package_is_family(i.document)
   UNION ALL
   SELECT q.*,e.id FROM next_quota q JOIN eligible e USING(source_line)
 ), balances AS (
   SELECT q.source_line,q.profile,jsonb_build_object(
     'limit',q.questions,'used',spent.used,'reserved',spent.reserved,
     'remaining',greatest(0,q.questions-spent.used-spent.reserved),
     'status',CASE WHEN q.paused THEN 'paused'
                  WHEN q.starts_at IS NULL OR q.starts_at>q.as_of THEN 'queued' ELSE 'active' END
   ) AS balance
   FROM claims q
   CROSS JOIN LATERAL (
     SELECT coalesce(sum(u.used),0) AS used,coalesce(sum(u.reserved),0) AS reserved
     FROM billing.assistant_allowance_periods u
     WHERE u.user_id=who AND u.source_key='package:'||q.source_line
        ||coalesce(':child:'||q.profile,'')||':questions:'||q.cycle
   ) spent
 ), renew AS MATERIALIZED (
   SELECT * FROM billing.package_renewals(who,recipient)
 )
 SELECT jsonb_build_object(
   'buyer',who,'ref',i.ref,'source',i.source_line,'beneficiaryId',i.beneficiary,
   'packageId',i.package_id,'revision',i.revision,'term',i.term,
   'currency',i.price->>'currency','document',i.document,
   'path',CASE WHEN i.term='permanent' THEN i.label END,
   'asOf',statement_timestamp(),'activated',i.activated_at IS NOT NULL,
   'dates',coalesce(c.parts,'[]'::jsonb),'balance',b.balance,
   'children',coalesce((
       SELECT jsonb_agg(jsonb_build_object('name',e.display_name,'balance',cb.balance) ORDER BY e.id)
       FROM eligible e LEFT JOIN balances cb ON cb.source_line=e.source_line AND cb.profile=e.id
       WHERE e.source_line=i.source_line
   ),'[]'::jsonb),
   'renewal',CASE WHEN r.source_line IS NOT NULL THEN jsonb_build_object(
      'source_line',r.source_line,'state',r.state,'offer',r.offer) END,
   'stop',CASE WHEN e.choice='accept' AND r.state<>'ended' THEN
     billing.package_membership_key(who,i.source_line,r.version,'stop',NULL) END,
   'accept',CASE WHEN r.state IN ('stopped','needsConsent') AND r.offer IS NOT NULL THEN
     billing.package_membership_key(who,i.source_line,r.version,'accept',r.offer) END
 )
 FROM items i LEFT JOIN calendars c USING(source_line)
 LEFT JOIN (SELECT * FROM balances WHERE profile IS NULL) b USING(source_line) LEFT JOIN renew r USING(source_line)
 LEFT JOIN billing.package_renewal_events e ON e.source_line=i.source_line AND e.version=r.version AND e.buyer=who
 ORDER BY i.pinned_at DESC,i.source_line;
$members$;
REVOKE ALL ON FUNCTION billing.package_memberships(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Resolve the reviewed command inside the buyer's own rows. Do not accept an
-- amount, a source line, a beneficiary or a prior version from the client.
CREATE FUNCTION billing.package_membership_change(
 who uuid, ref text, action_key text, decision text, request_key uuid
) RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $change$
DECLARE
 target uuid;
 recipient uuid;
 seq integer;
 current_offer jsonb;
 prior billing.package_renewal_events%ROWTYPE;
BEGIN
 IF who IS NULL OR request_key IS NULL OR action_key IS NULL
    OR (decision IN ('accept','stop')) IS NOT TRUE
    OR billing.commercial_account_allowed(who) IS NOT TRUE
 THEN RAISE EXCEPTION 'RENEWAL_UNAVAILABLE'; END IF;
 SELECT t.source_line,t.beneficiary INTO target,recipient FROM billing.package_chosen_terms t
 JOIN billing.package_selections s ON s.id=t.selection_id
 JOIN billing.package_activations a USING(selection_id,source_line)
 WHERE s.buyer=who AND t.term<>'permanent'
   AND billing.package_membership_key(who,t.source_line,0,'line',NULL)=ref;
 IF NOT FOUND THEN RAISE EXCEPTION 'RENEWAL_UNAVAILABLE'; END IF;
 PERFORM pg_advisory_xact_lock(215,hashtext(recipient::text));
 SELECT * INTO prior FROM billing.package_renewal_events WHERE buyer=who AND request_id=request_key;
 IF FOUND THEN
    IF prior.source_line<>target OR prior.choice<>decision OR
       billing.package_membership_key(who,target,prior.version-1,decision,prior.offer) IS DISTINCT FROM action_key
    THEN RAISE EXCEPTION 'REQUEST_CHANGED'; END IF;
    RETURN prior.version;
 END IF;
 IF decision='stop' THEN
   -- The buyer can withdraw their own last approval after family access
   -- ends, without reading another person's current status or allowance.
   SELECT e.version INTO seq FROM billing.package_renewal_events e
    WHERE e.buyer=who AND e.source_line=target ORDER BY e.version DESC LIMIT 1;
 ELSE
   SELECT r.version,r.offer INTO seq,current_offer
    FROM billing.package_renewals(who,recipient) r WHERE r.source_line=target;
 END IF;
 IF NOT FOUND OR billing.package_membership_key(who,target,seq,decision,current_offer) IS DISTINCT FROM action_key
 THEN RAISE EXCEPTION 'STALE_RENEWAL'; END IF;
 RETURN billing.package_renewal_choice(who,target,seq,request_key,decision,current_offer);
END $change$;
REVOKE ALL ON FUNCTION billing.package_membership_change(uuid,text,text,text,uuid)
 FROM PUBLIC,anon,authenticated,service_role;

-- An old approval belongs to its buyer. Never return a former recipient,
-- their order, their activity or a renewal offer in this restricted read.
CREATE FUNCTION billing.package_previous_approvals(who uuid)
RETURNS SETOF jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' SET timezone='UTC' AS $previous$
 WITH latest AS (
   SELECT DISTINCT ON (e.source_line) e.source_line,e.choice,e.version,e.recorded_at
   FROM billing.package_renewal_events e
   WHERE e.buyer=who AND billing.commercial_account_allowed(who) IS TRUE
   ORDER BY e.source_line,e.version DESC
 )
 SELECT jsonb_build_object('ref',billing.package_membership_key(who,e.source_line,0,'line',NULL),
    'stop',billing.package_membership_key(who,e.source_line,e.version,'stop',NULL),
    'approvedAt',e.recorded_at)
 FROM latest e JOIN billing.package_chosen_terms t USING(source_line)
 WHERE e.choice='accept' AND t.beneficiary<>who
   AND curriculum_private.child_allowed(who,t.beneficiary) IS NOT TRUE
 ORDER BY e.recorded_at DESC,e.source_line;
$previous$;
REVOKE ALL ON FUNCTION billing.package_previous_approvals(uuid) FROM PUBLIC,anon,authenticated,service_role;
