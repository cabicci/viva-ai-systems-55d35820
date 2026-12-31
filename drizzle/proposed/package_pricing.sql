-- Private proposal after package_selection.sql. A price confirmation is not an access grant.
CREATE TABLE billing.package_deals (
  id uuid NOT NULL, revision integer NOT NULL CHECK(revision>0),
  kind text NOT NULL CHECK(kind IN ('bundle','coupon','invitation')),
  package_ids uuid[] NOT NULL CHECK(cardinality(package_ids)>0 AND array_position(package_ids,NULL) IS NULL),
  term text NOT NULL CHECK(term IN ('month','year','permanent')),
  region text NOT NULL CHECK(region IN ('EG','INTL')),
  bps integer NOT NULL CHECK(bps BETWEEN 1 AND 10000),
  code text CHECK(code=upper(btrim(code)) AND length(code)>0),
  recipient uuid, starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL,
  periods integer NOT NULL DEFAULT 1 CHECK(periods>=1),
  enabled boolean NOT NULL DEFAULT true, max_uses integer CHECK(max_uses>0),
  PRIMARY KEY(id,revision), CHECK(starts_at<ends_at),
  CHECK((kind='bundle')=(code IS NULL)),
  CHECK(kind<>'bundle' OR (cardinality(package_ids)>1 AND bps<10000 AND recipient IS NULL AND periods=1 AND max_uses IS NULL)),
  CHECK(kind<>'invitation' OR (recipient IS NOT NULL AND cardinality(package_ids)=1 AND bps=10000 AND max_uses IS NOT DISTINCT FROM 1)),
  CHECK(periods=1 OR (term<>'permanent' AND bps<10000))
);
CREATE TABLE billing.package_confirmed_prices (
  selection_id uuid PRIMARY KEY REFERENCES billing.package_selections(id),
  terms jsonb NOT NULL,
  total_minor bigint NOT NULL CHECK(total_minor>=0),
  coupon_id uuid, coupon_revision integer,
  FOREIGN KEY(coupon_id,coupon_revision) REFERENCES billing.package_deals(id,revision),
  CHECK((coupon_id IS NULL)=(coupon_revision IS NULL))
);
ALTER TABLE billing.package_deals ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.package_confirmed_prices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON billing.package_deals,billing.package_confirmed_prices FROM PUBLIC,anon,authenticated,service_role;
-- A confirmed price never starts a service by itself. Only an independent
-- activation for the same selection AND line can create a balance. No client,
-- service-role grant or public activation command is installed.
CREATE TABLE billing.package_activations (
 source_line uuid PRIMARY KEY,
 selection_id uuid NOT NULL REFERENCES billing.package_confirmed_prices(selection_id),
 evidence_id uuid UNIQUE NOT NULL,
 activated_at timestamptz NOT NULL,
 FOREIGN KEY(selection_id,source_line) REFERENCES billing.package_selection_lines(selection_id,source_line)
);
ALTER TABLE billing.package_activations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON billing.package_activations FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER immutable_package_activations BEFORE UPDATE OR DELETE OR TRUNCATE ON billing.package_activations
 FOR EACH STATEMENT EXECUTE FUNCTION billing.package_editor_immutable();

-- One contract for a whole Kids track. Individual courses still target a child.
CREATE FUNCTION billing.package_is_family(doc jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE STRICT SECURITY INVOKER SET search_path='' AS $family$
 SELECT coalesce(doc->'lines'='["kids"]'::jsonb AND doc->'courses'='[]'::jsonb,false);
$family$;
REVOKE ALL ON FUNCTION billing.package_is_family(jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION billing.package_family_active(principal uuid)
RETURNS boolean LANGUAGE sql STABLE STRICT SECURITY INVOKER SET search_path='' AS $existing$
 SELECT EXISTS (SELECT FROM public.kids_family_entitlements
                WHERE parent_id=$1 AND active_from<=statement_timestamp() AND active_until>statement_timestamp())
     OR EXISTS (SELECT FROM billing.commerce_entitlements
                WHERE user_id=$1 AND package='kids' AND revoked_at IS NULL
                AND starts_at<=statement_timestamp() AND ends_at>statement_timestamp()
                AND EXISTS (SELECT FROM billing.commerce_control WHERE access_enabled));
$existing$;
REVOKE ALL ON FUNCTION billing.package_family_active(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION billing.package_recipient_ok(principal uuid,recipient uuid,doc jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $who$
DECLARE
 audience text;
BEGIN
 IF principal IS NULL OR recipient IS NULL OR doc IS NULL OR billing.commercial_account_allowed(principal) IS NOT TRUE
 THEN RETURN false; END IF;
 IF billing.package_is_family(doc) THEN RETURN principal=recipient; END IF;
 audience:=billing.package_audience(doc);
 IF principal=recipient THEN RETURN audience IN ('self','either'); END IF;
 IF audience NOT IN ('child','either') THEN RETURN false; END IF;
 RETURN curriculum_private.child_allowed(principal,recipient) IS TRUE;
END $who$;
REVOKE ALL ON FUNCTION billing.package_recipient_ok(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE INDEX package_redemption_count ON billing.package_confirmed_prices(coupon_id) WHERE coupon_id IS NOT NULL;
CREATE TRIGGER immutable_package_deals BEFORE UPDATE OR DELETE OR TRUNCATE ON billing.package_deals
 FOR EACH STATEMENT EXECUTE FUNCTION billing.package_editor_immutable();
CREATE TRIGGER immutable_confirmed_prices BEFORE UPDATE OR DELETE OR TRUNCATE ON billing.package_confirmed_prices
 FOR EACH STATEMENT EXECUTE FUNCTION billing.package_editor_immutable();

CREATE FUNCTION billing.package_active_deals(at_time timestamptz) RETURNS SETOF billing.package_deals
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $active$
 SELECT * FROM (SELECT DISTINCT ON (id) * FROM billing.package_deals WHERE starts_at<=at_time
   ORDER BY id,revision DESC) latest WHERE enabled AND at_time<ends_at;
$active$;
REVOKE ALL ON FUNCTION billing.package_active_deals(timestamptz) FROM PUBLIC,anon,authenticated,service_role;

-- For an authenticated account or authorized child. A free window and a temporary
-- subscription are never evidence of owning a permanent course.
CREATE FUNCTION billing.package_owned(principal uuid, recipient uuid, target text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $owned$
DECLARE
 k text:=regexp_replace(target,'^curriculum:','');
 area_id text:=split_part(k,':',1);
 course_id text:=substr(k,length(area_id)+2);
 child uuid;
BEGIN
 IF principal IS NULL OR recipient IS NULL OR target IS NULL OR NOT billing.commercial_account_allowed(principal)
 THEN RAISE EXCEPTION 'INVALID_BENEFICIARY'; END IF;
 IF area_id='kids' THEN
   child:=recipient;
   IF curriculum_private.child_allowed(principal,child) IS NOT TRUE THEN RAISE EXCEPTION 'INVALID_BENEFICIARY'; END IF;
 ELSIF principal<>recipient THEN RAISE EXCEPTION 'INVALID_BENEFICIARY';
 END IF;
 -- Legacy AI paths are published by free_access_targets from the lesson
 -- catalogue. Full legacy ownership covers a path, never the reverse.
 IF EXISTS (
   SELECT FROM billing.package_activations a JOIN billing.package_chosen_terms t USING(selection_id,source_line)
    WHERE t.beneficiary=recipient AND t.term='permanent' AND t.document->'courses' ? target
 ) THEN RETURN true; END IF;
 IF target LIKE 'ai:%' THEN
   IF NOT EXISTS (SELECT FROM billing.commerce_lesson_catalog l WHERE l.path_id=course_id)
   THEN RAISE EXCEPTION 'COURSE_UNAVAILABLE'; END IF;
   RETURN billing.commercial_course_owned(principal,'ai','ai',NULL)
       OR billing.commercial_course_owned(principal,'ai',course_id,NULL);
 END IF;
 IF billing.commercial_selection_valid(principal,area_id,course_id,child) IS NOT TRUE
 THEN RAISE EXCEPTION 'COURSE_UNAVAILABLE'; END IF;
 RETURN billing.commercial_course_owned(principal,area_id,course_id,child);
END $owned$;
REVOKE ALL ON FUNCTION billing.package_owned(uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;

-- Caller passes only authorized lines, never client-supplied prices or a client clock.
CREATE FUNCTION billing.package_validate_activation() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $activate$
DECLARE
 owner_id uuid;
 terms billing.package_chosen_terms%ROWTYPE;
BEGIN
 SELECT buyer INTO owner_id FROM billing.package_selections WHERE id=NEW.selection_id;
 SELECT * INTO terms FROM billing.package_chosen_terms
   WHERE selection_id=NEW.selection_id AND source_line=NEW.source_line;
 IF NOT FOUND THEN RAISE EXCEPTION 'WRONG_SELECTION_LINE'; END IF;
 -- Lock the household before an individual grant, as in the question path.
 PERFORM pg_advisory_xact_lock(215,hashtext(owner_id::text));
 IF terms.beneficiary<>owner_id THEN
   PERFORM pg_advisory_xact_lock(215,hashtext(terms.beneficiary::text));
 END IF;
 IF billing.package_recipient_ok(owner_id,terms.beneficiary,terms.document) IS NOT TRUE
 THEN RAISE EXCEPTION 'INVALID_BENEFICIARY'; END IF;
 -- A family right may have started since the price was confirmed.
 IF billing.package_is_family(terms.document) AND billing.package_family_active(owner_id)
 THEN RAISE EXCEPTION 'ALREADY_OWNED'; END IF;
 IF terms.term='permanent' AND EXISTS (
   SELECT FROM jsonb_array_elements_text(terms.document->'courses') c
   WHERE billing.package_owned(owner_id,terms.beneficiary,c))
 THEN RAISE EXCEPTION 'ALREADY_OWNED'; END IF;
 NEW.activated_at:=clock_timestamp();
 IF NEW.activated_at<terms.pinned_at THEN RAISE EXCEPTION 'INVALID_ACTIVATION_TIME'; END IF;
 RETURN NEW;
END $activate$;
REVOKE ALL ON FUNCTION billing.package_validate_activation() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER validate_package_activation BEFORE INSERT ON billing.package_activations
 FOR EACH ROW EXECUTE FUNCTION billing.package_validate_activation();

CREATE FUNCTION billing.package_pricing_context(principal uuid, permitted uuid[], region_code text, choices jsonb, entered_code text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $context$
DECLARE
 at_time timestamptz:=statement_timestamp();
 owned jsonb;
 windows jsonb;
 rules jsonb;
BEGIN
 IF billing.commercial_account_allowed(principal) IS NOT TRUE OR
   (region_code IN ('EG','INTL')) IS NOT TRUE OR jsonb_typeof(choices) IS DISTINCT FROM 'array'
   OR EXISTS (SELECT FROM jsonb_array_elements(choices) c WHERE ((c->>'beneficiaryId')::uuid=ANY(permitted)) IS NOT TRUE)
 THEN RAISE EXCEPTION 'INVALID_BENEFICIARY'; END IF;
 SELECT coalesce(jsonb_agg(DISTINCT jsonb_build_object('course',course.id,'beneficiaryId',c->>'beneficiaryId')),'[]')
 INTO owned FROM jsonb_array_elements(choices) c
 JOIN jsonb_array_elements(billing.package_catalog(region_code)) p ON p->>'packageId'=c->>'packageId'
 CROSS JOIN LATERAL jsonb_array_elements_text(p#>'{draft,courses}') course(id)
 WHERE c->>'term'='permanent' AND billing.package_owned(principal,(c->>'beneficiaryId')::uuid,course.id);
 SELECT coalesce(jsonb_agg(jsonb_build_object('targets',w.targets,'startsAtMs',floor(extract(epoch FROM w.starts_at)*1000),
   'endsAtMs',floor(extract(epoch FROM w.ends_at)*1000))),'[]') INTO windows
 FROM billing.free_access_windows w WHERE w.enabled AND w.ends_at>at_time;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',d.id,'revision',d.revision,'kind',d.kind,'packageIds',d.package_ids,
   'market',d.region,'term',d.term,'bps',d.bps,'code',d.code,'person',d.recipient,'payments',d.periods,
   'startsAtMs',floor(extract(epoch FROM d.starts_at)*1000),'endsAtMs',floor(extract(epoch FROM d.ends_at)*1000))),'[]')
 INTO rules FROM billing.package_active_deals(at_time) d
 WHERE d.region=region_code AND (d.recipient IS NULL OR d.recipient=principal)
   AND (d.kind='bundle' OR d.code=upper(btrim(entered_code)))
   AND (d.max_uses IS NULL OR d.max_uses>(SELECT count(*) FROM billing.package_confirmed_prices z WHERE z.coupon_id=d.id));
 RETURN jsonb_build_object('nowMs',floor(extract(epoch FROM at_time)*1000),
   'policy',jsonb_build_object('familyActive',billing.package_family_active(principal),'rules',rules,'windows',windows,'owned',owned));
END $context$;
REVOKE ALL ON FUNCTION billing.package_pricing_context(uuid,uuid[],text,jsonb,text)
 FROM PUBLIC,anon,authenticated,service_role;

-- Only the trusted server passes the recomputed, accepted allocation. Lock a
-- limited code once for the whole selection. Looking up an invitation never uses it.
CREATE FUNCTION billing.confirm_package_price(sid uuid, principal uuid, region_code text, permitted uuid[], allocation jsonb)
RETURNS bigint LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $confirm$
DECLARE
 proof jsonb;
 choices jsonb;
 line jsonb;
 saved billing.package_confirmed_prices%ROWTYPE;
 terms billing.package_chosen_terms%ROWTYPE;
 d billing.package_deals%ROWTYPE;
 chosen_coupon uuid;
 chosen_version integer;
 scope text;
 this_scope text;
 applied timestamptz;
 base bigint;
 bundle_off bigint;
 coupon_off bigint;
 net bigint;
 due bigint:=0;
BEGIN
 IF jsonb_typeof(allocation) IS DISTINCT FROM 'array' OR allocation='[]'::jsonb OR
    octet_length(allocation::text)>524288 OR billing.commercial_account_allowed(principal) IS NOT TRUE
 THEN RAISE EXCEPTION 'INVALID_ALLOCATION'; END IF;
 SELECT jsonb_agg(x ORDER BY x),jsonb_agg(jsonb_build_object(
    'packageId',x->'packageId','revision',x->'revision','term',x->'term','beneficiaryId',x->'beneficiaryId'))
 INTO proof,choices FROM jsonb_array_elements(allocation) x;
 PERFORM pg_advisory_xact_lock(213,hashtext(sid::text));
 SELECT * INTO saved FROM billing.package_confirmed_prices WHERE selection_id=sid;
 IF FOUND THEN
   PERFORM billing.pin_package_selection(sid,principal,region_code,permitted,choices);
   IF saved.terms<>proof THEN RAISE EXCEPTION 'SELECTION_CHANGED'; END IF;
   RETURN saved.total_minor;
 END IF;
 IF EXISTS(SELECT FROM billing.package_selections WHERE id=sid) THEN RAISE EXCEPTION 'SELECTION_CHANGED'; END IF;
 IF (SELECT count(DISTINCT x#>>'{coupon,id}') FROM jsonb_array_elements(proof) x)>1
 THEN RAISE EXCEPTION 'ONE_COUPON'; END IF;
 SELECT (x#>>'{coupon,id}')::uuid INTO chosen_coupon FROM jsonb_array_elements(proof) x
   WHERE x#>>'{coupon,id}' IS NOT NULL LIMIT 1;
 IF chosen_coupon IS NOT NULL THEN PERFORM pg_advisory_xact_lock(214,hashtext(chosen_coupon::text)); END IF;
 PERFORM billing.pin_package_selection(sid,principal,region_code,permitted,choices);
 SELECT selected_at INTO STRICT applied FROM billing.package_selections WHERE id=sid;
 IF (SELECT count(*) FROM billing.package_chosen_terms WHERE selection_id=sid)<>jsonb_array_length(proof)
 THEN RAISE EXCEPTION 'INVALID_ALLOCATION'; END IF;
 FOR line IN SELECT * FROM jsonb_array_elements(proof) LOOP
   SELECT * INTO STRICT terms FROM billing.package_chosen_terms WHERE selection_id=sid
      AND beneficiary=(line->>'beneficiaryId')::uuid AND package_id=(line->>'packageId')::uuid;
   IF billing.package_recipient_ok(principal,terms.beneficiary,terms.document) IS NOT TRUE
   THEN RAISE EXCEPTION 'INVALID_BENEFICIARY'; END IF;
   IF billing.package_is_family(terms.document) AND billing.package_family_active(principal)
   THEN RAISE EXCEPTION 'ALREADY_OWNED'; END IF;
   IF terms.term='permanent' AND EXISTS (
      SELECT FROM jsonb_array_elements_text(terms.document->'courses') c
      WHERE billing.package_owned(principal,terms.beneficiary,c))
   THEN RAISE EXCEPTION 'ALREADY_OWNED'; END IF;
   base:=(terms.price->>'amountMinor')::bigint;
   bundle_off:=(line->>'bundleOff')::bigint; coupon_off:=(line->>'couponOff')::bigint;
   net:=(line->>'final')::bigint;
   IF (base=(line->>'original')::bigint AND bundle_off BETWEEN 0 AND base-1 AND coupon_off>=0
      AND net>=0 AND net=base-bundle_off-coupon_off) IS NOT TRUE
   THEN RAISE EXCEPTION 'INVALID_ALLOCATION'; END IF;
   IF line#>>'{bundle,id}' IS NOT NULL THEN
     SELECT * INTO d FROM billing.package_active_deals(applied) WHERE id=(line#>>'{bundle,id}')::uuid;
     IF NOT FOUND OR billing.package_is_family(terms.document) OR d.kind<>'bundle' OR d.revision IS DISTINCT FROM (line#>>'{bundle,revision}')::integer
       OR d.region<>region_code OR d.term<>terms.term OR NOT terms.package_id=ANY(d.package_ids)
       OR bundle_off NOT BETWEEN floor(base*d.bps/10000.0) AND ceil(base*d.bps/10000.0)
     THEN RAISE EXCEPTION 'BUNDLE_CHANGED'; END IF;
   ELSIF bundle_off<>0 THEN RAISE EXCEPTION 'INVALID_ALLOCATION'; END IF;
   IF line#>>'{coupon,id}' IS NOT NULL THEN
     SELECT * INTO d FROM billing.package_active_deals(applied) WHERE id=chosen_coupon;
     IF NOT FOUND OR d.kind='bundle' OR d.revision IS DISTINCT FROM (line#>>'{coupon,revision}')::integer
       OR d.region<>region_code OR d.term<>terms.term OR NOT terms.package_id=ANY(d.package_ids)
       OR (d.recipient IS NOT NULL AND (d.recipient<>principal OR d.recipient<>terms.beneficiary))
       OR (d.kind='invitation' AND jsonb_array_length(proof)<>1)
       OR (d.max_uses IS NOT NULL AND d.max_uses<=(SELECT count(*) FROM billing.package_confirmed_prices WHERE coupon_id=d.id))
       OR coupon_off NOT BETWEEN floor((base-bundle_off)*d.bps/10000.0) AND ceil((base-bundle_off)*d.bps/10000.0)
       OR (net=0 AND d.bps<>10000)
     THEN RAISE EXCEPTION 'COUPON_UNAVAILABLE'; END IF;
     this_scope:=CASE WHEN terms.term='permanent' THEN 'course'
       WHEN terms.document->'lines'='[]' AND terms.document->'courses'='[]' THEN 'assistant:'||terms.beneficiary::text
       WHEN billing.package_is_family(terms.document) THEN 'family'
       ELSE 'track' END;
     IF scope IS NOT NULL AND this_scope<>scope THEN RAISE EXCEPTION 'ONE_COUPON'; END IF;
     scope:=this_scope;chosen_version:=d.revision;
   ELSIF coupon_off<>0 THEN RAISE EXCEPTION 'INVALID_ALLOCATION'; END IF;
   -- A correct total alone cannot authorize a different future amount.
   -- Count the initial period as the first use. No payable renewal for
   -- permanent ownership, invitations or fully waived selections.
   IF terms.term='permanent' OR net=0 THEN
     IF line->'renewal' IS DISTINCT FROM 'null'::jsonb OR line->'afterCoupon' IS DISTINCT FROM 'null'::jsonb
     THEN RAISE EXCEPTION 'INVALID_RENEWAL_TERMS'; END IF;
   ELSIF line->'afterCoupon' IS DISTINCT FROM to_jsonb(base-bundle_off)
      OR line->'renewal' IS DISTINCT FROM to_jsonb(CASE WHEN line#>>'{coupon,id}' IS NOT NULL AND d.periods>1
                                                      THEN net ELSE base-bundle_off END)
   THEN RAISE EXCEPTION 'INVALID_RENEWAL_TERMS'; END IF;
   due:=due+net;
 END LOOP;
 IF EXISTS (
    SELECT FROM jsonb_array_elements(proof) x JOIN billing.package_deals r
      ON r.id=(x#>>'{bundle,id}')::uuid AND r.revision=(x#>>'{bundle,revision}')::integer
      GROUP BY x->>'beneficiaryId',r.id,r.bps
      HAVING count(*)<2 OR sum((x->>'bundleOff')::bigint)<>round(sum((x->>'original')::bigint)*r.bps/10000.0))
 OR EXISTS (
    SELECT FROM jsonb_array_elements(proof) x JOIN billing.package_deals r
      ON r.id=(x#>>'{coupon,id}')::uuid AND r.revision=(x#>>'{coupon,revision}')::integer
      GROUP BY r.id,r.bps
      HAVING sum((x->>'couponOff')::bigint)<>round(sum((x->>'original')::bigint-(x->>'bundleOff')::bigint)*r.bps/10000.0))
 THEN RAISE EXCEPTION 'INVALID_ALLOCATION'; END IF;
 INSERT INTO billing.package_confirmed_prices(selection_id,terms,total_minor,coupon_id,coupon_revision)
 VALUES(sid,proof,due,chosen_coupon,chosen_version);
 RETURN due;
END $confirm$;
REVOKE ALL ON FUNCTION billing.confirm_package_price(uuid,uuid,text,uuid[],jsonb)
 FROM PUBLIC,anon,authenticated,service_role;

-- An explicit review step saves a server-computed offer, never a redemption.
-- The expiry controls re-quoting only. It cannot shorten a purchased right.
CREATE TABLE billing.package_quotes (
 id uuid PRIMARY KEY,
 buyer uuid NOT NULL,
 region text NOT NULL CHECK(region IN ('EG','INTL')),
 allocation jsonb NOT NULL CHECK(jsonb_typeof(allocation)='array'
    AND allocation<>'[]'::jsonb AND octet_length(allocation::text)<=524288),
 shown_minor bigint NOT NULL CHECK(shown_minor BETWEEN 0 AND 9007199254740991),
 created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 expires_at timestamptz NOT NULL DEFAULT (statement_timestamp()+interval '15 minutes'),
 CHECK(expires_at>created_at)
);
ALTER TABLE billing.package_quotes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON billing.package_quotes FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX package_quotes_expiry ON billing.package_quotes(expires_at);

-- Called only on the private server connection. Never accept a document,
-- market, amount or list of beneficiaries from a confirmation request.
CREATE FUNCTION billing.accept_package_quote(qid uuid, principal uuid, market text, permitted uuid[])
RETURNS bigint LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $accept$
DECLARE
 offer billing.package_quotes%ROWTYPE;
 first_confirmation boolean;
 amount bigint;
BEGIN
 PERFORM pg_advisory_xact_lock(213,hashtext(qid::text));
 SELECT * INTO offer FROM billing.package_quotes
   WHERE id=qid AND buyer=principal AND region=market FOR UPDATE;
 IF NOT FOUND OR billing.commercial_account_allowed(principal) IS NOT TRUE
 THEN RAISE EXCEPTION 'QUOTE_UNAVAILABLE'; END IF;
 first_confirmation:=NOT EXISTS (SELECT FROM billing.package_confirmed_prices WHERE selection_id=qid);
 IF first_confirmation AND offer.expires_at<=clock_timestamp()
 THEN RAISE EXCEPTION 'QUOTE_EXPIRED'; END IF;
 amount:=billing.confirm_package_price(qid,principal,offer.region,permitted,offer.allocation);
 -- Selection time is recorded after waiting for the coupon and package locks.
 IF first_confirmation AND EXISTS (SELECT FROM billing.package_selections
    WHERE id=qid AND selected_at>=offer.expires_at)
 THEN RAISE EXCEPTION 'QUOTE_EXPIRED'; END IF;
 -- Recheck the selected recipients, including on a replay after a roster change.
 IF EXISTS (SELECT FROM billing.package_chosen_terms t WHERE t.selection_id=qid
   AND (billing.package_recipient_ok(principal,t.beneficiary,t.document) IS NOT TRUE
        OR (t.beneficiary=ANY(permitted)) IS NOT TRUE))
 THEN RAISE EXCEPTION 'INVALID_BENEFICIARY'; END IF;
 -- A mismatch rolls back selection, price and coupon use in the same statement.
 IF amount IS DISTINCT FROM offer.shown_minor THEN RAISE EXCEPTION 'PRICE_CHANGED'; END IF;
 RETURN amount;
END $accept$;
REVOKE ALL ON FUNCTION billing.accept_package_quote(uuid,uuid,text,uuid[])
 FROM PUBLIC,anon,authenticated,service_role;
