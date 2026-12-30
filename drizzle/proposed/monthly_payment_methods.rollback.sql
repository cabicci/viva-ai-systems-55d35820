-- With new checkout paused, remove only the disposable candidate guards.
DROP TRIGGER guard_month_card ON billing.subscriptions;
DROP TRIGGER guard_month_transfer ON billing.commerce_orders;
DROP FUNCTION billing.guard_month_payment_method();
