-- Remove only the entry points. Activated balances and coupon records remain intact.
DROP FUNCTION public.package_discount_confirm(uuid);
DROP FUNCTION billing.confirm_package_checkout(uuid,uuid,text,uuid[]);
DROP FUNCTION public.package_discount_prepare(uuid,integer,text,uuid,text);
