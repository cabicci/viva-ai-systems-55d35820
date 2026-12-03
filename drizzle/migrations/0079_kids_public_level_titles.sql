CREATE TABLE curriculum_private.kids_level_titles (
  level_id text NOT NULL,
  locale text NOT NULL,
  revision text NOT NULL,
  titles jsonb NOT NULL,
  PRIMARY KEY (level_id,locale)
);
--> statement-breakpoint
ALTER TABLE curriculum_private.kids_level_titles ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON curriculum_private.kids_level_titles FROM PUBLIC,anon,authenticated;
--> statement-breakpoint
CREATE FUNCTION curriculum_private.kids_level_revision(p_level text,p_locale text)
RETURNS text LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT encode(sha256(convert_to(jsonb_agg(jsonb_build_array(a.lesson_number,a.approved_sha256,o.id,o.version)
    ORDER BY a.lesson_number)::text,'UTF8')),'hex')
  FROM public.kids_content_approvals a
  JOIN storage.objects o ON o.bucket_id='kids-lesson-content'
    AND o.name=a.level_id || '/lesson-' || lpad(a.lesson_number::text,2,'0') || '/' || a.locale || '.json'
  WHERE a.level_id=p_level AND a.locale=p_locale AND a.lesson_number BETWEEN 1 AND 12
    AND a.approved_sha256 ~ '^[a-f0-9]{64}$' AND o.version IS NOT NULL
    AND o.archived_at IS NULL AND o.is_delete_marker IS NOT TRUE
    AND public.kids_public_launch_open()
  HAVING count(*)=12 AND count(DISTINCT a.lesson_number)=12
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION curriculum_private.kids_level_revision(text,text) FROM PUBLIC,anon,authenticated;
--> statement-breakpoint
CREATE FUNCTION public.kids_catalogue_title_snapshot(p_level text,p_locale text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  WITH live AS MATERIALIZED (SELECT curriculum_private.kids_level_revision(p_level,p_locale) AS revision)
  SELECT jsonb_build_object('levelId',p_level,'locale',p_locale) ||
    CASE WHEN t.titles IS NULL THEN jsonb_build_object('revision',live.revision)
         ELSE jsonb_build_object('titles',t.titles) END
  FROM live LEFT JOIN curriculum_private.kids_level_titles t
    ON (t.level_id,t.locale,t.revision)=(p_level,p_locale,live.revision)
  WHERE live.revision IS NOT NULL
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.kids_catalogue_title_snapshot(text,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.kids_catalogue_title_snapshot(text,text) TO anon,authenticated,service_role;
--> statement-breakpoint
CREATE FUNCTION public.remember_kids_catalogue_titles(p_level text,p_locale text,p_revision text,p_titles jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF p_revision IS NULL OR p_revision IS DISTINCT FROM curriculum_private.kids_level_revision(p_level,p_locale)
    THEN RETURN false; END IF;
  IF jsonb_typeof(p_titles) IS DISTINCT FROM 'array' THEN RETURN false; END IF;
  IF jsonb_array_length(p_titles)<>12 OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_titles) WITH ORDINALITY AS r(item,n)
    WHERE jsonb_typeof(item) IS DISTINCT FROM 'object'
      OR item IS DISTINCT FROM jsonb_build_object('lessonNumber',n,'title',item->'title')
      OR jsonb_typeof(item->'title') IS DISTINCT FROM 'string'
      OR length(btrim(item->>'title')) NOT BETWEEN 1 AND 160
  ) THEN RETURN false; END IF;
  INSERT INTO curriculum_private.kids_level_titles(level_id,locale,revision,titles)
  VALUES(p_level,p_locale,p_revision,p_titles)
  ON CONFLICT(level_id,locale) DO UPDATE SET revision=excluded.revision,titles=excluded.titles;
  RETURN true;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.remember_kids_catalogue_titles(text,text,text,jsonb) FROM PUBLIC,anon,authenticated;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.remember_kids_catalogue_titles(text,text,text,jsonb) TO service_role;
--> statement-breakpoint
NOTIFY pgrst,'reload schema';
