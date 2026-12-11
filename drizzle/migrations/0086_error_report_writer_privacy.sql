-- The browser submits reports to logClientError, which sanitizes and rate-limits
-- the payload before the service role writes it. Keep the existing admin read policy.
DROP POLICY IF EXISTS "anyone can insert error logs" ON public.client_error_logs;
--> statement-breakpoint
DROP POLICY IF EXISTS "anon can insert anonymous error logs" ON public.client_error_logs;
--> statement-breakpoint
DROP POLICY IF EXISTS "authenticated can insert own error logs" ON public.client_error_logs;
--> statement-breakpoint
REVOKE INSERT ON TABLE public.client_error_logs FROM PUBLIC, anon, authenticated;
--> statement-breakpoint
GRANT INSERT ON TABLE public.client_error_logs TO service_role;
