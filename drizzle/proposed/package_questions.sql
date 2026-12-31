-- Separate internal package identifiers from the raw fingerprints sent to
-- the installed writers. This avoids accidental cross-routing, not authentication.
CREATE FUNCTION billing.package_question_fingerprint(original text)
RETURNS text LANGUAGE sql IMMUTABLE STRICT SECURITY INVOKER SET search_path='' AS $fingerprint$
 SELECT encode(sha256(convert_to('masaarat/package-question/v1:'||original,'UTF8')),'hex')
$fingerprint$;
REVOKE ALL ON FUNCTION billing.package_question_fingerprint(text)
 FROM PUBLIC,anon,authenticated,service_role;

-- Installed only in the private rehearsal after package_access.sql.
-- The authenticated service derives the principal, target and lesson.
-- Reuse the existing monthly ledger. A deferred start must never reset usage.
CREATE FUNCTION billing.package_hold_cycle(
 principal uuid, recipient uuid, area_id text, course_id text, lesson_id text, language_id text
) RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $hold$
DECLARE
 source record;
 existing billing.assistant_allowance_periods%ROWTYPE;
 selected_id uuid;
BEGIN
 PERFORM billing.commercial_require_service();
 IF principal IS NULL OR recipient IS NULL THEN RAISE EXCEPTION 'INVALID_BENEFICIARY'; END IF;
 PERFORM billing.commercial_lock(principal);
 PERFORM pg_advisory_xact_lock(215,hashtext(principal::text));
 IF recipient<>principal THEN PERFORM pg_advisory_xact_lock(215,hashtext(recipient::text)); END IF;
 FOR source IN
   SELECT x.* FROM billing.package_question_sources(principal,recipient,area_id,course_id,lesson_id,language_id) x
   WHERE x.remaining>0 ORDER BY x.valid_until,x.source_key
 LOOP
   IF source.origin<>'package' THEN RAISE EXCEPTION 'USE_CAMPAIGN_FIRST'; END IF;
   IF source.source_key NOT LIKE 'package:%:questions:%' THEN RAISE EXCEPTION 'INVALID_QUESTION_SOURCE'; END IF;
   IF source.anchor>clock_timestamp() OR source.valid_until<=clock_timestamp() THEN CONTINUE; END IF;
   BEGIN
     SELECT * INTO STRICT existing FROM billing.assistant_allowance_periods a
       WHERE a.user_id=principal AND a.source_key=source.source_key FOR UPDATE;
   EXCEPTION
     WHEN no_data_found THEN
       INSERT INTO billing.assistant_allowance_periods(user_id,source_key,starts_at,ends_at,unit_limit)
       VALUES(principal,source.source_key,source.anchor,source.valid_until,source.units)
       RETURNING * INTO existing;
     WHEN too_many_rows THEN RAISE EXCEPTION 'DUPLICATE_QUESTION_CYCLE';
   END;
   IF existing.unit_limit<>source.units THEN RAISE EXCEPTION 'QUESTION_CYCLE_CHANGED'; END IF;
   UPDATE billing.assistant_allowance_periods SET starts_at=source.anchor,ends_at=source.valid_until,
      reserved=reserved+1 WHERE id=existing.id AND used+reserved<unit_limit RETURNING id INTO selected_id;
   IF FOUND THEN RETURN selected_id; END IF;
 END LOOP;
 RETURN NULL;
END $hold$;
REVOKE ALL ON FUNCTION billing.package_hold_cycle(uuid,uuid,text,text,text,text)
 FROM PUBLIC,anon,authenticated,service_role;

-- A campaign and the legacy policy keep using the installed service. Never let
-- an exhausted campaign silently fall through to personal package questions.
CREATE FUNCTION billing.package_reserve_question(
 principal uuid, recipient uuid, area_id text, course_id text, lesson_id text,
 language_id text, request_key uuid, digest text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $reserve$
DECLARE
 previous billing.assistant_requests%ROWTYPE;
 child uuid;
 consent jsonb;
 period_id uuid;
 reservation uuid;
 hourly integer:=20;
 source record;
BEGIN
 PERFORM billing.commercial_require_service();
 IF principal IS NULL OR recipient IS NULL OR request_key IS NULL OR digest IS NULL OR
   digest !~ '^[a-f0-9]{64}$' OR area_id IS NULL OR language_id IS NULL
 THEN RAISE EXCEPTION 'ASSISTANT_INVALID_REQUEST'; END IF;
 PERFORM billing.commercial_lock(principal);
 PERFORM pg_advisory_xact_lock(215,hashtext(principal::text));
 IF recipient<>principal THEN PERFORM pg_advisory_xact_lock(215,hashtext(recipient::text)); END IF;
 IF billing.commercial_account_allowed(principal) IS NOT TRUE THEN RAISE EXCEPTION 'ASSISTANT_ACCESS_DENIED'; END IF;
 IF area_id='general' THEN
   IF recipient<>principal OR course_id IS NOT NULL OR lesson_id IS NOT NULL OR
      language_id NOT IN ('ar-EG','ar-MSA','ar-Gulf','en')
   THEN RAISE EXCEPTION 'ASSISTANT_INVALID_REQUEST'; END IF;
 ELSIF billing.package_lesson_open(principal,recipient,area_id,course_id,lesson_id,language_id) IS NOT TRUE
 THEN RAISE EXCEPTION 'ASSISTANT_ACCESS_DENIED'; END IF;
 IF area_id='kids' THEN
   child:=recipient;
   consent:=billing.kids_ai_question_context(principal,recipient);
 END IF;
 PERFORM billing.assistant_expire_requests(principal);
 SELECT * INTO previous FROM billing.assistant_requests a WHERE a.user_id=principal AND a.request_id=request_key;
 IF FOUND THEN
   IF (previous.fingerprint,previous.area,previous.course,previous.lesson,previous.locale,previous.child_id)
     IS DISTINCT FROM (billing.package_question_fingerprint(digest),area_id,coalesce(course_id,'general'),coalesce(lesson_id,'__general__'),language_id,child)
     OR NOT EXISTS(SELECT FROM billing.assistant_allowance_periods a WHERE a.id=previous.allowance_id
        AND a.user_id=principal AND a.source_key LIKE 'package:%:questions:%')
   THEN RAISE EXCEPTION 'ASSISTANT_REQUEST_CONFLICT'; END IF;
   IF child IS NOT NULL THEN PERFORM billing.kids_ai_question_context(principal,child,request_key); END IF;
   RETURN jsonb_build_object('allowed',false,'replay',previous.state='settled','status',
     CASE WHEN previous.state='reserved' THEN 'in_progress' WHEN previous.response#>>'{body,error}'='ASSISTANT_REQUEST_EXPIRED' THEN 'expired'
       WHEN previous.response IS NULL THEN 'replay_expired' ELSE 'replay' END);
 END IF;
 IF area_id='ai' THEN hourly:=50;
 ELSIF area_id IN ('kids','technical') THEN
   SELECT coalesce(max(p.questions_per_hour),20) INTO hourly
   FROM public.card_assistant_policy p JOIN public.card_assistant_steps s USING(area,card_id)
   WHERE p.area=$3 AND (s.step_id=$5 OR s.source_key=$5 OR s.technical_lesson=$5);
 END IF;
 IF (SELECT count(*) FROM billing.assistant_requests a WHERE a.user_id=principal AND a.area=$3
      AND a.course=coalesce($4,'general') AND a.created_at>clock_timestamp()-interval '1 hour')>=hourly
 THEN RETURN jsonb_build_object('allowed',false,'status','rate_limited'); END IF;
 SELECT bool_or(x.remaining>0) AS available INTO source
 FROM billing.package_question_sources(principal,recipient,area_id,course_id,lesson_id,language_id) x
 WHERE x.origin='campaign';
 IF source.available IS NOT NULL THEN
   RETURN jsonb_build_object('allowed',false,'status',CASE WHEN source.available THEN 'campaign_first' ELSE 'campaign_exhausted' END);
 END IF;
 period_id:=billing.package_hold_cycle(principal,recipient,area_id,course_id,lesson_id,language_id);
 IF period_id IS NULL THEN RETURN jsonb_build_object('allowed',false,'status','quota_exceeded'); END IF;
 INSERT INTO billing.assistant_requests(user_id,request_id,fingerprint,area,course,lesson,locale,child_id,
   wallet_scope,allowance_id,funding,ai_consent_event_id,ai_consent_notice_id,created_at,lease_until)
 VALUES(principal,request_key,billing.package_question_fingerprint(digest),area_id,coalesce(course_id,'general'),coalesce(lesson_id,'__general__'),
   language_id,child,CASE WHEN child IS NULL THEN 'account' ELSE 'family' END,period_id,'monthly',
   (consent->>'event_id')::uuid,(consent->>'notice_id')::uuid,clock_timestamp(),clock_timestamp()+interval '5 minutes')
 RETURNING id INTO reservation;
 RETURN jsonb_build_object('allowed',true,'status','reserved','reservation_id',reservation,'replay',false);
END $reserve$;
REVOKE ALL ON FUNCTION billing.package_reserve_question(uuid,uuid,text,text,text,text,uuid,text)
 FROM PUBLIC,anon,authenticated,service_role;

-- Check funding through settlement only. A later campaign cannot revoke a paid reply.
-- A replay returns metadata only. Only delivery may return an answer.
CREATE FUNCTION billing.package_check_question(
 item billing.assistant_requests, result jsonb
) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $guard$
DECLARE
 pool text;
 target uuid:=coalesce(item.child_id,item.user_id);
 ref jsonb;
 cited text;
 paid boolean:=item.state='settled' AND item.outcome='answered' AND item.charged_units=1;
 proof jsonb:=result->'proof';
BEGIN
 PERFORM billing.commercial_require_service();
 IF item.child_id IS NOT NULL THEN
   PERFORM billing.kids_ai_question_context(item.user_id,item.child_id,item.request_id);
 END IF;
 SELECT p.source_key INTO pool FROM billing.assistant_allowance_periods p
 WHERE p.id=item.allowance_id AND p.user_id=item.user_id AND p.source_key LIKE 'package:%:questions:%';
 -- A settled answer still belongs to the profile that used the family allowance.
 IF pool IS NULL OR billing.commercial_account_allowed(item.user_id) IS NOT TRUE
    OR (split_part(pool,':',3)='child' AND
        (item.area IS DISTINCT FROM 'kids' OR split_part(pool,':',4) IS DISTINCT FROM item.child_id::text))
 THEN RAISE EXCEPTION 'ASSISTANT_ACCESS_DENIED'; END IF;
 IF paid THEN
   IF item.area<>'general' AND billing.package_lesson_open(
       item.user_id,target,item.area,item.course,item.lesson,item.locale) IS NOT TRUE
   THEN RAISE EXCEPTION 'ASSISTANT_ACCESS_DENIED'; END IF;
 ELSIF NOT EXISTS(
    SELECT FROM billing.package_question_sources(item.user_id,target,item.area,
      CASE WHEN item.area<>'general' THEN item.course END,
      CASE WHEN item.area<>'general' THEN item.lesson END,item.locale) x
    WHERE x.source_key=pool AND x.origin='package' AND x.valid_until>clock_timestamp()
 ) THEN RAISE EXCEPTION 'ASSISTANT_ACCESS_DENIED'; END IF;
 IF result IS NULL THEN RETURN; END IF;
 IF result->'status' IS DISTINCT FROM '200'::jsonb
    OR jsonb_typeof(result#>'{body,answer}') IS DISTINCT FROM 'string'
    OR (result#>>'{body,answer}') !~ '[^[:space:]]'
    OR result->'body' ? 'error'
    OR (result#>'{body,answerGrounding}' IS NOT NULL AND result#>>'{body,answerGrounding}' IS DISTINCT FROM 'supported')
 THEN RAISE EXCEPTION 'ASSISTANT_ANSWER_REQUIRED'; END IF;
 IF item.area='ai' AND proof IS NULL THEN RAISE EXCEPTION 'ASSISTANT_PROOF_REQUIRED'; END IF;
 IF proof IS NULL THEN RETURN; END IF;
 IF jsonb_typeof(proof)<>'array' THEN RAISE EXCEPTION 'ASSISTANT_PROOF_REQUIRED'; END IF;
 IF item.area='ai' AND jsonb_array_length(proof)=0 THEN RAISE EXCEPTION 'ASSISTANT_PROOF_REQUIRED'; END IF;
 FOR ref IN SELECT value FROM jsonb_array_elements(proof) LOOP
   -- The installed academic, AI and card adapters identify their sources differently.
   IF jsonb_typeof(ref)<>'object' OR item.area='general'
      OR (ref ? 'courseId' AND ref->>'courseId' IS DISTINCT FROM item.course)
      OR (ref ? 'course_id' AND ref->>'course_id' IS DISTINCT FROM item.course)
      OR (ref ? 'locale' AND ref->>'locale' IS DISTINCT FROM item.locale)
      OR (ref ? 'area' AND ref->>'area' IS DISTINCT FROM item.area)
   THEN RAISE EXCEPTION 'ASSISTANT_PROOF_ACCESS_DENIED'; END IF;
   cited:=NULL;
   IF item.area='academic' AND ref ? 'lesson_id' AND NOT ref ? 'lessonId'
     AND jsonb_typeof(ref->'lesson_id')='string' AND ref->>'course_id'=item.course
   THEN cited:=ref->>'lesson_id';
   ELSIF item.area IN ('kids','technical') AND ref ? 'stepId' AND NOT ref ? 'lessonId'
     AND jsonb_typeof(ref->'stepId')='string' AND jsonb_typeof(ref->'cardId')='string'
     AND (item.area='kids' OR ref->>'cardId'=item.course)
   THEN cited:=CASE WHEN item.area='kids' THEN (ref->>'cardId')||':' ELSE '' END||(ref->>'stepId');
   ELSIF jsonb_typeof(ref->'lessonId')='string' AND NOT (ref ? 'stepId' OR ref ? 'lesson_id')
   THEN cited:=ref->>'lessonId';
   END IF;
   IF nullif(btrim(cited),'') IS NULL OR
      billing.package_lesson_open(item.user_id,target,item.area,item.course,cited,item.locale) IS NOT TRUE
   THEN RAISE EXCEPTION 'ASSISTANT_PROOF_ACCESS_DENIED'; END IF;
   IF NOT paid AND NOT EXISTS(SELECT FROM billing.package_question_sources(
         item.user_id,target,item.area,item.course,cited,item.locale) x
         WHERE x.source_key=pool AND x.origin='package' AND x.valid_until>clock_timestamp())
   THEN RAISE EXCEPTION 'ASSISTANT_PROOF_ACCESS_DENIED'; END IF;
 END LOOP;
END $guard$;
REVOKE ALL ON FUNCTION billing.package_check_question(billing.assistant_requests,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION billing.package_question_attempt(
 principal uuid, request_key uuid, digest text, model_id text, attempt uuid, stage text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $attempt$
DECLARE
 item billing.assistant_requests%ROWTYPE;
BEGIN
 PERFORM billing.commercial_require_service();
 PERFORM billing.commercial_lock(principal);
 SELECT a.* INTO item FROM billing.assistant_requests a JOIN billing.assistant_allowance_periods p
 ON a.allowance_id=p.id AND p.user_id=a.user_id AND p.source_key LIKE 'package:%:questions:%'
 WHERE a.user_id=principal AND a.request_id=request_key AND a.fingerprint=billing.package_question_fingerprint(digest);
 IF NOT FOUND OR item.state<>'reserved' OR item.lease_until<=clock_timestamp() OR stage IS NULL
 THEN RAISE EXCEPTION 'ASSISTANT_REQUEST_UNAVAILABLE'; END IF;
 PERFORM pg_advisory_xact_lock(215,hashtext(principal::text));
 IF item.child_id IS NOT NULL THEN PERFORM pg_advisory_xact_lock(215,hashtext(item.child_id::text)); END IF;
 IF stage='started' THEN PERFORM billing.package_check_question(item,NULL); END IF;
 RETURN public.assistant_question_provider_attempt(principal,request_key,item.fingerprint,model_id,attempt,stage);
END $attempt$;
REVOKE ALL ON FUNCTION billing.package_question_attempt(uuid,uuid,text,text,uuid,text)
 FROM PUBLIC,anon,authenticated,service_role;

-- Package policy 86. One successful answer consumes one unit. A failed or
-- insufficient reply releases the hold. A terminal failure cannot retain an answer.
CREATE FUNCTION billing.package_settle_question(
 principal uuid, request_key uuid, digest text, verdict text, result jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $settle$
DECLARE
 item billing.assistant_requests%ROWTYPE;
 cost integer;
BEGIN
 PERFORM billing.commercial_require_service();
 PERFORM billing.commercial_lock(principal);
 SELECT a.* INTO item FROM billing.assistant_requests a JOIN billing.assistant_allowance_periods p
 ON a.allowance_id=p.id AND p.user_id=a.user_id AND p.source_key LIKE 'package:%:questions:%'
 WHERE a.user_id=principal AND a.request_id=request_key AND a.fingerprint=billing.package_question_fingerprint(digest);
 IF NOT FOUND THEN RAISE EXCEPTION 'ASSISTANT_REQUEST_CONFLICT'; END IF;
 PERFORM pg_advisory_xact_lock(215,hashtext(principal::text));
 IF item.child_id IS NOT NULL THEN PERFORM pg_advisory_xact_lock(215,hashtext(item.child_id::text)); END IF;
 SELECT * INTO STRICT item FROM billing.assistant_requests a WHERE a.user_id=principal AND a.request_id=request_key FOR UPDATE;
 IF item.state='settled' THEN
   IF item.child_id IS NOT NULL THEN
      PERFORM billing.kids_ai_question_context(principal,item.child_id,request_key);
   END IF;
   RETURN jsonb_build_object('status','settled','charged_units',item.charged_units,'replay',true);
 END IF;
 IF verdict IS NULL OR verdict NOT IN ('answered','insufficient','out_of_scope','system_failure')
   OR jsonb_typeof(result) IS DISTINCT FROM 'object' OR octet_length(result::text)>131072
 THEN RAISE EXCEPTION 'ASSISTANT_SETTLEMENT_INVALID'; END IF;
 IF item.lease_until<=clock_timestamp() THEN RAISE EXCEPTION 'ASSISTANT_REQUEST_EXPIRED'; END IF;
 IF verdict<>'system_failure' THEN
   PERFORM billing.package_check_question(item,CASE WHEN verdict='answered' THEN result END);
 END IF;
 cost:=CASE WHEN verdict='answered' THEN 1 ELSE 0 END;
 IF cost=1 AND NOT EXISTS(SELECT FROM billing.assistant_provider_attempts a
       WHERE a.request_id=item.id AND a.status='succeeded')
 THEN RAISE EXCEPTION 'ASSISTANT_NO_SUCCESSFUL_ATTEMPT'; END IF;
 UPDATE billing.assistant_allowance_periods SET reserved=reserved-1,used=used+cost
   WHERE id=item.allowance_id AND user_id=principal AND reserved>0 AND used+cost<=unit_limit;
 IF NOT FOUND THEN RAISE EXCEPTION 'ASSISTANT_RESERVATION_MISSING'; END IF;
 UPDATE billing.assistant_requests SET state='settled',outcome=verdict,charged_units=cost,
   response=CASE WHEN cost=1 THEN result ELSE jsonb_build_object('status',verdict) END,settled_at=clock_timestamp()
   WHERE id=item.id;
 RETURN jsonb_build_object('status','settled','charged_units',cost,'replay',false);
END $settle$;
REVOKE ALL ON FUNCTION billing.package_settle_question(uuid,uuid,text,text,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION billing.package_question_delivery(principal uuid,request_key uuid,digest text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $deliver$
DECLARE
 item billing.assistant_requests%ROWTYPE;
BEGIN
 PERFORM billing.commercial_require_service();
 PERFORM billing.commercial_lock(principal);
 SELECT a.* INTO item FROM billing.assistant_requests a
 WHERE a.user_id=principal AND a.request_id=request_key AND a.fingerprint=billing.package_question_fingerprint(digest);
 IF NOT FOUND OR item.state<>'settled' OR item.outcome IS DISTINCT FROM 'answered'
   OR item.response IS NULL OR item.settled_at<=clock_timestamp()-interval '24 hours'
 THEN RAISE EXCEPTION 'ASSISTANT_REQUEST_UNAVAILABLE'; END IF;
 PERFORM pg_advisory_xact_lock(215,hashtext(principal::text));
 IF item.child_id IS NOT NULL THEN PERFORM pg_advisory_xact_lock(215,hashtext(item.child_id::text)); END IF;
 PERFORM billing.package_check_question(item,item.response);
 RETURN item.response;
END $deliver$;
REVOKE ALL ON FUNCTION billing.package_question_delivery(uuid,uuid,text)
 FROM PUBLIC,anon,authenticated,service_role;
