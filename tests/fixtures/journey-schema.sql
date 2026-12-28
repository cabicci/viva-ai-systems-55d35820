-- Fresh PostgreSQL lab only. No real accounts or payment operations.
CREATE SCHEMA lab;

CREATE TABLE lab.terms (
  product_id text NOT NULL,
  plan text NOT NULL,
  market text NOT NULL,
  term text NOT NULL,
  revision integer NOT NULL,
  currency text NOT NULL,
  amount integer NOT NULL,
  PRIMARY KEY (product_id, market, term)
);

-- Copy the field layout without a dependency on current catalog entries.
-- The acceptance decision must be able to reject stale or inconsistent quotes.
CREATE TABLE lab.quotes (
  LIKE lab.terms,
  quote_id text PRIMARY KEY,
  buyer text NOT NULL,
  student text NOT NULL,
  expires_at_ms bigint NOT NULL,
  original_minor integer NOT NULL,
  issued_at_ms bigint NOT NULL
);

-- Replacements stay on the same purchase. A new purchase follows one settled order.
CREATE TABLE lab.orders (
  LIKE lab.quotes,
  order_id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  accepted_at_ms bigint NOT NULL,
  retry_until_ms bigint NOT NULL CHECK (retry_until_ms > accepted_at_ms),
  replaced_by text UNIQUE,
  previous_paid_id text,
  paid_at timestamptz,
  completed_at timestamptz,
  CHECK (completed_at IS NULL OR (isfinite(completed_at) AND replaced_by IS NULL
    AND extract(epoch FROM completed_at) * 1000 >= accepted_at_ms)),
  CHECK (CASE WHEN amount > 0 THEN paid_at IS NOT DISTINCT FROM completed_at
              ELSE paid_at IS NULL AND (completed_at IS NULL OR
                extract(epoch FROM completed_at) * 1000 = accepted_at_ms) END),
  FOREIGN KEY (previous_paid_id, student, plan)
    REFERENCES lab.orders (order_id, student, plan),
  CHECK (previous_paid_id IS NULL OR previous_paid_id <> order_id),
  CHECK (paid_at IS NULL OR (isfinite(paid_at) AND replaced_by IS NULL
         AND extract(epoch FROM paid_at) * 1000 >= accepted_at_ms)),
  FOREIGN KEY (quote_id) REFERENCES lab.quotes (quote_id),
  UNIQUE (quote_id),
  UNIQUE (order_id, student, plan),
  FOREIGN KEY (replaced_by, student, plan)
    REFERENCES lab.orders (order_id, student, plan) DEFERRABLE INITIALLY DEFERRED,
  CHECK (replaced_by IS NULL OR replaced_by <> order_id),
  CHECK (buyer = student),
  CHECK (original_minor > 0 AND amount BETWEEN 0 AND original_minor),
  CHECK (issued_at_ms <= accepted_at_ms AND accepted_at_ms < expires_at_ms)
);

CREATE FUNCTION lab.reject_snapshot_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'IMMUTABLE snapshot in %', TG_TABLE_NAME;
END;
$$;

CREATE TRIGGER immutable_quote BEFORE UPDATE OR DELETE ON lab.quotes
FOR EACH ROW EXECUTE FUNCTION lab.reject_snapshot_change();

CREATE UNIQUE INDEX open_student_plan ON lab.orders (student, plan)
WHERE replaced_by IS NULL AND completed_at IS NULL;

-- Includes the first purchase (NULL predecessor). A completed order retains its position.
CREATE UNIQUE INDEX one_purchase_per_predecessor
ON lab.orders (student, plan, previous_paid_id) NULLS NOT DISTINCT
WHERE replaced_by IS NULL;

CREATE FUNCTION lab.protect_order() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.paid_at IS NOT NULL OR NEW.completed_at IS NOT NULL OR NEW.replaced_by IS NOT NULL THEN
      RAISE EXCEPTION 'ORDER_MUST_START_PENDING';
    END IF;
    IF NEW.previous_paid_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM lab.orders p
      WHERE p.order_id = NEW.previous_paid_id AND p.student = NEW.student
        AND p.plan = NEW.plan AND p.completed_at IS NOT NULL AND p.replaced_by IS NULL
    ) THEN
      RAISE EXCEPTION 'ORDER_PREDECESSOR_NOT_PAID';
    END IF;
    IF EXISTS (
      SELECT 1 FROM lab.orders old_order
      WHERE old_order.replaced_by = NEW.order_id
        AND old_order.previous_paid_id IS DISTINCT FROM NEW.previous_paid_id
    ) THEN
      RAISE EXCEPTION 'ORDER_PREDECESSOR_CHANGED';
    END IF;
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD.replaced_by IS NULL AND OLD.completed_at IS NULL THEN
      IF NEW.replaced_by IS NOT NULL
         AND (to_jsonb(NEW) - 'replaced_by') = (to_jsonb(OLD) - 'replaced_by')
         AND NOT EXISTS (SELECT 1 FROM lab.orders WHERE order_id = NEW.replaced_by) THEN
        RETURN NEW;
      END IF;
      IF OLD.amount > 0 AND NEW.paid_at IS NOT NULL AND NEW.completed_at IS NULL THEN
        NEW.completed_at := NEW.paid_at;
      END IF;
      IF NEW.completed_at IS NOT NULL
         AND (to_jsonb(NEW) - ARRAY['paid_at','completed_at']) =
             (to_jsonb(OLD) - ARRAY['paid_at','completed_at'])
         AND ((OLD.amount > 0 AND NEW.paid_at = NEW.completed_at)
           OR (OLD.amount = 0 AND NEW.paid_at IS NULL AND lab.has_exemption(OLD.order_id))) THEN
        RETURN NEW;
      END IF;
    END IF;
  END IF;
  RAISE EXCEPTION 'IMMUTABLE snapshot in %', TG_TABLE_NAME;
END;
$$;

CREATE TRIGGER immutable_order BEFORE INSERT OR UPDATE OR DELETE ON lab.orders
FOR EACH ROW EXECUTE FUNCTION lab.protect_order();

-- Mutable lab rules; each edit invalidates older unaccepted offers.
CREATE TABLE lab.coupons (
  code text PRIMARY KEY CHECK (btrim(code) <> ''),
  revision integer NOT NULL CHECK (revision > 0),
  plan text NOT NULL, market text NOT NULL, term text NOT NULL, currency text NOT NULL,
  discount_minor integer NOT NULL CHECK (discount_minor > 0),
  capacity integer NOT NULL CHECK (capacity > 0),
  eligible_students text[] NOT NULL,
  starts_at_ms bigint NOT NULL, ends_at_ms bigint NOT NULL CHECK (ends_at_ms > starts_at_ms),
  enabled boolean NOT NULL DEFAULT true
);

CREATE FUNCTION lab.bump_coupon() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.code <> OLD.code THEN RAISE EXCEPTION 'IMMUTABLE_COUPON_CODE'; END IF;
  NEW.revision := OLD.revision + 1;
  RETURN NEW;
END;
$$;
CREATE TRIGGER bump_coupon BEFORE UPDATE ON lab.coupons
FOR EACH ROW EXECUTE FUNCTION lab.bump_coupon();

CREATE TABLE lab.coupon_quotes (
  quote_id text PRIMARY KEY REFERENCES lab.quotes,
  code text NOT NULL REFERENCES lab.coupons,
  revision integer NOT NULL,
  discount_minor integer NOT NULL CHECK (discount_minor > 0),
  student text NOT NULL, starts_at_ms bigint NOT NULL, ends_at_ms bigint NOT NULL,
  UNIQUE (quote_id, code, student)
);
CREATE TABLE lab.coupon_reservations (
  order_id text PRIMARY KEY REFERENCES lab.orders,
  quote_id text NOT NULL UNIQUE,
  code text NOT NULL, student text NOT NULL,
  FOREIGN KEY (quote_id, code, student) REFERENCES lab.coupon_quotes(quote_id, code, student)
);
CREATE INDEX coupon_capacity ON lab.coupon_reservations(code, student);
CREATE TABLE lab.coupon_outcomes (
  order_id text PRIMARY KEY REFERENCES lab.coupon_reservations,
  state text NOT NULL CHECK (state IN ('redeemed','released')),
  recorded_at timestamptz NOT NULL CHECK (isfinite(recorded_at))
);
CREATE TRIGGER immutable_coupon_offer BEFORE UPDATE OR DELETE ON lab.coupon_quotes
FOR EACH ROW EXECUTE FUNCTION lab.reject_snapshot_change();
CREATE TRIGGER immutable_reservation BEFORE UPDATE OR DELETE ON lab.coupon_reservations
FOR EACH ROW EXECUTE FUNCTION lab.reject_snapshot_change();
CREATE TRIGGER immutable_coupon_result BEFORE UPDATE OR DELETE ON lab.coupon_outcomes
FOR EACH ROW EXECUTE FUNCTION lab.reject_snapshot_change();

-- Only a potential replacement can omit its own outstanding reservation in a preview.
CREATE FUNCTION lab.coupon_room(c lab.coupons, owner_id text, skip_id text)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT count(*) < c.capacity AND count(*) FILTER (WHERE r.student = owner_id) = 0
  FROM lab.coupon_reservations r
  LEFT JOIN lab.coupon_outcomes x USING (order_id)
  WHERE r.code = c.code AND x.state IS DISTINCT FROM 'released'
    AND NOT (r.student = owner_id AND r.order_id IS NOT DISTINCT FROM skip_id AND x.state IS NULL)
$$;

CREATE FUNCTION lab.valid_coupon_quote(p_quote text, at_ms bigint, skip_id text)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1 FROM lab.quotes q JOIN lab.coupon_quotes b USING (quote_id)
    JOIN lab.coupons c ON c.code = b.code
    JOIN lab.terms t ON (t.product_id,t.market,t.term) = (q.product_id,q.market,q.term)
    WHERE q.quote_id = p_quote AND b.student = q.student AND q.buyer = q.student
      AND (q.product_id,q.plan,q.market,q.term,q.currency) = ('pro','pro','EG','month','EGP')
      AND (t.plan,t.revision,t.amount,t.currency) = (q.plan,q.revision,q.original_minor,q.currency)
      AND (c.plan,c.market,c.term,c.currency) = (q.plan,q.market,q.term,q.currency)
      AND (c.revision,c.discount_minor,c.starts_at_ms,c.ends_at_ms) =
          (b.revision,b.discount_minor,b.starts_at_ms,b.ends_at_ms)
      AND c.enabled AND q.student = ANY(c.eligible_students)
      AND c.starts_at_ms <= q.issued_at_ms AND q.issued_at_ms <= at_ms
      AND at_ms < c.ends_at_ms AND at_ms < q.expires_at_ms
      AND q.amount = q.original_minor - c.discount_minor AND q.amount >= 0
      AND lab.coupon_room(c,q.student,skip_id)
  )
$$;

CREATE FUNCTION lab.issue_coupon_quote(owner_id text, p_code text, at_ms bigint, expiry bigint)
RETURNS text LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  t lab.terms%ROWTYPE;
  c lab.coupons%ROWTYPE;
  skip_id text;
  id text := gen_random_uuid()::text;
BEGIN
  SELECT * INTO t FROM lab.terms WHERE product_id='pro' AND plan='pro' AND market='EG'
    AND term='month' AND currency='EGP' AND revision > 0 AND amount > 0 FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO c FROM lab.coupons WHERE code=p_code AND enabled
    AND (plan,market,term,currency)=(t.plan,t.market,t.term,t.currency)
    AND owner_id=ANY(eligible_students) AND discount_minor <= t.amount
    AND starts_at_ms <= at_ms AND at_ms < ends_at_ms FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT order_id INTO skip_id FROM lab.orders WHERE student=owner_id AND buyer=owner_id
    AND plan=t.plan AND completed_at IS NULL AND replaced_by IS NULL;
  IF NOT lab.coupon_room(c,owner_id,skip_id) THEN RETURN NULL; END IF;

  INSERT INTO lab.quotes(product_id,plan,market,term,revision,currency,amount,
                         quote_id,buyer,student,expires_at_ms,original_minor,issued_at_ms)
  VALUES(t.product_id,t.plan,t.market,t.term,t.revision,t.currency,t.amount-c.discount_minor,
         id,owner_id,owner_id,least(expiry,c.ends_at_ms),t.amount,at_ms);
  INSERT INTO lab.coupon_quotes VALUES(id,c.code,c.revision,c.discount_minor,owner_id,
                                       c.starts_at_ms,c.ends_at_ms);
  RETURN id;
END;
$$;

-- Callers of checkout and release hold the student/plan lock first.
-- Lock old and new coupon rows in code order so a transfer cannot invert locks.
CREATE FUNCTION lab.lock_coupon_checkout(p_student text, p_plan text, p_quote text)
RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM lab.coupon_quotes WHERE quote_id=p_quote)
     AND NOT EXISTS (
       SELECT 1 FROM lab.orders o JOIN lab.coupon_reservations r USING(order_id)
       WHERE o.student=p_student AND o.plan=p_plan AND o.completed_at IS NULL AND o.replaced_by IS NULL
     ) THEN RETURN; END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'LAB_REQUIRES_READ_COMMITTED';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext(p_student),hashtext(p_plan));
  PERFORM order_id FROM lab.orders WHERE student=p_student AND plan=p_plan ORDER BY order_id FOR UPDATE;
  PERFORM anchor_order_id FROM lab.renewal_agreements WHERE student=p_student AND plan=p_plan
    ORDER BY anchor_order_id FOR UPDATE;
  PERFORM e.event_id FROM lab.events e JOIN lab.attempts a USING(attempt_id)
    JOIN lab.orders o ON o.order_id=a.order_id WHERE o.student=p_student AND o.plan=p_plan
    ORDER BY e.event_id FOR UPDATE OF e;
  PERFORM c.code FROM lab.coupons c WHERE c.code IN (
    SELECT code FROM lab.coupon_quotes WHERE quote_id=p_quote
    UNION
    SELECT r.code FROM lab.coupon_reservations r JOIN lab.orders o USING(order_id)
      WHERE o.student=p_student AND o.plan=p_plan AND o.completed_at IS NULL AND o.replaced_by IS NULL
  ) ORDER BY c.code FOR UPDATE;
END;
$$;

CREATE FUNCTION lab.has_exemption(p_order text) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM lab.orders o JOIN lab.coupon_reservations r USING(order_id)
    JOIN lab.coupon_quotes b ON b.quote_id=r.quote_id
    JOIN lab.coupon_outcomes x ON x.order_id=o.order_id
    WHERE o.order_id=p_order AND o.amount=0 AND o.original_minor=b.discount_minor
      AND o.student=r.student AND o.quote_id=r.quote_id AND o.paid_at IS NULL
      AND o.replaced_by IS NULL AND x.state='redeemed'
      AND extract(epoch FROM x.recorded_at)*1000=o.accepted_at_ms
      AND NOT EXISTS (SELECT 1 FROM lab.allocations WHERE order_id=p_order)
      AND NOT EXISTS (SELECT 1 FROM lab.attempts WHERE order_id=p_order)
  );
END;
$$;

-- An expired price does not resolve a live charge. Verify every closure.
CREATE FUNCTION lab.can_release_coupon(o lab.orders, at_time timestamptz)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
BEGIN
  RETURN at_time IS NOT NULL AND isfinite(at_time) AND o.amount > 0 AND o.completed_at IS NULL
    AND extract(epoch FROM at_time)*1000 >= o.accepted_at_ms
    AND (o.replaced_by IS NOT NULL OR extract(epoch FROM at_time)*1000 >= o.retry_until_ms)
    AND NOT EXISTS (SELECT 1 FROM lab.allocations WHERE order_id=o.order_id)
    AND NOT EXISTS (
      SELECT 1 FROM lab.attempts a LEFT JOIN lab.events e
        ON e.event_id=a.closed_event_id AND e.attempt_id=a.attempt_id
      WHERE a.order_id=o.order_id AND (
        e.event_id IS NULL OR e.outcome <> 'closed' OR e.received_at > at_time
        OR e.body->>'status' IS DISTINCT FROM 'closed_unpaid'
        OR lab.has_closure_receipt(e,a) IS NOT TRUE OR lab.verified_receipt_time(e,a,o) IS NULL
      )
    )
    AND NOT EXISTS (
      SELECT 1 FROM lab.attempts a JOIN lab.orders s USING(order_id)
      JOIN lab.conflicts c USING(attempt_id) WHERE s.student=o.student AND s.plan=o.plan
    )
    AND NOT EXISTS (
      SELECT 1 FROM lab.attempts a JOIN lab.orders s USING(order_id)
      JOIN lab.events e USING(attempt_id) WHERE s.student=o.student AND s.plan=o.plan
        AND (e.outcome IN ('pending','review') OR
          (a.order_id=o.order_id AND (e.outcome='granted' OR e.body->>'status'='paid')))
    );
END;
$$;

CREATE FUNCTION lab.release_coupon(p_order text, p_now timestamptz) RETURNS boolean
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  o lab.orders%ROWTYPE;
BEGIN
  SELECT * INTO o FROM lab.orders WHERE order_id=p_order;
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM lab.coupon_reservations WHERE order_id=p_order)
    THEN RETURN false; END IF;
  PERFORM lab.lock_coupon_checkout(o.student,o.plan,o.quote_id);
  SELECT * INTO o FROM lab.orders WHERE order_id=p_order;
  IF EXISTS (SELECT 1 FROM lab.coupon_outcomes WHERE order_id=p_order)
     OR lab.can_release_coupon(o,p_now) IS NOT TRUE THEN RETURN false; END IF;
  INSERT INTO lab.coupon_outcomes VALUES(p_order,'released',p_now);
  RETURN FOUND;
END;
$$;

CREATE FUNCTION lab.guard_coupon_outcome() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  o lab.orders%ROWTYPE;
BEGIN
  SELECT * INTO STRICT o FROM lab.orders WHERE order_id=NEW.order_id;
  PERFORM lab.lock_coupon_checkout(o.student,o.plan,o.quote_id);
  SELECT * INTO STRICT o FROM lab.orders WHERE order_id=NEW.order_id;
  IF NEW.state='released' THEN
    IF lab.can_release_coupon(o,NEW.recorded_at) THEN RETURN NEW; END IF;
  ELSIF o.amount=0 AND o.completed_at IS NULL AND o.replaced_by IS NULL
      AND extract(epoch FROM NEW.recorded_at)*1000=o.accepted_at_ms THEN
    RETURN NEW;
  ELSIF o.amount>0 AND o.paid_at=NEW.recorded_at AND EXISTS (
    SELECT 1 FROM lab.allocations x WHERE x.order_id=o.order_id AND x.amount=o.amount
      AND x.currency=o.currency AND x.occurred_at=o.paid_at
  ) THEN RETURN NEW;
  END IF;
  RAISE EXCEPTION 'INVALID_COUPON_OUTCOME';
END;
$$;

CREATE TRIGGER check_coupon_outcome BEFORE INSERT ON lab.coupon_outcomes
FOR EACH ROW EXECUTE FUNCTION lab.guard_coupon_outcome();

-- Bind a real order to its immutable offer, after waiting on the last-slot lock.
CREATE FUNCTION lab.guard_coupon_reservation() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  o lab.orders%ROWTYPE;
BEGIN
  SELECT * INTO STRICT o FROM lab.orders WHERE order_id=NEW.order_id;
  PERFORM lab.lock_coupon_checkout(o.student,o.plan,o.quote_id);
  IF o.completed_at IS NOT NULL OR o.replaced_by IS NOT NULL OR o.anchor_order_id IS NOT NULL
     OR NEW.student<>o.student OR NEW.quote_id<>o.quote_id
     OR NOT lab.valid_coupon_quote(o.quote_id,o.accepted_at_ms,NULL)
     OR NOT EXISTS (
       SELECT 1 FROM lab.quotes q WHERE q.quote_id=o.quote_id AND to_jsonb(q) =
         to_jsonb(o) - ARRAY['order_id','accepted_at_ms','retry_until_ms','paid_at',
                             'completed_at','replaced_by','previous_paid_id','anchor_order_id','consent_seq']
     ) THEN RAISE EXCEPTION 'INVALID_COUPON_RESERVATION'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER check_coupon_reservation BEFORE INSERT ON lab.coupon_reservations
FOR EACH ROW EXECUTE FUNCTION lab.guard_coupon_reservation();

CREATE FUNCTION lab.bind_coupon() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  old_id text;
  activation timestamptz := timestamptz 'epoch' + NEW.accepted_at_ms * interval '1 millisecond';
BEGIN
  SELECT o.order_id INTO old_id FROM lab.orders o
    JOIN lab.coupon_reservations r USING(order_id)
    LEFT JOIN lab.coupon_outcomes x USING(order_id)
    WHERE o.replaced_by=NEW.order_id AND x.order_id IS NULL;
  IF old_id IS NOT NULL AND NOT lab.release_coupon(old_id,activation) THEN
    RAISE EXCEPTION 'COUPON_STILL_HELD';
  END IF;
  IF NEW.amount = NEW.original_minor THEN RETURN NULL; END IF;

  INSERT INTO lab.coupon_reservations(order_id,quote_id,code,student)
    SELECT NEW.order_id,NEW.quote_id,b.code,NEW.student FROM lab.coupon_quotes b
    WHERE b.quote_id=NEW.quote_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'COUPON_REQUIRED'; END IF;
  IF NEW.amount=0 THEN
    INSERT INTO lab.coupon_outcomes VALUES(NEW.order_id,'redeemed',activation);
    PERFORM lab.complete_waived_order(NEW.order_id);
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER bind_coupon AFTER INSERT ON lab.orders
FOR EACH ROW EXECUTE FUNCTION lab.bind_coupon();

CREATE FUNCTION lab.consume_paid_coupon() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  INSERT INTO lab.coupon_outcomes VALUES(NEW.order_id,'redeemed',NEW.paid_at);
  RETURN NULL;
END;
$$;
CREATE TRIGGER consume_paid_coupon AFTER UPDATE ON lab.orders
FOR EACH ROW WHEN (NEW.paid_at IS NOT NULL AND NEW.amount < NEW.original_minor)
EXECUTE FUNCTION lab.consume_paid_coupon();

-- Check the final row even if the original INSERT preceded completion.
CREATE FUNCTION lab.require_payment_evidence() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  o lab.orders%ROWTYPE;
BEGIN
  SELECT * INTO STRICT o FROM lab.orders WHERE order_id=NEW.order_id;
  IF o.amount < o.original_minor AND NOT EXISTS (
    SELECT 1 FROM lab.coupon_reservations r WHERE r.order_id=o.order_id
      AND r.quote_id=o.quote_id AND r.student=o.student
  ) THEN RAISE EXCEPTION 'COUPON_REQUIRED'; END IF;
  IF o.amount < o.original_minor AND o.replaced_by IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM lab.coupon_outcomes x WHERE x.order_id=o.order_id AND x.state='released'
  ) THEN RAISE EXCEPTION 'COUPON_TRANSFER_INCOMPLETE'; END IF;
  IF o.amount=0 THEN
    IF o.completed_at IS NULL OR NOT lab.has_exemption(o.order_id) OR NOT EXISTS (
      SELECT 1 FROM lab.grants g WHERE g.order_id=o.order_id AND g.processed_at=o.completed_at
    ) THEN RAISE EXCEPTION 'ORDER_EXEMPTION_EVIDENCE_MISSING'; END IF;
  ELSIF o.completed_at IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM lab.allocations a JOIN lab.grants g USING(order_id)
      WHERE a.order_id=o.order_id AND a.occurred_at=o.paid_at
        AND a.amount=o.amount AND a.currency=o.currency
    ) OR (o.amount<o.original_minor AND NOT EXISTS (
      SELECT 1 FROM lab.coupon_outcomes x WHERE x.order_id=o.order_id AND x.state='redeemed'
    )) THEN RAISE EXCEPTION 'ORDER_PAYMENT_EVIDENCE_MISSING'; END IF;
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER verify_paid_order AFTER INSERT OR UPDATE ON lab.orders
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
EXECUTE FUNCTION lab.require_payment_evidence();
