-- Private authoring only. Never loaded by the public pricing or access routines.
-- Do not connect reviewed versions to checkout until the order stores a rights
-- revision, the student catalogue reads it and publication intervals cannot overlap.
-- Fail before creating anything if the migration runs under a different owner.
DO $package_owner$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_namespace
    WHERE nspname = 'billing' AND pg_catalog.pg_get_userbyid(nspowner) = current_user
  ) THEN
    RAISE EXCEPTION 'PACKAGE_OWNER_REQUIRED';
  END IF;
  IF 4 <> (
    SELECT count(*) FROM pg_catalog.pg_proc
    WHERE oid IN (
      pg_catalog.to_regprocedure('public.has_role(uuid,public.app_role)'),
      pg_catalog.to_regprocedure('billing.commerce_assert_identity(uuid)'),
      pg_catalog.to_regprocedure('billing.campaign_target_line(text)'),
      pg_catalog.to_regprocedure('billing.free_access_targets()')
    ) AND pg_catalog.pg_get_userbyid(proowner) = current_user
  ) THEN
    RAISE EXCEPTION 'PACKAGE_OWNER_REQUIRED';
  END IF;
END $package_owner$;

CREATE TABLE billing.package_editor_events (
  package_id uuid NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  action text NOT NULL CHECK (action IN ('save','schedule','stop','cancel')),
  document jsonb NOT NULL,
  effective_at timestamptz,
  cancels integer,
  author_id uuid NOT NULL,
  request_id uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (package_id,revision),
  UNIQUE (author_id,request_id),
  FOREIGN KEY (package_id,cancels) REFERENCES billing.package_editor_events(package_id,revision),
  UNIQUE (package_id,cancels),
  CHECK ((action='cancel')=(cancels IS NOT NULL) AND (cancels IS NULL OR cancels<revision)),
  CHECK ((action IN ('save','cancel'))=(effective_at IS NULL))
);
ALTER TABLE billing.package_editor_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON billing.package_editor_events FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION billing.package_editor_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  RAISE EXCEPTION 'PACKAGE_HISTORY_IMMUTABLE';
END $$;
REVOKE ALL ON FUNCTION billing.package_editor_immutable() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER immutable_editor_events BEFORE UPDATE OR DELETE OR TRUNCATE
ON billing.package_editor_events FOR EACH STATEMENT EXECUTE FUNCTION billing.package_editor_immutable();

-- Check content again when scheduling. The list belongs to the platform, not the browser.
CREATE FUNCTION billing.package_editor_validate(d jsonb, ready boolean) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  q numeric;
  permanent boolean;
  content boolean;
BEGIN
  IF jsonb_typeof(d) IS DISTINCT FROM 'object'
    OR NOT (d ?& ARRAY['name','description','lines','courses','prices','rights'])
    OR d-ARRAY['name','description','lines','courses','prices','rights','sourceLocale','translations']<>'{}'::jsonb
    OR jsonb_typeof(d->'name') IS DISTINCT FROM 'string'
    OR jsonb_typeof(d->'description') IS DISTINCT FROM 'string'
    OR length(btrim(d->>'name')) NOT BETWEEN 1 AND 100
    OR length(btrim(d->>'description')) NOT BETWEEN 1 AND 800
    OR (d->>'name') !~ '[^[:space:]]' OR (d->>'description') !~ '[^[:space:]]'
    OR jsonb_typeof(d->'lines') IS DISTINCT FROM 'array'
    OR jsonb_typeof(d->'courses') IS DISTINCT FROM 'array'
    OR jsonb_typeof(d->'prices') IS DISTINCT FROM 'array'
    OR jsonb_typeof(d->'rights') IS DISTINCT FROM 'object'
  THEN RAISE EXCEPTION 'INVALID_PACKAGE'; END IF;
  IF (d ? 'sourceLocale' AND coalesce(d->>'sourceLocale','') NOT IN ('ar-EG','ar-MSA','ar-Gulf','en'))
     OR (d ? 'translations' AND (NOT (d ? 'sourceLocale') OR jsonb_typeof(d->'translations') IS DISTINCT FROM 'object'))
  THEN RAISE EXCEPTION 'INVALID_PACKAGE_TEXT'; END IF;
  IF EXISTS (
    SELECT FROM jsonb_each(d->'translations') t(lang,pair)
    WHERE lang NOT IN ('ar-EG','ar-MSA','ar-Gulf','en') OR lang=d->>'sourceLocale'
      OR CASE WHEN jsonb_typeof(pair)<>'object' THEN true ELSE
        pair-ARRAY['name','description']<>'{}'::jsonb
        OR jsonb_typeof(pair->'name') IS DISTINCT FROM 'string'
        OR jsonb_typeof(pair->'description') IS DISTINCT FROM 'string'
        OR length(pair->>'name')>100 OR length(pair->>'description')>800 END
  ) THEN RAISE EXCEPTION 'INVALID_PACKAGE_TEXT'; END IF;
  IF jsonb_array_length(d->'lines')>4 OR jsonb_array_length(d->'courses')>250
    OR EXISTS (SELECT FROM jsonb_array_elements_text(d->'lines') l
               WHERE l IS NULL OR l NOT IN ('ai','kids','technical','academic'))
    OR jsonb_array_length(d->'lines')<>(SELECT count(DISTINCT l) FROM jsonb_array_elements_text(d->'lines') l)
    OR jsonb_array_length(d->'courses')<>(SELECT count(DISTINCT x) FROM jsonb_array_elements_text(d->'courses') x)
    OR EXISTS (SELECT FROM jsonb_array_elements_text(d->'courses') c
        WHERE c IS NULL OR c !~ '^(curriculum:)?(ai|kids|technical|academic):[a-zA-Z0-9_.:-]+$'
        OR length(c)>128 OR (d->'lines') ? billing.campaign_target_line(c)
        OR NOT EXISTS (SELECT FROM jsonb_array_elements(billing.free_access_targets()) t
                       WHERE t->>'id'=c AND t->'published'='true'::jsonb))
  THEN RAISE EXCEPTION 'INVALID_COMPONENT'; END IF;
  IF (d->'rights')-ARRAY['videos','reviews','monthlyQuestions']<>'{}'::jsonb
    OR jsonb_typeof(d#>'{rights,videos}') IS DISTINCT FROM 'boolean'
    OR jsonb_typeof(d#>'{rights,reviews}') IS DISTINCT FROM 'boolean'
    OR jsonb_typeof(d#>'{rights,monthlyQuestions}') IS DISTINCT FROM 'number'
  THEN RAISE EXCEPTION 'INVALID_RIGHTS'; END IF;
  q:=(d#>>'{rights,monthlyQuestions}')::numeric;
  IF q NOT BETWEEN 0 AND 2147483647 OR trunc(q)<>q THEN RAISE EXCEPTION 'INVALID_RIGHTS'; END IF;

  IF jsonb_array_length(d->'prices')>4 OR EXISTS (
    SELECT FROM jsonb_array_elements(d->'prices') p
    WHERE jsonb_typeof(p) IS DISTINCT FROM 'object'
       OR p-ARRAY['currency','term','market','amountMinor']<>'{}'::jsonb
       OR NOT (p ?& ARRAY['currency','term','market','amountMinor'])
       OR (p->>'term' IN ('month','year','permanent')) IS NOT TRUE
       OR ((p->>'market',p->>'currency') IN (('EG','EGP'),('INTL','USD'))) IS NOT TRUE
       OR jsonb_typeof(p->'amountMinor') IS DISTINCT FROM 'number'
       OR (p->>'amountMinor')::numeric NOT BETWEEN 1 AND 1000000000
       OR trunc((p->>'amountMinor')::numeric)<>(p->>'amountMinor')::numeric
    ) OR EXISTS (SELECT FROM jsonb_array_elements(d->'prices') p
                  GROUP BY p->>'market',p->>'term' HAVING count(*)>1)
  THEN RAISE EXCEPTION 'INVALID_PRICE'; END IF;
  IF NOT ready THEN RETURN; END IF;
  content:=jsonb_array_length(d->'lines')+jsonb_array_length(d->'courses')>0;
  permanent:=EXISTS(SELECT FROM jsonb_array_elements(d->'prices') p WHERE p->>'term'='permanent');
  IF d->'prices'='[]'::jsonb OR
     (NOT content AND (q=0 OR (d#>>'{rights,videos}')::boolean OR (d#>>'{rights,reviews}')::boolean
       OR EXISTS(SELECT FROM jsonb_array_elements(d->'prices') p WHERE p->>'term'<>'month')))
     OR (permanent AND (d->'lines'<>'[]'::jsonb OR d->'courses'='[]'::jsonb OR q<>0
       OR EXISTS(SELECT FROM jsonb_array_elements(d->'prices') p WHERE p->>'term'<>'permanent')))
  THEN RAISE EXCEPTION 'INCOMPLETE_PACKAGE'; END IF;
END $$;
REVOKE ALL ON FUNCTION billing.package_editor_validate(jsonb,boolean) FROM PUBLIC,anon,authenticated,service_role;

-- One edition is assigned to one recipient. A cart can contain several editions.
CREATE FUNCTION billing.package_audience(doc jsonb) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SECURITY INVOKER SET search_path='' AS $audience$
 WITH areas AS (
   SELECT jsonb_array_elements_text(doc->'lines') AS area
   UNION ALL SELECT billing.campaign_target_line(c) FROM jsonb_array_elements_text(doc->'courses') c
 )
 SELECT CASE WHEN bool_or(area='kids') AND bool_or(area<>'kids') THEN 'mixed'
             WHEN bool_or(area='kids') THEN 'child'
             WHEN bool_or(area<>'kids') THEN 'self'
             ELSE 'either' END
 FROM areas;
$audience$;
REVOKE ALL ON FUNCTION billing.package_audience(jsonb) FROM PUBLIC,anon,authenticated,service_role;

-- One timeline for admin, catalogue and selection. Raw events remain immutable.
CREATE VIEW billing.package_editor_timeline WITH (security_invoker=true) AS
  SELECT e.* FROM billing.package_editor_events e
   WHERE e.effective_at IS NOT NULL AND NOT EXISTS (
     SELECT 1 FROM billing.package_editor_events x
      WHERE x.package_id=e.package_id AND x.cancels=e.revision);
REVOKE ALL ON billing.package_editor_timeline FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.package_editor_command(cmd jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $$
DECLARE
  actor uuid:=auth.uid();
  op text:=cmd->>'action';
  pid uuid;
  rid uuid;
  expected integer;
  effective timestamptz;
  target integer;
  observed timestamptz;
  saved billing.package_editor_events%ROWTYPE;
  doc jsonb;
  latest billing.package_editor_events%ROWTYPE;
  prior billing.package_editor_events%ROWTYPE;
  previous billing.package_editor_events%ROWTYPE;
BEGIN
  PERFORM billing.commerce_assert_identity(actor);
  IF public.has_role(actor,'admin'::public.app_role) IS NOT TRUE OR
     (auth.jwt()->>'aal') IS DISTINCT FROM 'aal2' THEN
     RAISE EXCEPTION 'ADMIN_REQUIRED' USING ERRCODE='42501';
  END IF;
  IF jsonb_typeof(cmd) IS DISTINCT FROM 'object' OR octet_length(cmd::text)>65536
     OR op IS NULL OR op NOT IN ('list','save','schedule','stop','cancel')
  THEN RAISE EXCEPTION 'INVALID_COMMAND'; END IF;
  IF op='list' THEN
    IF cmd-'action'<>'{}'::jsonb THEN RAISE EXCEPTION 'INVALID_COMMAND'; END IF;
    RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('packageId',package_id,'revision',revision,
      'action',action,'draft',document,'effectiveAt',effective_at,'cancels',cancels) ORDER BY revision DESC,recorded_at DESC)
      FROM (
        (SELECT DISTINCT ON (package_id) * FROM billing.package_editor_events
          WHERE action='save' ORDER BY package_id,revision DESC)
        UNION ALL
        (SELECT DISTINCT ON (package_id) * FROM billing.package_editor_timeline
          WHERE effective_at<=statement_timestamp() ORDER BY package_id,revision DESC)
        UNION ALL
        SELECT * FROM billing.package_editor_timeline WHERE effective_at>statement_timestamp()
        UNION ALL
        SELECT * FROM (SELECT DISTINCT ON (package_id) * FROM billing.package_editor_events
          ORDER BY package_id,revision DESC) last_event WHERE action='cancel'
      ) heads),'[]'::jsonb);
  END IF;
  IF NOT (cmd ?& ARRAY['packageId','requestId','expected'])
    OR cmd-ARRAY['action','packageId','requestId','expected',CASE WHEN op='save' THEN 'draft' WHEN op='cancel' THEN 'targetRevision' ELSE 'effectiveAt' END]<>'{}'::jsonb
    OR jsonb_typeof(cmd->'expected') IS DISTINCT FROM 'number'
    OR (cmd->>'expected') !~ '^[0-9]+$'
  THEN RAISE EXCEPTION 'INVALID_COMMAND'; END IF;
  pid:=(cmd->>'packageId')::uuid;
  rid:=(cmd->>'requestId')::uuid;
  expected:=(cmd->>'expected')::integer;
  IF pid IS NULL OR rid IS NULL OR expected>2147483646 THEN RAISE EXCEPTION 'INVALID_COMMAND'; END IF;
  IF op='save' THEN doc:=cmd->'draft';
  ELSIF op='cancel' THEN
    IF jsonb_typeof(cmd->'targetRevision') IS DISTINCT FROM 'number'
       OR (cmd->>'targetRevision') !~ '^[1-9][0-9]*$'
    THEN RAISE EXCEPTION 'INVALID_COMMAND'; END IF;
    target:=(cmd->>'targetRevision')::integer;
  ELSE
    IF coalesce(cmd->>'effectiveAt','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$'
    THEN RAISE EXCEPTION 'INVALID_TIME'; END IF;
    effective:=(cmd->>'effectiveAt')::timestamptz;
  END IF;
  -- Serialize first saves too, before a row exists. A stale editor cannot overwrite a later edit.
  PERFORM pg_advisory_xact_lock(211,hashtext(pid::text));
  observed:=clock_timestamp();
  SELECT * INTO prior FROM billing.package_editor_events WHERE author_id=actor AND request_id=rid;
  IF FOUND THEN
    IF prior.package_id<>pid OR prior.action<>op OR prior.revision<>expected+1
       OR prior.cancels IS DISTINCT FROM target OR prior.effective_at IS DISTINCT FROM effective OR (op='save' AND prior.document IS DISTINCT FROM doc)
    THEN RAISE EXCEPTION 'REQUEST_CHANGED'; END IF;
    RETURN jsonb_build_object('revision',prior.revision);
  END IF;
  SELECT * INTO latest FROM billing.package_editor_events WHERE package_id=pid ORDER BY revision DESC LIMIT 1;
  IF coalesce(latest.revision,0)<>expected THEN RAISE EXCEPTION 'STALE_PACKAGE'; END IF;
  IF op='save' THEN
    PERFORM billing.package_editor_validate(doc,false);
  ELSE
    SELECT * INTO previous FROM billing.package_editor_timeline
      WHERE package_id=pid ORDER BY revision DESC LIMIT 1;
    IF op='cancel' THEN
      IF target IS DISTINCT FROM previous.revision OR previous.effective_at<=observed
      THEN RAISE EXCEPTION 'NOT_PENDING'; END IF;
      doc:=previous.document;
    ELSIF effective<=observed OR effective<=previous.effective_at THEN
      RAISE EXCEPTION 'INVALID_TIME';
    ELSIF op='schedule' THEN
      SELECT * INTO saved FROM billing.package_editor_events
        WHERE package_id=pid AND action='save' ORDER BY revision DESC LIMIT 1;
      IF saved.revision IS NULL OR saved.revision<=coalesce(previous.revision,0)
      THEN RAISE EXCEPTION 'SAVE_FIRST'; END IF;
      doc:=saved.document;
      PERFORM billing.package_editor_validate(doc,true);
      IF billing.package_audience(doc)='mixed' THEN
        RAISE EXCEPTION 'MIXED_PACKAGE_AUDIENCE';
      END IF;
      -- This is a new publication. Existing receipts never pass through this gate.
      IF NOT (doc ? 'sourceLocale') OR EXISTS (
        SELECT FROM unnest(ARRAY['ar-EG','ar-MSA','ar-Gulf','en']) AS copy(lang)
        WHERE lang<>doc->>'sourceLocale' AND (
          coalesce(doc->'translations'->lang->>'name','') !~ '[^[:space:]]'
          OR coalesce(doc->'translations'->lang->>'description','') !~ '[^[:space:]]')
      ) THEN RAISE EXCEPTION 'INCOMPLETE_PACKAGE_TEXT'; END IF;
    ELSE
      IF previous.action IS DISTINCT FROM 'schedule'
      THEN RAISE EXCEPTION 'NOT_SCHEDULED'; END IF;
      doc:=previous.document;
    END IF;
  END IF;
  INSERT INTO billing.package_editor_events(package_id,revision,action,document,effective_at,author_id,request_id,cancels)
    VALUES(pid,expected+1,op,doc,effective,actor,rid,target);
  RETURN jsonb_build_object('revision',expected+1);
END $$;
REVOKE ALL ON FUNCTION public.package_editor_command(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.package_editor_command(jsonb) TO authenticated;

-- END PACKAGE ADMINISTRATION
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
