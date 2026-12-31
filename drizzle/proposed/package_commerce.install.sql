DO $install_package_commerce_0104$
BEGIN
  PERFORM pg_catalog.set_config('lock_timeout','2s',true);
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_namespace WHERE nspname='billing' AND nspowner=current_user::regrole)
    OR pg_catalog.to_regprocedure('billing.commerce_activate_previous(uuid)') IS NOT NULL
    OR EXISTS (
      SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) AS r(name)
      WHERE has_function_privilege(r.name,'billing.commerce_activate(uuid)','EXECUTE')
    ) OR 8<>(SELECT count(*) FROM pg_catalog.pg_proc WHERE proowner=current_user::regrole AND oid IN (
      'billing.commerce_activate(uuid)'::regprocedure,
      'billing.commerce_previous_simple_command(text,jsonb)'::regprocedure,
      'public.commerce_receipt(uuid,text,jsonb)'::regprocedure,
      'public.package_editor_command(jsonb)'::regprocedure,
      'public.package_account_read()'::regprocedure,
      'public.package_public_prices()'::regprocedure,
      'billing.commercial_require_service()'::regprocedure,
      'curriculum_private.access(uuid,text,text,text,text,uuid)'::regprocedure))
  THEN RAISE EXCEPTION 'PACKAGE_COMMERCE_BASELINE'; END IF;

  -- Reviewed source layers follow verbatim, including original test annotations.
  EXECUTE $package_layer_access$
-- Private candidate, after package_balances.sql. The existing readers and
-- their grants are untouched. An assistant allowance alone never opens a lesson.
CREATE FUNCTION billing.package_period_open(
 begins timestamptz, finishes timestamptz, paused boolean, permanent boolean
) RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $open$
 SELECT coalesce(begins<=statement_timestamp() AND paused IS FALSE AND
   ((permanent IS TRUE AND finishes IS NULL) OR
    (permanent IS FALSE AND statement_timestamp()<finishes)),false);
$open$;
REVOKE ALL ON FUNCTION billing.package_period_open(timestamptz,timestamptz,boolean,boolean)
 FROM PUBLIC,anon,authenticated,service_role;

-- Establish an existing, published lesson *before* looking for new package rights.
-- The edition stored at selection is a receipt, not a permanent version gate.
CREATE FUNCTION billing.package_lesson_target(
 principal uuid, recipient uuid, area_id text, course_id text, lesson_id text, language_id text
) RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $target$
DECLARE
 path_key text;
BEGIN
 IF num_nulls(principal,recipient,area_id,course_id,lesson_id,language_id)>0
   OR area_id NOT IN ('ai','academic','kids','technical')
   OR language_id NOT IN ('ar-EG','ar-MSA','ar-Gulf','en')
   OR btrim(course_id)='' OR btrim(lesson_id)='' OR lesson_id='__course__'
   OR billing.commercial_account_allowed(principal) IS NOT TRUE THEN RETURN NULL; END IF;
 IF area_id='kids' THEN
   IF principal=recipient OR curriculum_private.child_allowed(principal,recipient) IS NOT TRUE
   THEN RETURN NULL; END IF;
 ELSIF recipient<>principal THEN RETURN NULL;
 END IF;
 IF area_id='technical' AND NOT EXISTS(SELECT FROM public.technical_release_control WHERE enabled)
 THEN RETURN NULL; END IF;
 IF EXISTS(SELECT FROM curriculum_private.password_locks k WHERE k.area=area_id AND k.course=course_id)
   AND NOT EXISTS(SELECT FROM curriculum_private.password_unlocks u
     WHERE u.account_id=principal AND u.area=area_id AND u.course=course_id)
 THEN RETURN NULL; END IF;
 IF EXISTS(SELECT FROM curriculum_private.courses c WHERE c.area=area_id AND c.id=course_id) THEN
   IF EXISTS(SELECT FROM curriculum_private.courses c JOIN curriculum_private.lessons l
      ON l.area=c.area AND l.course=c.id AND l.version=c.active_version
      WHERE c.area=area_id AND c.id=course_id AND l.lesson=lesson_id AND l.locale=language_id)
   THEN RETURN 'curriculum:'||area_id||':'||course_id; END IF;
   RETURN NULL;
 END IF;
 IF area_id='ai' AND course_id='ai' THEN
   SELECT c.path_id INTO path_key FROM billing.commerce_lesson_catalog c WHERE c.lesson_id=$5;
   IF path_key IS NOT NULL THEN RETURN 'ai:'||path_key; END IF;
 ELSIF area_id='academic' AND EXISTS(
    SELECT FROM public.academic_courses a JOIN public.academic_lesson_content l ON a.id=l.course_id
    WHERE a.id=$4 AND a.enabled AND l.lesson_id=$5 AND l.locale=$6 AND l.approved)
 THEN RETURN 'academic:'||course_id;
 ELSIF area_id='technical' AND course_id='furniture' AND EXISTS(
    SELECT FROM public.technical_lesson_content l WHERE l.lesson_id=$5 AND l.locale=$6)
 THEN RETURN 'technical:furniture';
 ELSIF area_id='kids' AND course_id='kids' AND EXISTS(
    SELECT FROM public.kids_profiles k JOIN public.card_assistant_steps s ON s.kids_level=k.level_id
    JOIN public.kids_content_approvals a ON a.level_id=s.kids_level AND a.lesson_number=s.kids_lesson
    WHERE k.id=$2 AND k.parent_id=$1 AND s.area='kids' AND s.source_key=$5 AND a.locale=$6)
 THEN RETURN 'kids:kids';
 END IF;
 RETURN NULL;
END $target$;
REVOKE ALL ON FUNCTION billing.package_lesson_target(uuid,uuid,text,text,text,text)
 FROM PUBLIC,anon,authenticated,service_role;

-- Family duration stays on the parent's line. Only a currently eligible child
-- can use that line. Existing lines pinned to one child stay personal.
CREATE FUNCTION billing.package_usage_periods(principal uuid,recipient uuid,area_id text)
RETURNS TABLE(source_line uuid,scope_key text,cycle integer,starts_at timestamptz,
 ends_at timestamptz,paused boolean,permanent boolean,questions integer,is_family boolean)
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $usage$
 WITH allowed AS MATERIALIZED (
   SELECT $1 AS buyer,$2 AS learner
   WHERE CASE WHEN $3='kids' THEN $1<>$2 AND curriculum_private.child_allowed($1,$2) IS TRUE
              ELSE $1=$2 END
 ), holders AS (
   SELECT buyer,learner AS holder,false AS shared FROM allowed
   UNION ALL
   SELECT buyer,buyer,true FROM allowed WHERE buyer<>learner
 )
 SELECT p.source_line,p.scope_key,p.cycle,p.starts_at,p.ends_at,p.paused,p.permanent,p.questions,h.shared
 FROM holders h CROSS JOIN LATERAL billing.package_periods(h.buyer,h.holder) p
 JOIN billing.package_chosen_terms t ON t.source_line=p.source_line AND t.beneficiary=h.holder
 WHERE h.holder<>h.buyer OR billing.package_is_family(t.document)=h.shared;
$usage$;
REVOKE ALL ON FUNCTION billing.package_usage_periods(uuid,uuid,text)
 FROM PUBLIC,anon,authenticated,service_role;

-- Only called with a published, eligible target. Never call a lesson reader here.
CREATE FUNCTION billing.package_target_active(
 principal uuid, recipient uuid, area_id text, target text
) RETURNS boolean LANGUAGE sql STRICT SECURITY INVOKER SET search_path='' AS $active$
 SELECT CASE WHEN EXISTS(
   SELECT FROM billing.package_selections s JOIN billing.package_activations a ON a.selection_id=s.id
   WHERE s.buyer=$1
 ) THEN EXISTS(SELECT FROM billing.package_usage_periods($1,$2,$3) p
   WHERE p.scope_key IN ($3,$4) AND p.questions=0
     AND billing.package_period_open(p.starts_at,p.ends_at,p.paused,p.permanent)) ELSE false END;
$active$;
REVOKE ALL ON FUNCTION billing.package_target_active(uuid,uuid,text,text)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION billing.package_lesson_open(
 principal uuid, recipient uuid, area_id text, course_id text, lesson_id text, language_id text
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $lesson$
DECLARE
 target text;
 child uuid;
BEGIN
 target:=billing.package_lesson_target(principal,recipient,area_id,course_id,lesson_id,language_id);
 IF target IS NULL THEN RETURN false; END IF;
 IF area_id='kids' THEN child:=recipient; END IF;
 -- Keep existing access, including campaigns, independent of package ownership.
 IF target LIKE 'curriculum:%' THEN
   IF curriculum_private.access(principal,area_id,course_id,lesson_id,language_id,child) IS TRUE
   THEN RETURN true; END IF;
 ELSIF billing.assistant_content_allowed(principal,area_id,course_id,lesson_id,language_id,child) IS TRUE
 THEN RETURN true; END IF;
 RETURN billing.package_target_active(principal,recipient,area_id,target);
END $lesson$;
REVOKE ALL ON FUNCTION billing.package_lesson_open(uuid,uuid,text,text,text,text)
 FROM PUBLIC,anon,authenticated,service_role;

-- Read the existing usage ledger. This reader is deliberately not part of
-- curriculum_private.access: access must be proven before quota is considered.
CREATE FUNCTION billing.package_question_sources(
 principal uuid, recipient uuid, area_id text, course_id text, lesson_id text, language_id text
) RETURNS TABLE(source_key text,anchor timestamptz,valid_until timestamptz,units integer,
                 remaining integer,origin text)
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $quota$
DECLARE
 is_general boolean:=area_id='general' AND course_id IS NULL AND lesson_id IS NULL;
 target text;
 child uuid;
BEGIN
 IF principal IS NULL OR recipient IS NULL OR area_id IS NULL OR language_id IS NULL
    OR language_id NOT IN ('ar-EG','ar-MSA','ar-Gulf','en')
    OR billing.commercial_account_allowed(principal) IS NOT TRUE THEN RETURN; END IF;
 IF is_general THEN
   IF principal<>recipient THEN RETURN; END IF;
 ELSE
   IF billing.package_lesson_open(principal,recipient,area_id,course_id,lesson_id,language_id) IS NOT TRUE
   THEN RETURN; END IF;
   target:=billing.package_lesson_target(principal,recipient,area_id,course_id,lesson_id,language_id);
   IF target IS NULL THEN RETURN; END IF;
   IF area_id='kids' THEN
     child:=recipient;
     IF (billing.kids_ai_consent_state(principal,child)->>'allowed') IS DISTINCT FROM 'true'
     THEN RETURN; END IF;
   END IF;
 END IF;
 RETURN QUERY
 WITH free AS MATERIALIZED (
    SELECT f.source_key,f.anchor,f.valid_until,f.units,'campaign'::text AS origin
    FROM billing.free_access_question_specs(principal,area_id,course_id,child,statement_timestamp()) f
    WHERE NOT is_general AND billing.assistant_source_permits(f.source_key,$5)
    UNION ALL
    SELECT 'free-window:'||w.id,w.created_at,w.ends_at,w.assistant_questions,'campaign'
    FROM billing.free_access_windows w
    WHERE is_general AND w.enabled AND w.assistant_questions>0 AND 'platform'=ANY(w.targets)
      AND w.starts_at<=statement_timestamp() AND statement_timestamp()<w.ends_at
 ), active AS (
    SELECT 'package:'||p.source_line||CASE WHEN p.is_family THEN ':child:'||recipient::text ELSE '' END
      ||':questions:'||p.cycle AS source_key,
      p.starts_at AS anchor,p.ends_at AS valid_until,p.questions AS units,'package'::text AS origin
    FROM billing.package_usage_periods(principal,recipient,area_id) p
    JOIN billing.package_right_parts r ON (p.source_line,p.scope_key,p.cycle)=(r.source_line,r.scope_key,r.cycle)
    WHERE p.questions>0 AND billing.package_period_open(p.starts_at,p.ends_at,p.paused,p.permanent)
      AND (p.scope_key='questions:assistant' OR
           (NOT is_general AND ($3=ANY(r.scopes) OR target=ANY(r.scopes))))
      AND NOT EXISTS(SELECT FROM free)
 ), all_sources AS (
    SELECT * FROM free UNION ALL SELECT * FROM active
 )
 SELECT s.source_key,s.anchor,s.valid_until,s.units,
    greatest(0,s.units-coalesce(u.used,0)-coalesce(u.reserved,0))::integer,s.origin
 FROM all_sources s
 LEFT JOIN LATERAL (
   SELECT sum(p.used) AS used,sum(p.reserved) AS reserved
   FROM billing.assistant_allowance_periods p
   WHERE p.user_id=principal AND p.source_key=s.source_key
     AND (s.origin='package' OR p.starts_at=s.anchor)
 ) u ON true
 ORDER BY s.valid_until,s.source_key;
END $quota$;
REVOKE ALL ON FUNCTION billing.package_question_sources(uuid,uuid,text,text,text,text)
 FROM PUBLIC,anon,authenticated,service_role;
$package_layer_access$;

  EXECUTE $package_layer_questions$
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
$package_layer_questions$;

  EXECUTE $package_layer_curriculum$
-- Private rehearsal against the installed reader, after 0075. No new grants.
DO $curriculum$
DECLARE
 source text:=pg_catalog.pg_get_functiondef('curriculum_private.access(uuid,text,text,text,text,uuid)'::regprocedure);
 prior text:=$before$RETURN billing.paid_line_end(p_user,p_area,p_child) IS NOT NULL OR billing.commercial_course_owned(p_user,p_area,p_course,p_child)$before$;
 replacement text:=$after$RETURN billing.paid_line_end(p_user,p_area,p_child) IS NOT NULL OR billing.commercial_course_owned(p_user,p_area,p_course,p_child)
  OR billing.package_target_active(p_user,coalesce(p_child,p_user),p_area,
       billing.package_lesson_target(p_user,coalesce(p_child,p_user),p_area,p_course,p_lesson,p_locale)) IS TRUE$after$;
BEGIN
 IF (length(source)-length(replace(source,prior,'')))<>length(prior)
   OR strpos(source,'billing.package_target_active(')<>0
 THEN RAISE EXCEPTION 'UNEXPECTED_PACKAGE_READER'; END IF;
 EXECUTE replace(source,prior,replacement);
END $curriculum$;
$package_layer_curriculum$;

  EXECUTE $package_layer_question_route$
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
$package_layer_question_route$;

  EXECUTE $package_layer_discounts$
-- Isolated proposal. No application role has execution permission in this version.
CREATE TABLE billing.package_discount_events (
  request_id uuid PRIMARY KEY,
  author_id uuid NOT NULL,
  command jsonb NOT NULL,
  deal_id uuid NOT NULL,
  revision integer NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(deal_id,revision),
  FOREIGN KEY(deal_id,revision) REFERENCES billing.package_deals(id,revision)
);
ALTER TABLE billing.package_discount_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON billing.package_discount_events FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER immutable_discount_events BEFORE UPDATE OR DELETE OR TRUNCATE
  ON billing.package_discount_events FOR EACH STATEMENT EXECUTE FUNCTION billing.package_editor_immutable();

-- Reused at the student quote and confirmation boundaries. The issue event
-- holds the original package edition. No edits to the installed pricing reader.
CREATE FUNCTION billing.require_issued_package_card(allocation jsonb) RETURNS void
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $edition$
BEGIN
  IF EXISTS (
    SELECT FROM jsonb_array_elements(allocation) line
    WHERE line#>>'{coupon,id}' IS NOT NULL AND NOT EXISTS (
      SELECT FROM billing.package_discount_events e
      WHERE e.deal_id=(line#>>'{coupon,id}')::uuid
        AND e.revision=(line#>>'{coupon,revision}')::integer
        AND e.command->>'action'='issue'
        AND e.command->>'packageId'=line->>'packageId'
        AND e.command->>'revision'=line->>'revision'
    )
  ) THEN RAISE EXCEPTION 'DISCOUNT_EDITION_CHANGED'; END IF;
END $edition$;
REVOKE ALL ON FUNCTION billing.require_issued_package_card(jsonb)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.package_discount_command(cmd jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $card$
DECLARE
  actor uuid := auth.uid();
  op text := cmd->>'action';
  req uuid;
  previous billing.package_discount_events%ROWTYPE;
  deal billing.package_deals%ROWTYPE;
  pid uuid;
  published billing.package_editor_events%ROWTYPE;
  at_time timestamptz;
  total integer;
BEGIN
  PERFORM billing.commerce_assert_identity(actor);
  IF auth.jwt()->>'role' IS DISTINCT FROM 'authenticated' OR
     coalesce(auth.jwt()->>'is_anonymous','false')<>'false' OR
     public.has_role(actor,'admin'::public.app_role) IS NOT TRUE OR
     (auth.jwt()->>'aal') IS DISTINCT FROM 'aal2' THEN
    RAISE EXCEPTION 'ADMIN_REQUIRED' USING ERRCODE='42501';
  END IF;
  IF jsonb_typeof(cmd) IS DISTINCT FROM 'object' OR octet_length(cmd::text)>2048
     OR op IS NULL OR op NOT IN ('list','issue','stop')
  THEN RAISE EXCEPTION 'INVALID_COMMAND'; END IF;

  IF op='list' THEN
    IF cmd-'action'<>'{}'::jsonb THEN RAISE EXCEPTION 'INVALID_COMMAND'; END IF;
    RETURN coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id',d.id,'revision',d.revision,'packageId',d.package_ids[1],
        'name',p.document->>'name','market',d.region,'term',d.term,
        'bps',d.bps,'code',d.code,'maxUses',d.max_uses,'endsAt',d.ends_at,
        'editionChanged',p.revision IS DISTINCT FROM (
          SELECT current_plan.revision FROM billing.package_editor_timeline current_plan
           WHERE current_plan.package_id=p.package_id AND current_plan.effective_at<=statement_timestamp()
           ORDER BY current_plan.revision DESC LIMIT 1),
        'enabled',d.enabled,'expired',d.ends_at<=statement_timestamp(),
        'used',(SELECT count(*) FROM billing.package_confirmed_prices q WHERE q.coupon_id=d.id)
      ) ORDER BY issuance.recorded_at DESC,d.id)
      FROM billing.package_discount_events issuance
      JOIN billing.package_editor_events p
        ON p.package_id=(issuance.command->>'packageId')::uuid
        AND p.revision=(issuance.command->>'revision')::integer
      CROSS JOIN LATERAL (SELECT * FROM billing.package_deals z
        WHERE z.id=issuance.deal_id ORDER BY z.revision DESC LIMIT 1) d
      WHERE issuance.command->>'action'='issue'
    ),'[]'::jsonb);
  END IF;

  req:=(cmd->>'requestId')::uuid;
  IF req IS NULL THEN RAISE EXCEPTION 'INVALID_COMMAND'; END IF;
  PERFORM pg_advisory_xact_lock(217,hashtext(req::text));
  SELECT * INTO previous FROM billing.package_discount_events WHERE request_id=req;
  IF FOUND THEN
    IF previous.author_id<>actor OR previous.command<>cmd THEN
      RAISE EXCEPTION 'DISCOUNT_REQUEST_CONFLICT';
    END IF;
    RETURN jsonb_build_object('id',previous.deal_id,'revision',previous.revision);
  END IF;
  IF jsonb_typeof(cmd->'revision') IS DISTINCT FROM 'number'
    OR cmd->>'revision' !~ '^[1-9][0-9]*$'
  THEN RAISE EXCEPTION 'INVALID_COMMAND'; END IF;

  IF op='issue' THEN
    IF cmd-ARRAY['action','packageId','revision','market','term','bps','maxUses','endsAt','requestId']<>'{}'::jsonb
      OR jsonb_typeof(cmd->'maxUses') IS DISTINCT FROM 'number'
      OR jsonb_typeof(cmd->'bps') IS DISTINCT FROM 'number'
      OR cmd->>'maxUses' !~ '^[1-9][0-9]*$' OR cmd->>'bps' !~ '^[1-9][0-9]*$'
      OR cmd->>'bps'<>'10000'
      OR (cmd->>'market' IN ('EG','INTL')) IS NOT TRUE
      OR (cmd->>'term' IN ('month','year','permanent')) IS NOT TRUE
      OR (cmd->>'endsAt' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]+)?Z$') IS NOT TRUE
    THEN RAISE EXCEPTION 'INVALID_COMMAND'; END IF;
    pid:=(cmd->>'packageId')::uuid;
    IF pid IS NULL THEN RAISE EXCEPTION 'INVALID_COMMAND'; END IF;
    deal.id:=gen_random_uuid();
    deal.revision:=1;
    deal.kind:='coupon';
    deal.code:=upper(replace(gen_random_uuid()::text,'-',''));
    deal.package_ids:=ARRAY[pid];
    deal.term:=cmd->>'term';
    deal.region:=cmd->>'market';
    deal.bps:=(cmd->>'bps')::integer;
    deal.periods:=1;
    deal.enabled:=true;
    deal.max_uses:=(cmd->>'maxUses')::integer;
    deal.ends_at:=(cmd->>'endsAt')::timestamptz;
    PERFORM pg_advisory_xact_lock(216,hashtext(deal.code));
    IF EXISTS (SELECT FROM billing.package_deals z WHERE z.code=deal.code)
    THEN RAISE EXCEPTION 'DISCOUNT_CONFLICT'; END IF;
    PERFORM pg_advisory_xact_lock(211,hashtext(pid::text));
    at_time:=clock_timestamp();
    IF deal.ends_at<=at_time THEN RAISE EXCEPTION 'DISCOUNT_EXPIRED'; END IF;
    deal.starts_at:=at_time;
    SELECT * INTO published FROM billing.package_editor_timeline
      WHERE package_id=pid AND effective_at<=at_time ORDER BY revision DESC LIMIT 1;
    IF published.action IS DISTINCT FROM 'schedule' OR published.revision<>(cmd->>'revision')::integer
      OR billing.package_audience(published.document)='mixed'
    THEN RAISE EXCEPTION 'OFFER_CHANGED'; END IF;
    SELECT count(*) INTO total
    FROM jsonb_array_elements(billing.package_catalog(deal.region)) c
    CROSS JOIN LATERAL jsonb_array_elements(c#>'{draft,prices}') price
    WHERE c->>'packageId'=pid::text AND (c->>'revision')::integer=published.revision
      AND price->>'term'=deal.term AND price->>'market'=deal.region
      AND price->>'currency'=CASE WHEN deal.region='EG' THEN 'EGP' ELSE 'USD' END
      AND (price->>'amountMinor')::integer>0;
    IF total<>1 THEN RAISE EXCEPTION 'PRICE_UNAVAILABLE'; END IF;
  ELSE
    IF cmd-ARRAY['action','id','revision','requestId']<>'{}'::jsonb OR cmd->>'id' IS NULL
    THEN RAISE EXCEPTION 'INVALID_COMMAND'; END IF;
    PERFORM pg_advisory_xact_lock(214,hashtext(((cmd->>'id')::uuid)::text));
    SELECT * INTO deal FROM billing.package_deals z WHERE z.id=(cmd->>'id')::uuid
      ORDER BY z.revision DESC LIMIT 1;
    IF NOT FOUND OR NOT deal.enabled OR deal.kind<>'coupon'
      OR deal.revision<>(cmd->>'revision')::integer
      OR NOT EXISTS(SELECT FROM billing.package_discount_events e WHERE e.deal_id=deal.id AND e.revision=deal.revision)
    THEN RAISE EXCEPTION 'DISCOUNT_CHANGED'; END IF;
    deal.revision:=deal.revision+1;
    deal.enabled:=false;
  END IF;

  INSERT INTO billing.package_deals(id,revision,kind,package_ids,term,region,bps,code,recipient,starts_at,ends_at,periods,enabled,max_uses)
    VALUES(deal.id,deal.revision,deal.kind,deal.package_ids,deal.term,deal.region,deal.bps,deal.code,deal.recipient,deal.starts_at,deal.ends_at,deal.periods,deal.enabled,deal.max_uses);
  INSERT INTO billing.package_discount_events(request_id,author_id,command,deal_id,revision)
    VALUES(req,actor,cmd,deal.id,deal.revision);
  RETURN jsonb_build_object('id',deal.id,'revision',deal.revision);
END $card$;
REVOKE ALL ON FUNCTION public.package_discount_command(jsonb) FROM PUBLIC,anon,authenticated,service_role;
$package_layer_discounts$;

  EXECUTE $package_layer_checkout$
-- Isolated proposal after package_account. No client role receives an entry point.
-- One confirmation for a signed-in buyer. A positive balance still requires verified funds.
CREATE FUNCTION billing.confirm_package_checkout(qid uuid, principal uuid, market text, permitted uuid[])
RETURNS bigint LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $checkout$
DECLARE
  due bigint;
  line_count integer;
  granted integer;
  existing boolean;
BEGIN
  PERFORM pg_advisory_xact_lock(213,hashtext(qid::text));
  existing := EXISTS (SELECT FROM billing.package_confirmed_prices WHERE selection_id=qid);
  due := billing.accept_package_quote(qid,principal,market,permitted);
  IF due > 0 THEN RETURN due; END IF;
  IF due IS DISTINCT FROM 0 OR NOT EXISTS (
    SELECT FROM billing.package_confirmed_prices p
    JOIN billing.package_deals d ON (d.id,d.revision)=(p.coupon_id,p.coupon_revision)
    WHERE p.selection_id=qid AND p.total_minor=0 AND d.bps=10000 AND d.kind='coupon'
  ) THEN RAISE EXCEPTION 'DISCOUNT_NOT_CONFIRMED'; END IF;

  SELECT count(*), count(a.source_line) INTO line_count,granted
    FROM billing.package_selection_lines l
    LEFT JOIN billing.package_activations a ON a.selection_id=l.selection_id
      AND a.source_line=l.source_line AND a.evidence_id=l.source_line
    WHERE l.selection_id=qid;
  IF line_count=0 THEN RAISE EXCEPTION 'PACKAGE_EMPTY'; END IF;
  IF existing THEN
    IF granted=line_count THEN RETURN 0; END IF;
    RAISE EXCEPTION 'PACKAGE_ACTIVATION_CONFLICT';
  END IF;

  -- The unique immutable selection line is the evidence for a full waiver.
  -- Existing triggers check eligibility again and record duration and rights.
  INSERT INTO billing.package_activations(selection_id,source_line,evidence_id)
    SELECT qid,l.source_line,l.source_line
    FROM billing.package_selection_lines l WHERE l.selection_id=qid ORDER BY l.source_line;
  GET DIAGNOSTICS granted = ROW_COUNT;
  IF granted<>line_count THEN RAISE EXCEPTION 'PACKAGE_ACTIVATION_CONFLICT'; END IF;
  RETURN 0;
END $checkout$;
REVOKE ALL ON FUNCTION billing.confirm_package_checkout(uuid,uuid,text,uuid[])
  FROM PUBLIC,anon,authenticated,service_role;

-- Student confirmation is limited to a fully waived quote. No client grants here.
CREATE FUNCTION public.package_discount_confirm(quote_id uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $waive$
DECLARE
  actor uuid:=auth.uid();
  claims jsonb:=auth.jwt();
  proof jsonb;
  market text;
  shown bigint;
  permitted uuid[];
BEGIN
  IF actor IS NULL OR claims->>'role' IS DISTINCT FROM 'authenticated'
     OR coalesce(claims->>'is_anonymous','false')<>'false'
  THEN RAISE EXCEPTION 'PACKAGE_ACCOUNT_REQUIRED' USING ERRCODE='42501'; END IF;
  PERFORM billing.commerce_assert_identity(actor);
  IF billing.commercial_account_allowed(actor) IS NOT TRUE
  THEN RAISE EXCEPTION 'PACKAGE_ACCOUNT_REQUIRED' USING ERRCODE='42501'; END IF;

  PERFORM pg_advisory_xact_lock(213,hashtext(quote_id::text));
  SELECT q.region,q.shown_minor,q.allocation INTO market,shown,proof
    FROM billing.package_quotes q WHERE q.id=quote_id AND q.buyer=actor FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'QUOTE_UNAVAILABLE'; END IF;
  -- Fail before recording a use, and roll back if the recomputed amount differs.
  IF shown IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'PACKAGE_SALES_PAUSED'; END IF;
  -- A confirmed right survives a later price or content change. For a new
  -- claim the quote must match the issued edition. Checkout also pins it
  -- against the active catalogue after locking the chosen packages.
  IF NOT EXISTS (SELECT FROM billing.package_confirmed_prices WHERE selection_id=quote_id) THEN
    PERFORM billing.require_issued_package_card(proof);
    -- Identity validation holds the buyer lock through commit. A second
    -- quote for this card and beneficiary must not spend another use.
    IF jsonb_array_length(proof)=1 AND EXISTS (
      SELECT FROM billing.package_confirmed_prices p
      JOIN billing.package_selections prior ON prior.id=p.selection_id
      JOIN billing.package_activations a ON a.selection_id=prior.id AND a.evidence_id=a.source_line
      JOIN billing.package_chosen_terms taken ON taken.selection_id=a.selection_id AND taken.source_line=a.source_line
      WHERE p.coupon_id=(proof#>>'{0,coupon,id}')::uuid AND p.total_minor=0
        AND prior.buyer=actor AND prior.id<>quote_id AND taken.beneficiary=(proof#>>'{0,beneficiaryId}')::uuid
    ) THEN RAISE EXCEPTION 'COUPON_UNAVAILABLE'; END IF;
  END IF;
  permitted:=array_prepend(actor,ARRAY(
    SELECT k.id FROM public.kids_profiles k WHERE k.parent_id=actor
      AND curriculum_private.child_allowed(actor,k.id) IS TRUE
  ));
  IF billing.confirm_package_checkout(quote_id,actor,market,permitted) IS DISTINCT FROM 0
  THEN RAISE EXCEPTION 'PACKAGE_SALES_PAUSED'; END IF;
  RETURN quote_id;
END $waive$;
REVOKE ALL ON FUNCTION public.package_discount_confirm(uuid)
  FROM PUBLIC,anon,authenticated,service_role;

-- Prepare one fully waived selection. The client supplies a card code and optional recipient, never the
-- price, region, purchaser, or number of redemptions. Nothing is reserved here.
CREATE FUNCTION public.package_discount_prepare(
  card_code text, recipient_id uuid
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $prepare$
DECLARE
  actor uuid:=auth.uid();
  claims jsonb:=auth.jwt();
  card billing.package_deals%ROWTYPE;
  edition billing.package_editor_events%ROWTYPE;
  offer billing.package_quotes%ROWTYPE;
  price jsonb;
  input_code text;
  base bigint;
  proof jsonb;
  at_time timestamptz;
  activated boolean;
  selected_package uuid;
  selected_revision integer;
  audience text;
  children jsonb;
BEGIN
  IF actor IS NULL OR claims->>'role' IS DISTINCT FROM 'authenticated'
     OR coalesce(claims->>'is_anonymous','false')<>'false'
  THEN RAISE EXCEPTION 'PACKAGE_ACCOUNT_REQUIRED' USING ERRCODE='42501'; END IF;
  PERFORM billing.commerce_assert_identity(actor);
  IF billing.commercial_account_allowed(actor) IS NOT TRUE
  THEN RAISE EXCEPTION 'PACKAGE_ACCOUNT_REQUIRED' USING ERRCODE='42501'; END IF;
  IF card_code IS NULL OR octet_length(card_code)>80
  THEN RAISE EXCEPTION 'COUPON_UNAVAILABLE'; END IF;
  input_code:=upper(btrim(card_code));
  IF input_code !~ '^[A-F0-9]{32}$' THEN RAISE EXCEPTION 'COUPON_UNAVAILABLE'; END IF;

  -- Resolve the edition from the immutable issue event, never a client price or market.
  SELECT d.* INTO card FROM billing.package_deals d
    JOIN billing.package_discount_events e ON e.deal_id=d.id AND e.revision=d.revision
    WHERE d.code=input_code AND e.command->>'action'='issue' AND d.bps=10000 AND d.kind='coupon'
      AND d.package_ids=ARRAY[(e.command->>'packageId')::uuid]
      AND d.term=e.command->>'term' AND d.region=e.command->>'market'
      AND (d.recipient IS NULL OR (d.recipient=actor AND coalesce(recipient_id,actor)=actor));
  IF NOT FOUND THEN RAISE EXCEPTION 'COUPON_UNAVAILABLE'; END IF;
  selected_package:=card.package_ids[1];
  SELECT (e.command->>'revision')::integer INTO STRICT selected_revision
    FROM billing.package_discount_events e WHERE e.deal_id=card.id AND e.revision=card.revision;
  SELECT * INTO STRICT edition FROM billing.package_editor_events
    WHERE package_id=selected_package AND revision=selected_revision;

  IF recipient_id IS NULL THEN
    audience:=CASE WHEN billing.package_is_family(edition.document) OR card.recipient IS NOT NULL
      THEN 'self' ELSE billing.package_audience(edition.document) END;
    IF audience IN ('child','either') THEN
      -- A stopped card can still recover a completed activation for this account.
      IF NOT EXISTS (SELECT FROM billing.package_active_deals(clock_timestamp()) d
          WHERE d.id=card.id AND d.revision=card.revision
          AND (d.max_uses IS NULL OR d.max_uses>(SELECT count(*) FROM billing.package_confirmed_prices p WHERE p.coupon_id=d.id)))
         AND NOT EXISTS (SELECT FROM billing.package_confirmed_prices p
           JOIN billing.package_selections s ON s.id=p.selection_id
           JOIN billing.package_activations a ON a.selection_id=s.id AND a.evidence_id=a.source_line
           WHERE p.coupon_id=card.id AND s.buyer=actor AND p.total_minor=0)
      THEN RAISE EXCEPTION 'COUPON_UNAVAILABLE'; END IF;
      SELECT coalesce(jsonb_agg(jsonb_build_object('id',k.id,'name',k.display_name)
        ORDER BY k.display_name,k.id),'[]'::jsonb) INTO children
        FROM public.kids_profiles k WHERE k.parent_id=actor
          AND curriculum_private.child_allowed(actor,k.id) IS TRUE;
      IF audience='child' OR children<>'[]'::jsonb THEN
        RETURN jsonb_build_object('kind','choose','children',children,'allowSelf',audience='either');
      END IF;
    END IF;
    recipient_id:=actor;
  END IF;
  IF billing.package_recipient_ok(actor,recipient_id,edition.document) IS NOT TRUE
     OR (recipient_id<>actor AND NOT EXISTS(SELECT FROM public.kids_profiles
       WHERE id=recipient_id AND parent_id=actor))
  THEN RAISE EXCEPTION 'INVALID_BENEFICIARY'; END IF;

  PERFORM pg_advisory_xact_lock(218,hashtext(actor::text||':'||card.id::text||':'||recipient_id::text));
  at_time:=clock_timestamp();
  SELECT q.* INTO offer FROM billing.package_quotes q
    JOIN billing.package_confirmed_prices p ON p.selection_id=q.id
    JOIN billing.package_activations a ON a.selection_id=q.id AND a.evidence_id=a.source_line
    WHERE q.buyer=actor AND p.coupon_id=card.id AND p.coupon_revision=card.revision
      AND q.region=card.region AND p.total_minor=0 AND jsonb_array_length(q.allocation)=1
      AND q.allocation#>>'{0,beneficiaryId}'=recipient_id::text
      AND q.allocation#>>'{0,packageId}'=selected_package::text
      AND q.allocation#>>'{0,revision}'=selected_revision::text
    ORDER BY q.created_at DESC,q.id LIMIT 1;
  activated:=FOUND;
  IF activated THEN
    base:=(offer.allocation#>>'{0,original}')::bigint;
  ELSE
    IF NOT EXISTS(SELECT FROM billing.package_active_deals(at_time) d
      WHERE d.id=card.id AND d.revision=card.revision)
      OR (card.max_uses IS NOT NULL AND card.max_uses<=(SELECT count(*) FROM
        billing.package_confirmed_prices WHERE coupon_id=card.id))
    THEN RAISE EXCEPTION 'COUPON_UNAVAILABLE'; END IF;
    SELECT p INTO price FROM jsonb_array_elements(billing.package_catalog(card.region)) c
      CROSS JOIN LATERAL jsonb_array_elements(c#>'{draft,prices}') p
      WHERE c->>'packageId'=selected_package::text AND (c->>'revision')::integer=selected_revision
        AND p->>'term'=card.term AND p->>'market'=card.region
        AND p->>'currency'=CASE WHEN card.region='EG' THEN 'EGP' ELSE 'USD' END;
    IF NOT FOUND THEN RAISE EXCEPTION 'DISCOUNT_EDITION_CHANGED'; END IF;
    IF billing.package_is_family(edition.document) AND billing.package_family_active(actor)
      OR (card.term='permanent' AND EXISTS(SELECT FROM jsonb_array_elements_text(edition.document->'courses') course
        WHERE billing.package_owned(actor,recipient_id,course)))
    THEN RAISE EXCEPTION 'ALREADY_OWNED'; END IF;
    base:=(price->>'amountMinor')::bigint;
    IF base IS NULL OR base<=0 THEN RAISE EXCEPTION 'PRICE_UNAVAILABLE'; END IF;
    proof:=jsonb_build_array(jsonb_build_object('packageId',selected_package,'revision',selected_revision,
      'term',card.term,'beneficiaryId',recipient_id,'original',base,'bundle',NULL,'bundleOff',0,
      'coupon',jsonb_build_object('id',card.id,'revision',card.revision),
      'couponOff',base,'final',0,'renewal',NULL,'afterCoupon',NULL));
    PERFORM billing.require_issued_package_card(proof);
    SELECT q.* INTO offer FROM billing.package_quotes q WHERE q.buyer=actor
      AND q.region=card.region AND q.shown_minor=0 AND q.allocation=proof AND q.expires_at>at_time
      ORDER BY q.created_at DESC,q.id LIMIT 1;
    IF NOT FOUND THEN
      INSERT INTO billing.package_quotes(id,buyer,region,allocation,shown_minor,created_at,expires_at)
        VALUES(gen_random_uuid(),actor,card.region,proof,0,at_time,least(card.ends_at,at_time+interval '15 minutes'))
        RETURNING * INTO offer;
    END IF;
  END IF;
  RETURN jsonb_build_object('kind',CASE WHEN activated THEN 'activated' ELSE 'preview' END,'quoteId',offer.id,'activated',activated,
    'name',edition.document->>'name','beneficiaryId',recipient_id,'term',card.term,
    'family',billing.package_is_family(edition.document),
    'recipientName',CASE WHEN recipient_id<>actor THEN (
      SELECT k.display_name FROM public.kids_profiles k WHERE k.id=recipient_id AND k.parent_id=actor) END,
    'names',coalesce((SELECT jsonb_object_agg(t.key,t.value->>'name') FROM jsonb_each(
      coalesce(edition.document->'translations','{}'::jsonb)) t
      WHERE t.key IN ('ar-EG','ar-MSA','ar-Gulf','en') AND btrim(t.value->>'name')<>''),'{}'::jsonb),
    'originalMinor',base,'discountMinor',base,'totalMinor',0,
    'currency',CASE WHEN card.region='EG' THEN 'EGP' ELSE 'USD' END,
    'expiresAt',CASE WHEN NOT activated THEN offer.expires_at END);
END $prepare$;
REVOKE ALL ON FUNCTION public.package_discount_prepare(text,uuid)
  FROM PUBLIC,anon,authenticated,service_role;
$package_layer_checkout$;

  EXECUTE $package_layer_month_order$
-- Disposable PostgreSQL fixture only. No endpoint, price editing, or live sale.
-- Install after the recorded account reader. The caller owns the transaction.
ALTER TABLE billing.commerce_orders
 DROP CONSTRAINT commerce_orders_method_check,
 ADD CONSTRAINT commerce_orders_method_check CHECK(method<>'paymob' AND (method<>'stripe' OR package='catalogue')),
 DROP CONSTRAINT commerce_orders_package_check,
 ADD CONSTRAINT commerce_orders_package_check CHECK(package IN
 ('pro','pro_plus','kids','technical','academic','lifetime_course','question_topup','catalogue')),
 ADD COLUMN package_selection_id uuid REFERENCES billing.package_confirmed_prices(selection_id),
 ADD CONSTRAINT catalogue_binding CHECK (
    (package<>'catalogue' AND package_selection_id IS NULL)
 OR (package='catalogue' AND package_selection_id IS NOT NULL
     AND commercial_purchase_id IS NULL AND group_id IS NULL AND offer_id IS NULL
     AND billing_interval IN ('month','year','custom') AND duration_days IS NULL AND requested_start IS NULL
     AND start_rule='confirmation' AND final_minor>0 AND method IN ('instapay','wallet','bank','stripe')));

CREATE UNIQUE INDEX package_active_order ON billing.commerce_orders(package_selection_id)
 WHERE package_selection_id IS NOT NULL AND review_status<>'cancelled';

-- Payment sessions are unique on both sides of the binding. An event cannot fund two orders.
CREATE UNIQUE INDEX package_stripe_session ON billing.commerce_provider_references(order_id)
 WHERE provider='stripe' AND order_id IS NOT NULL;
CREATE UNIQUE INDEX package_stripe_event ON billing.commerce_provider_references(event_id)
 WHERE provider='stripe' AND event_id IS NOT NULL;

-- Only a proven end to a reservation can release a limited coupon.
-- Never rewrite prices, allocations or the record of the original confirmation.
CREATE TABLE billing.package_coupon_releases (
 selection_id uuid PRIMARY KEY REFERENCES billing.package_confirmed_prices(selection_id),
 order_id uuid NOT NULL UNIQUE REFERENCES billing.commerce_orders(id),
 refund_id uuid NOT NULL UNIQUE REFERENCES billing.commerce_refunds(id),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE billing.package_coupon_releases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON billing.package_coupon_releases FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER immutable_coupon_release BEFORE UPDATE OR DELETE OR TRUNCATE ON billing.package_coupon_releases
 FOR EACH STATEMENT EXECUTE FUNCTION billing.package_editor_immutable();

-- A price is immutable. Releasing a reservation must not erase the old price.
-- Quote and acceptance share this count. Acceptance also holds lock 214 for the coupon.
CREATE FUNCTION billing.package_coupon_uses(coupon uuid) RETURNS bigint
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $uses$
DECLARE
 total bigint;
 candidate record;
BEGIN
 SELECT count(*) INTO total FROM billing.package_confirmed_prices price
 WHERE price.coupon_id=coupon AND NOT EXISTS (
   SELECT FROM billing.package_coupon_releases released WHERE released.selection_id=price.selection_id
 );
 -- Count each selection once. An order being reviewed or bound in another
 -- transaction stays reserved. Check its evidence again AFTER locking it.
 FOR candidate IN
   SELECT o.id,o.package_selection_id AS sid,o.review_status
   FROM billing.package_confirmed_prices p
   JOIN billing.commerce_orders o ON o.package_selection_id=p.selection_id
   JOIN billing.package_deals d ON d.id=p.coupon_id AND d.revision=p.coupon_revision
   WHERE p.coupon_id=coupon AND p.total_minor>0 AND d.bps<10000 AND d.kind='coupon'
     AND NOT EXISTS(SELECT FROM billing.package_coupon_releases released WHERE released.selection_id=p.selection_id)
     AND (o.review_status='cancelled' OR
       (o.expires_at<=clock_timestamp() AND
        ((o.method='stripe' AND o.review_status IN ('pending','expired'))
         OR (o.method IN ('bank','instapay','wallet') AND o.review_status IN ('awaiting_receipt','pending','more_info','expired','rejected')))))
     AND NOT EXISTS (SELECT FROM billing.commerce_orders x WHERE x.package_selection_id=p.selection_id AND x.id<>o.id)
   ORDER BY o.id FOR UPDATE OF o SKIP LOCKED
 LOOP
   IF (candidate.review_status='rejected' OR
       NOT EXISTS (SELECT FROM billing.commerce_receipts r WHERE r.order_id=candidate.id))
      AND NOT EXISTS (SELECT FROM billing.commerce_allocations a WHERE a.order_id=candidate.id)
      AND NOT EXISTS (SELECT FROM billing.commerce_provider_references f WHERE f.order_id=candidate.id
        AND NOT (f.provider='stripe' AND f.state='expired_unpaid' AND f.verified_at IS NOT NULL
                 AND f.payment_id IS NULL AND f.event_id IS NULL))
      AND NOT EXISTS (SELECT FROM billing.commerce_audit a WHERE a.target_id=candidate.id
        AND a.action='package_stripe_review')
      AND NOT EXISTS (SELECT FROM billing.package_activations g WHERE g.selection_id=candidate.sid)
      AND NOT EXISTS (SELECT FROM billing.commerce_orders x WHERE x.package_selection_id=candidate.sid AND x.id<>candidate.id)
   THEN total:=total-1; END IF;
 END LOOP;
 RETURN total;
END $uses$;
REVOKE ALL ON FUNCTION billing.package_coupon_uses(uuid) FROM PUBLIC,anon,authenticated,service_role;

DO $coupon_count$
DECLARE
 x record;
 original text;
 replacement text;
 old_def text;
 next_def text;
 prior_owner oid;
 prior_acl aclitem[];
BEGIN
 FOR x IN SELECT * FROM (VALUES
  ('billing.package_pricing_context(uuid,uuid[],text,jsonb,text)'::regprocedure,'(SELECT count(*) FROM billing.package_confirmed_prices z WHERE z.coupon_id=d.id)'),
  ('billing.confirm_package_price(uuid,uuid,text,uuid[],jsonb)'::regprocedure,'(SELECT count(*) FROM billing.package_confirmed_prices WHERE coupon_id=d.id)')
 ) AS changes(target,base)
 LOOP
   original:=x.base;
   replacement:='billing.package_coupon_uses(d.id)';
   SELECT pg_get_functiondef(oid),proowner,proacl INTO STRICT old_def,prior_owner,prior_acl
     FROM pg_proc WHERE oid=x.target AND NOT prosecdef;
   next_def:=replace(old_def,original,replacement);
   IF length(old_def)-length(replace(old_def,original,''))<>length(original)
      OR strpos(old_def,replacement)>0
   THEN RAISE EXCEPTION 'PACKAGE_COUPON_BASELINE'; END IF;
   EXECUTE next_def;
   IF NOT EXISTS (SELECT FROM pg_proc WHERE oid=x.target AND NOT prosecdef AND proowner=prior_owner
     AND proacl IS NOT DISTINCT FROM prior_acl AND pg_get_functiondef(oid)=next_def)
   THEN RAISE EXCEPTION 'PACKAGE_COUPON_ACCESS'; END IF;
 END LOOP;
END $coupon_count$;

-- Preserve the existing receipt procedure and its exact owner/ACL.
DO $guard_receipt$
DECLARE
  target regprocedure:='public.commerce_receipt(uuid,text,jsonb)'::regprocedure;
  marker text:=$anchor$IF p_action='read' THEN RETURN$anchor$;
  guarded text:=$anchor$IF o.method='stripe' THEN RAISE EXCEPTION 'CARD_RECEIPT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF o.package_selection_id IS NOT NULL AND p_action IN ('authorize','attach')
    AND o.review_status NOT IN ('confirmed','refunded') AND o.expires_at<=clock_timestamp()
 THEN RAISE EXCEPTION 'COMMERCE_RECEIPT_ORDER_CLOSED'; END IF;
 IF p_action='read' THEN RETURN$anchor$;
  body text:=pg_get_functiondef(target);
  changed text:=replace(body,marker,guarded);
  owner_id oid;
  permissions aclitem[];
BEGIN
  SELECT proowner,proacl INTO STRICT owner_id,permissions FROM pg_proc WHERE oid=target AND prosecdef;
  IF length(body)-length(replace(body,marker,''))<>length(marker)
     OR strpos(body,guarded)>0
  THEN RAISE EXCEPTION 'PACKAGE_RECEIPT_BASELINE'; END IF;
  EXECUTE changed;
  IF NOT EXISTS(SELECT FROM pg_proc WHERE oid=target AND prosecdef AND proowner=owner_id
        AND proacl IS NOT DISTINCT FROM permissions AND pg_get_functiondef(oid)=changed)
  THEN RAISE EXCEPTION 'PACKAGE_RECEIPT_ACCESS'; END IF;
END $guard_receipt$;

-- A single selection fixes the buyer and the price. A customer cannot repoint
-- a paid order or turn an older SKU into an order for these lines.
-- This is an order label, never an entitlement clock. The legacy one_time
-- category is reserved for commercial purchases by migration 0030.
CREATE FUNCTION billing.package_order_interval(selection uuid) RETURNS text
LANGUAGE sql STABLE STRICT SECURITY INVOKER SET search_path='' AS $interval$
 SELECT CASE WHEN bool_and(term='month') THEN 'month'
             WHEN bool_and(term='year') THEN 'year'
             WHEN count(*)>0 THEN 'custom' END
 FROM billing.package_chosen_terms WHERE selection_id=selection;
$interval$;
REVOKE ALL ON FUNCTION billing.package_order_interval(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION billing.check_package_month_order() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $bind$
BEGIN
 IF TG_OP='UPDATE' AND NEW.package_selection_id IS DISTINCT FROM OLD.package_selection_id
 THEN RAISE EXCEPTION 'PACKAGE_SELECTION_IMMUTABLE'; END IF;
 IF NEW.package_selection_id IS NULL THEN RETURN NEW; END IF;
 IF NEW.method='stripe' AND NEW.review_status NOT IN ('pending','expired','cancelled','confirmed','refunded')
 THEN RAISE EXCEPTION 'CARD_REVIEW_FORBIDDEN'; END IF;
 IF TG_OP='UPDATE' THEN
   -- Once a rejected transfer times out, its receipt cannot become payable
   -- after another buyer has used the released discount.
   IF OLD.method IN ('instapay','bank','wallet') AND OLD.review_status='rejected'
      AND OLD.expires_at<=clock_timestamp()
      AND NEW.review_status NOT IN ('rejected','expired','cancelled')
      AND NOT EXISTS (SELECT FROM billing.commerce_allocations a WHERE a.order_id=OLD.id)
   THEN RAISE EXCEPTION 'PACKAGE_ORDER_EXPIRED'; END IF;
   -- Account erasure clears contact and parameters together. It never
   -- changes the payer, the selection, the method or the amount.
   IF ROW(NEW.user_id,NEW.original_minor,NEW.final_minor,NEW.currency,NEW.method,NEW.billing_interval)
      IS DISTINCT FROM ROW(OLD.user_id,OLD.original_minor,OLD.final_minor,OLD.currency,OLD.method,OLD.billing_interval)
      OR (NEW.recipient_email IS DISTINCT FROM OLD.recipient_email
          AND (NEW.recipient_email IS DISTINCT FROM '' OR NEW.parameters IS DISTINCT FROM '{}'::jsonb))
   THEN RAISE EXCEPTION 'PACKAGE_ORDER_MISMATCH'; END IF;
   RETURN NEW;
 END IF;
 IF NOT EXISTS (
    SELECT FROM billing.package_selections s
    JOIN billing.package_confirmed_prices p ON p.selection_id=s.id
    JOIN auth.users u ON u.id=s.buyer
    WHERE s.id=NEW.package_selection_id AND s.buyer=NEW.user_id
      AND lower(btrim(u.email))=NEW.recipient_email
      AND NEW.currency=CASE s.region WHEN 'EG' THEN 'EGP' WHEN 'INTL' THEN 'USD' END
      AND p.total_minor=NEW.final_minor
      AND NEW.original_minor=(SELECT sum((x->>'original')::bigint) FROM jsonb_array_elements(p.terms) x)
      AND (SELECT count(*) FROM billing.package_chosen_terms l WHERE l.selection_id=s.id
        AND l.term IN ('month','year','permanent') AND l.price->>'currency'=NEW.currency)=jsonb_array_length(p.terms)
      AND NEW.billing_interval=billing.package_order_interval(s.id)
      AND jsonb_array_length(p.terms)>0
 ) THEN RAISE EXCEPTION 'PACKAGE_ORDER_MISMATCH'; END IF;
 -- A card session and its order share one cutoff. Receipt-based rails keep the normal deadline.
 IF NEW.method='stripe' THEN
   NEW.expires_at:=date_trunc('second',least(NEW.expires_at,NEW.created_at+interval '23 hours'));
 END IF;
 RETURN NEW;
END $bind$;
REVOKE ALL ON FUNCTION billing.check_package_month_order() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER package_month_order_guard BEFORE INSERT OR UPDATE OF package_selection_id,user_id,review_status,
 recipient_email,original_minor,final_minor,currency,method,billing_interval ON billing.commerce_orders
 FOR EACH ROW EXECUTE FUNCTION billing.check_package_month_order();

-- Alternative to monthly_receipt_review.sql for this disposable fixture.
-- Never install both patches to the private confirmation command.
CREATE FUNCTION billing.package_timely_proof(target uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $proof$
 SELECT EXISTS (
    SELECT FROM billing.commerce_orders o
    JOIN billing.commerce_receipts r ON r.order_id=o.id AND r.user_id=o.user_id AND r.attached_by=o.user_id
    JOIN storage.objects f ON f.bucket_id='commerce-receipts' AND f.name=r.storage_path
    WHERE o.id=target AND o.package='catalogue' AND o.package_selection_id IS NOT NULL
      AND o.billing_interval=billing.package_order_interval(o.package_selection_id)
      AND o.method IN ('instapay','bank','wallet')
      AND o.review_status IN ('pending','more_info','confirmed')
      AND r.storage_path=o.id::text||'/'||r.id::text
      AND r.created_at>=o.created_at AND r.created_at<o.expires_at
      AND NOT EXISTS (SELECT FROM billing.commerce_receipts newer
                       WHERE newer.order_id=o.id AND newer.id<>r.id AND newer.created_at>=r.created_at)
 );
$proof$;
REVOKE ALL ON FUNCTION billing.package_timely_proof(uuid) FROM PUBLIC,anon,authenticated,service_role;
DO $package_review$
DECLARE
 target regprocedure:='billing.commerce_previous_simple_command(text,jsonb)'::regprocedure;
 original text:=$old$OR o.expires_at<=now() THEN RAISE EXCEPTION 'COMMERCE_ORDER_NOT_CONFIRMABLE';$old$;
 candidate text:=$new$OR ((o.expires_at<=now() OR
        (o.package_selection_id IS NOT NULL AND o.expires_at<=clock_timestamp())) AND NOT coalesce((
        o.package_selection_id IS NOT NULL AND billing.package_timely_proof(o.id)
        AND p_data->>'group_id' IS NULL AND jsonb_array_length(p_data->'allocations')=1
        AND (p_data->>'amount_minor')::bigint=o.final_minor
        AND (r.value->>'amount_minor')::bigint=o.final_minor
        AND NOT EXISTS (SELECT FROM billing.commerce_allocations applied WHERE applied.order_id=o.id)
      ),false)) THEN RAISE EXCEPTION 'COMMERCE_ORDER_NOT_CONFIRMABLE';$new$;
 current_def text:=pg_get_functiondef(target);
 base_def text:=current_def;
 next_def text:=replace(base_def,original,candidate);
 prior_owner oid;
 prior_acl aclitem[];
BEGIN
 SELECT proowner,proacl INTO STRICT prior_owner,prior_acl FROM pg_proc WHERE oid=target AND prosecdef;
 IF encode(sha256(convert_to(replace(base_def,chr(13)||chr(10),chr(10)),'UTF8')),'hex')
      <>'8672a38ff13d8a590a41a3f552b3f088e3220ef8ff0cfaadb6e683485569cfe4'
    OR length(base_def)-length(replace(base_def,original,''))<>length(original)
    OR next_def=current_def
    OR NOT has_table_privilege(prior_owner,'storage.objects','SELECT')
 THEN RAISE EXCEPTION 'PACKAGE_REVIEW_BASELINE'; END IF;
 EXECUTE next_def;
 IF NOT EXISTS (SELECT FROM pg_proc WHERE oid=target AND prosecdef AND proowner=prior_owner
    AND proacl IS NOT DISTINCT FROM prior_acl AND pg_get_functiondef(oid)=next_def)
 THEN RAISE EXCEPTION 'PACKAGE_REVIEW_ACCESS'; END IF;
END $package_review$;

ALTER FUNCTION billing.commerce_activate(uuid) RENAME TO commerce_activate_previous;
CREATE FUNCTION billing.commerce_activate(p_order uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $activate$
DECLARE o billing.commerce_orders%ROWTYPE; n integer; paid integer;
BEGIN
 SELECT * INTO o FROM billing.commerce_orders WHERE id=p_order FOR UPDATE;
 IF o.package_selection_id IS NULL THEN
   RETURN billing.commerce_activate_previous(p_order);
 END IF;
 IF o.review_status<>'confirmed' OR o.user_id IS NULL THEN RETURN NULL; END IF;
 PERFORM billing.commerce_assert_identity(o.user_id);
 PERFORM billing.commercial_lock(o.user_id);
 IF o.recipient_email='' OR o.confirmed_at IS NULL
    OR billing.commercial_account_allowed(o.user_id) IS NOT TRUE
    OR NOT EXISTS (SELECT FROM billing.package_confirmed_prices p
       JOIN billing.package_selections s ON s.id=p.selection_id
       WHERE s.id=o.package_selection_id AND s.buyer=o.user_id AND p.total_minor=o.final_minor)
    OR (SELECT coalesce(sum(amount_minor),0) FROM billing.commerce_allocations WHERE order_id=o.id)<>o.final_minor
    OR EXISTS (SELECT FROM billing.commerce_allocations a JOIN billing.commerce_payments f ON f.id=a.payment_id
       WHERE a.order_id=o.id AND (f.user_id IS DISTINCT FROM o.user_id OR f.group_id IS NOT NULL
       OR f.currency<>o.currency OR f.method<>o.method OR (o.method<>'stripe' AND f.confirmed_by IS NULL)
       OR a.amount_minor>f.amount_minor))
    OR (o.method='stripe' AND NOT EXISTS(
       SELECT FROM billing.commerce_provider_references proof
       JOIN billing.commerce_payments pay ON pay.id=proof.payment_id
       JOIN billing.commerce_allocations a ON a.order_id=proof.order_id AND a.payment_id=pay.id
       WHERE proof.provider='stripe' AND proof.order_id=o.id AND proof.state='paid'
         AND proof.event_id IS NOT NULL AND proof.verified_at IS NOT NULL
         AND pay.confirmed_by IS NULL AND pay.received_at>=date_trunc('second',o.created_at)
         AND pay.received_at<o.expires_at AND pay.amount_minor=o.final_minor AND a.amount_minor=o.final_minor
         AND NOT EXISTS (SELECT FROM billing.commerce_allocations x WHERE x.payment_id=pay.id AND x.order_id<>o.id)
    ))
    OR EXISTS (SELECT FROM billing.commerce_refunds WHERE order_id=o.id)
 THEN RAISE EXCEPTION 'PACKAGE_PAYMENT_MISMATCH'; END IF;

 -- Stable identifiers for reconciliation only. Evidence comes from verified funds above.
 SELECT count(*), count(a.evidence_id) INTO n,paid
 FROM billing.package_selection_lines l
 LEFT JOIN billing.package_activations a ON a.source_line=l.source_line
   AND a.selection_id=l.selection_id
   AND a.evidence_id=left(encode(sha256(uuid_send(o.id)||uuid_send(l.source_line)),'hex'),32)::uuid
 WHERE l.selection_id=o.package_selection_id;
 IF n=0 THEN RAISE EXCEPTION 'PACKAGE_EMPTY'; END IF;
 IF paid=n THEN RETURN o.id; END IF;
 IF paid<>0 OR EXISTS (SELECT FROM billing.package_activations WHERE selection_id=o.package_selection_id)
 THEN RAISE EXCEPTION 'PACKAGE_ACTIVATION_CONFLICT'; END IF;
 IF o.method<>'stripe' AND clock_timestamp()>=o.expires_at AND (
       NOT billing.package_timely_proof(o.id) OR
       (SELECT count(*) FROM billing.commerce_allocations s WHERE s.order_id=o.id)<>1 OR
       NOT EXISTS (SELECT FROM billing.commerce_allocations s JOIN billing.commerce_payments p ON p.id=s.payment_id
          WHERE s.order_id=o.id AND s.amount_minor=o.final_minor AND p.amount_minor=o.final_minor)) THEN RAISE EXCEPTION 'PACKAGE_ORDER_EXPIRED'; END IF;
 INSERT INTO billing.package_activations(selection_id,source_line,evidence_id)
 SELECT l.selection_id,l.source_line,
    left(encode(sha256(uuid_send(o.id)||uuid_send(l.source_line)),'hex'),32)::uuid
 FROM billing.package_selection_lines l WHERE l.selection_id=o.package_selection_id ORDER BY l.source_line;
 RETURN o.id;
END $activate$;
REVOKE ALL ON FUNCTION billing.commerce_activate(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Private entry point. Only the test service owner can call it, and only
-- while carrying the authenticated buyer's identity. The price is never input.
CREATE TABLE billing.package_order_control(
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),enabled boolean NOT NULL DEFAULT false
);
ALTER TABLE billing.package_order_control ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON billing.package_order_control FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO billing.package_order_control(singleton) VALUES(true);

-- Reuse exactly the same currency and configuration check on display and on purchase.
CREATE FUNCTION billing.package_accepts_method(channel billing.commerce_methods, denomination text)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path='' AS $accept$
 SELECT (channel).enabled AND (channel).code IN ('instapay','wallet','bank','stripe')
   AND denomination=ANY((channel).currencies)
   AND ((channel).code='stripe' OR
     (nullif(btrim((channel).destination),'') IS NOT NULL AND nullif(btrim((channel).instructions),'') IS NOT NULL));
$accept$;
REVOKE ALL ON FUNCTION billing.package_accepts_method(billing.commerce_methods,text)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION billing.prepare_package_month_order(choice uuid, rail text, request_id uuid, path_titles jsonb DEFAULT '[]'::jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $prepare$
DECLARE
 buyer_id uuid := auth.uid();
 email_address text;
 market_code text;
 permitted uuid[];
 key_text text;
 recovery_until timestamptz;
 prior billing.commerce_orders%ROWTYPE;
 channel billing.commerce_methods%ROWTYPE;
 denomination text;
 due bigint;
 gross bigint;
 order_id uuid;
 entry jsonb;
BEGIN
 IF buyer_id IS NULL OR choice IS NULL OR request_id IS NULL OR rail IS NULL
 THEN RAISE EXCEPTION 'PACKAGE_ORDER_UNAVAILABLE'; END IF;
 key_text:=buyer_id::text||':'||request_id::text;
 PERFORM pg_advisory_xact_lock(hashtextextended('commerce-key:'||key_text,0));
 PERFORM billing.commercial_lock(buyer_id);
 email_address:=billing.commerce_assert_identity(buyer_id);
 IF billing.commercial_account_allowed(buyer_id) IS NOT TRUE
 THEN RAISE EXCEPTION 'PACKAGE_ORDER_UNAVAILABLE'; END IF;
 PERFORM pg_advisory_xact_lock(213,hashtext(choice::text));
 SELECT * INTO prior FROM billing.commerce_orders WHERE request_key=key_text;
 IF FOUND THEN
   IF prior.user_id IS DISTINCT FROM buyer_id OR prior.package_selection_id IS DISTINCT FROM choice
      OR prior.method IS DISTINCT FROM rail OR prior.recipient_email=''
   THEN RAISE EXCEPTION 'COMMERCE_RETRY_CONFLICT'; END IF;
 ELSE
   SELECT * INTO prior FROM billing.commerce_orders WHERE package_selection_id=choice
      AND review_status<>'cancelled';
   IF FOUND THEN
     IF prior.user_id IS DISTINCT FROM buyer_id OR prior.recipient_email=''
     THEN RAISE EXCEPTION 'PACKAGE_ORDER_UNAVAILABLE'; END IF;
     IF prior.method IS DISTINCT FROM rail THEN RAISE EXCEPTION 'PACKAGE_ORDER_EXISTS'; END IF;
   END IF;
 END IF;
 IF prior.id IS NOT NULL THEN
   IF path_titles IS NULL AND prior.request_key IS DISTINCT FROM key_text
   THEN RAISE EXCEPTION 'COMMERCE_RETRY_CONFLICT'; END IF;
   -- An open card session can still report a timely payment after order expiry.
   -- Recovery may locate that order, but must never initiate a replacement.
   IF path_titles IS NULL AND prior.method='stripe' AND prior.review_status IN ('pending','expired','cancelled')
      AND EXISTS (SELECT FROM billing.commerce_provider_references r
        WHERE r.provider='stripe' AND r.order_id=prior.id AND r.state='open' AND r.payment_id IS NULL)
   THEN RETURN prior.id; END IF;
   -- Keep rejected transfers available for a replacement receipt. A stale
   -- empty attempt must not display a destination or extend the old quote.
   IF prior.review_status NOT IN ('cancelled','confirmed','refunded')
      AND (prior.review_status='expired' OR prior.expires_at<=clock_timestamp())
      AND (prior.review_status='rejected' OR
           NOT EXISTS (SELECT FROM billing.commerce_receipts related WHERE related.order_id=prior.id))
      AND NOT EXISTS (SELECT FROM billing.commerce_allocations related WHERE related.order_id=prior.id)
   THEN RAISE EXCEPTION 'PACKAGE_ORDER_EXPIRED'; END IF;
   RETURN prior.id;
 END IF;
 -- Explicit SQL NULL is lookup only. Omitted titles still default to [] on a new order.
 -- The original request and this lookup hold the same buyer, key and quote locks.
 IF path_titles IS NULL THEN
   SELECT expires_at INTO recovery_until FROM billing.package_quotes
     WHERE id=choice AND buyer=buyer_id AND shown_minor>0 FOR UPDATE;
   IF recovery_until>clock_timestamp() THEN
     RAISE EXCEPTION 'PACKAGE_ATTEMPT_PENDING'
       USING DETAIL=floor(extract(epoch FROM recovery_until)*1000)::bigint::text;
   END IF;
   RAISE EXCEPTION 'PACKAGE_ATTEMPT_CLOSED';
 END IF;
 -- Never revive an abandoned discounted selection with a different key.
 -- The earlier key still leads to its own history. A new quote rechecks the limit.
 IF EXISTS (SELECT FROM billing.commerce_orders old_order
   JOIN billing.package_confirmed_prices price ON price.selection_id=old_order.package_selection_id
   WHERE price.selection_id=choice AND price.coupon_id IS NOT NULL AND old_order.review_status='cancelled')
 THEN RAISE EXCEPTION 'PACKAGE_ORDER_UNAVAILABLE'; END IF;
 PERFORM 1 FROM billing.commerce_control a JOIN billing.package_order_control b USING(singleton)
   WHERE a.singleton AND a.enabled AND b.enabled FOR SHARE OF a,b;
 IF NOT FOUND THEN RAISE EXCEPTION 'PACKAGE_SALES_PAUSED'; END IF;
 -- Confirm the offer and create its order together. A refused order
 -- rolls back the selection and coupon. Waivers use the card flow only.
 IF NOT EXISTS (SELECT FROM billing.package_confirmed_prices WHERE selection_id=choice) THEN
   SELECT q.region INTO market_code FROM billing.package_quotes q
   WHERE q.id=choice AND q.buyer=buyer_id AND q.shown_minor>0 AND q.expires_at>clock_timestamp()
   FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'PACKAGE_ORDER_UNAVAILABLE'; END IF;
   permitted:=array_prepend(buyer_id,ARRAY(
     SELECT k.id FROM public.kids_profiles k WHERE k.parent_id=buyer_id
       AND curriculum_private.child_allowed(buyer_id,k.id) IS TRUE
   ));
   IF coalesce(billing.confirm_package_checkout(choice,buyer_id,market_code,permitted),0)<=0
   THEN RAISE EXCEPTION 'PACKAGE_ORDER_UNAVAILABLE'; END IF;
   -- Only the first confirmation may name an existing multi-course path.
   -- Do not put the label in provider metadata, order parameters or the quote.
   IF jsonb_typeof(path_titles) IS DISTINCT FROM 'array'
   THEN RAISE EXCEPTION 'PATH_UNAVAILABLE'; END IF;
   IF jsonb_array_length(path_titles)>(SELECT count(*) FROM billing.package_path_labels WHERE selection_id=choice)
      OR EXISTS (SELECT FROM jsonb_array_elements(path_titles) p
                 GROUP BY (p->>'beneficiaryId')::uuid HAVING count(*)>1)
   THEN RAISE EXCEPTION 'PATH_UNAVAILABLE'; END IF;
   FOR entry IN SELECT value FROM jsonb_array_elements(path_titles) LOOP
     IF jsonb_typeof(entry) IS DISTINCT FROM 'object'
        OR (entry-ARRAY['beneficiaryId','label'])<>'{}'::jsonb
        OR jsonb_typeof(entry->'beneficiaryId') IS DISTINCT FROM 'string'
        OR coalesce(jsonb_typeof(entry->'label'),'missing') NOT IN ('null','string')
        OR length(btrim(entry->>'label'))>48 OR entry->>'label' ~ '[[:cntrl:]]'
     THEN RAISE EXCEPTION 'PATH_UNAVAILABLE'; END IF;
     PERFORM billing.rename_package_path(choice,(entry->>'beneficiaryId')::uuid,entry->>'label');
   END LOOP;
 END IF;
 SELECT CASE s.region WHEN 'EG' THEN 'EGP' WHEN 'INTL' THEN 'USD' END,p.total_minor,
        (SELECT sum((x->>'original')::bigint) FROM jsonb_array_elements(p.terms) x)
 INTO denomination,due,gross FROM billing.package_selections s
 JOIN billing.package_confirmed_prices p ON p.selection_id=s.id
 JOIN billing.package_quotes q ON q.id=s.id AND q.buyer=s.buyer AND q.region=s.region
 WHERE s.buyer=buyer_id AND s.id=choice AND q.shown_minor=p.total_minor
   AND q.expires_at>clock_timestamp() FOR UPDATE OF s,q;
 IF NOT FOUND OR due<=0 OR EXISTS (SELECT FROM billing.package_activations WHERE selection_id=choice)
    OR EXISTS (SELECT FROM billing.package_chosen_terms t WHERE t.selection_id=choice
       AND (t.term NOT IN ('month','year','permanent') OR billing.package_recipient_ok(buyer_id,t.beneficiary,t.document) IS NOT TRUE
        OR (billing.package_is_family(t.document) AND billing.package_family_active(buyer_id))))
 THEN RAISE EXCEPTION 'PACKAGE_ORDER_UNAVAILABLE'; END IF;
 SELECT * INTO channel FROM billing.commerce_methods WHERE code=rail FOR SHARE;
 IF NOT FOUND OR billing.package_accepts_method(channel,denomination) IS NOT TRUE
 THEN RAISE EXCEPTION 'COMMERCE_METHOD_UNAVAILABLE'; END IF;
 INSERT INTO billing.commerce_orders(user_id,recipient_email,package,billing_interval,
    original_minor,final_minor,currency,method,instructions_snapshot,request_key,parameters,package_selection_id,review_status)
 VALUES(buyer_id,email_address,'catalogue',billing.package_order_interval(choice),gross,due,denomination,channel.code,
    CASE WHEN rail='stripe' THEN '{}'::jsonb ELSE to_jsonb(channel) END,
    key_text,jsonb_build_object('selection',choice,'method',channel.code),choice,
    CASE WHEN rail='stripe' THEN 'pending' ELSE 'awaiting_receipt' END)
 RETURNING id INTO order_id;
 RETURN order_id;
END $prepare$;
REVOKE ALL ON FUNCTION billing.prepare_package_month_order(uuid,text,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
$package_layer_month_order$;

  EXECUTE $package_layer_month_refunds$
-- Disposable PostgreSQL trial after package_month_order.sql, in one transaction.
-- The existing refund command owns authentication, verification, the allocation
-- cap, the order lock and the audit trail. No public entry point or money movement.
LOCK TABLE billing.commerce_orders, billing.commerce_refunds IN SHARE ROW EXCLUSIVE MODE;
DO $baseline$
BEGIN
 IF EXISTS(SELECT FROM billing.commerce_refunds r JOIN billing.commerce_orders o ON o.id=r.order_id
   WHERE o.package_selection_id IS NOT NULL) THEN RAISE EXCEPTION 'PACKAGE_REFUNDS_PRESENT'; END IF;
END $baseline$;

CREATE TABLE billing.package_returned_lines (
 source_line uuid PRIMARY KEY REFERENCES billing.package_activations(source_line),
 order_id uuid NOT NULL REFERENCES billing.commerce_orders(id),
 refund_id uuid NOT NULL REFERENCES billing.commerce_refunds(id),
 before_service boolean NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE billing.package_returned_lines ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON billing.package_returned_lines FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER immutable_package_returned_lines BEFORE UPDATE OR DELETE OR TRUNCATE ON billing.package_returned_lines
 FOR EACH STATEMENT EXECUTE FUNCTION billing.package_editor_immutable();

-- Hold the actual next start, including time earned under intervening campaigns.
-- Each row comes from the calendar immediately before the affected source closed.
CREATE TABLE billing.package_return_starts (
 source_line uuid NOT NULL,
 scope_key text NOT NULL,
 cycle integer NOT NULL,
 refund_id uuid NOT NULL REFERENCES billing.commerce_refunds(id),
 earliest_start timestamptz NOT NULL,
 PRIMARY KEY(source_line,scope_key,cycle,refund_id),
 FOREIGN KEY(source_line,scope_key,cycle) REFERENCES billing.package_term_promises(source_line,scope_key,cycle)
);
ALTER TABLE billing.package_return_starts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON billing.package_return_starts FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER immutable_package_return_starts BEFORE UPDATE OR DELETE OR TRUNCATE ON billing.package_return_starts
 FOR EACH STATEMENT EXECUTE FUNCTION billing.package_editor_immutable();

CREATE FUNCTION billing.package_apply_refund() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $apply$
DECLARE
 o billing.commerce_orders%ROWTYPE;
 refunded bigint;
 recipient uuid;
 requested uuid;
 line_price bigint;
 line_returned bigint;
BEGIN
 SELECT * INTO o FROM billing.commerce_orders
 WHERE id=NEW.order_id AND package_selection_id IS NOT NULL FOR UPDATE;
 IF NOT FOUND THEN
   IF NEW.parameters ? 'package_return_line' THEN RAISE EXCEPTION 'PACKAGE_RETURN_LINE'; END IF;
   RETURN NULL;
 END IF;

 -- A fresh request key cannot replay the same bank reference for this order, even across allocations.
 IF nullif(btrim(NEW.reference),'') IS NULL OR EXISTS(
    SELECT FROM billing.commerce_refunds r
    WHERE r.order_id=o.id AND r.id<>NEW.id
      AND lower(btrim(r.reference))=lower(btrim(NEW.reference)))
 THEN RAISE EXCEPTION 'PACKAGE_REFUND_REFERENCE'; END IF;
 SELECT sum(r.amount_minor) INTO STRICT refunded FROM billing.commerce_refunds r WHERE r.order_id=o.id;
 IF refunded>o.final_minor THEN RAISE EXCEPTION 'PACKAGE_REFUND_EXCESS'; END IF;
 -- An explicit cancellation belongs to one activated line in the order.
 -- Keep its allocation from the accepted price, including both discounts.
 IF NEW.parameters ? 'package_return_line' THEN
   requested:= (NEW.parameters->>'package_return_line')::uuid;
   SELECT (item->>'final')::bigint INTO line_price
   FROM billing.package_confirmed_prices cp
   JOIN billing.package_chosen_terms t ON t.selection_id=cp.selection_id
   JOIN billing.package_activations a ON a.source_line=t.source_line AND a.selection_id=t.selection_id
   CROSS JOIN LATERAL jsonb_array_elements(cp.terms) item
   WHERE cp.selection_id=o.package_selection_id AND t.source_line=requested
     AND (item->>'packageId')::uuid=t.package_id AND (item->>'beneficiaryId')::uuid=t.beneficiary
     AND NOT EXISTS (SELECT FROM billing.package_returned_lines z WHERE z.source_line=t.source_line);
   IF NOT FOUND OR line_price IS NULL OR line_price<=0 OR NEW.revoke_access IS NOT TRUE
   THEN RAISE EXCEPTION 'PACKAGE_RETURN_LINE'; END IF;
   IF EXISTS(SELECT FROM billing.commerce_refunds r WHERE r.order_id=o.id
     AND (r.parameters->>'package_return_line') IS NULL)
   THEN RAISE EXCEPTION 'PACKAGE_RETURN_CONFLICT'; END IF;
   SELECT sum(r.amount_minor) INTO line_returned FROM billing.commerce_refunds r
   WHERE r.order_id=o.id AND (r.parameters->>'package_return_line')::uuid=requested;
   IF line_returned>line_price THEN RAISE EXCEPTION 'PACKAGE_RETURN_AMOUNT'; END IF;
 ELSIF EXISTS(SELECT FROM billing.commerce_refunds r WHERE r.order_id=o.id
    AND r.parameters ? 'package_return_line')
 THEN RAISE EXCEPTION 'PACKAGE_RETURN_CONFLICT';
 END IF;
 -- General full return closes every remaining line. A split line return
 -- keeps it open until all of that line's discounted amount is returned.
 IF refunded<o.final_minor AND (requested IS NULL OR line_returned<line_price) THEN RETURN NULL; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(215,hashtext(o.user_id::text));
 FOR recipient IN SELECT DISTINCT t.beneficiary FROM billing.package_chosen_terms t
     WHERE t.selection_id=o.package_selection_id ORDER BY t.beneficiary
 LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(215,hashtext(recipient::text));
 END LOOP;
 INSERT INTO billing.package_return_starts(source_line,scope_key,cycle,refund_id,earliest_start)
 SELECT p.source_line,p.scope_key,p.cycle,NEW.id,p.starts_at
 FROM (SELECT DISTINCT t.beneficiary FROM billing.package_chosen_terms t
       WHERE t.selection_id=o.package_selection_id) person
 CROSS JOIN LATERAL billing.package_periods(o.user_id,person.beneficiary) p
 JOIN billing.package_activations next_a ON next_a.source_line=p.source_line
 WHERE p.starts_at IS NOT NULL AND NOT p.permanent
   AND next_a.selection_id<>o.package_selection_id
   AND EXISTS(SELECT FROM billing.package_right_parts prior
     WHERE prior.selection_id=o.package_selection_id
       AND (refunded=o.final_minor OR prior.source_line=requested)
       AND NOT EXISTS(SELECT FROM billing.package_returned_lines z WHERE z.source_line=prior.source_line)
       AND prior.beneficiary=person.beneficiary
       AND prior.scope_key=p.scope_key AND (prior.activated_at,prior.source_line)<(next_a.activated_at,next_a.source_line));
 INSERT INTO billing.package_returned_lines(source_line,order_id,refund_id,before_service)
   SELECT a.source_line,o.id,NEW.id,
      coalesce((SELECT bool_and(p.starts_at IS NOT NULL AND NOT p.permanent AND p.starts_at>clock_timestamp())
        FROM billing.package_periods(o.user_id,t.beneficiary) p WHERE p.source_line=t.source_line),false)
   FROM billing.package_activations a
   JOIN billing.package_chosen_terms t ON t.selection_id=a.selection_id AND t.source_line=a.source_line
   WHERE a.selection_id=o.package_selection_id
     AND (refunded=o.final_minor OR a.source_line=requested)
     AND NOT EXISTS(SELECT FROM billing.package_returned_lines z WHERE z.source_line=a.source_line);
 -- A refunded renewal can release the coupon only before *every* covered
 -- service has started. Capture this while the original calendar still exists.
 IF refunded=o.final_minor
   AND NOT EXISTS(SELECT FROM billing.commerce_refunds r WHERE r.order_id=o.id AND r.reason='stripe_lost')
   AND EXISTS(SELECT FROM billing.package_confirmed_prices cp
       JOIN billing.package_deals d ON d.id=cp.coupon_id AND d.revision=cp.coupon_revision
       WHERE cp.selection_id=o.package_selection_id AND cp.total_minor>0 AND d.kind='coupon' AND d.bps<10000)
   AND EXISTS(SELECT FROM billing.package_chosen_terms t WHERE t.selection_id=o.package_selection_id)
   AND NOT EXISTS (
     SELECT FROM billing.package_chosen_terms t
     LEFT JOIN billing.package_returned_lines z ON z.source_line=t.source_line AND z.order_id=o.id
     WHERE t.selection_id=o.package_selection_id AND z.before_service IS NOT TRUE
   )
 THEN
   INSERT INTO billing.package_coupon_releases(selection_id,order_id,refund_id)
   VALUES(o.package_selection_id,o.id,NEW.id);
 END IF;
 RETURN NULL;
END $apply$;
REVOKE ALL ON FUNCTION billing.package_apply_refund() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER package_apply_refund AFTER INSERT ON billing.commerce_refunds
 FOR EACH ROW EXECUTE FUNCTION billing.package_apply_refund();

-- Keep a settled order confirmed during a partial return. Only the amount ledger
-- determines the refunded balance. A return before activation still closes it.
CREATE FUNCTION billing.package_refund_state() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $state$
DECLARE refunded bigint;
BEGIN
 SELECT coalesce(sum(amount_minor),0) INTO refunded FROM billing.commerce_refunds WHERE order_id=OLD.id;
 IF refunded=0 THEN RAISE EXCEPTION 'PACKAGE_REFUND_REQUIRED'; END IF;
 IF refunded<OLD.final_minor THEN NEW.review_status:=OLD.review_status; END IF;
 RETURN NEW;
END $state$;
REVOKE ALL ON FUNCTION billing.package_refund_state() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER package_refund_state BEFORE UPDATE OF review_status ON billing.commerce_orders
 FOR EACH ROW WHEN (OLD.package_selection_id IS NOT NULL AND OLD.review_status='confirmed'
 AND NEW.review_status='refunded') EXECUTE FUNCTION billing.package_refund_state();

-- Change only these internal readers. Check the exact before and after bodies
-- (including each intermediate step), the execution mode, owner and grants.
DO $readers$
DECLARE
 edit record;
 target regprocedure;
 body text;
 original text;
 owner_id oid;
 rights aclitem[];
BEGIN
 FOR edit IN SELECT * FROM (VALUES
   (1,'billing.package_calendar(uuid,uuid,text,jsonb)',
    $was$WHERE x.beneficiary=recipient AND x.buyer=who$was$,
    $now$WHERE x.beneficiary=recipient AND x.buyer=who
       AND NOT EXISTS(SELECT FROM billing.package_returned_lines z WHERE z.source_line=x.source_line)$now$,
    '8c29fd9ac758109e8686dca64093644c8eb389ad6cc54fd07ddda1ba510c41de',
    'bc8b8e2ffa336370563395aaead6bea664da9d366983626a16cede85eae59f3b'),
   (2,'billing.package_calendar(uuid,uuid,text,jsonb)',
    $was$last_end,anchor,count_months,p.duration,p.activated_at,cover,p.promise$was$,
    $now$last_end,anchor,count_months,p.duration,
        -- The floor belongs to an already-paid period. A new choice has no floor.
        greatest(p.activated_at,(SELECT max(f.earliest_start) FROM billing.package_return_starts f
         WHERE (f.source_line,f.scope_key,f.cycle)=(p.source_line,p.scope_key,p.cycle))),cover,p.promise$now$,
    'bc8b8e2ffa336370563395aaead6bea664da9d366983626a16cede85eae59f3b',
    '40d487c4c88012ad7dd6a0485ef94c70340701cb266458dbf2ad1551eb0a2bc9'),
   (3,'billing.package_memberships(uuid,uuid)',
    $was$WHERE s.buyer=who AND t.beneficiary=recipient$was$,
    $now$WHERE s.buyer=who AND t.beneficiary=recipient
     AND NOT EXISTS(SELECT FROM billing.package_returned_lines z WHERE z.source_line=t.source_line)$now$,
    '2c023228ce674d5e069dd9e987b1e755b5c8e0a8dde379e3cfef272dcf491cf9',
    '8d5b1f311f92cd7a3356f4880c3cdcb1e90d0775856158098694d5fc042dd061'),
   (4,'billing.package_membership_change(uuid,text,text,text,uuid)',
    $was$PERFORM pg_advisory_xact_lock(215,hashtext(recipient::text));$was$,
    $now$PERFORM pg_advisory_xact_lock(215,hashtext(recipient::text));
 IF EXISTS(SELECT FROM billing.package_returned_lines z WHERE z.source_line=target)
 THEN RAISE EXCEPTION 'RENEWAL_UNAVAILABLE'; END IF;$now$,
    '976bd4ce22f96af631c52ccfa9b37703f090b862d9e97abb0ac5501093f01b3e',
    '9bf9dd7d5ec8b6fa1ada189c96ded4f2161de6ce4213882f2cf885c9043826f3'),
   (5,'billing.package_renewal_choice(uuid,uuid,integer,uuid,text,jsonb)',
    $was$PERFORM pg_advisory_xact_lock(215,hashtext(recipient::text));$was$,
    $now$PERFORM pg_advisory_xact_lock(215,hashtext(recipient::text));
 IF EXISTS(SELECT FROM billing.package_returned_lines z WHERE z.source_line=target)
 THEN RAISE EXCEPTION 'RENEWAL_UNAVAILABLE'; END IF;$now$,
    '9d4c938016994b77b3b142326f1b47c0e74c370b410082e5f114bc6045ba9a80',
    'af686a33209068329bf4c1e3561f2b71799e653a72b45220411ca02d367ea33d')
 ) AS edits(step_no,sig,was,becomes,old_hash,new_hash) ORDER BY step_no
 LOOP
   target:=edit.sig::regprocedure;
   SELECT prosrc,pg_get_functiondef(oid),proowner,proacl INTO STRICT body,original,owner_id,rights
   FROM pg_catalog.pg_proc WHERE oid=target AND NOT prosecdef AND proowner=current_user::regrole;
   IF encode(sha256(convert_to(replace(body,chr(13)||chr(10),chr(10)),'UTF8')),'hex')<>edit.old_hash
      OR length(original)-length(replace(original,edit.was,''))<>length(edit.was)
   THEN RAISE EXCEPTION 'PACKAGE_READER_BASELINE'; END IF;
   EXECUTE replace(original,edit.was,edit.becomes);
   IF NOT EXISTS(SELECT FROM pg_catalog.pg_proc WHERE oid=target AND NOT prosecdef
      AND proowner=owner_id AND proacl IS NOT DISTINCT FROM rights
      AND encode(sha256(convert_to(replace(prosrc,chr(13)||chr(10),chr(10)),'UTF8')),'hex')=edit.new_hash)
   THEN RAISE EXCEPTION 'PACKAGE_READER_MISMATCH'; END IF;
 END LOOP;
END $readers$;

-- Only the authenticated order reader calls this private projection.
-- Allocation and return totals are independent to avoid multiplying split payments.
CREATE FUNCTION billing.package_order_summary(target_order uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $summary$
 SELECT coalesce((
   SELECT jsonb_build_object('package_summary',jsonb_build_object(
     'items',lines.items,'paid_minor',paid.amount,'refunded_minor',refunds.amount,
     'net_minor',paid.amount-refunds.amount))
   FROM billing.commerce_orders co
   CROSS JOIN LATERAL (
     SELECT coalesce(jsonb_agg(jsonb_build_object(
       'name',t.document->>'name','term',t.term,
       'names',coalesce((
         SELECT jsonb_object_agg(l.lang,n.label#>>'{}') FROM
           (VALUES ('ar-EG'),('ar-MSA'),('ar-Gulf'),('en')) AS l(lang)
         CROSS JOIN LATERAL (SELECT CASE WHEN t.document->>'sourceLocale'=l.lang THEN t.document->'name'
           ELSE t.document->'translations'->l.lang->'name' END AS label) n
         WHERE jsonb_typeof(n.label)='string' AND n.label#>>'{}' ~ '[^[:space:]]'
       ),'{}'::jsonb),
       'cancelled',z.source_line IS NOT NULL) ORDER BY t.source_line),'[]'::jsonb) AS items
     FROM billing.package_chosen_terms t
     LEFT JOIN billing.package_returned_lines z ON z.source_line=t.source_line AND z.order_id=co.id
     WHERE t.selection_id=co.package_selection_id
   ) lines
   CROSS JOIN LATERAL (
     SELECT coalesce(sum(a.amount_minor),0) AS amount FROM billing.commerce_allocations a WHERE a.order_id=co.id
   ) paid
   CROSS JOIN LATERAL (
     SELECT coalesce(sum(r.amount_minor),0) AS amount FROM billing.commerce_refunds r WHERE r.order_id=co.id
   ) refunds
   WHERE co.id=target_order AND co.package_selection_id IS NOT NULL
     AND auth.uid() IS NOT NULL AND (co.user_id=auth.uid() OR billing.commerce_is_admin())
 ),'{}'::jsonb);
$summary$;
REVOKE ALL ON FUNCTION billing.package_order_summary(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Preserve the installed 0030 reader, owner and grants. Apply within this disposable trial only.
DO $receipt_display$
DECLARE
 current_reader regprocedure:='billing.commercial_order_view(jsonb)'::regprocedure;
 owner_id oid;
 rights aclitem[];
BEGIN
 SELECT proowner,proacl INTO STRICT owner_id,rights FROM pg_catalog.pg_proc
  WHERE oid=current_reader AND prosecdef AND proowner=current_user::regrole
    AND encode(sha256(convert_to(replace(prosrc,chr(13)||chr(10),chr(10)),'UTF8')),'hex')='6ee87544fe7d6545e0bc674d81a2efc6332400537531beb9f1d9b51423afd0e9';
 EXECUTE $ddl$
CREATE OR REPLACE FUNCTION billing.commercial_order_view(p_order jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT CASE WHEN p_order->>'package_selection_id' IS NOT NULL THEN
   p_order||billing.package_order_summary((p_order->>'id')::uuid)
 ELSE coalesce((SELECT p_order||jsonb_build_object('commercial_purchase',jsonb_build_object(
  'state',cp.state,'kind',cp.kind,'area',cp.area,'course',cp.course,'child_id',cp.child_id,'wallet_scope',cp.wallet_scope))
  FROM billing.commerce_orders co JOIN billing.commercial_purchases cp ON cp.id=co.commercial_purchase_id
  WHERE co.id=(p_order->>'id')::uuid),p_order) END;
$$;
$ddl$;
 IF NOT EXISTS(SELECT FROM pg_catalog.pg_proc WHERE oid=current_reader AND prosecdef
     AND proowner=owner_id AND proacl IS NOT DISTINCT FROM rights
     AND encode(sha256(convert_to(replace(prosrc,chr(13)||chr(10),chr(10)),'UTF8')),'hex')='a571ac524a0b59c2c0ce49d96c7ceb8252a69a2ab67dae848b40008ec113e03b')
 THEN RAISE EXCEPTION 'PACKAGE_SUMMARY_MISMATCH'; END IF;
END $receipt_display$;
$package_layer_month_refunds$;

  EXECUTE $package_layer_quote_route$
-- Trial after package_month_order. No client role may read private pricing
-- policies, nominate a buyer, or write a quote. No privileges are installed.
CREATE FUNCTION billing.package_quote_recipients(principal uuid, choices jsonb)
RETURNS uuid[] LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $people$
DECLARE
  permitted uuid[];
BEGIN
  PERFORM billing.commercial_require_service();
  IF billing.commercial_account_allowed(principal) IS NOT TRUE
     OR jsonb_typeof(choices) IS DISTINCT FROM 'array'
  THEN RAISE EXCEPTION 'PACKAGE_ACCOUNT_REQUIRED' USING ERRCODE='42501'; END IF;
  permitted:=array_prepend(principal,ARRAY(
    SELECT k.id FROM public.kids_profiles k WHERE k.parent_id=principal
      AND curriculum_private.child_allowed(principal,k.id) IS TRUE
  ));
  IF EXISTS (SELECT FROM jsonb_array_elements(choices) c
      WHERE ((c->>'beneficiaryId')::uuid=ANY(permitted)) IS NOT TRUE)
  THEN RAISE EXCEPTION 'INVALID_BENEFICIARY'; END IF;
  RETURN permitted;
END $people$;
REVOKE ALL ON FUNCTION billing.package_quote_recipients(uuid,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.package_quote_snapshot(principal uuid, region_code text, choices jsonb, entered_code text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $snapshot$
DECLARE
  permitted uuid[];
  offers jsonb;
  result jsonb;
BEGIN
  permitted:=billing.package_quote_recipients(principal,choices);
  offers:=billing.package_catalog(region_code);
  result:=jsonb_build_object(
    'catalog',offers,
    'pricing',billing.package_pricing_context(principal,permitted,region_code,choices,entered_code),
    'recipients',permitted
  );
  IF choices<>'[]'::jsonb THEN RETURN result; END IF;
  -- The picker uses the same eligible accounts and published editions as the quote.
  RETURN result || jsonb_build_object(
    'methods',ARRAY(
      SELECT m.code FROM billing.commerce_methods m
      WHERE billing.package_accepts_method(m,CASE region_code WHEN 'EG' THEN 'EGP' WHEN 'INTL' THEN 'USD' END)
        AND EXISTS(SELECT FROM billing.commerce_control a JOIN billing.package_order_control b USING(singleton)
                   WHERE a.singleton AND a.enabled AND b.enabled)
      ORDER BY m.code
    ),
    'children',coalesce((
      SELECT jsonb_agg(jsonb_build_object('id',k.id,'name',k.display_name) ORDER BY k.id)
      FROM public.kids_profiles k WHERE k.parent_id=principal AND k.id=ANY(permitted)
    ),'[]'::jsonb),
    'courses',coalesce((
      WITH offered AS (
        SELECT DISTINCT jsonb_array_elements_text(o#>'{draft,courses}') AS code
        FROM jsonb_array_elements(offers) o
      )
      SELECT jsonb_object_agg(code,labels) FROM offered
      JOIN jsonb_array_elements(billing.free_access_targets()) t ON t->>'id'=code
      CROSS JOIN LATERAL (
        SELECT jsonb_object_agg(lang,coalesce(
          CASE WHEN jsonb_typeof(t->'titles'->lang)='string' AND t->'titles'->>lang ~ '[^[:space:]]'
            THEN t->'titles'->>lang END,
          CASE WHEN jsonb_typeof(t->'title')='string' AND t->>'title' ~ '[^[:space:]]'
            THEN t->>'title' END
        )) AS labels FROM (VALUES ('ar-EG'),('ar-MSA'),('ar-Gulf'),('en')) l(lang)
      ) names
      WHERE t->'published'='true'::jsonb
    ),'{}'::jsonb)
  );
END $snapshot$;
REVOKE ALL ON FUNCTION public.package_quote_snapshot(uuid,text,jsonb,text)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.package_quote_dates(principal uuid, region_code text, choices jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $dates$
BEGIN
  PERFORM billing.package_quote_recipients(principal,choices);
  RETURN (
    SELECT coalesce(jsonb_agg(to_jsonb(d)),'[]'::jsonb) FROM jsonb_array_elements(choices) c
    CROSS JOIN LATERAL billing.package_dates(principal,(c->>'beneficiaryId')::uuid,region_code,c) d
  );
END $dates$;
REVOKE ALL ON FUNCTION public.package_quote_dates(uuid,text,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;

-- A saved quote is only an offer. The order rechecks eligibility, expiry,
-- prices and discount evidence before committing any use of a coupon.
CREATE FUNCTION public.package_quote_save(principal uuid, region_code text, quote_id uuid, terms jsonb, amount bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $save$
DECLARE
  valid_until timestamptz;
BEGIN
  PERFORM billing.commercial_require_service();
  PERFORM billing.commercial_lock(principal);
  PERFORM billing.commerce_assert_identity(principal);
  PERFORM billing.package_quote_recipients(principal,terms);
  IF amount IS NULL OR amount<=0 THEN RAISE EXCEPTION 'PACKAGE_ORDER_UNAVAILABLE'; END IF;
  PERFORM 1 FROM billing.commerce_control a JOIN billing.package_order_control b USING(singleton)
    WHERE a.singleton AND a.enabled AND b.enabled FOR SHARE OF a,b;
  IF NOT FOUND THEN RAISE EXCEPTION 'PACKAGE_SALES_PAUSED'; END IF;
  INSERT INTO billing.package_quotes(id,buyer,region,allocation,shown_minor)
    VALUES(quote_id,principal,region_code,terms,amount) RETURNING expires_at INTO valid_until;
  RETURN jsonb_build_object('quoteId',quote_id,'expiresAtMs',floor(extract(epoch FROM valid_until)*1000)::bigint);
END $save$;
REVOKE ALL ON FUNCTION public.package_quote_save(uuid,text,uuid,jsonb,bigint)
  FROM PUBLIC,anon,authenticated,service_role;

-- Unlike the private pricing calls this command always runs for the signed-in
-- buyer. It accepts only the saved offer, selected transfer method and retry key.
CREATE FUNCTION public.package_transfer_order(quote_id uuid, rail text, request_id uuid, path_titles jsonb DEFAULT '[]'::jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $transfer$
DECLARE
  claims jsonb:=auth.jwt();
BEGIN
  IF auth.uid() IS NULL OR claims->>'role' IS DISTINCT FROM 'authenticated'
     OR coalesce(claims->>'is_anonymous','false')<>'false'
  THEN RAISE EXCEPTION 'PACKAGE_ACCOUNT_REQUIRED' USING ERRCODE='42501'; END IF;
  IF rail IS NULL OR rail NOT IN ('instapay','wallet','bank')
  THEN RAISE EXCEPTION 'COMMERCE_METHOD_UNAVAILABLE'; END IF;
  RETURN billing.prepare_package_month_order(quote_id,rail,request_id,path_titles);
END $transfer$;
REVOKE ALL ON FUNCTION public.package_transfer_order(uuid,text,uuid,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;

-- Only the signed-in purchaser may prepare the immutable amount. No sale privileges here.
CREATE FUNCTION public.package_stripe_order(quote_id uuid, request_id uuid, path_titles jsonb DEFAULT '[]'::jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $card$
DECLARE
  buyer_id uuid:=auth.uid();
  claims jsonb:=auth.jwt();
  o billing.commerce_orders%ROWTYPE;
  oid_ uuid;
  bound text;
BEGIN
  IF buyer_id IS NULL OR claims->>'role' IS DISTINCT FROM 'authenticated'
     OR coalesce(claims->>'is_anonymous','false')<>'false'
  THEN RAISE EXCEPTION 'PACKAGE_ACCOUNT_REQUIRED' USING ERRCODE='42501'; END IF;
  oid_:=billing.prepare_package_month_order(quote_id,'stripe',request_id,path_titles);
  SELECT * INTO STRICT o FROM billing.commerce_orders WHERE id=oid_ AND user_id=buyer_id
    AND method='stripe' AND package_selection_id=quote_id FOR UPDATE;
  IF o.review_status<>'pending' OR o.expires_at<=clock_timestamp()
     OR NOT EXISTS(SELECT FROM billing.commerce_control a JOIN billing.package_order_control b USING(singleton)
         WHERE a.singleton AND a.enabled AND b.enabled)
     OR NOT EXISTS(SELECT FROM billing.commerce_methods m WHERE m.code='stripe' AND billing.package_accepts_method(m,o.currency))
  THEN
    IF path_titles IS NULL THEN
      IF o.review_status IN ('pending','expired','cancelled') THEN
        SELECT reference INTO bound FROM billing.commerce_provider_references r
          WHERE r.order_id=o.id AND r.provider='stripe' AND r.state='open' AND r.payment_id IS NULL;
        IF FOUND THEN
          RETURN jsonb_build_object('order',o.id,'unresolved',true,'session',bound,
            'amount',o.final_minor,'currency',o.currency,'expires',o.expires_at);
        END IF;
      END IF;
      RETURN jsonb_build_object('order',o.id);
    END IF;
    RAISE EXCEPTION 'PACKAGE_ORDER_UNAVAILABLE';
  END IF;
  SELECT reference INTO bound FROM billing.commerce_provider_references WHERE order_id=o.id AND provider='stripe';
  RETURN jsonb_build_object('order',o.id,'amount',o.final_minor,'currency',o.currency,'expires',o.expires_at,'session',bound);
END $card$;
REVOKE ALL ON FUNCTION public.package_stripe_order(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;

-- Called by the server after creating checkout and before returning its URL.
CREATE FUNCTION public.package_bind_stripe(buyer uuid, target uuid, checkout text, amount bigint, denomination text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $bind_card$
DECLARE o billing.commerce_orders%ROWTYPE;
BEGIN
  PERFORM billing.commercial_require_service();
  IF num_nulls(buyer,target,checkout,amount,denomination)<>0 OR checkout !~ '^cs_live_[A-Za-z0-9]{1,180}$'
  THEN RAISE EXCEPTION 'PACKAGE_SESSION_MISMATCH'; END IF;
  PERFORM billing.commercial_lock(buyer);
  SELECT * INTO o FROM billing.commerce_orders WHERE id=target AND method='stripe'
    AND user_id=buyer AND package_selection_id IS NOT NULL FOR UPDATE;
  IF NOT FOUND OR o.review_status<>'pending' OR o.expires_at<=clock_timestamp()
     OR o.currency<>denomination OR o.final_minor<>amount OR o.recipient_email=''
     OR billing.commercial_account_allowed(buyer) IS NOT TRUE
  THEN RAISE EXCEPTION 'PACKAGE_SESSION_MISMATCH'; END IF;
  PERFORM 1 FROM billing.commerce_control a JOIN billing.package_order_control b USING(singleton)
    JOIN billing.commerce_methods m ON m.code='stripe'
    WHERE a.singleton AND a.enabled AND b.enabled AND billing.package_accepts_method(m,o.currency)
    FOR SHARE OF a,b,m;
  IF NOT FOUND THEN RAISE EXCEPTION 'PACKAGE_SALES_PAUSED'; END IF;
  INSERT INTO billing.commerce_provider_references(order_id,provider,reference,state)
  VALUES(o.id,'stripe',checkout,'open') ON CONFLICT DO NOTHING;
  IF NOT EXISTS (SELECT FROM billing.commerce_provider_references WHERE order_id=o.id AND provider='stripe'
      AND reference=checkout AND state='open') THEN RAISE EXCEPTION 'PACKAGE_SESSION_MISMATCH'; END IF;
  RETURN true;
END $bind_card$;
REVOKE ALL ON FUNCTION public.package_bind_stripe(uuid,uuid,text,bigint,text) FROM PUBLIC,anon,authenticated,service_role;

-- Only the service that has just verified the bound expired, unpaid session
-- can record the outcome. It cannot create an order, settle funds or grant access.
CREATE FUNCTION public.package_stripe_unpaid(buyer uuid, target uuid, checkout text,
 amount bigint, denomination text, cutoff timestamptz)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $unpaid$
DECLARE
 o billing.commerce_orders%ROWTYPE;
 bound billing.commerce_provider_references%ROWTYPE;
BEGIN
 PERFORM billing.commercial_require_service();
 IF num_nulls(buyer,target,checkout,amount,denomination,cutoff)<>0
    OR checkout !~ '^cs_live_[A-Za-z0-9]{1,180}$' OR amount<=0 OR NOT isfinite(cutoff)
    OR NOT EXISTS (SELECT FROM billing.commerce_orders WHERE id=target AND user_id=buyer
       AND method='stripe' AND package_selection_id IS NOT NULL)
 THEN RETURN false; END IF;
 PERFORM billing.commercial_lock(buyer);
 SELECT * INTO o FROM billing.commerce_orders WHERE id=target AND method='stripe'
   AND user_id=buyer AND package_selection_id IS NOT NULL FOR UPDATE;
 IF NOT FOUND OR o.review_status NOT IN ('pending','expired','cancelled')
    OR o.expires_at IS DISTINCT FROM cutoff OR cutoff>clock_timestamp()
    OR o.final_minor<>amount OR o.currency<>denomination OR o.recipient_email=''
    OR billing.commercial_account_allowed(buyer) IS NOT TRUE
 THEN RETURN false; END IF;
 SELECT * INTO bound FROM billing.commerce_provider_references
   WHERE provider='stripe' AND order_id=o.id FOR UPDATE;
 IF NOT FOUND OR bound.reference<>checkout OR bound.state NOT IN ('open','expired_unpaid')
    OR bound.payment_id IS NOT NULL OR bound.event_id IS NOT NULL
    OR EXISTS (SELECT FROM billing.commerce_allocations WHERE order_id=o.id)
    OR EXISTS (SELECT FROM billing.commerce_receipts WHERE order_id=o.id)
    OR EXISTS (SELECT FROM billing.commerce_payments WHERE method='stripe'
        AND (request_key='stripe:package:'||o.id::text OR parameters->>'session'=checkout))
    OR EXISTS (SELECT FROM billing.commerce_audit WHERE action='package_stripe_review' AND target_id=o.id)
    OR EXISTS (SELECT FROM billing.package_activations WHERE selection_id=o.package_selection_id)
 THEN RETURN false; END IF;
 IF bound.state='expired_unpaid' THEN RETURN bound.verified_at IS NOT NULL; END IF;
 UPDATE billing.commerce_provider_references SET state='expired_unpaid',verified_at=clock_timestamp()
 WHERE id=bound.id;
 INSERT INTO billing.commerce_audit(action,target_id,user_id,details)
 VALUES('package_stripe_unpaid',o.id,buyer,jsonb_build_object('binding',bound.id,'cutoff',cutoff));
 RETURN true;
END $unpaid$;
REVOKE ALL ON FUNCTION public.package_stripe_unpaid(uuid,uuid,text,bigint,text,timestamptz)
 FROM PUBLIC,anon,authenticated,service_role;

-- The caller supplies a signed, retrieved live checkout/intent/charge, never browser input.
-- Payment, allocation and access commit together. A repeated notification is read-only.
CREATE FUNCTION public.package_stripe_paid(buyer uuid, target uuid, checkout text, notification text,
 intent text, charge text, amount bigint, denomination text, paid_at timestamptz)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $paid$
DECLARE
 o billing.commerce_orders%ROWTYPE;
 receipt billing.commerce_provider_references%ROWTYPE;
 funds uuid;
 issue text;
BEGIN
 PERFORM billing.commercial_require_service();
 IF num_nulls(buyer,target,checkout,notification,intent,charge,amount,denomination,paid_at)<>0
    OR checkout !~ '^cs_live_[A-Za-z0-9]{1,180}$' OR notification !~ '^evt_[A-Za-z0-9]{1,180}$'
    OR charge !~ '^ch_[A-Za-z0-9]{1,180}$' OR intent !~ '^pi_[A-Za-z0-9]{1,180}$'
    OR amount<=0 OR denomination !~ '^[A-Z]{3}$' OR NOT isfinite(paid_at)
 THEN RAISE EXCEPTION 'PACKAGE_PAYMENT_EVIDENCE'; END IF;
 PERFORM billing.commercial_lock(buyer);
 PERFORM pg_advisory_xact_lock(219,hashtext(notification));
 PERFORM pg_advisory_xact_lock(220,hashtext(intent));
 SELECT * INTO o FROM billing.commerce_orders WHERE id=target AND method='stripe'
   AND package_selection_id IS NOT NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'PACKAGE_ORDER_UNAVAILABLE'; END IF;
 SELECT * INTO receipt FROM billing.commerce_provider_references WHERE provider='stripe' AND order_id=o.id FOR UPDATE;
 IF receipt.id IS NULL THEN RAISE EXCEPTION 'PACKAGE_SESSION_UNBOUND'; END IF;
 IF receipt.reference<>checkout OR o.user_id IS DISTINCT FROM buyer OR o.final_minor<>amount OR o.currency<>denomination
 THEN issue:='mismatch';
 ELSIF receipt.payment_id IS NOT NULL THEN
    IF EXISTS(SELECT FROM billing.commerce_payments p WHERE p.id=receipt.payment_id AND p.method='stripe'
       AND p.transaction_reference=intent AND p.parameters->>'charge'=charge
       AND p.user_id=buyer AND p.amount_minor=amount AND p.currency=denomination AND p.received_at=paid_at)
    THEN RETURN 'duplicate'; END IF;
    issue:='different_payment';
 ELSIF receipt.state<>'open' OR o.review_status NOT IN ('pending','expired')
    OR o.recipient_email='' OR billing.commercial_account_allowed(buyer) IS NOT TRUE
 THEN issue:='closed_order';
 ELSIF paid_at<date_trunc('second',o.created_at) OR paid_at>=o.expires_at OR paid_at>clock_timestamp()
 THEN issue:='payment_time';
 ELSIF EXISTS(SELECT FROM billing.commerce_provider_references WHERE provider='stripe' AND event_id=notification)
    OR EXISTS(SELECT FROM billing.commerce_payments WHERE method='stripe' AND transaction_reference=intent)
    OR EXISTS(SELECT FROM billing.commerce_orders x WHERE x.package_selection_id=o.package_selection_id AND x.id<>o.id AND x.review_status<>'cancelled')
 THEN issue:='reference_conflict';
 END IF;
 IF issue IS NOT NULL THEN
    INSERT INTO billing.commerce_audit(action,target_id,user_id,details)
    SELECT 'package_stripe_review',o.id,o.user_id,jsonb_build_object('event',notification,'reason',issue,
       'amount',amount,'currency',denomination,'intent',intent,'charge',charge,'paid_at',paid_at)
    WHERE NOT EXISTS (SELECT FROM billing.commerce_audit WHERE action='package_stripe_review'
       AND target_id=o.id AND details->>'event'=notification);
    RETURN 'review';
 END IF;
 INSERT INTO billing.commerce_payments(user_id,method,currency,amount_minor,transaction_reference,received_at,request_key,parameters)
 VALUES(buyer,'stripe',o.currency,o.final_minor,intent,paid_at,'stripe:package:'||o.id::text,
   jsonb_build_object('charge',charge,'session',checkout)) RETURNING id INTO funds;
 INSERT INTO billing.commerce_allocations(payment_id,order_id,amount_minor) VALUES(funds,o.id,o.final_minor);
 UPDATE billing.commerce_provider_references SET state='paid',event_id=notification,payment_id=funds,verified_at=clock_timestamp()
 WHERE id=receipt.id;
 UPDATE billing.commerce_orders SET review_status='confirmed',confirmed_at=clock_timestamp() WHERE id=o.id;
 IF billing.commerce_activate(o.id) IS DISTINCT FROM o.id THEN RAISE EXCEPTION 'PACKAGE_ACTIVATION_FAILED'; END IF;
 RETURN 'confirmed';
END $paid$;
REVOKE ALL ON FUNCTION public.package_stripe_paid(uuid,uuid,text,text,text,text,bigint,text,timestamptz)
 FROM PUBLIC,anon,authenticated,service_role;
$package_layer_quote_route$;

  EXECUTE $package_layer_stripe_risk$
-- Disposable trial, in one transaction after month_refunds, access and quote_route.
-- A hold never changes the student's calendar or erases a paid period.
CREATE TABLE billing.package_card_disputes (
 reference text PRIMARY KEY CHECK(reference ~ '^dp_[A-Za-z0-9]{1,180}$'),
 order_id uuid NOT NULL REFERENCES billing.commerce_orders(id),
 payment_id uuid NOT NULL REFERENCES billing.commerce_payments(id),
 amount_minor bigint NOT NULL CHECK(amount_minor>0),
 state text NOT NULL CHECK(state IN ('open','won','lost')),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 closed_at timestamptz,
 CHECK((state='open')=(closed_at IS NULL))
);
CREATE INDEX package_open_disputes ON billing.package_card_disputes(order_id) WHERE state='open';
ALTER TABLE billing.package_card_disputes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON billing.package_card_disputes FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION billing.package_disputed(line_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $held$
 SELECT EXISTS(
   SELECT FROM billing.package_chosen_terms t
   JOIN billing.commerce_orders o ON o.package_selection_id=t.selection_id
   JOIN billing.package_card_disputes d ON d.order_id=o.id
   WHERE t.source_line=$1 AND d.state='open'
 );
$held$;
REVOKE ALL ON FUNCTION billing.package_disputed(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Only the authenticated webhook processor supplies a fresh snapshot of successful
-- refunds and dispute outcomes. No charge, refund request or customer role here.
CREATE FUNCTION public.package_stripe_adjust(
 buyer uuid,target uuid,checkout text,notification text,intent text,charge text,
 amount bigint,denomination text,paid_at timestamptz,changes jsonb
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $adjust$
DECLARE
 settlement text;
 funds uuid;
 o billing.commerce_orders%ROWTYPE;
 d billing.package_card_disputes%ROWTYPE;
 r billing.commerce_refunds%ROWTYPE;
 item jsonb;
 ref text;
 outcome text;
 part bigint;
 total bigint;
 recipient uuid;
 reason_code text;
 conflicts jsonb:='[]'::jsonb;
BEGIN
 PERFORM billing.commercial_require_service();
 IF jsonb_typeof(changes) IS DISTINCT FROM 'array' OR jsonb_array_length(changes) NOT BETWEEN 1 AND 200
 THEN RAISE EXCEPTION 'PACKAGE_RISK_EVIDENCE'; END IF;
 -- Also handles a refund notification arriving before the paid notification.
 -- The settlement, its allocation and all adjustments commit or fail together.
 settlement:=public.package_stripe_paid(buyer,target,checkout,notification,intent,charge,amount,denomination,paid_at);
 IF settlement='review' THEN RETURN 'review'; END IF;
 SELECT * INTO STRICT o FROM billing.commerce_orders WHERE id=target FOR UPDATE;
 SELECT payment_id INTO STRICT funds FROM billing.commerce_provider_references
   WHERE provider='stripe' AND reference=checkout AND order_id=target AND payment_id IS NOT NULL;
 PERFORM 1 FROM billing.commerce_payments WHERE id=funds FOR UPDATE;
 PERFORM pg_advisory_xact_lock(215,hashtext(buyer::text));
 FOR recipient IN SELECT DISTINCT t.beneficiary FROM billing.package_chosen_terms t
   WHERE t.selection_id=o.package_selection_id ORDER BY t.beneficiary
 LOOP
   PERFORM pg_advisory_xact_lock(215,hashtext(recipient::text));
 END LOOP;

 SELECT coalesce(sum(amount_minor),0) INTO total FROM billing.commerce_refunds WHERE order_id=o.id;
 FOR item IN SELECT value FROM jsonb_array_elements(changes)
    ORDER BY (value->>'state'='refund') DESC,value->>'id'
 LOOP
   ref:=item->>'id'; outcome:=item->>'state'; part:=(item->>'amount')::bigint;
   IF num_nulls(ref,outcome,part)<>0 OR part<=0
      OR jsonb_typeof(item->'amount') IS DISTINCT FROM 'number' OR (item->>'amount')!~'^[1-9][0-9]*$'
      OR outcome NOT IN ('open','lost','won','refund')
      OR (outcome='refund' AND ref!~'^re_[A-Za-z0-9]{1,180}$')
      OR (outcome<>'refund' AND ref!~'^dp_[A-Za-z0-9]{1,180}$')
   THEN RAISE EXCEPTION 'PACKAGE_RISK_EVIDENCE'; END IF;
   PERFORM pg_advisory_xact_lock(221,hashtext(ref));
   IF outcome<>'refund' THEN
     SELECT * INTO d FROM billing.package_card_disputes WHERE reference=ref FOR UPDATE;
     IF FOUND THEN
       IF (d.order_id,d.payment_id,d.amount_minor) IS DISTINCT FROM (o.id,funds,part)
          OR (d.state<>'open' AND outcome NOT IN ('open',d.state))
       THEN reason_code:='dispute_mismatch'; conflicts:=conflicts||jsonb_build_object('id',ref,'reason',reason_code); CONTINUE; END IF;
       -- Delayed notifications can never reopen a closed dispute.
       IF d.state='won' OR outcome='open' THEN CONTINUE; END IF;
     END IF;
     -- A closed case is never a new hold, even if the amount needs manual reconciliation.
     IF outcome='open' AND part>o.final_minor THEN reason_code:='dispute_amount'; conflicts:=conflicts||jsonb_build_object('id',ref,'reason',reason_code); CONTINUE; END IF;
     INSERT INTO billing.package_card_disputes(reference,order_id,payment_id,amount_minor,state,closed_at)
      VALUES(ref,o.id,funds,part,outcome,CASE WHEN outcome<>'open' THEN clock_timestamp() END)
      ON CONFLICT (reference) DO UPDATE SET state=excluded.state,closed_at=excluded.closed_at
        WHERE billing.package_card_disputes.state='open';
   END IF;
   IF outcome IN ('lost','refund') THEN
     SELECT * INTO r FROM billing.commerce_refunds WHERE request_key='stripe:adjust:'||ref;
     IF FOUND THEN
       IF (r.payment_id,r.order_id) IS DISTINCT FROM (funds,o.id)
          OR (r.amount_minor<>part AND NOT (outcome='lost' AND total=o.final_minor
            AND r.amount_minor<part AND r.parameters->>'provider_amount'=part::text))
       THEN reason_code:='return_mismatch'; conflicts:=conflicts||jsonb_build_object('id',ref,'reason',reason_code); CONTINUE; END IF;
     ELSE
       -- A confirmed loss consumes only the remaining paid amount. Keep the
       -- original provider amount in the dispute and the audit, never debit twice.
       IF outcome='lost' AND part>o.final_minor-total THEN
         reason_code:='loss_exceeds_balance';
         conflicts:=conflicts||jsonb_build_object('id',ref,'reason',reason_code,'applied',o.final_minor-total);
         part:=o.final_minor-total;
         IF part=0 THEN CONTINUE; END IF;
       END IF;
       IF part>o.final_minor-total OR EXISTS(
           SELECT FROM billing.commerce_refunds prior WHERE prior.order_id=o.id AND
            (lower(btrim(prior.reference))=lower(ref) OR prior.parameters ? 'package_return_line'))
       THEN reason_code:='return_conflict'; conflicts:=conflicts||jsonb_build_object('id',ref,'reason',reason_code); CONTINUE; END IF;
       INSERT INTO billing.commerce_refunds(payment_id,order_id,amount_minor,reference,reason,
         revoke_access,request_key,parameters)
       VALUES(funds,o.id,part,ref,'stripe_'||outcome,part+total=o.final_minor,
         'stripe:adjust:'||ref,jsonb_build_object('event',notification,'charge',charge,'provider_amount',item->'amount'));
       total:=total+part;
       IF total=o.final_minor THEN
         UPDATE billing.commerce_orders SET review_status='refunded' WHERE id=o.id;
       END IF;
     END IF;
   END IF;
 END LOOP;
 INSERT INTO billing.commerce_audit(action,target_id,user_id,details)
 SELECT CASE WHEN reason_code IS NULL THEN 'package_stripe_adjust' ELSE 'package_stripe_review' END,
    o.id,o.user_id,jsonb_build_object('event',notification,'charge',charge,'changes',changes,'reason',reason_code,'conflicts',conflicts)
 WHERE NOT EXISTS(SELECT FROM billing.commerce_audit a WHERE a.target_id=o.id
   AND a.action IN ('package_stripe_adjust','package_stripe_review') AND a.details->>'event'=notification);
 RETURN CASE WHEN reason_code IS NULL THEN 'recorded' ELSE 'review' END;
END $adjust$;
REVOKE ALL ON FUNCTION public.package_stripe_adjust(uuid,uuid,text,text,text,text,bigint,text,timestamptz,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;

-- Change only the reviewed clauses. Preserve the installed readers and grants.
DO $readers$
DECLARE
 e record;
 fn regprocedure;
 original text;
 expected text;
 rights aclitem[];
BEGIN
 FOR e IN SELECT * FROM (VALUES
    (1,'billing.package_usage_periods(uuid,uuid,text)',$a$WHERE h.holder<>h.buyer OR billing.package_is_family(t.document)=h.shared;$a$,$b$WHERE (h.holder<>h.buyer OR billing.package_is_family(t.document)=h.shared)
   AND NOT billing.package_disputed(p.source_line);$b$),
    (2,'billing.package_renewals(uuid,uuid)',$a$e.version,e.choice,e.offer AS accepted$a$,$b$e.version,e.choice,e.offer AS accepted,billing.package_disputed(t.source_line) AS disputed$b$),
    (4,'billing.package_renewals(uuid,uuid)',$a$WHEN j.choice='stop' THEN 'stopped'$a$,$b$WHEN j.disputed THEN 'disputed'
   WHEN j.choice='stop' THEN 'stopped'$b$),
    (5,'billing.package_renewals(uuid,uuid)',$a$CASE WHEN NOT j.overlaps AND j.due_at>statement_timestamp() THEN j.proposal END$a$,$b$CASE WHEN NOT j.disputed AND NOT j.overlaps AND j.due_at>statement_timestamp() THEN j.proposal END$b$)
 ) edits(n,sig,old_text,new_text) ORDER BY n ASC
 LOOP
   fn:=e.sig::regprocedure;
   SELECT pg_catalog.pg_get_functiondef(oid),proacl INTO STRICT original,rights
    FROM pg_catalog.pg_proc WHERE oid=fn AND NOT prosecdef AND proowner=current_user::regrole;
   IF length(original)-length(replace(original,e.old_text,''))<>length(e.old_text)
   THEN RAISE EXCEPTION 'PACKAGE_DISPUTE_READER_BASELINE'; END IF;
   expected:=replace(original,e.old_text,e.new_text);
   EXECUTE expected;
   IF NOT EXISTS(SELECT FROM pg_catalog.pg_proc WHERE oid=fn AND NOT prosecdef
      AND proowner=current_user::regrole AND proacl IS NOT DISTINCT FROM rights
      AND pg_catalog.pg_get_functiondef(oid)=expected)
   THEN RAISE EXCEPTION 'PACKAGE_DISPUTE_READER_MISMATCH'; END IF;
 END LOOP;
END $readers$;
$package_layer_stripe_risk$;

  GRANT EXECUTE ON FUNCTION public.package_discount_command(jsonb),
    public.package_discount_confirm(uuid),
    public.package_discount_prepare(text,uuid),
    public.package_transfer_order(uuid,text,uuid,jsonb),
    public.package_stripe_order(uuid,uuid,jsonb) TO authenticated;
  GRANT EXECUTE ON FUNCTION public.package_assistant_question_balance(uuid,text,text,text,text,uuid),
    public.package_reserve_assistant_question(uuid,text,text,text,text,uuid,uuid,text),
    public.package_assistant_question_provider_attempt(uuid,uuid,text,text,uuid,text),
    public.package_settle_assistant_question(uuid,uuid,text,text,jsonb),
    public.package_assistant_question_delivery(uuid,uuid,text),
    public.package_quote_snapshot(uuid,text,jsonb,text),
    public.package_quote_dates(uuid,text,jsonb),
    public.package_quote_save(uuid,text,uuid,jsonb,bigint),
    public.package_bind_stripe(uuid,uuid,text,bigint,text),
    public.package_stripe_unpaid(uuid,uuid,text,bigint,text,timestamptz),
    public.package_stripe_paid(uuid,uuid,text,text,text,text,bigint,text,timestamptz),
    public.package_stripe_adjust(uuid,uuid,text,text,text,text,bigint,text,timestamptz,jsonb) TO service_role;

  IF EXISTS (
    SELECT FROM (
      SELECT unnest(ARRAY[
    'public.package_discount_command(jsonb)',
    'public.package_discount_confirm(uuid)',
    'public.package_discount_prepare(text,uuid)',
    'public.package_transfer_order(uuid,text,uuid,jsonb)',
    'public.package_stripe_order(uuid,uuid,jsonb)'
  ]::text[]) AS signature,'authenticated' AS permitted
      UNION ALL
      SELECT unnest(ARRAY[
    'public.package_assistant_question_balance(uuid,text,text,text,text,uuid)',
    'public.package_reserve_assistant_question(uuid,text,text,text,text,uuid,uuid,text)',
    'public.package_assistant_question_provider_attempt(uuid,uuid,text,text,uuid,text)',
    'public.package_settle_assistant_question(uuid,uuid,text,text,jsonb)',
    'public.package_assistant_question_delivery(uuid,uuid,text)',
    'public.package_quote_snapshot(uuid,text,jsonb,text)',
    'public.package_quote_dates(uuid,text,jsonb)',
    'public.package_quote_save(uuid,text,uuid,jsonb,bigint)',
    'public.package_bind_stripe(uuid,uuid,text,bigint,text)',
    'public.package_stripe_unpaid(uuid,uuid,text,bigint,text,timestamptz)',
    'public.package_stripe_paid(uuid,uuid,text,text,text,text,bigint,text,timestamptz)',
    'public.package_stripe_adjust(uuid,uuid,text,text,text,text,bigint,text,timestamptz,jsonb)'
  ]::text[]),'service_role'
    ) allowed CROSS JOIN unnest(ARRAY['anon','authenticated','service_role']) r(name)
    LEFT JOIN pg_catalog.pg_proc p ON p.oid=pg_catalog.to_regprocedure(allowed.signature)
    WHERE p.oid IS NULL OR p.proowner<>current_user::regrole OR NOT p.prosecdef
       OR has_function_privilege(r.name,p.oid,'EXECUTE') IS DISTINCT FROM (r.name=allowed.permitted)
  ) OR EXISTS (
    SELECT FROM unnest(ARRAY[
    'billing.package_discount_events',
    'billing.package_coupon_releases',
    'billing.package_order_control',
    'billing.package_returned_lines',
    'billing.package_return_starts',
    'billing.package_card_disputes'
  ]::text[]) t(name)
    CROSS JOIN unnest(ARRAY['anon','authenticated','service_role']) r(name)
    LEFT JOIN pg_catalog.pg_class c ON c.oid=pg_catalog.to_regclass(t.name)
    WHERE c.oid IS NULL OR NOT c.relrowsecurity OR c.relowner<>current_user::regrole
       OR has_table_privilege(r.name,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
  ) OR NOT EXISTS (SELECT FROM billing.package_order_control WHERE singleton AND enabled=false)
  THEN RAISE EXCEPTION 'PACKAGE_COMMERCE_PRIVILEGES'; END IF;
END;
$install_package_commerce_0104$;
