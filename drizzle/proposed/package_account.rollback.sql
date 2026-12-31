-- Remove only the isolated display endpoint and its private projection.
DROP FUNCTION public.package_account_read();
DROP FUNCTION billing.package_account_snapshot(uuid);
