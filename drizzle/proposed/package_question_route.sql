-- Admitted lessons only. Rehearse after package_curriculum and package_questions.
-- The original RPCs keep handling campaigns, administrators and other funding.
-- NULL means a new request. False includes existing requests without an allowance.
CREATE FUNCTION billing.package_request_route(who uuid, req uuid)
RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path='' AS $route$
 SELECT coalesce(p.source_key LIKE 'package:%:questions:%',false)
 FROM billing.assistant_requests r LEFT JOIN billing.assistant_allowance_periods p
   ON p.id=r.allowance_id AND p.user_id=r.user_id
 WHERE r.user_id=who AND r.request_id=req;
$route$;
REVOKE ALL ON FUNCTION billing.package_request_route(uuid,uuid)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.package_assistant_question_balance(
 p_user_id uuid,p_area text,p_course text,p_lesson text,p_locale text,p_child_id uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $balance$
DECLARE
 snapshot jsonb;
 available bigint;
BEGIN
 PERFORM billing.commercial_require_service();
 snapshot:=public.assistant_question_balance(p_user_id,p_area,p_course,p_child_id);
 IF (snapshot->>'unlimited')::boolean IS TRUE OR NOT EXISTS(
    SELECT FROM billing.package_selections s JOIN billing.package_activations a ON a.selection_id=s.id
    WHERE s.buyer=p_user_id)
 THEN RETURN snapshot; END IF;
 SELECT sum(x.remaining) INTO available
 FROM billing.package_question_sources(p_user_id,coalesce(p_child_id,p_user_id),p_area,p_course,p_lesson,p_locale) x
 WHERE x.origin='package';
 IF available IS NULL THEN RETURN snapshot; END IF;
 RETURN snapshot || jsonb_build_object('access_allowed',true,'monthly_remaining',available,'package_source',true);
END $balance$;

-- Never replay the submitted payload. Only the checked stored answer may be delivered.
CREATE FUNCTION billing.package_saved_reply(who uuid,req uuid,digest text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $reply$
DECLARE
 r billing.assistant_requests%ROWTYPE;
 result jsonb;
BEGIN
 PERFORM billing.commercial_require_service();
 SELECT * INTO r FROM billing.assistant_requests WHERE user_id=who AND request_id=req
   AND fingerprint=billing.package_question_fingerprint(digest) AND state='settled';
 IF NOT FOUND OR r.response IS NULL OR r.settled_at<=clock_timestamp()-interval '24 hours'
 THEN RAISE EXCEPTION 'ASSISTANT_REQUEST_EXPIRED'; END IF;
 IF r.outcome='answered' THEN
   result:=billing.package_question_delivery(who,req,digest);
 ELSE
   IF r.child_id IS NOT NULL THEN PERFORM billing.kids_ai_question_context(who,r.child_id,req); END IF;
   result:=jsonb_build_object('status',CASE WHEN r.outcome='system_failure' THEN 503 ELSE 422 END,
     'body',jsonb_build_object('error',CASE r.outcome WHEN 'insufficient' THEN 'CARD_GROUNDING_REQUIRED'
       WHEN 'out_of_scope' THEN 'CARD_OUT_OF_SCOPE' ELSE 'ASSISTANT_UNAVAILABLE' END));
 END IF;
 RETURN jsonb_build_object('status','settled','response',result,'charged_units',r.charged_units,
   'balance',public.package_assistant_question_balance(who,r.area,r.course,r.lesson,r.locale,r.child_id));
END $reply$;
REVOKE ALL ON FUNCTION billing.package_saved_reply(uuid,uuid,text)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.package_reserve_assistant_question(
 p_user_id uuid,p_area text,p_course text,p_lesson text,p_locale text,p_child_id uuid,p_request_id uuid,p_fingerprint text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $reserve$
DECLARE
 routed boolean;
 result jsonb;
 recipient uuid:=coalesce(p_child_id,p_user_id);
BEGIN
 PERFORM billing.commercial_require_service();
 PERFORM billing.commercial_lock(p_user_id);
 IF p_area IS NULL OR (p_area='kids') IS DISTINCT FROM (p_child_id IS NOT NULL) OR p_lesson IS NULL
   OR p_area NOT IN ('ai','academic','technical','kids') OR p_course IS NULL
 THEN RAISE EXCEPTION 'ASSISTANT_INVALID_REQUEST'; END IF;
 routed:=billing.package_request_route(p_user_id,p_request_id);
 IF routed IS NULL AND NOT billing.commercial_admin(p_user_id) AND EXISTS(
    SELECT FROM billing.package_selections s JOIN billing.package_activations a ON a.selection_id=s.id
    WHERE s.buyer=p_user_id
 ) THEN
   routed:=EXISTS(
     SELECT FROM billing.package_question_sources(p_user_id,recipient,p_area,p_course,p_lesson,p_locale)
     WHERE origin='package');
 END IF;
 IF routed IS NOT TRUE THEN
   RETURN public.reserve_assistant_question(p_user_id,p_area,p_course,p_lesson,p_locale,p_child_id,p_request_id,p_fingerprint);
 END IF;
 result:=billing.package_reserve_question(p_user_id,recipient,p_area,p_course,p_lesson,p_locale,p_request_id,p_fingerprint);
 IF result->>'status'='replay' THEN
   RETURN billing.package_saved_reply(p_user_id,p_request_id,p_fingerprint)
     || jsonb_build_object('allowed',false,'replay',true,'status','replay');
 ELSIF result->>'status'='expired' THEN
   RETURN jsonb_build_object('allowed',false,'status','replay_expired');
 END IF;
 RETURN result;
END $reserve$;

CREATE FUNCTION public.package_assistant_question_provider_attempt(
 p_user_id uuid,p_request_id uuid,p_fingerprint text,p_model text,p_attempt_id uuid,p_status text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $attempt$
BEGIN
 PERFORM billing.commercial_require_service();
 PERFORM billing.commercial_lock(p_user_id);
 IF billing.package_request_route(p_user_id,p_request_id) IS TRUE THEN
   RETURN billing.package_question_attempt(p_user_id,p_request_id,p_fingerprint,p_model,p_attempt_id,p_status);
 END IF;
 RETURN public.assistant_question_provider_attempt(p_user_id,p_request_id,p_fingerprint,p_model,p_attempt_id,p_status);
END $attempt$;

CREATE FUNCTION public.package_settle_assistant_question(
 p_user_id uuid,p_request_id uuid,p_fingerprint text,p_outcome text,p_response jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $settle$
DECLARE
 result jsonb;
BEGIN
 PERFORM billing.commercial_require_service();
 PERFORM billing.commercial_lock(p_user_id);
 IF billing.package_request_route(p_user_id,p_request_id) IS NOT TRUE THEN
   RETURN public.settle_assistant_question(p_user_id,p_request_id,p_fingerprint,p_outcome,p_response);
 END IF;
 BEGIN
   result:=billing.package_settle_question(p_user_id,p_request_id,p_fingerprint,p_outcome,p_response);
   RETURN result || billing.package_saved_reply(p_user_id,p_request_id,p_fingerprint);
 EXCEPTION WHEN raise_exception THEN
   IF SQLERRM NOT IN ('ASSISTANT_ACCESS_DENIED','ASSISTANT_PROOF_ACCESS_DENIED',
     'ASSISTANT_AI_CONSENT_REQUIRED','ASSISTANT_AI_CONSENT_CHANGED','ASSISTANT_ANSWER_REQUIRED',
     'ASSISTANT_PROOF_REQUIRED','ASSISTANT_NO_SUCCESSFUL_ATTEMPT') THEN RAISE; END IF;
   -- Roll back only this settlement. Preserve an earlier completed answer.
   IF NOT EXISTS(SELECT FROM billing.assistant_requests WHERE user_id=p_user_id AND request_id=p_request_id
      AND state='reserved' AND fingerprint=billing.package_question_fingerprint(p_fingerprint)) THEN RAISE; END IF;
   result:=billing.package_settle_question(p_user_id,p_request_id,p_fingerprint,'system_failure','{}');
   RETURN result || jsonb_build_object('response',jsonb_build_object('status',403,'body',
     jsonb_build_object('error','ASSISTANT_ACCESS_DENIED')));
 END;
END $settle$;

CREATE FUNCTION public.package_assistant_question_delivery(p_user_id uuid,p_request_id uuid,p_fingerprint text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $delivery$
BEGIN
 PERFORM billing.commercial_require_service();
 PERFORM billing.commercial_lock(p_user_id);
 IF billing.package_request_route(p_user_id,p_request_id) IS TRUE THEN
   RETURN billing.package_saved_reply(p_user_id,p_request_id,p_fingerprint);
 END IF;
 RETURN public.assistant_question_delivery(p_user_id,p_request_id,p_fingerprint);
END $delivery$;

REVOKE ALL ON FUNCTION public.package_assistant_question_balance(uuid,text,text,text,text,uuid),
 public.package_reserve_assistant_question(uuid,text,text,text,text,uuid,uuid,text),
 public.package_assistant_question_provider_attempt(uuid,uuid,text,text,uuid,text),
 public.package_settle_assistant_question(uuid,uuid,text,text,jsonb),
 public.package_assistant_question_delivery(uuid,uuid,text)
 FROM PUBLIC,anon,authenticated,service_role;
