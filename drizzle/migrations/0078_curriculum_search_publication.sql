-- The only teaching fields eligible for public search copy are explicitly labelled by the author.
CREATE OR REPLACE FUNCTION curriculum_private.catalogue_station_list(payload jsonb, lang text)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT jsonb_agg(jsonb_build_object(
    'id', station->>'id', 'title', station->'title'->>lang,
    'steps', (SELECT jsonb_agg(jsonb_build_object('id',step->>'id','title',step->'title'->>lang)
      || jsonb_strip_nulls(jsonb_build_object('publicObjective',step->'publicObjective'->>lang))
      ORDER BY step_order) FROM jsonb_array_elements(station->'steps') WITH ORDINALITY AS steps(step,step_order))
  ) ORDER BY station_order)
  FROM jsonb_array_elements(payload->'stations') WITH ORDINALITY AS stations(station,station_order)
$$;
--> statement-breakpoint
ALTER TABLE curriculum_private.versions ADD COLUMN catalogue_public_summary jsonb;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION curriculum_private.refresh_catalogue_stations()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  NEW.catalogue_public_summary := NEW.public_payload->'publicSummary';
  NEW.catalogue_stations := curriculum_private.catalogue_station_locales(NEW.public_payload);
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  NEW.catalogue_stations := NULL;
  RAISE WARNING 'Curriculum catalogue projection unavailable for course %, SQLSTATE %', NEW.course, SQLSTATE;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION curriculum_private.published_course_summaries(area_key text, lang text, course_key text)
RETURNS TABLE(id text, summary jsonb) LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT c.id, jsonb_build_object(
    'id',c.id,'area',c.area,'title',c.titles->>lang,'version',c.active_version,
    'stations',CASE WHEN v.catalogue_stations ? lang THEN v.catalogue_stations->lang
      ELSE curriculum_private.catalogue_station_list(v.public_payload,lang) END)
    || jsonb_strip_nulls(jsonb_build_object('publicSummary',v.catalogue_public_summary->>lang))
  FROM curriculum_private.courses c JOIN curriculum_private.versions v
    ON (v.area,v.course,v.version)=(c.area,c.id,c.active_version)
  WHERE c.area=area_key AND lang=ANY(c.locales) AND (course_key IS NULL OR c.id=course_key)
$$;
--> statement-breakpoint
CREATE TABLE curriculum_private.seo_checks (
  area text NOT NULL, course text NOT NULL, version text NOT NULL, previous_version text,
  state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','checking','passed','failed')),
  due_at timestamptz NOT NULL DEFAULT now(), lease uuid, report jsonb, checked_at timestamptz,
  PRIMARY KEY(area,course),
  FOREIGN KEY(area,course) REFERENCES curriculum_private.courses(area,id) ON DELETE CASCADE
);
--> statement-breakpoint
ALTER TABLE curriculum_private.seo_checks ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE FUNCTION curriculum_private.enqueue_seo_check() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NEW.active_version IS NULL THEN
    DELETE FROM curriculum_private.seo_checks WHERE area=NEW.area AND course=NEW.id;
  ELSE
    INSERT INTO curriculum_private.seo_checks(area,course,version,previous_version)
    VALUES(NEW.area,NEW.id,NEW.active_version,CASE WHEN TG_OP='UPDATE' THEN OLD.active_version END)
    ON CONFLICT(area,course) DO UPDATE SET version=excluded.version,previous_version=excluded.previous_version,state='pending',due_at=now(),lease=NULL,report=NULL,checked_at=NULL;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER enqueue_seo_after_activation AFTER UPDATE OF active_version ON curriculum_private.courses
FOR EACH ROW WHEN (OLD.active_version IS DISTINCT FROM NEW.active_version)
EXECUTE FUNCTION curriculum_private.enqueue_seo_check();
--> statement-breakpoint
CREATE TRIGGER enqueue_seo_after_active_insert AFTER INSERT ON curriculum_private.courses
FOR EACH ROW WHEN (NEW.active_version IS NOT NULL) EXECUTE FUNCTION curriculum_private.enqueue_seo_check();
--> statement-breakpoint
INSERT INTO curriculum_private.seo_checks(area,course,version)
SELECT area,id,active_version FROM curriculum_private.courses WHERE active_version IS NOT NULL;
--> statement-breakpoint
CREATE FUNCTION public.curriculum_seo_claim() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE job curriculum_private.seo_checks; manifest jsonb;
BEGIN
  SELECT * INTO job FROM curriculum_private.seo_checks WHERE state <> 'passed' AND due_at<=now()
    ORDER BY due_at,area,course LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN NULL; END IF;
  UPDATE curriculum_private.seo_checks SET state='checking',lease=gen_random_uuid(),due_at=now()+interval '45 minutes'
    WHERE area=job.area AND course=job.course RETURNING * INTO job;
  SELECT jsonb_build_object('area',job.area,'id',job.course,'version',job.version,'lease',job.lease,
    'previous',(SELECT jsonb_build_object('locales',p.public_payload->'locales','lessons',
      (SELECT jsonb_agg(l->'id') FROM jsonb_array_elements(p.public_payload->'stations') s,jsonb_array_elements(s->'steps') l))
      FROM curriculum_private.versions p WHERE (p.area,p.course,p.version)=(job.area,job.course,job.previous_version)),
    'locales',v.public_payload->'locales','title',v.public_payload->'title','summary',v.public_payload->'publicSummary',
    'lessons',(SELECT jsonb_agg(jsonb_build_object('id',l->>'id','title',l->'title','objective',l->'publicObjective'))
      FROM jsonb_array_elements(v.public_payload->'stations') s,jsonb_array_elements(s->'steps') l))
    INTO STRICT manifest FROM curriculum_private.versions v WHERE (v.area,v.course,v.version)=(job.area,job.course,job.version);
  RETURN manifest;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.curriculum_seo_finish(p_lease uuid,p_report jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  UPDATE curriculum_private.seo_checks SET state=CASE WHEN (p_report->>'failures')::int=0 THEN 'passed' ELSE 'failed' END,
    checked_at=now(),due_at=now()+interval '15 minutes',lease=NULL,report=p_report
    WHERE lease=p_lease AND state='checking';
  RETURN FOUND;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.curriculum_seo_admin_status() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('area',area,'course',course,'version',version,
    'state',state,'report',report,'checkedAt',checked_at)), '[]'::jsonb) FROM curriculum_private.seo_checks
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.curriculum_seo_claim(), public.curriculum_seo_finish(uuid,jsonb),public.curriculum_seo_admin_status()
  FROM PUBLIC,anon,authenticated;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.curriculum_seo_claim(), public.curriculum_seo_finish(uuid,jsonb),public.curriculum_seo_admin_status() TO service_role;
--> statement-breakpoint
NOTIFY pgrst,'reload schema';
