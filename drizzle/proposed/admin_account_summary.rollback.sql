-- After reverting the account card, remove its read-only projection.
DROP FUNCTION public.admin_account_summary(text);
