-- New clients request readOnly lesson/record reads and send activity separately.
-- Preserve the historical read side effects for previously loaded clients.
-- Patch only checked anchors; preserve all previously installed authorization,
-- versioned-position, assessment and erasure fixes.
DO $patch$
DECLARE src text; old text; replacement text;
BEGIN
 src:=pg_get_functiondef('curriculum_private.previous_learning_command(text,jsonb)'::regprocedure);
 old:=$old$ IF p_action='records' THEN
  -- Observe existing access provenance, never create access from a learning row.
  -- Missing historical enrollment evidence is left unknown.
  INSERT INTO learning_private.enrollments(record_id,source_key,starts_at,ends_at)
   SELECT DISTINCT record_id,source_key,anchor,valid_until FROM learning_private.report_sources(u)
   ON CONFLICT(record_id,source_key,starts_at) DO UPDATE SET ends_at=excluded.ends_at,last_observed_at=now();$old$;
 replacement:=$new$ IF p_action='observe_enrollments' OR (p_action='records' AND NOT (p_data @> '{"readOnly":true}'::jsonb)) THEN
  IF p_action='observe_enrollments' AND p_data->>'expectedAccountId' IS DISTINCT FROM u::text THEN RAISE EXCEPTION 'LEARNING_ACCOUNT_CHANGED'; END IF;
  INSERT INTO learning_private.enrollments(record_id,source_key,starts_at,ends_at)
   SELECT DISTINCT record_id,source_key,anchor,valid_until FROM learning_private.report_sources(u)
   ON CONFLICT(record_id,source_key,starts_at) DO UPDATE SET ends_at=excluded.ends_at,last_observed_at=now();
  IF p_action='observe_enrollments' THEN RETURN '{}'::jsonb; END IF;
 END IF;
 IF p_action='records' THEN$new$;
 IF cardinality(string_to_array(src,old))<>2 THEN RAISE EXCEPTION 'LEARNING_READ_ANCHOR_CHANGED'; END IF;
 EXECUTE replace(src,old,replacement);

 src:=pg_get_functiondef('public.curriculum_command(text,jsonb)'::regprocedure);
 old:=$old$('lesson','start','submit','complete','save_draft')$old$;
 IF cardinality(string_to_array(src,old))<>2 THEN RAISE EXCEPTION 'CURRICULUM_ACTION_ANCHOR_CHANGED'; END IF;
 src:=replace(src,old,$new$('lesson','visit','start','submit','complete','save_draft')$new$);
 old:=$old$'attemptId','revision','submission')$old$;
 IF cardinality(string_to_array(src,old))<>2 THEN RAISE EXCEPTION 'CURRICULUM_INPUT_ANCHOR_CHANGED'; END IF;
 src:=replace(src,old,$new$'attemptId','revision','submission','expectedAccountId','readOnly')$new$);
 old:=$old$p_action IN ('lesson','start')$old$;
 IF cardinality(string_to_array(src,old))<>2 THEN RAISE EXCEPTION 'CURRICULUM_VERSION_ANCHOR_CHANGED'; END IF;
 src:=replace(src,old,$new$p_action IN ('lesson','visit','start')$new$);
 old:=$old$ rid:=learning_private.record(u,a,course_id,child);
 IF p_action='lesson' THEN
  IF NOT EXISTS(SELECT 1 FROM learning_private.events visit WHERE visit.record_id=rid AND visit.lesson=lesson_id AND visit.locale=lang AND visit.content_version=ver AND visit.origin='curriculum_command' AND visit.kind='visited') THEN
   INSERT INTO learning_private.events(record_id,lesson,locale,kind,origin,content_version,evidence) VALUES(rid,lesson_id,lang,'visited','curriculum_command',ver,'{"status":"opened"}');
  END IF;$old$;
 replacement:=$new$ IF p_action='lesson' AND p_data @> '{"readOnly":true}'::jsonb THEN
  SELECT id INTO rid FROM learning_private.courses
   WHERE account_id=u AND subject_id=coalesce(child,u) AND profile_id IS NOT DISTINCT FROM child AND area=a AND course=course_id;
 ELSE
  IF p_action='visit' AND p_data->>'expectedAccountId' IS DISTINCT FROM u::text THEN RAISE EXCEPTION 'LEARNING_ACCOUNT_CHANGED'; END IF;
  IF p_action='visit' AND p_data->>'version' IS DISTINCT FROM ver THEN RAISE EXCEPTION 'CURRICULUM_CONTENT_CHANGED'; END IF;
  rid:=learning_private.record(u,a,course_id,child);
 END IF;
 IF p_action='visit' OR (p_action='lesson' AND NOT (p_data @> '{"readOnly":true}'::jsonb)) THEN
  -- require_owner holds the account lifecycle lock, serializing duplicate visits.
  IF NOT EXISTS(SELECT 1 FROM learning_private.events visit WHERE visit.record_id=rid AND visit.lesson=lesson_id AND visit.locale=lang AND visit.content_version=ver AND visit.origin='curriculum_command' AND visit.kind='visited') THEN
   INSERT INTO learning_private.events(record_id,lesson,locale,kind,origin,content_version,evidence) VALUES(rid,lesson_id,lang,'visited','curriculum_command',ver,'{"status":"opened"}');
  END IF;
  IF p_action='visit' THEN RETURN jsonb_build_object('recordId',rid,'version',ver); END IF;
 END IF;
 IF p_action='lesson' THEN$new$;
 IF cardinality(string_to_array(src,old))<>2 THEN RAISE EXCEPTION 'CURRICULUM_READ_ANCHOR_CHANGED'; END IF;
 EXECUTE replace(src,old,replacement);
END $patch$;
