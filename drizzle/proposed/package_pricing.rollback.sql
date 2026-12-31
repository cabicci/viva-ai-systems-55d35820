-- In a transaction, before reverting the selection layer.
LOCK TABLE billing.package_deals,billing.package_confirmed_prices IN ACCESS EXCLUSIVE MODE;
DO $check$
BEGIN
 IF EXISTS(SELECT FROM billing.package_deals) OR EXISTS(SELECT FROM billing.package_confirmed_prices)
 THEN RAISE EXCEPTION 'PRESERVE_PRICING'; END IF;
END $check$;
DROP FUNCTION billing.confirm_package_price(uuid,uuid,text,uuid[],jsonb);
DROP FUNCTION billing.package_pricing_context(uuid,uuid[],text,jsonb,text);
DROP FUNCTION billing.package_owned(uuid,uuid,text);
DROP FUNCTION billing.package_active_deals(timestamptz);
DROP TABLE billing.package_activations;
DROP FUNCTION billing.package_validate_activation();
DROP FUNCTION billing.package_recipient_ok(uuid,uuid,jsonb);
DROP TABLE billing.package_confirmed_prices,billing.package_deals;
