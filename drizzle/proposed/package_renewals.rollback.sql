-- Reverse before package_balances. Never discard a recorded choice.
LOCK TABLE billing.package_renewal_events IN ACCESS EXCLUSIVE MODE;
DO $check$
BEGIN
 IF EXISTS(SELECT FROM billing.package_renewal_events) THEN RAISE EXCEPTION 'PRESERVE_RENEWALS'; END IF;
END $check$;
DROP FUNCTION billing.package_renewal_choice(uuid,uuid,integer,uuid,text,jsonb);
DROP FUNCTION billing.package_dates(uuid,uuid,text,jsonb);
DROP FUNCTION billing.package_renewals(uuid,uuid);
DROP TABLE billing.package_renewal_events;
