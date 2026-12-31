-- Remove only the account command. Preserve titles, renewal history and the original reader.
REVOKE EXECUTE ON FUNCTION public.package_account_manage(jsonb) FROM authenticated;
DROP FUNCTION public.package_account_manage(jsonb);
