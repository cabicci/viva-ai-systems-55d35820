-- Lab only. Issuance and replacement serialize on the same student/plan lock.
CREATE TABLE lab.closed_offers (
  code text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  issue_no bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  quote_id text NOT NULL UNIQUE REFERENCES lab.quotes(quote_id),
  student text NOT NULL,
  plan text NOT NULL,
  closed_order_id text NOT NULL REFERENCES lab.renewal_dispatches(order_id),
  previous_paid_id text NOT NULL,
  renewal_enabled boolean NOT NULL,
  FOREIGN KEY (closed_order_id, student, plan) REFERENCES lab.orders(order_id, student, plan),
  FOREIGN KEY (previous_paid_id, student, plan) REFERENCES lab.orders(order_id, student, plan),
  CHECK (code <> quote_id AND code <> closed_order_id AND code <> previous_paid_id)
);

CREATE INDEX closed_offer_sequence ON lab.closed_offers(closed_order_id, issue_no);
CREATE TRIGGER immutable_closed_offer BEFORE UPDATE OR DELETE ON lab.closed_offers
FOR EACH ROW EXECUTE FUNCTION lab.reject_snapshot_change();

-- The existing writer has already checked action and marked the predecessor.
-- An exception rolls that mark back together with the rejected successor.
-- Existing guard_manual_order verifies the cycle, catalog and full immutable quote.
CREATE FUNCTION lab.guard_closed_offer() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  b lab.closed_offers%ROWTYPE;
BEGIN
  SELECT * INTO b FROM lab.closed_offers WHERE quote_id = NEW.quote_id;
  IF NOT FOUND THEN RETURN NEW; END IF;
  IF current_setting('transaction_isolation') <> 'read committed'
     OR NOT pg_try_advisory_xact_lock(hashtext(b.student), hashtext(b.plan))
     OR EXISTS (
       SELECT 1 FROM lab.closed_offers later
       WHERE later.closed_order_id = b.closed_order_id AND later.issue_no > b.issue_no
     )
     OR NOT EXISTS (
       SELECT 1 FROM lab.orders o
       JOIN lab.renewal_agreements a ON a.anchor_order_id = o.anchor_order_id
       JOIN lab.attempts p ON p.order_id = o.order_id
       JOIN lab.events e ON e.event_id = p.closed_event_id
       WHERE o.order_id = b.closed_order_id AND o.replaced_by = NEW.order_id
         AND o.previous_paid_id = b.previous_paid_id AND NEW.previous_paid_id = b.previous_paid_id
         AND o.paid_at IS NULL AND NEW.anchor_order_id IS NULL
         AND (NEW.student, NEW.buyer, NEW.plan) = (b.student, b.student, b.plan)
         AND (o.product_id, o.market, o.term) = (NEW.product_id, NEW.market, NEW.term)
         AND a.superseded_by IS NULL AND a.enabled = b.renewal_enabled
         AND NEW.issued_at_ms >= extract(epoch FROM e.received_at) * 1000
     )
  THEN
    RAISE EXCEPTION 'CLOSED_OFFER_CHANGED' USING ERRCODE = 'P1302';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER bound_closed_offer BEFORE INSERT ON lab.orders
FOR EACH ROW EXECUTE FUNCTION lab.guard_closed_offer();
