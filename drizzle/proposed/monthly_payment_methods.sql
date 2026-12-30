-- Candidate for the disposable monthly tests only. Not a deployment.
-- Both starts take the account locks before reaching these triggers. Reuse
-- checkout's last lock, never take a row lock on the opposite payment path.
CREATE FUNCTION billing.guard_month_payment_method() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = '' AS $guard$
BEGIN
  IF NEW.user_id IS NULL OR NEW.billing_interval IS DISTINCT FROM 'month' THEN
    RETURN NEW;
  END IF;

  IF TG_TABLE_NAME = 'commerce_orders' THEN
    IF NEW.package NOT IN ('pro','pro_plus') OR NEW.method NOT IN ('bank','instapay','wallet')
       OR NEW.group_id IS NOT NULL OR NEW.commercial_purchase_id IS NOT NULL
       OR NEW.duration_days IS NOT NULL OR NEW.final_minor <= 0 THEN
      RETURN NEW;
    END IF;
    IF TG_OP = 'INSERT' THEN
      IF NEW.review_status <> 'awaiting_receipt' THEN RETURN NEW; END IF;
    ELSE
      -- A rejected transfer can be resubmitted. Guard only its re-entry.
      IF OLD.review_status <> 'rejected' OR NEW.review_status NOT IN ('pending','more_info') THEN RETURN NEW; END IF;
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended('stripe-checkout:' || NEW.user_id::text, 0));
    IF EXISTS (
      SELECT FROM billing.subscriptions s
      JOIN billing.plan_versions v ON v.id=s.plan_version_id
      JOIN billing.plan_catalog p ON p.id=v.plan_id
      WHERE s.user_id=NEW.user_id AND s.billing_state='checkout_pending'
        AND s.billing_interval='month' AND v.billing_interval='month'
        AND p.plan_key IN ('pro','pro_plus')
    ) THEN
      RAISE EXCEPTION 'COMMERCE_PAYMENT_IN_PROGRESS';
    END IF;
  ELSE
    IF NEW.billing_state IS DISTINCT FROM 'checkout_pending' THEN RETURN NEW; END IF;
    IF TG_OP = 'UPDATE' AND OLD.billing_state='checkout_pending'
       AND OLD.checkout_generation IS NOT DISTINCT FROM NEW.checkout_generation THEN
      RETURN NEW;
    END IF;
    IF NOT EXISTS (
      SELECT FROM billing.plan_versions v JOIN billing.plan_catalog p ON p.id=v.plan_id
      WHERE v.id=NEW.plan_version_id AND v.billing_interval='month' AND p.plan_key IN ('pro','pro_plus')
    ) THEN RETURN NEW; END IF;

    -- prepare_stripe_checkout already holds stripe-checkout: for this buyer.
    IF EXISTS (
      SELECT FROM billing.commerce_orders o
      WHERE o.user_id=NEW.user_id AND o.billing_interval='month' AND o.package IN ('pro','pro_plus')
        AND o.method IN ('bank','instapay','wallet') AND o.final_minor>0
        AND o.group_id IS NULL AND o.commercial_purchase_id IS NULL AND o.duration_days IS NULL
        AND (
          (o.review_status='awaiting_receipt' AND o.expires_at>now())
          OR (o.review_status IN ('pending','more_info') AND (
            o.expires_at>now() OR EXISTS (
              SELECT FROM billing.commerce_receipts r WHERE r.order_id=o.id AND r.created_at<=o.expires_at
            )
          ))
        )
    ) THEN
      RAISE EXCEPTION 'COMMERCE_PAYMENT_IN_PROGRESS';
    END IF;
  END IF;
  RETURN NEW;
END;
$guard$;

REVOKE ALL ON FUNCTION billing.guard_month_payment_method() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER guard_month_transfer AFTER INSERT OR UPDATE OF review_status
  ON billing.commerce_orders FOR EACH ROW EXECUTE FUNCTION billing.guard_month_payment_method();
CREATE TRIGGER guard_month_card AFTER INSERT OR UPDATE OF billing_state, checkout_generation
  ON billing.subscriptions FOR EACH ROW EXECUTE FUNCTION billing.guard_month_payment_method();
