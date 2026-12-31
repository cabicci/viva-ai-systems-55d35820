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
