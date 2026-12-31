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
