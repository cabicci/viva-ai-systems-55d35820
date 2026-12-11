DO $verify$
DECLARE t text:='public.lesson_quiz_attempts'; r text; p text;
BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
  FOREACH p IN ARRAY ARRAY['INSERT','UPDATE','DELETE','TRUNCATE'] LOOP
   IF has_table_privilege(r,t,p) THEN RAISE EXCEPTION 'Unexpected % % grant',r,p; END IF;
  END LOOP;
  IF has_any_column_privilege(r,t,'INSERT') OR has_any_column_privilege(r,t,'UPDATE') THEN RAISE EXCEPTION 'Unexpected % column write grant',r; END IF;
 END LOOP;
 IF NOT has_table_privilege('authenticated',t,'SELECT') OR has_table_privilege('anon',t,'SELECT') THEN RAISE EXCEPTION 'Unexpected read grants'; END IF;
 FOREACH p IN ARRAY ARRAY['SELECT','INSERT','UPDATE','DELETE'] LOOP
  IF NOT has_table_privilege('service_role',t,p) THEN RAISE EXCEPTION 'service_role lacks %',p; END IF;
 END LOOP;
 IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='lesson_quiz_attempts' AND policyname IN ('lqa_insert_own','lqa_update_own','lqa_delete_own')) THEN RAISE EXCEPTION 'Removed writer policy present'; END IF;
 IF (SELECT count(*) FROM pg_policies WHERE schemaname='public' AND tablename='lesson_quiz_attempts' AND policyname IN ('lqa_select_own','lc09_active_account'))<>2 THEN RAISE EXCEPTION 'Retained policy missing'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.lesson_quiz_attempts'::regclass AND tgname='trg_quiz_attempt_review' AND tgenabled<>'D') THEN RAISE EXCEPTION 'Review trigger missing or disabled'; END IF;
END $verify$;