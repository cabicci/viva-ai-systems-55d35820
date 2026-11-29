-- Course titles and visibility always come from the live course row. The small
-- per-language projection on each version only stores public station/step labels.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint
ALTER TABLE curriculum_private.versions ADD COLUMN catalogue_stations jsonb;
--> statement-breakpoint
CREATE FUNCTION curriculum_private.catalogue_station_list(payload jsonb, lang text)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT jsonb_agg(jsonb_build_object(
    'id', station->>'id', 'title', station->'title'->>lang,
    'steps', (SELECT jsonb_agg(jsonb_build_object(
      'id', step->>'id', 'title', step->'title'->>lang) ORDER BY step_order)
      FROM jsonb_array_elements(station->'steps') WITH ORDINALITY AS steps(step, step_order))
  ) ORDER BY station_order)
  FROM jsonb_array_elements(payload->'stations') WITH ORDINALITY AS stations(station, station_order)
$$;
--> statement-breakpoint
CREATE FUNCTION curriculum_private.catalogue_station_locales(payload jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT jsonb_object_agg(lang, curriculum_private.catalogue_station_list(payload, lang))
  FROM unnest(ARRAY['ar-EG','ar-MSA','ar-Gulf','en']) AS locales(lang)
$$;
--> statement-breakpoint
CREATE FUNCTION curriculum_private.refresh_catalogue_stations()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  NEW.catalogue_stations := curriculum_private.catalogue_station_locales(NEW.public_payload);
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  NEW.catalogue_stations := NULL;
  RAISE WARNING 'Curriculum catalogue projection unavailable for course %, SQLSTATE %', NEW.course, SQLSTATE;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER refresh_catalogue_stations BEFORE INSERT OR UPDATE OF public_payload
ON curriculum_private.versions FOR EACH ROW EXECUTE FUNCTION curriculum_private.refresh_catalogue_stations();
--> statement-breakpoint
UPDATE curriculum_private.versions v
SET catalogue_stations = curriculum_private.catalogue_station_locales(v.public_payload)
FROM curriculum_private.courses c
WHERE (v.area,v.course,v.version) = (c.area,c.id,c.active_version);
--> statement-breakpoint
CREATE FUNCTION curriculum_private.published_course_summaries(area_key text, lang text, course_key text)
RETURNS TABLE(id text, summary jsonb) LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT c.id, jsonb_build_object(
    'id', c.id, 'area', c.area, 'title', c.titles->>lang, 'version', c.active_version,
    'stations', CASE WHEN v.catalogue_stations ? lang THEN v.catalogue_stations->lang
                     ELSE curriculum_private.catalogue_station_list(v.public_payload,lang) END)
  FROM curriculum_private.courses c
  JOIN curriculum_private.versions v ON (v.area,v.course,v.version) = (c.area,c.id,c.active_version)
  WHERE c.area = area_key AND lang = ANY(c.locales) AND (course_key IS NULL OR c.id = course_key)
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.curriculum_catalogue(p_area text, p_locale text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(jsonb_agg(summary ORDER BY id), '[]'::jsonb)
  FROM curriculum_private.published_course_summaries(p_area,p_locale,NULL)
$$;
--> statement-breakpoint
CREATE FUNCTION public.curriculum_course_summary(p_area text,p_locale text,p_course text)
RETURNS jsonb LANGUAGE sql STABLE STRICT SECURITY DEFINER SET search_path = '' AS $$
  SELECT summary FROM curriculum_private.published_course_summaries(p_area,p_locale,p_course)
  WHERE id = p_course
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.curriculum_course_summary(text,text,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.curriculum_course_summary(text,text,text) TO anon, authenticated, service_role;
--> statement-breakpoint
NOTIFY pgrst, 'reload schema';
