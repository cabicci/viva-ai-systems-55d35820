-- Completion is accepted only through the content-aware server operation.
-- Non-completion writes and existing historical completed rows are unchanged.
CREATE FUNCTION learning_private.guard_native_completion() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF NEW.status::text='completed' AND current_user NOT IN ('postgres','service_role') THEN
  RAISE EXCEPTION 'LESSON_COMPLETION_SERVER_REQUIRED' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION learning_private.guard_native_completion() FROM PUBLIC,anon,authenticated;
--> statement-breakpoint
-- Install without enforcing. Older tabs still complete lessons through an upsert.
-- Enabling this trigger is a separate release step after retiring those clients.
DO $install$ BEGIN
 CREATE TRIGGER native_completion_guard BEFORE INSERT OR UPDATE ON public.lesson_progress
 FOR EACH ROW EXECUTE FUNCTION learning_private.guard_native_completion();
 ALTER TABLE public.lesson_progress DISABLE TRIGGER native_completion_guard;
END $install$;
--> statement-breakpoint
-- Only the trusted server selects p_mission after loading the shipped lesson in
-- the requested locale and verifying account/content access. It passes NULL for
-- an ungated lesson or a verified admin, never a client-supplied verdict.
CREATE FUNCTION public.complete_native_lesson(p_user uuid,p_lesson text,p_mission text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM billing.commercial_require_service();
 PERFORM billing.commercial_lock(p_user);
 IF p_user IS NULL OR NOT billing.commercial_account_allowed(p_user) THEN
  RAISE EXCEPTION 'LEARNING_ACCOUNT_REQUIRED' USING ERRCODE='42501';
 END IF;
 IF p_lesson IS NULL OR length(p_lesson) NOT BETWEEN 1 AND 200
  OR NOT EXISTS(SELECT 1 FROM billing.commerce_lesson_catalog WHERE lesson_id=p_lesson) THEN
  RAISE EXCEPTION 'LESSON_CONTENT_UNAVAILABLE';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.lesson_progress WHERE user_id=p_user AND lesson_id=p_lesson AND status::text='completed') THEN
  IF p_mission IS NOT NULL AND NOT EXISTS(
   SELECT 1 FROM public.mission_submissions WHERE user_id=p_user AND lesson_id=p_lesson AND mission_id=p_mission
    AND ((status='passed' AND NOT (submission_metadata @> '{"skipped":true}'::jsonb))
      OR submission_metadata @> '{"skipped":true}'::jsonb)
  ) THEN RAISE EXCEPTION 'LESSON_MISSION_REQUIRED' USING ERRCODE='42501'; END IF;
  INSERT INTO public.lesson_progress(user_id,lesson_id,status) VALUES(p_user,p_lesson,'completed')
   ON CONFLICT(user_id,lesson_id) DO UPDATE SET status=excluded.status;
 END IF;
 RETURN jsonb_build_object('userId',p_user,'lessonId',p_lesson,'status','completed');
END $$;
--> statement-breakpoint
ALTER FUNCTION public.complete_native_lesson(uuid,text,text) OWNER TO postgres;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.complete_native_lesson(uuid,text,text) FROM PUBLIC,anon,authenticated;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.complete_native_lesson(uuid,text,text) TO service_role;
