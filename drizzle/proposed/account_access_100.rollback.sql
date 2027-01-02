-- Roll back only this installation, after the UI is withdrawn and active holds reviewed.
BEGIN;
DO $guard$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_db_role_setting s,
      LATERAL pg_catalog.unnest(s.setconfig) setting
    WHERE s.setrole = 'authenticator'::regrole::oid AND s.setdatabase = 0
      AND setting = 'pgrst.db_pre_request=public.masaarat_account_access'
  ) THEN RAISE EXCEPTION 'Request hook has changed'; END IF;
END;
$guard$;
ALTER ROLE authenticator RESET pgrst.db_pre_request;
NOTIFY pgrst, 'reload config';
COMMIT;
-- Phase two is separate. Only after confirming reload and retiring RPC callers:
-- DROP FUNCTION public.masaarat_account_access();
-- NOTIFY pgrst, 'reload schema';
