DO $verify$ BEGIN
 IF to_regclass('public.client_error_logs') IS NULL OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.client_error_logs'::regclass) THEN RAISE EXCEPTION 'client_error_logs missing or RLS disabled'; END IF;
 IF has_table_privilege('anon','public.client_error_logs','INSERT') OR has_any_column_privilege('anon','public.client_error_logs','INSERT')
    OR has_table_privilege('authenticated','public.client_error_logs','INSERT') OR has_any_column_privilege('authenticated','public.client_error_logs','INSERT') THEN RAISE EXCEPTION 'Client roles can still insert error logs'; END IF;
 IF NOT has_table_privilege('service_role','public.client_error_logs','INSERT') OR NOT has_table_privilege('service_role','public.client_error_logs','SELECT') THEN RAISE EXCEPTION 'service_role lacks error log access'; END IF;
 IF has_table_privilege('authenticated','public.client_error_logs','SELECT') THEN RAISE EXCEPTION 'authenticated unexpectedly has SELECT'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='client_error_logs' AND policyname='admins can read error logs' AND cmd='SELECT' AND permissive='PERMISSIVE') THEN RAISE EXCEPTION 'Admin read policy missing'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='client_error_logs' AND policyname='lc09_active_account' AND permissive='RESTRICTIVE') THEN RAISE EXCEPTION 'Restrictive lc09 policy missing'; END IF;
 IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='client_error_logs' AND policyname IN ('anyone can insert error logs','anon can insert anonymous error logs','authenticated can insert own error logs')) THEN RAISE EXCEPTION 'Client insert policies still present'; END IF;
END $verify$;