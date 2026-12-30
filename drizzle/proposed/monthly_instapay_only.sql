-- Proposal only. Apply as one transaction while manual methods are disabled.
-- Existing requests replay before INSERT. Exemptions and later settlement stay
-- on their existing paths. The commerce command still owns pricing and identity.
CREATE FUNCTION billing.monthly_instapay_only() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $guard$
BEGIN
  IF (
    NEW.method = 'instapay'
    AND NEW.user_id IS NOT NULL
    AND NEW.group_id IS NULL
    AND NEW.commercial_purchase_id IS NULL
    AND NEW.package = 'pro'
    AND NEW.billing_interval = 'month'
    AND NEW.duration_days IS NULL
    AND NEW.start_rule = 'confirmation'
    AND NEW.requested_start IS NULL
    AND NEW.currency = 'EGP'
    AND NEW.parameters->>'market' = 'EG'
    AND NEW.original_minor = NEW.final_minor
    AND NEW.offer_id IS NULL
    AND NEW.offer_consumed IS FALSE
    AND NEW.discount_term_renewal IS FALSE
    AND (NOT (NEW.parameters ? 'code') OR NEW.parameters->>'code' = '')
    AND (NOT (NEW.parameters ? 'renewal') OR NEW.parameters->'renewal' = 'false'::jsonb)
  ) IS NOT TRUE THEN
    RAISE EXCEPTION 'COMMERCE_MONTHLY_INSTAPAY_ONLY';
  END IF;
  RETURN NEW;
END;
$guard$;

REVOKE EXECUTE ON FUNCTION billing.monthly_instapay_only()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER monthly_instapay_only
BEFORE INSERT ON billing.commerce_orders
FOR EACH ROW
WHEN (NEW.final_minor > 0 AND NEW.method IN ('instapay', 'wallet', 'bank'))
EXECUTE FUNCTION billing.monthly_instapay_only();
