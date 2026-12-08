REVOKE EXECUTE ON FUNCTION public.apply_review_outcome(uuid, text, boolean) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.process_quiz_attempt_for_review() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_review_outcome(uuid, text, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.process_quiz_attempt_for_review() TO service_role;
REVOKE ALL ON TABLE public.lesson_review_schedule FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.lesson_review_schedule TO authenticated;