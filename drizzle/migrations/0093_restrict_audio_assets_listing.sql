SET LOCAL lock_timeout = '5s';
DO $pre$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id='audio-assets' AND public) THEN
    RAISE EXCEPTION 'audio-assets bucket missing or not public';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='storage' AND tablename='objects'
    AND policyname='Public read audio-assets by name' AND cmd='SELECT' AND permissive='PERMISSIVE') THEN
    RAISE EXCEPTION 'Expected audio-assets read policy missing';
  END IF;
END $pre$;
ALTER POLICY "Public read audio-assets by name" ON storage.objects
  TO authenticated
  USING (bucket_id = 'audio-assets' AND public.has_role((select auth.uid()), 'admin'::public.app_role));
DO $post$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='storage' AND tablename='objects'
    AND policyname='Public read audio-assets by name' AND cmd='SELECT' AND permissive='PERMISSIVE'
    AND roles = ARRAY['authenticated']::name[] AND qual ILIKE '%has_role%admin%' AND qual ILIKE '%audio-assets%') THEN
    RAISE EXCEPTION 'audio-assets read policy postcondition failed';
  END IF;
  IF (SELECT count(*) FROM pg_policies WHERE schemaname='storage' AND tablename='objects'
    AND policyname IN ('audio_assets_admin_insert','audio_assets_admin_update','audio_assets_admin_delete')) <> 3 THEN
    RAISE EXCEPTION 'audio-assets write policies changed';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id='audio-assets' AND public) THEN
    RAISE EXCEPTION 'audio-assets bucket no longer public';
  END IF;
END $post$;