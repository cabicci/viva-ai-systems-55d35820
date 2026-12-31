-- Run in the same isolated fixture. Never discard a binding or a customer's records.
LOCK TABLE billing.commerce_orders IN ACCESS EXCLUSIVE MODE;
DO $check$
BEGIN
 IF EXISTS (SELECT FROM billing.commerce_orders WHERE package_selection_id IS NOT NULL)
 THEN RAISE EXCEPTION 'PACKAGE_ORDERS_PRESENT'; END IF;
END $check$;
DROP FUNCTION billing.prepare_package_month_order(uuid,text,uuid);
DROP TABLE billing.package_order_control;
DROP FUNCTION billing.commerce_activate(uuid);
ALTER FUNCTION billing.commerce_activate_previous(uuid) RENAME TO commerce_activate;
DROP TRIGGER package_month_order_guard ON billing.commerce_orders;
DROP FUNCTION billing.check_package_month_order();
ALTER TABLE billing.commerce_orders
 DROP CONSTRAINT catalogue_binding,
 DROP COLUMN package_selection_id,
 DROP CONSTRAINT commerce_orders_package_check,
 ADD CONSTRAINT commerce_orders_package_check CHECK(package IN
 ('pro','pro_plus','kids','technical','academic','lifetime_course','question_topup'));
