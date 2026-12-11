SET LOCAL lock_timeout = '5s';
CREATE OR REPLACE FUNCTION public.complete_native_lesson(p_user uuid,p_lesson text,p_mission text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 activity_day date := (now() AT TIME ZONE 'UTC')::date;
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
  -- Count only a newly acknowledged completion, in the same transaction.
  INSERT INTO public.user_streaks AS streak(user_id, current_streak, longest_streak, last_activity_date)
  VALUES (p_user, 1, 1, activity_day)
  ON CONFLICT (user_id) DO UPDATE SET
    current_streak = CASE WHEN streak.last_activity_date = activity_day - 1 THEN streak.current_streak + 1 ELSE 1 END,
    longest_streak = GREATEST(streak.longest_streak, CASE WHEN streak.last_activity_date = activity_day - 1 THEN streak.current_streak + 1 ELSE 1 END),
    last_activity_date = activity_day,
    updated_at = now()
  WHERE streak.last_activity_date IS NULL OR streak.last_activity_date < activity_day;
 END IF;
 RETURN jsonb_build_object('userId',p_user,'lessonId',p_lesson,'status','completed');
END $$;
--> statement-breakpoint
-- Older clients call this after a confirmed completion. Return the same JSON shape.
CREATE OR REPLACE FUNCTION public.record_user_activity() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = '' AS $read$
DECLARE
 actor uuid := auth.uid();
 result jsonb;
BEGIN
 IF actor IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
 SELECT jsonb_build_object('current_streak',current_streak,'longest_streak',longest_streak,'last_activity_date',last_activity_date)
 INTO result FROM public.user_streaks WHERE user_id=actor;
 RETURN COALESCE(result,jsonb_build_object('current_streak',0,'longest_streak',0,'last_activity_date',NULL));
END $read$;