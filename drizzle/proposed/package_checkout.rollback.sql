-- Remove only the entry point. Activated balances and coupon records remain intact.
DROP FUNCTION billing.confirm_package_checkout(uuid,uuid,text,uuid[]);
