-- Disposable PostgreSQL fixture only. No endpoint, price editing, or sale switch.
-- Install after the recorded account reader. The caller owns the transaction.
ALTER TABLE billing.commerce_orders
 DROP CONSTRAINT commerce_orders_package_check,
 ADD CONSTRAINT commerce_orders_package_check CHECK(package IN
 ('pro','pro_plus','kids','technical','academic','lifetime_course','question_topup','catalogue')),
 ADD COLUMN package_selection_id uuid UNIQUE REFERENCES billing.package_confirmed_prices(selection_id),
 ADD CONSTRAINT catalogue_binding CHECK (
    (package<>'catalogue' AND package_selection_id IS NULL)
 OR (package='catalogue' AND package_selection_id IS NOT NULL
     AND commercial_purchase_id IS NULL AND group_id IS NULL AND offer_id IS NULL
     AND billing_interval='month' AND duration_days IS NULL AND requested_start IS NULL
     AND start_rule='confirmation' AND final_minor>0 AND method IN ('instapay','wallet','bank')));

-- A single selection fixes the buyer and the price. A customer cannot repoint
-- a paid order or turn an older SKU into an order for these lines.
CREATE FUNCTION billing.check_package_month_order() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $bind$
BEGIN
 IF TG_OP='UPDATE' AND NEW.package_selection_id IS DISTINCT FROM OLD.package_selection_id
 THEN RAISE EXCEPTION 'PACKAGE_SELECTION_IMMUTABLE'; END IF;
 IF NEW.package_selection_id IS NULL THEN RETURN NEW; END IF;
 IF NOT EXISTS (
    SELECT FROM billing.package_selections s
    JOIN billing.package_confirmed_prices p ON p.selection_id=s.id
    JOIN auth.users u ON u.id=s.buyer
    WHERE s.id=NEW.package_selection_id AND s.buyer=NEW.user_id
      AND lower(btrim(u.email))=NEW.recipient_email
      AND NEW.currency=CASE s.region WHEN 'EG' THEN 'EGP' WHEN 'INTL' THEN 'USD' END
      AND p.total_minor=NEW.final_minor
      AND NEW.original_minor=(SELECT sum((x->>'original')::bigint) FROM jsonb_array_elements(p.terms) x)
      AND (SELECT count(*) FROM billing.package_chosen_terms l WHERE l.selection_id=s.id
        AND l.term='month' AND l.price->>'currency'=NEW.currency)=jsonb_array_length(p.terms)
      AND jsonb_array_length(p.terms)>0
 ) THEN RAISE EXCEPTION 'PACKAGE_ORDER_MISMATCH'; END IF;
 RETURN NEW;
END $bind$;
REVOKE ALL ON FUNCTION billing.check_package_month_order() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER package_month_order_guard BEFORE INSERT OR UPDATE OF package_selection_id,user_id,
 recipient_email,original_minor,final_minor,currency ON billing.commerce_orders
 FOR EACH ROW EXECUTE FUNCTION billing.check_package_month_order();

ALTER FUNCTION billing.commerce_activate(uuid) RENAME TO commerce_activate_previous;
CREATE FUNCTION billing.commerce_activate(p_order uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $activate$
DECLARE o billing.commerce_orders%ROWTYPE; n integer; paid integer;
BEGIN
 SELECT * INTO o FROM billing.commerce_orders WHERE id=p_order FOR UPDATE;
 IF o.package_selection_id IS NULL THEN
   RETURN billing.commerce_activate_previous(p_order);
 END IF;
 IF o.review_status<>'confirmed' OR o.user_id IS NULL THEN RETURN NULL; END IF;
 PERFORM billing.commerce_assert_identity(o.user_id);
 PERFORM billing.commercial_lock(o.user_id);
 IF o.confirmed_at IS NULL OR o.confirmed_at>=o.expires_at
    OR billing.commercial_account_allowed(o.user_id) IS NOT TRUE
    OR NOT EXISTS (SELECT FROM billing.package_confirmed_prices p
       JOIN billing.package_selections s ON s.id=p.selection_id
       WHERE s.id=o.package_selection_id AND s.buyer=o.user_id AND p.total_minor=o.final_minor)
    OR (SELECT coalesce(sum(amount_minor),0) FROM billing.commerce_allocations WHERE order_id=o.id)<>o.final_minor
    OR EXISTS (SELECT FROM billing.commerce_allocations a JOIN billing.commerce_payments f ON f.id=a.payment_id
       WHERE a.order_id=o.id AND (f.user_id IS DISTINCT FROM o.user_id OR f.group_id IS NOT NULL
       OR f.currency<>o.currency OR f.method<>o.method OR f.confirmed_by IS NULL
       OR a.amount_minor>f.amount_minor))
    OR EXISTS (SELECT FROM billing.commerce_refunds WHERE order_id=o.id)
 THEN RAISE EXCEPTION 'PACKAGE_PAYMENT_MISMATCH'; END IF;

 -- Stable identifiers for reconciliation only. Evidence comes from verified funds above.
 SELECT count(*), count(a.evidence_id) INTO n,paid
 FROM billing.package_selection_lines l
 LEFT JOIN billing.package_activations a ON a.source_line=l.source_line
   AND a.selection_id=l.selection_id
   AND a.evidence_id=left(encode(sha256(uuid_send(o.id)||uuid_send(l.source_line)),'hex'),32)::uuid
 WHERE l.selection_id=o.package_selection_id;
 IF n=0 THEN RAISE EXCEPTION 'PACKAGE_EMPTY'; END IF;
 IF paid=n THEN RETURN o.id; END IF;
 IF paid<>0 OR EXISTS (SELECT FROM billing.package_activations WHERE selection_id=o.package_selection_id)
 THEN RAISE EXCEPTION 'PACKAGE_ACTIVATION_CONFLICT'; END IF;
 IF clock_timestamp()>=o.expires_at THEN RAISE EXCEPTION 'PACKAGE_ORDER_EXPIRED'; END IF;
 INSERT INTO billing.package_activations(selection_id,source_line,evidence_id)
 SELECT l.selection_id,l.source_line,
    left(encode(sha256(uuid_send(o.id)||uuid_send(l.source_line)),'hex'),32)::uuid
 FROM billing.package_selection_lines l WHERE l.selection_id=o.package_selection_id ORDER BY l.source_line;
 RETURN o.id;
END $activate$;
REVOKE ALL ON FUNCTION billing.commerce_activate(uuid) FROM PUBLIC,anon,authenticated,service_role;
