SET LOCAL lock_timeout = '5s';
DO $enforce$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.lesson_progress'::regclass AND tgname='native_completion_guard' AND tgfoid='learning_private.guard_native_completion()'::regprocedure AND NOT tgisinternal) THEN
  RAISE EXCEPTION 'native_completion_guard missing or bound to an unexpected function';
 END IF;
END $enforce$;
ALTER TABLE public.lesson_progress ENABLE TRIGGER native_completion_guard;
DO $verify$ BEGIN
 IF (SELECT tgenabled FROM pg_trigger WHERE tgrelid='public.lesson_progress'::regclass AND tgname='native_completion_guard' AND tgfoid='learning_private.guard_native_completion()'::regprocedure) IS DISTINCT FROM 'O'::"char" THEN
  RAISE EXCEPTION 'native_completion_guard is not enabled';
 END IF;
END $verify$;