DO $patch$
DECLARE f regprocedure:='curriculum_private.previous_learning_command(text,jsonb)'::regprocedure;
 src text:=pg_get_functiondef(f);
 anchor text:=$old$ ELSIF p_action='save_position' THEN
  IF NOT learning_private.can_write(r,p_data->>'lesson',p_data->>'locale') THEN RAISE EXCEPTION 'LEARNING_ACCESS_REQUIRED'; END IF;$old$;
 patch text:=$new$ ELSIF p_action='save_position' THEN
  IF r.area='ai' AND r.course='ai' AND NOT EXISTS (
    SELECT 1 FROM curriculum_private.courses WHERE area=r.area AND id=r.course
  ) THEN
   IF NOT EXISTS (
    SELECT 1 FROM billing.commerce_lesson_catalog c
    WHERE c.lesson_id=p_data->>'lesson' AND p_data->>'locale' IN ('ar-EG','ar-MSA','ar-Gulf','en')
      AND r.account_id=u AND r.subject_id=u AND r.profile_id IS NULL AND u=auth.uid()
      AND billing.commercial_account_allowed(u)
      AND (billing.assistant_free_lesson(c.lesson_id)
        OR billing.free_access_ai_lesson(u,c.lesson_id)
        OR billing.commercial_admin(u)
        OR public.get_my_billing_access_tier()='pro_plus'
        OR (c.path_id<>'builder' AND public.get_my_billing_access_tier()='pro')
        OR billing.commercial_course_owned(u,'ai','ai')
        OR billing.paid_line_end(u,'ai',NULL) IS NOT NULL)
   ) THEN RAISE EXCEPTION 'LEARNING_ACCESS_REQUIRED'; END IF;
  ELSIF NOT learning_private.can_write(r,p_data->>'lesson',p_data->>'locale') THEN RAISE EXCEPTION 'LEARNING_ACCESS_REQUIRED'; END IF;$new$;
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=f) <> '64d2db06d247c7945700602fd072ede1'
    OR cardinality(string_to_array(src,anchor)) <> 2 THEN
  RAISE EXCEPTION 'Unexpected learning function. Review before applying.';
 END IF;
 EXECUTE replace(src,anchor,patch);
END $patch$;