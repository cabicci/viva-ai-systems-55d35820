-- Disable manual methods first and keep them disabled through rollback.
-- Run both statements in one transaction. Existing orders and rights stay intact.
DROP TRIGGER monthly_instapay_only ON billing.commerce_orders;
DROP FUNCTION billing.monthly_instapay_only();
