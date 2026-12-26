-- A paid AI card period opens the lesson page through billing.paid_line_end.
-- Let the same person ask about the same published lessons. Learning-record
-- writers keep calling billing.assistant_content_allowed and do not change.
CREATE FUNCTION billing.assistant_card_line_active(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT billing.paid_line_end(p_user,'ai',NULL) IS NOT NULL AND (
  NOT EXISTS(SELECT 1 FROM billing.user_entitlement_snapshots WHERE user_id=p_user)
  -- An existing record must say, in every field, that it was an ordinary paid
  -- period. Allowed records carry an explicit JSON null reason, so a missing
  -- key, denial, invalidation, blank or unknown state stays closed.
  OR coalesce((SELECT s.invalidation_reason IS NULL AND s.denial_reason_code IS NULL
    AND s.access_state IN ('paid_active','canceled_at_period_end')
    AND s.entitlement_json->'paid_content_entitled'='true'::jsonb
    AND s.entitlement_json->'denial_reason_code'='null'::jsonb
   FROM billing.user_entitlement_snapshots s WHERE s.user_id=p_user
   ORDER BY s.snapshot_version DESC LIMIT 1),false))
$$;
--> statement-breakpoint
CREATE FUNCTION billing.assistant_question_allowed(p_user uuid,p_area text,p_course text,p_lesson text,p_locale text,p_child uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF billing.assistant_content_allowed(p_user,p_area,p_course,p_lesson,p_locale,p_child) THEN RETURN true; END IF;
 RETURN coalesce(p_area='ai' AND p_course='ai' AND p_child IS NULL
  AND p_locale IN ('ar-EG','ar-MSA','ar-Gulf','en')
  AND EXISTS(SELECT 1 FROM billing.commerce_lesson_catalog WHERE lesson_id=p_lesson)
  AND billing.assistant_card_line_active(p_user),false);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION billing.assistant_card_line_active(uuid),billing.assistant_question_allowed(uuid,text,text,text,text,uuid)
 FROM PUBLIC,anon,authenticated,service_role;
--> statement-breakpoint
DO $patch$
DECLARE r record; d text; owner_name text; applied jsonb:='{}'; helper text;
BEGIN
 FOR r IN SELECT * FROM (VALUES
  ('public.reserve_assistant_question(uuid,text,text,text,text,uuid,uuid,text)',1,
   'billing.assistant_content_allowed(','billing.assistant_question_allowed('),
  ('public.settle_assistant_question(uuid,uuid,text,text,jsonb)',2,
   'billing.assistant_content_allowed(','billing.assistant_question_allowed('),
  ('public.assistant_question_delivery(uuid,uuid,text)',1,
   'billing.assistant_content_allowed(','billing.assistant_question_allowed('),
  ('public.assistant_card_content_access(uuid,text)',1,
   'billing.free_access_ai_lesson(p_user_id,lesson_id)',
   'billing.free_access_ai_lesson(p_user_id,lesson_id) OR (SELECT billing.assistant_card_line_active(p_user_id))')
 ) AS x(signature,places,anchor,replacement) LOOP
  d:=pg_get_functiondef(r.signature::regprocedure);
  IF length(d)-length(replace(d,r.anchor,''))<>r.places*length(r.anchor) OR strpos(d,r.replacement)>0 THEN
   RAISE EXCEPTION 'ASSISTANT_QUESTION_READER_CHANGED: %',r.signature;
  END IF;
  EXECUTE replace(d,r.anchor,r.replacement);
  applied:=applied||jsonb_build_object(r.signature,jsonb_build_object('before',md5(d),
   'after',md5(pg_get_functiondef(r.signature::regprocedure))));
  -- As in 0043, an installed definer may belong to a role other than ours.
  SELECT pg_get_userbyid(proowner) INTO owner_name FROM pg_proc WHERE oid=r.signature::regprocedure;
  IF owner_name IN ('anon','authenticated','service_role') THEN RAISE EXCEPTION 'ASSISTANT_QUESTION_OWNER: %',r.signature; END IF;
  EXECUTE format('GRANT EXECUTE ON FUNCTION billing.assistant_card_line_active(uuid),billing.assistant_question_allowed(uuid,text,text,text,text,uuid) TO %I',owner_name);
 END LOOP;
 FOREACH helper IN ARRAY ARRAY['billing.assistant_card_line_active(uuid)',
  'billing.assistant_question_allowed(uuid,text,text,text,text,uuid)'] LOOP
  applied:=applied||jsonb_build_object(helper,jsonb_build_object('after',md5(pg_get_functiondef(helper::regprocedure))));
 END LOOP;
 -- The reversal compares these exact definitions before changing anything.
 EXECUTE format('COMMENT ON FUNCTION billing.assistant_question_allowed(uuid,text,text,text,text,uuid) IS %L',applied::text);
END $patch$;
