-- Keep every activation for history. Only change the permanent ownership check.
DO $change_ownership$
DECLARE
  fn constant regprocedure := 'billing.package_owned(uuid,uuid,text)'::regprocedure;
  prior constant text := $before$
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
END $before$;
  revised constant text := $after$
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
      AND NOT EXISTS (SELECT FROM billing.package_returned_lines z WHERE z.source_line=t.source_line)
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
END $after$;
  original text;
  permissions aclitem[];
BEGIN
  PERFORM pg_catalog.set_config('lock_timeout','2s',true);
  PERFORM 'billing.package_returned_lines'::regclass;
  SELECT pg_get_functiondef(p.oid),p.proacl INTO STRICT original,permissions
    FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_language l ON l.oid=p.prolang
    WHERE p.oid=fn AND p.proowner=current_user::regrole AND NOT p.prosecdef
      AND p.proconfig=ARRAY['search_path=""']::text[] AND p.provolatile='v'
      AND l.lanname='plpgsql' AND p.prosrc=prior;
  IF strpos(original,prior)=0 THEN RAISE EXCEPTION 'PACKAGE_OWNERSHIP_BASELINE'; END IF;
  EXECUTE replace(original,prior,revised);
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_proc p WHERE p.oid=fn AND p.prosrc=revised
     AND p.proowner=current_user::regrole AND NOT p.prosecdef AND p.proacl IS NOT DISTINCT FROM permissions
     AND pg_get_functiondef(p.oid)=replace(original,prior,revised))
  THEN RAISE EXCEPTION 'PACKAGE_OWNERSHIP_MISMATCH'; END IF;
END $change_ownership$;
