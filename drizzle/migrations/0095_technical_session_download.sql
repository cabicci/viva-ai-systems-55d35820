ALTER POLICY technical_authorized_download ON storage.objects TO authenticated USING (
  bucket_id = 'technical-downloads'
  AND public.technical_storage_allowed(name)
  AND (
    storage.allow_only_operation('storage.object.get_authenticated')
    OR public.has_role((SELECT auth.uid()), 'admin'::public.app_role)
  )
);