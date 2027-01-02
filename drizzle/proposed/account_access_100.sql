-- Item 100. Apply only through the managed project after review.
-- No writes to auth tables. Supabase Auth owns banned_until and session creation.
BEGIN;
DO $guard$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_db_role_setting s,
      LATERAL pg_catalog.unnest(s.setconfig) setting
    WHERE s.setrole IN (0, 'authenticator'::regrole::oid)
      AND s.setdatabase IN (0, (SELECT oid FROM pg_catalog.pg_database WHERE datname = current_database()))
      AND split_part(setting, '=', 1) = 'pgrst.db_pre_request'
      AND split_part(setting, '=', 2) <> ''
  ) OR to_regprocedure('public.masaarat_account_access()') IS NOT NULL THEN
    RAISE EXCEPTION 'Review existing request configuration before installation';
  END IF;
END;
$guard$;

CREATE FUNCTION public.masaarat_account_access()
RETURNS timestamptz
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE
  actor uuid;
  until_at timestamptz;
  cutoff text;
BEGIN
  IF auth.role() IS DISTINCT FROM 'authenticated' THEN RETURN statement_timestamp(); END IF;
  actor := auth.uid();
  SELECT u.banned_until, u.raw_app_meta_data ->> 'masaarat_access_after'
    INTO until_at, cutoff FROM auth.users u WHERE u.id = actor;
  IF NOT FOUND OR until_at > statement_timestamp() THEN
    RAISE SQLSTATE 'PT403' USING MESSAGE = 'ACCOUNT_ACCESS_CLOSED';
  END IF;
  IF cutoff IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM auth.sessions s
    WHERE s.id = (auth.jwt() ->> 'session_id')::uuid AND s.user_id = actor
      AND s.created_at > cutoff::timestamptz
  ) THEN
    RAISE SQLSTATE 'PT403' USING MESSAGE = 'ACCOUNT_ACCESS_CLOSED';
  END IF;
  RETURN statement_timestamp();
END;
$fn$;
REVOKE ALL ON FUNCTION public.masaarat_account_access() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.masaarat_account_access() TO authenticated, anon, service_role;
ALTER ROLE authenticator SET pgrst.db_pre_request = 'public.masaarat_account_access';
NOTIFY pgrst, 'reload schema';
NOTIFY pgrst, 'reload config';
COMMIT;
