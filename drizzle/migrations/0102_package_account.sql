DO $install_package_account_0102$
BEGIN
  IF NOT EXISTS (
    SELECT FROM pg_catalog.pg_namespace
    WHERE nspname='billing' AND pg_catalog.pg_get_userbyid(nspowner)=current_user
  ) OR 4<>(
    SELECT count(*) FROM pg_catalog.pg_proc
    WHERE oid IN (
      pg_catalog.to_regprocedure('billing.commerce_assert_identity(uuid)'),
      pg_catalog.to_regprocedure('billing.commercial_account_allowed(uuid)'),
      pg_catalog.to_regprocedure('curriculum_private.child_allowed(uuid,uuid)'),
      pg_catalog.to_regprocedure('billing.free_access_targets()')
    ) AND pg_catalog.pg_get_userbyid(proowner)=current_user
  ) THEN RAISE EXCEPTION 'PACKAGE_OWNER_REQUIRED'; END IF;
  PERFORM pg_catalog.set_config('lock_timeout','2s',true);
  LOCK TABLE billing.package_editor_events IN SHARE ROW EXCLUSIVE MODE;
-- An immutable reference for a selected line. It does not grant or charge anything.
CREATE TABLE billing.package_line_terms (
  source_line uuid PRIMARY KEY,
  beneficiary uuid NOT NULL,
  package_id uuid NOT NULL,
  revision integer NOT NULL,
  market text NOT NULL,
  term text NOT NULL,
  pinned_at timestamptz NOT NULL,
  FOREIGN KEY (package_id,revision) REFERENCES billing.package_editor_events(package_id,revision)
);
ALTER TABLE billing.package_line_terms ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON billing.package_line_terms FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER immutable_package_line_terms BEFORE UPDATE OR DELETE OR TRUNCATE
ON billing.package_line_terms FOR EACH STATEMENT EXECUTE FUNCTION billing.package_editor_immutable();

-- Private caller supplies the authorized recipient and the revision the learner saw.
CREATE FUNCTION billing.pin_package_terms_at(
  source_id uuid, recipient uuid, pid uuid, seen integer, region text, duration text, basket_time timestamptz
) RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
  at_time timestamptz;
  chosen billing.package_editor_events%ROWTYPE;
  prior billing.package_line_terms%ROWTYPE;
BEGIN
  IF source_id IS NULL OR recipient IS NULL OR pid IS NULL OR seen IS NULL
    OR region IS NULL OR duration IS NULL THEN RAISE EXCEPTION 'INVALID_LINE'; END IF;
  PERFORM pg_advisory_xact_lock(212,hashtext(source_id::text));
  SELECT * INTO prior FROM billing.package_line_terms WHERE source_line=source_id;
  IF FOUND THEN
    IF (prior.beneficiary,prior.package_id,prior.revision,prior.market,prior.term)
        IS DISTINCT FROM (recipient,pid,seen,region,duration)
    THEN RAISE EXCEPTION 'LINE_CHANGED'; END IF;
    RETURN prior.revision;
  END IF;
  PERFORM pg_advisory_xact_lock(211,hashtext(pid::text));
  at_time:=coalesce(basket_time,clock_timestamp());
  SELECT * INTO chosen FROM billing.package_editor_timeline
    WHERE package_id=pid AND effective_at<=at_time ORDER BY revision DESC LIMIT 1;
  IF chosen.action IS DISTINCT FROM 'schedule' OR chosen.revision<>seen THEN
    RAISE EXCEPTION 'OFFER_CHANGED';
  END IF;
  PERFORM billing.package_editor_validate(chosen.document,true);
  IF (SELECT count(*) FROM jsonb_array_elements(chosen.document->'prices') p
      WHERE p->>'market'=region AND p->>'term'=duration)<>1
  THEN RAISE EXCEPTION 'PRICE_UNAVAILABLE'; END IF;
  INSERT INTO billing.package_line_terms(source_line,beneficiary,package_id,revision,market,term,pinned_at)
    VALUES(source_id,recipient,pid,seen,region,duration,at_time);
  RETURN seen;
END $$;
REVOKE ALL ON FUNCTION billing.pin_package_terms_at(uuid,uuid,uuid,integer,text,text,timestamptz)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION billing.pin_package_terms(uuid,uuid,uuid,integer,text,text)
RETURNS integer LANGUAGE sql SECURITY INVOKER SET search_path='' AS $single$
 SELECT billing.pin_package_terms_at($1,$2,$3,$4,$5,$6,NULL);
$single$;
REVOKE ALL ON FUNCTION billing.pin_package_terms(uuid,uuid,uuid,integer,text,text)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE VIEW billing.package_original_terms WITH (security_invoker=true) AS
  SELECT t.*,e.document,p.price
  FROM billing.package_line_terms t
  JOIN billing.package_editor_events e USING(package_id,revision)
  CROSS JOIN LATERAL jsonb_array_elements(e.document->'prices') p(price)
  WHERE e.action='schedule' AND p.price->>'market'=t.market AND p.price->>'term'=t.term;
REVOKE ALL ON billing.package_original_terms FROM PUBLIC,anon,authenticated,service_role;

-- Install after package_editor.sql only in a disposable catalogue.
-- No public endpoint. The trusted caller supplies buyer, market and authorized recipients.
CREATE FUNCTION billing.package_catalog(region text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $catalog$
 WITH active AS (
   SELECT DISTINCT ON (package_id) * FROM billing.package_editor_timeline
    WHERE effective_at<=statement_timestamp() ORDER BY package_id,revision DESC
 ), available AS (
   SELECT a.*, (SELECT jsonb_agg(p ORDER BY p->>'term') FROM jsonb_array_elements(a.document->'prices') p
                WHERE p->>'market'=region) prices
     FROM active a
    WHERE a.action='schedule' AND NOT EXISTS (
      SELECT FROM jsonb_array_elements_text(a.document->'courses') c
       WHERE NOT EXISTS (SELECT FROM jsonb_array_elements(billing.free_access_targets()) t
                          WHERE t->>'id'=c AND t->'published'='true'::jsonb))
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object(
   'packageId',package_id,'revision',revision,'draft',jsonb_set(document,'{prices}',prices))
   ORDER BY package_id),'[]'::jsonb) FROM available WHERE prices IS NOT NULL;
$catalog$;
REVOKE ALL ON FUNCTION billing.package_catalog(text) FROM PUBLIC,anon,authenticated,service_role;

CREATE TABLE billing.package_selections (
  id uuid PRIMARY KEY, buyer uuid NOT NULL, region text NOT NULL CHECK(region IN ('EG','INTL')),
  chosen jsonb NOT NULL, selected_at timestamptz NOT NULL
);
CREATE TABLE billing.package_selection_lines (
  source_line uuid PRIMARY KEY REFERENCES billing.package_line_terms(source_line),
  selection_id uuid NOT NULL REFERENCES billing.package_selections(id),
  course_versions jsonb NOT NULL,
  UNIQUE(selection_id,source_line)
);
CREATE INDEX package_selection_by_id ON billing.package_selection_lines(selection_id);
CREATE TABLE billing.package_path_labels (
  selection_id uuid NOT NULL REFERENCES billing.package_selections(id),
  beneficiary uuid NOT NULL,
  label text CHECK(length(label) BETWEEN 1 AND 48 AND label !~ '[[:cntrl:]]'),
  PRIMARY KEY(selection_id,beneficiary)
);
ALTER TABLE billing.package_selections ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.package_selection_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.package_path_labels ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON billing.package_selections,billing.package_selection_lines,billing.package_path_labels
 FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER immutable_selection BEFORE UPDATE OR DELETE OR TRUNCATE ON billing.package_selections
 FOR EACH STATEMENT EXECUTE FUNCTION billing.package_editor_immutable();
CREATE TRIGGER immutable_selection_link BEFORE UPDATE OR DELETE OR TRUNCATE ON billing.package_selection_lines
 FOR EACH STATEMENT EXECUTE FUNCTION billing.package_editor_immutable();

CREATE VIEW billing.package_chosen_terms WITH (security_invoker=true) AS
 SELECT l.selection_id,l.course_versions,t.*
   FROM billing.package_selection_lines l JOIN billing.package_original_terms t USING(source_line);
REVOKE ALL ON billing.package_chosen_terms FROM PUBLIC,anon,authenticated,service_role;

-- Detect the same right through two differently named offers. A standalone
-- assistant allowance is additive to a track allowance. Recipients never share caps.
CREATE FUNCTION billing.package_selection_overlaps(sid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $overlap$
 WITH lines AS (SELECT * FROM billing.package_chosen_terms WHERE selection_id=sid),
 tracks AS (SELECT beneficiary,t.id AS track FROM lines CROSS JOIN LATERAL jsonb_array_elements_text(document->'lines') t(id)),
 courses AS (SELECT beneficiary,regexp_replace(c.id,'^curriculum:','') AS course FROM lines CROSS JOIN LATERAL jsonb_array_elements_text(document->'courses') c(id))
 SELECT EXISTS(SELECT FROM lines GROUP BY beneficiary,package_id HAVING count(*)>1)
   OR EXISTS(SELECT FROM tracks GROUP BY beneficiary,track HAVING count(*)>1)
   OR EXISTS(SELECT FROM courses GROUP BY beneficiary,course HAVING count(*)>1)
   OR (EXISTS(SELECT FROM tracks WHERE track='kids')
       AND EXISTS(SELECT FROM courses WHERE split_part(course,':',1)='kids'))
   OR EXISTS(SELECT FROM courses c JOIN tracks t USING(beneficiary) WHERE split_part(c.course,':',1)=t.track)
   OR EXISTS(SELECT FROM lines WHERE document->'lines'='[]' AND document->'courses'='[]'
             GROUP BY beneficiary HAVING count(*)>1);
$overlap$;
REVOKE ALL ON FUNCTION billing.package_selection_overlaps(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- All components of one selection use one market, one instant and one transaction.
CREATE FUNCTION billing.pin_package_selection(
  sid uuid, principal uuid, region_code text, permitted uuid[], choices jsonb
) RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $batch$
DECLARE
  old_selection billing.package_selections%ROWTYPE;
  normalized jsonb;
  choice jsonb;
  lock_key integer;
  issued timestamptz;
  source_id uuid;
  versions jsonb;
BEGIN
  IF sid IS NULL OR principal IS NULL OR (region_code IN ('EG','INTL')) IS NOT TRUE
    OR jsonb_typeof(choices) IS DISTINCT FROM 'array' OR octet_length(choices::text)>65536
    OR choices='[]'::jsonb THEN RAISE EXCEPTION 'INVALID_SELECTION'; END IF;
  FOR choice IN SELECT * FROM jsonb_array_elements(choices) LOOP
    IF jsonb_typeof(choice) IS DISTINCT FROM 'object'
      OR NOT (choice ?& ARRAY['packageId','revision','term','beneficiaryId'])
      OR choice-ARRAY['packageId','revision','term','beneficiaryId']<>'{}'::jsonb
      OR jsonb_typeof(choice->'revision') IS DISTINCT FROM 'number'
      OR (choice->>'revision') !~ '^[1-9][0-9]*$'
      OR ((choice->>'term') IN ('month','year','permanent')) IS NOT TRUE
      OR (choice->>'packageId')::uuid IS NULL
      OR ((choice->>'beneficiaryId')::uuid=ANY(permitted)) IS NOT TRUE
    THEN RAISE EXCEPTION 'INVALID_SELECTION'; END IF;
  END LOOP;
  SELECT jsonb_agg(c ORDER BY c) INTO normalized FROM (
    SELECT DISTINCT c FROM jsonb_array_elements(choices) c WHERE c->>'term'='permanent'
    UNION ALL
    SELECT c FROM jsonb_array_elements(choices) c WHERE c->>'term'<>'permanent'
  ) normalized_rows;
  PERFORM pg_advisory_xact_lock(213,hashtext(sid::text));
  SELECT * INTO old_selection FROM billing.package_selections WHERE id=sid;
  IF FOUND THEN
    IF old_selection.buyer<>principal OR old_selection.region<>region_code OR old_selection.chosen<>normalized
    THEN RAISE EXCEPTION 'SELECTION_CHANGED'; END IF;
    RETURN sid;
  END IF;
  FOR lock_key IN SELECT DISTINCT hashtext(((c->>'packageId')::uuid)::text)
                    FROM jsonb_array_elements(normalized) c ORDER BY 1 LOOP
    PERFORM pg_advisory_xact_lock(211,lock_key);
  END LOOP;
  issued:=clock_timestamp();
  INSERT INTO billing.package_selections VALUES(sid,principal,region_code,normalized,issued);
  FOR choice IN SELECT * FROM jsonb_array_elements(normalized) LOOP
    source_id:=gen_random_uuid();
    PERFORM billing.pin_package_terms_at(source_id,(choice->>'beneficiaryId')::uuid,
      (choice->>'packageId')::uuid,(choice->>'revision')::integer,region_code,choice->>'term',issued);
    SELECT coalesce(jsonb_object_agg(c.id,v.version),'{}'::jsonb) INTO versions
      FROM billing.package_original_terms t
      CROSS JOIN LATERAL jsonb_array_elements_text(t.document->'courses') c(id)
      JOIN curriculum_private.courses k ON c.id='curriculum:'||k.area||':'||k.id
      JOIN curriculum_private.versions v ON v.area=k.area AND v.course=k.id AND v.version=k.active_version
      WHERE t.source_line=source_id;
    IF EXISTS (SELECT FROM billing.package_original_terms t,
      jsonb_array_elements_text(t.document->'courses') c
      WHERE t.source_line=source_id AND c LIKE 'curriculum:%' AND NOT (versions ? c))
      THEN RAISE EXCEPTION 'OFFER_CHANGED'; END IF;
    INSERT INTO billing.package_selection_lines VALUES(source_id,sid,versions);
  END LOOP;
  IF billing.package_selection_overlaps(sid) THEN RAISE EXCEPTION 'DUPLICATE_RIGHT'; END IF;
  INSERT INTO billing.package_path_labels(selection_id,beneficiary)
    SELECT sid,beneficiary FROM billing.package_chosen_terms
    WHERE selection_id=sid AND term='permanent'
    GROUP BY beneficiary HAVING sum(jsonb_array_length(document->'courses'))>1;
  RETURN sid;
END $batch$;
REVOKE ALL ON FUNCTION billing.pin_package_selection(uuid,uuid,text,uuid[],jsonb)
 FROM PUBLIC,anon,authenticated,service_role;

-- The optional title belongs to one recipient. NULL uses the localized default.
CREATE FUNCTION billing.rename_package_path(sid uuid, recipient uuid, title text) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $name$
BEGIN
  UPDATE billing.package_path_labels SET label=nullif(btrim(title),'')
   WHERE selection_id=sid AND beneficiary=recipient;
  IF NOT FOUND THEN RAISE EXCEPTION 'PATH_UNAVAILABLE'; END IF;
END $name$;
REVOKE ALL ON FUNCTION billing.rename_package_path(uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;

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

-- Private catalogue proposal, after package_pricing.sql. No new public rights.
CREATE FUNCTION billing.package_month_end(p_anchor timestamptz, p_months integer)
RETURNS timestamptz LANGUAGE sql STABLE STRICT SET search_path = pg_catalog AS $$
  SELECT ((p_anchor AT TIME ZONE 'Africa/Cairo') + make_interval(months => p_months))
         AT TIME ZONE 'Africa/Cairo';
$$;
REVOKE ALL ON FUNCTION billing.package_month_end(timestamptz,integer) FROM PUBLIC,anon,authenticated,service_role;

-- Keep the Cairo anniversary while terms touch, including 31 Jan -> 28 Feb -> 31 Mar.
-- Boundaries are [start,end). Rebase only after a gap or a real extension.
CREATE FUNCTION billing.package_term_span(
 previous_end timestamptz, previous_anchor timestamptz, previous_months integer,
 duration text, available timestamptz, coverage tstzmultirange, agreed tstzrange DEFAULT NULL
) RETURNS TABLE(starts_at timestamptz,ends_at timestamptz,anchor_at timestamptz,months integer,nominal tstzrange)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog SET timezone='UTC' AS $span$
DECLARE
 zone_name constant text:='Africa/Cairo';
 original_start timestamptz;
 original_end timestamptz;
 elapsed_end timestamptz;
 local_end timestamptz;
 span tstzrange;
 added integer:=CASE duration WHEN 'month' THEN 1 WHEN 'year' THEN 12 END;
BEGIN
 IF added IS NULL OR available IS NULL OR NOT isfinite(available) OR coverage IS NULL
   OR num_nonnulls(previous_end,previous_anchor,previous_months) NOT IN (0,3)
   OR previous_months<1 OR NOT isfinite(previous_end) OR NOT isfinite(previous_anchor)
 THEN RAISE EXCEPTION 'INVALID_PERIOD'; END IF;
 original_start:=greatest(previous_end,available);
 anchor_at:=original_start;
 months:=added;
 IF previous_end>=available AND previous_end=billing.package_month_end(previous_anchor,previous_months) THEN
   anchor_at:=previous_anchor;
   months:=previous_months+added;
 END IF;
 original_end:=billing.package_month_end(anchor_at,months);
 nominal:=coalesce(agreed,tstzrange(original_start,original_end,'[)'));
 IF isempty(nominal) OR lower_inf(nominal) OR upper_inf(nominal) THEN RAISE EXCEPTION 'INVALID_PERIOD'; END IF;
 starts_at:=original_start;
 IF coverage @> starts_at THEN
   SELECT upper(w) INTO STRICT starts_at FROM unnest(coverage) w WHERE w @> original_start;
   IF starts_at IS NULL THEN RETURN NEXT; RETURN; END IF;
   anchor_at:=starts_at;
   months:=added;
 END IF;
 -- Compare the promised elapsed time and the local calendar separately across DST.
 local_end:=greatest(billing.package_month_end(anchor_at,months),
   ((starts_at AT TIME ZONE zone_name) + ((upper(nominal) AT TIME ZONE zone_name)
   -(lower(nominal) AT TIME ZONE zone_name))) AT TIME ZONE zone_name);
 -- A shifted Cairo calendar day need not contain 24 hours. Preserve the
 -- promised local interval first, then measure actual interruptions as well.
 -- Pin the duration the learner actually saw at activation. A pre-existing
 -- window may defer this very first start to a longer calendar month.
 IF agreed IS NULL THEN nominal:=tstzrange(starts_at,local_end,'[)'); END IF;
 elapsed_end:=local_end;
 FOR span IN SELECT w FROM unnest(coverage) w WHERE lower(w)>starts_at ORDER BY lower(w) LOOP
   EXIT WHEN lower(span)>=greatest(local_end,elapsed_end);
   IF upper_inf(span) THEN RETURN NEXT; RETURN; END IF;
   local_end:=((upper(span) AT TIME ZONE zone_name) + greatest(interval '0',
     (local_end AT TIME ZONE zone_name)-(lower(span) AT TIME ZONE zone_name))) AT TIME ZONE zone_name;
   elapsed_end:=upper(span)+greatest(interval '0',elapsed_end-lower(span));
 END LOOP;
 ends_at:=greatest(local_end,elapsed_end);
 RETURN NEXT;
END $span$;
REVOKE ALL ON FUNCTION billing.package_term_span(timestamptz,timestamptz,integer,text,timestamptz,tstzmultirange,tstzrange)
 FROM PUBLIC,anon,authenticated,service_role;

-- Resolve earlier scopes from immutable audit snapshots, even after a window
-- was edited or disabled. A retroactive edit cannot rewrite an earlier scope.
CREATE VIEW billing.package_campaign_history WITH (security_invoker=true) AS
 WITH snapshots AS (
   SELECT w.id,w.targets,w.assistant_questions,
     greatest(w.starts_at,w.updated_at,w.created_at) AS begins,w.ends_at AS finishes
   FROM billing.free_access_windows w WHERE w.enabled
   UNION ALL
   SELECT a.window_id,s.targets,coalesce(s.assistant_questions,0),
     greatest(s.starts_at,s.updated_at,s.created_at),least(s.ends_at,a.created_at)
   FROM billing.free_access_window_audit a
   CROSS JOIN LATERAL jsonb_populate_record(NULL::billing.free_access_windows,
     CASE WHEN jsonb_typeof(a.details->'before')='object' THEN a.details->'before' END) s
   WHERE s.enabled AND s.starts_at IS NOT NULL AND s.ends_at IS NOT NULL
 )
 SELECT id,targets,assistant_questions,tstzrange(begins,finishes,'[)') AS span
 FROM snapshots WHERE begins<finishes;
REVOKE ALL ON billing.package_campaign_history FROM PUBLIC,anon,authenticated,service_role;

-- Union overlaps for each component, then intersect across all the components
-- served by a shared question allowance. One free course cannot pause a track.
CREATE FUNCTION billing.package_coverage(scopes text[], questions boolean)
RETURNS tstzmultirange LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $coverage$
 WITH per_component AS (
   SELECT t.target,coalesce(range_agg(h.span),'{}'::tstzmultirange) AS spans
   FROM unnest(scopes) AS t(target)
   LEFT JOIN billing.package_campaign_history h ON (NOT questions OR h.assistant_questions>0)
     AND billing.campaign_matches(h.targets,t.target)
   GROUP BY t.target
 )
 SELECT coalesce(range_intersect_agg(spans),'{}'::tstzmultirange) FROM per_component;
$coverage$;
REVOKE ALL ON FUNCTION billing.package_coverage(text[],boolean) FROM PUBLIC,anon,authenticated,service_role;

-- One entitlement per actual right, resolved against the immutable edition.
-- Annual question allowances are twelve consecutive monthly periods. A
-- bundled allowance is counted once even when a package has multiple tracks.
-- Expand both an activated edition and a proposed edition identically.
CREATE FUNCTION billing.package_components(pid uuid, doc jsonb, selected_term text)
RETURNS TABLE(scope_key text,scopes text[],allowance integer,cycle integer,duration text,
 videos boolean,reviews boolean)
LANGUAGE sql IMMUTABLE STRICT SECURITY INVOKER SET search_path='' AS $parts$
 WITH input AS (
   SELECT ARRAY(SELECT jsonb_array_elements_text(doc->'lines')
       UNION ALL SELECT jsonb_array_elements_text(doc->'courses')) AS targets,
     (doc#>>'{rights,monthlyQuestions}')::integer AS quota
 )
 SELECT c,ARRAY[c],0,1,selected_term,
   (doc#>>'{rights,videos}')::boolean,(doc#>>'{rights,reviews}')::boolean
 FROM input i CROSS JOIN LATERAL unnest(i.targets) c
 UNION ALL
 SELECT CASE WHEN cardinality(i.targets)=0 THEN 'questions:assistant' ELSE 'questions:'||pid::text END,
    CASE WHEN cardinality(i.targets)=0 THEN ARRAY['platform'] ELSE i.targets END,
    i.quota,n,'month',false,false
 FROM input i CROSS JOIN LATERAL generate_series(1,CASE WHEN selected_term='year' THEN 12 ELSE 1 END) n
 WHERE i.quota>0;
$parts$;
REVOKE ALL ON FUNCTION billing.package_components(uuid,jsonb,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE VIEW billing.package_right_parts WITH (security_invoker=true) AS
 SELECT t.selection_id,t.source_line,t.package_id,t.revision,s.buyer,t.beneficiary,a.activated_at,p.*
 FROM billing.package_chosen_terms t JOIN billing.package_activations a USING(selection_id,source_line)
 JOIN billing.package_selections s ON s.id=t.selection_id
 CROSS JOIN LATERAL billing.package_components(t.package_id,t.document,t.term) p;
REVOKE ALL ON billing.package_right_parts FROM PUBLIC,anon,authenticated,service_role;

-- Preserve exactly what was promised for this addition when its line began.
-- No freeze time is included in the interval. A later campaign can delay
-- this term, but never shorten it or award the same free time twice.
CREATE TABLE billing.package_term_promises (
 source_line uuid NOT NULL REFERENCES billing.package_activations(source_line),
 scope_key text NOT NULL,
 cycle integer NOT NULL CHECK (cycle BETWEEN 1 AND 12),
 promise tstzrange NOT NULL CHECK(NOT isempty(promise) AND isfinite(lower(promise))
   AND isfinite(upper(promise)) AND lower_inc(promise) AND NOT upper_inc(promise)),
 PRIMARY KEY(source_line,scope_key,cycle)
);
ALTER TABLE billing.package_term_promises ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON billing.package_term_promises FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER immutable_package_term_promises BEFORE UPDATE OR DELETE OR TRUNCATE ON billing.package_term_promises
 FOR EACH STATEMENT EXECUTE FUNCTION billing.package_editor_immutable();

-- Read only. No caller-supplied instant or allowance, and no mutation on refresh.
-- One server-only calculation. A preview appends one hypothetical reviewed
-- edition after existing credit and returns only that edition, with no writes.
CREATE FUNCTION billing.package_calendar(who uuid,recipient uuid,region_code text,preview_choice jsonb)
RETURNS TABLE(
 source_line uuid,package_id uuid,revision integer,scope_key text,cycle integer,
 starts_at timestamptz,ends_at timestamptz,paused boolean,permanent boolean,
 questions integer,videos boolean,reviews boolean,nominal tstzrange,
 after_credit boolean,free_delay boolean,as_of timestamptz,recipient_id uuid,selected_term text
)
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $periods$
DECLARE
 p record;
 prev_scope text;
 last_end timestamptz;
 anchor timestamptz;
 count_months integer;
 cover tstzmultirange;
 span record;
 pending boolean;
 edition jsonb;
BEGIN
 IF who IS NULL OR recipient IS NULL OR billing.commercial_account_allowed(who) IS NOT TRUE THEN RETURN; END IF;
 IF who<>recipient AND curriculum_private.child_allowed(who,recipient) IS NOT TRUE THEN RETURN; END IF;
 as_of:=statement_timestamp();
 recipient_id:=recipient;
 selected_term:=preview_choice->>'term';
 IF preview_choice IS NOT NULL THEN
   -- Only the reference is accepted. Never trust a duration, date or document
   -- from the caller, including a price term absent in this market.
   SELECT e INTO edition FROM jsonb_array_elements(billing.package_catalog(region_code)) e
     WHERE e->>'packageId'=preview_choice->>'packageId'
       AND e->'revision'=preview_choice->'revision'
       AND preview_choice->>'beneficiaryId'=recipient::text
       AND EXISTS(SELECT FROM jsonb_array_elements(e#>'{draft,prices}') price
                   WHERE price->>'term'=preview_choice->>'term');
   IF billing.package_recipient_ok(who,recipient,edition->'draft') IS NOT TRUE THEN RETURN; END IF;
 END IF;
 FOR p IN
   WITH parts AS (
     SELECT x.source_line,x.package_id,x.revision,x.activated_at,x.scope_key,x.scopes,x.allowance,
            x.cycle,x.duration,x.videos,x.reviews,m.promise
     FROM billing.package_right_parts x
     LEFT JOIN billing.package_term_promises m ON (m.source_line,m.scope_key,m.cycle)=(x.source_line,x.scope_key,x.cycle)
     WHERE x.beneficiary=recipient AND x.buyer=who
     UNION ALL
     SELECT NULL::uuid,(edition->>'packageId')::uuid,(edition->>'revision')::integer,as_of,
       c.*,NULL::tstzrange
     FROM billing.package_components((edition->>'packageId')::uuid,edition->'draft',preview_choice->>'term') c
     WHERE edition IS NOT NULL
   )
   SELECT x.* FROM parts x
   ORDER BY x.scope_key,x.source_line IS NULL,x.activated_at,x.source_line,x.cycle
 LOOP
   IF prev_scope IS DISTINCT FROM p.scope_key THEN
     last_end:=NULL;anchor:=NULL;count_months:=NULL;pending:=false;prev_scope:=p.scope_key;
   END IF;
   source_line:=p.source_line;package_id:=p.package_id;revision:=p.revision;
   scope_key:=p.scope_key;cycle:=p.cycle;questions:=p.allowance;
   videos:=p.videos;reviews:=p.reviews;
   nominal:=p.promise;
   permanent:=p.duration='permanent';
   after_credit:=NOT permanent AND (pending OR coalesce(last_end>p.activated_at,false));
   free_delay:=false;
   IF permanent THEN
     starts_at:=p.activated_at;ends_at:=NULL;paused:=false;
   ELSIF pending THEN
     starts_at:=NULL;ends_at:=NULL;paused:=true;free_delay:=true;
   ELSE
     cover:=billing.package_coverage(p.scopes,p.allowance>0);
     SELECT * INTO STRICT span FROM billing.package_term_span(
       last_end,anchor,count_months,p.duration,p.activated_at,cover,p.promise);
     nominal:=span.nominal;
     starts_at:=span.starts_at;ends_at:=span.ends_at;
     free_delay:=starts_at IS NULL OR starts_at>greatest(last_end,p.activated_at)
       OR ends_at IS NULL OR cover && tstzrange(starts_at,ends_at,'[)');
     pending:=ends_at IS NULL;
     paused:=pending OR ((cover @> statement_timestamp()) AND statement_timestamp()>=p.activated_at
                      AND statement_timestamp()<ends_at);
     last_end:=ends_at;anchor:=span.anchor_at;count_months:=span.months;
   END IF;
   IF (preview_choice IS NULL)=(p.source_line IS NOT NULL) THEN RETURN NEXT; END IF;
 END LOOP;
END $periods$;
REVOKE ALL ON FUNCTION billing.package_calendar(uuid,uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION billing.package_periods(who uuid,recipient uuid)
RETURNS TABLE(
 source_line uuid,package_id uuid,revision integer,scope_key text,cycle integer,
 starts_at timestamptz,ends_at timestamptz,paused boolean,permanent boolean,
 questions integer,videos boolean,reviews boolean,nominal tstzrange
)
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $actual$
 SELECT p.source_line,p.package_id,p.revision,p.scope_key,p.cycle,p.starts_at,p.ends_at,
   p.paused,p.permanent,p.questions,p.videos,p.reviews,p.nominal
 FROM billing.package_calendar(who,recipient,NULL,NULL) p;
$actual$;
REVOKE ALL ON FUNCTION billing.package_periods(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Capture all components together. The original terms, recipient and time
-- come from the locked selection. Only this statement's new lines are pinned.
CREATE FUNCTION billing.package_capture_promises() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $capture$
BEGIN
 INSERT INTO billing.package_term_promises(source_line,scope_key,cycle,promise)
   SELECT p.source_line,p.scope_key,p.cycle,p.nominal
   FROM (
      SELECT DISTINCT s.buyer,t.beneficiary FROM activated a
        JOIN billing.package_chosen_terms t USING(selection_id,source_line)
        JOIN billing.package_selections s ON s.id=t.selection_id
   ) person
   CROSS JOIN LATERAL billing.package_periods(person.buyer,person.beneficiary) p
   JOIN activated fresh ON fresh.source_line=p.source_line
   WHERE NOT p.permanent AND p.nominal IS NOT NULL;
 IF EXISTS(
   SELECT FROM activated a JOIN billing.package_right_parts r USING(selection_id,source_line)
   WHERE r.duration<>'permanent' AND NOT EXISTS (
     SELECT FROM billing.package_term_promises q
     WHERE (q.source_line,q.scope_key,q.cycle)=(r.source_line,r.scope_key,r.cycle))
 ) THEN RAISE EXCEPTION 'UNVERIFIED_PERIOD'; END IF;
 RETURN NULL;
END $capture$;
REVOKE ALL ON FUNCTION billing.package_capture_promises() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER capture_package_promises AFTER INSERT ON billing.package_activations
 REFERENCING NEW TABLE AS activated FOR EACH STATEMENT EXECUTE FUNCTION billing.package_capture_promises();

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

-- Isolated proposal after package_memberships.sql. Return display fields only.
-- The caller must own the private readers. Both new functions share this owner.
DO $owner$
BEGIN
 IF NOT EXISTS (
   SELECT FROM pg_catalog.pg_namespace WHERE nspname='billing'
     AND pg_catalog.pg_get_userbyid(nspowner)=current_user
 ) OR 5<>(
   SELECT count(*) FROM pg_catalog.pg_proc
   WHERE oid IN (
     pg_catalog.to_regprocedure('billing.commerce_assert_identity(uuid)'),
     pg_catalog.to_regprocedure('billing.commercial_account_allowed(uuid)'),
     pg_catalog.to_regprocedure('curriculum_private.child_allowed(uuid,uuid)'),
     pg_catalog.to_regprocedure('billing.package_memberships(uuid,uuid)'),
     pg_catalog.to_regprocedure('billing.free_access_targets()')
   ) AND pg_catalog.pg_get_userbyid(proowner)=current_user
 ) THEN RAISE EXCEPTION 'PACKAGE_OWNER_REQUIRED'; END IF;
END $owner$;

-- Build the roster and its balances in one statement. A family term appears
-- only in the parent's group. The membership reader rechecks each child.
CREATE FUNCTION billing.package_account_snapshot(who uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' SET timezone='UTC' AS $snapshot$
 WITH account AS MATERIALIZED (
   SELECT $1 AS buyer WHERE $1=auth.uid() AND billing.commercial_account_allowed($1) IS TRUE
 ), people AS MATERIALIZED (
   SELECT buyer,buyer AS recipient,NULL::text AS name FROM account
   UNION ALL
   SELECT a.buyer,k.id,k.display_name FROM account a JOIN public.kids_profiles k ON k.parent_id=a.buyer
    WHERE curriculum_private.child_allowed(a.buyer,k.id) IS TRUE
 ), locales(lang) AS (
   VALUES ('ar-EG'),('ar-MSA'),('ar-Gulf'),('en')
 ), published AS MATERIALIZED (
   SELECT t->>'id' AS code,
     CASE WHEN jsonb_typeof(t->'title')='string' AND t->>'title' ~ '[^[:space:]]'
          THEN t->>'title' END AS title,
     (SELECT jsonb_object_agg(lang,t->'titles'->>lang) FROM locales
       WHERE jsonb_typeof(t->'titles'->lang)='string' AND t->'titles'->>lang ~ '[^[:space:]]') AS titles
   FROM jsonb_array_elements(billing.free_access_targets()) t
   WHERE t->'published'='true'::jsonb
 ), active AS MATERIALIZED (
   SELECT p.recipient,p.name,r.pos,r.item,r.item->'document' AS doc,
     billing.package_is_family(r.item->'document') AS family,
     ARRAY(SELECT jsonb_array_elements_text((r.item#>'{document,lines}')||
                                            (r.item#>'{document,courses}'))) AS scopes
   FROM people p
   CROSS JOIN LATERAL billing.package_memberships(p.buyer,p.recipient) WITH ORDINALITY r(item,pos)
   WHERE r.item->'activated'='true'::jsonb AND r.item->>'buyer'=p.buyer::text
     AND r.item->>'beneficiaryId'=p.recipient::text
 ), items AS (
   SELECT a.recipient,a.name,a.pos,jsonb_build_object(
     'ref',a.item->>'ref','term',a.item->>'term','currency',a.item->>'currency',
     'name',a.doc->>'name',
     'names',coalesce((
       SELECT jsonb_object_agg(l.lang,n.label#>>'{}') FROM locales l
       CROSS JOIN LATERAL (SELECT CASE WHEN a.doc->>'sourceLocale'=l.lang THEN a.doc->'name'
         ELSE a.doc->'translations'->l.lang->'name' END AS label) n
       WHERE jsonb_typeof(n.label)='string' AND n.label#>>'{}' ~ '[^[:space:]]'
     ),'{}'::jsonb),
     'path',a.item->>'path',
     'components',coalesce((
       SELECT jsonb_agg(jsonb_build_object(
          'line',CASE WHEN c.idx<=jsonb_array_length(a.doc->'lines') THEN c.code END,
          'title',p.title,'titles',coalesce(p.titles,'{}'::jsonb)
       ) ORDER BY c.idx)
       FROM unnest(a.scopes) WITH ORDINALITY c(code,idx)
       LEFT JOIN published p ON c.idx>jsonb_array_length(a.doc->'lines') AND p.code=c.code
     ),'[]'::jsonb),
     'videos',(a.doc#>>'{rights,videos}')::boolean,'reviews',(a.doc#>>'{rights,reviews}')::boolean,
     'monthlyQuestions',(a.doc#>>'{rights,monthlyQuestions}')::integer,
     'balance',CASE WHEN NOT a.family THEN usage.personal END,
     'children',CASE WHEN a.family THEN coalesce(usage.children,'[]'::jsonb) END,
     'dates',coalesce((
       SELECT jsonb_agg(jsonb_build_object(
         'component',CASE WHEN (d->>'questions')::integer=0 THEN array_position(a.scopes,d->>'scope_key')-1 END,
         'cycle',(d->>'cycle')::integer,'starts_at',d->>'starts_at','ends_at',d->>'ends_at',
         'after_credit',(d->>'after_credit')::boolean,'free_delay',(d->>'free_delay')::boolean,
         'paused',(d->>'paused')::boolean,'permanent',(d->>'permanent')::boolean,
         'questions',(d->>'questions')::integer
       ) ORDER BY array_position(a.scopes,d->>'scope_key') NULLS LAST,(d->>'cycle')::integer)
       FROM jsonb_array_elements(a.item->'dates') d
     ),'[]'::jsonb),
     'renewal',CASE WHEN jsonb_typeof(a.item->'renewal')='object' THEN jsonb_build_object(
       'state',a.item#>>'{renewal,state}',
       'offer',CASE WHEN jsonb_typeof(a.item#>'{renewal,offer}')='object' THEN jsonb_build_object(
          'dueAt',a.item#>>'{renewal,offer,dueAt}',
          'amountMinor',(a.item#>>'{renewal,offer,amountMinor}')::bigint,
          'currency',a.item#>>'{renewal,offer,currency}'
       ) END
     ) END
   ) AS item
   FROM active a
   CROSS JOIN LATERAL (
     SELECT (jsonb_agg(b.value) FILTER (WHERE q.idx=0))->0 AS personal,
       jsonb_agg(jsonb_build_object('name',q.name,'balance',b.value) ORDER BY q.idx)
         FILTER (WHERE q.idx>0) AS children
     FROM (
       SELECT 0 AS idx,NULL::text AS name,a.item->'balance' AS raw WHERE NOT a.family
       UNION ALL
       SELECT c.idx,c.child->>'name',c.child->'balance'
       FROM jsonb_array_elements(a.item->'children') WITH ORDINALITY c(child,idx) WHERE a.family
     ) q
     CROSS JOIN LATERAL (
       SELECT CASE WHEN jsonb_typeof(q.raw)='object' THEN jsonb_build_object(
         'limit',(q.raw->>'limit')::integer,'used',(q.raw->>'used')::integer,
         'reserved',(q.raw->>'reserved')::integer,'remaining',(q.raw->>'remaining')::integer,
         'status',q.raw->>'status'
       ) END AS value
     ) b
   ) usage
 ), grouped AS (
   SELECT recipient,name,jsonb_agg(item ORDER BY pos) AS items FROM items GROUP BY recipient,name
 )
 SELECT jsonb_build_object('at',statement_timestamp(),'groups',coalesce(
   jsonb_agg(jsonb_build_object('name',g.name,'items',g.items) ORDER BY g.recipient<>$1,g.recipient),
   '[]'::jsonb))
 FROM grouped g;
$snapshot$;
REVOKE ALL ON FUNCTION billing.package_account_snapshot(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- This endpoint has no buyer, profile, test-mode or command input.
CREATE FUNCTION public.package_account_read() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $read$
DECLARE
 actor uuid:=auth.uid();
 claims jsonb:=auth.jwt();
BEGIN
 IF actor IS NULL OR claims->>'role' IS DISTINCT FROM 'authenticated'
    OR coalesce(claims->>'is_anonymous','false')<>'false'
 THEN RAISE EXCEPTION 'PACKAGE_ACCOUNT_REQUIRED' USING ERRCODE='42501'; END IF;
 PERFORM billing.commerce_assert_identity(actor);
 IF billing.commercial_account_allowed(actor) IS NOT TRUE
 THEN RAISE EXCEPTION 'PACKAGE_ACCOUNT_REQUIRED' USING ERRCODE='42501'; END IF;
 RETURN billing.package_account_snapshot(actor);
END $read$;
REVOKE ALL ON FUNCTION public.package_account_read() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.package_account_read() TO authenticated;
END;
$install_package_account_0102$;
