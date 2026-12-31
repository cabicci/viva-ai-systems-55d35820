-- Only in the isolated fixture, never discard a card's audit trail.
DO $guard$
BEGIN
  LOCK TABLE billing.package_discount_events IN ACCESS EXCLUSIVE MODE;
  IF EXISTS(SELECT FROM billing.package_discount_events) THEN
    RAISE EXCEPTION 'DISCOUNT_HISTORY_PRESENT';
  END IF;
END $guard$;
DROP FUNCTION public.package_discount_command(jsonb);
DROP TABLE billing.package_discount_events;
