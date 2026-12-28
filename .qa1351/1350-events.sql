-- Synthetic server channel only. Load after 1350-store.sql. Never expose the
-- source flag, timestamps, receipts or these routines to the browser.
-- The fixture has a single trusted source. Only its driver calls save_event.
CREATE TABLE lab.events (
  event_id text PRIMARY KEY CHECK (btrim(event_id) <> ''),
  attempt_id text NOT NULL REFERENCES lab.attempts(attempt_id),
  receipt text NOT NULL,
  status text NOT NULL CHECK (status IN ('paid','failed')),
  amount bigint NOT NULL,
  currency text NOT NULL,
  occurred_at timestamptz NOT NULL CHECK (isfinite(occurred_at)),
  received_at timestamptz NOT NULL CHECK (isfinite(received_at)),
  provider text NOT NULL CHECK (provider = 'fake'),
  merchant text NOT NULL CHECK (merchant = 'merchant1'),
  environment text NOT NULL CHECK (environment = 'isolated'),
  saved_xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
  outcome text NOT NULL DEFAULT 'pending'
    CHECK (outcome IN ('pending','applying','active','failed','review')),
  applied_xid xid8,
  applied_at timestamptz,
  CHECK ((outcome = 'pending' AND applied_xid IS NULL AND applied_at IS NULL)
      OR (outcome <> 'pending' AND applied_xid IS NOT NULL AND applied_xid <> saved_xid
          AND applied_at IS NOT NULL AND isfinite(applied_at)
          AND applied_at >= occurred_at AND applied_at >= received_at))
);
CREATE INDEX events_per_attempt ON lab.events(attempt_id);

-- A verified message without a known attempt cannot enter the application
-- queue. Preserve its first arrival and any conflicting versions separately.
-- No foreign key to attempts: creation of an attempt later cannot rebind it.
CREATE TABLE lab.unmatched_events (
  event_id text NOT NULL CHECK (btrim(event_id) <> ''),
  attempt_id text NOT NULL CHECK (btrim(attempt_id) <> ''),
  receipt text NOT NULL,
  status text NOT NULL CHECK (status IN ('paid','failed')),
  amount bigint NOT NULL,
  currency text NOT NULL,
  occurred_at timestamptz NOT NULL CHECK (isfinite(occurred_at)),
  received_at timestamptz NOT NULL CHECK (isfinite(received_at)),
  provider text NOT NULL CHECK (provider = 'fake'),
  merchant text NOT NULL CHECK (merchant = 'merchant1'),
  environment text NOT NULL CHECK (environment = 'isolated'),
  conflicted boolean NOT NULL,
  PRIMARY KEY (event_id,attempt_id,receipt,status,amount,currency,occurred_at)
);
CREATE UNIQUE INDEX one_unmatched_origin ON lab.unmatched_events(event_id) WHERE NOT conflicted;

-- A reused event id with a different message is independent evidence. Only
-- the verified incoming attempt is quarantined. Never overwrite the original.
CREATE TABLE lab.event_conflicts (
  event_id text NOT NULL REFERENCES lab.events(event_id),
  attempt_id text NOT NULL REFERENCES lab.attempts(attempt_id),
  receipt text NOT NULL,
  status text NOT NULL,
  amount bigint NOT NULL,
  currency text NOT NULL,
  occurred_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL,
  PRIMARY KEY (event_id,attempt_id,receipt,status,amount,currency,occurred_at)
);
CREATE INDEX conflicts_per_attempt ON lab.event_conflicts(attempt_id);

CREATE FUNCTION lab.guard_event() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'DELETE' OR TG_TABLE_NAME = 'event_conflicts' THEN
    RAISE EXCEPTION 'IMMUTABLE_EVENT';
  END IF;
  IF TG_TABLE_NAME = 'unmatched_events' THEN
    IF TG_OP <> 'INSERT' OR current_setting('lab.event_write',true) IS DISTINCT FROM
        jsonb_build_array(NEW.event_id,NEW.attempt_id,'unmatched')::text THEN
      RAISE EXCEPTION 'IMMUTABLE_EVENT';
    END IF;
    PERFORM set_config('lab.event_write','',true);
    RETURN NEW;
  END IF;
  -- Like the store's selection ticket, this transaction-local pairing
  -- rejects stray writes. Only the trusted fixture has a database session.
  IF current_setting('lab.event_write',true) IS DISTINCT FROM
       jsonb_build_array(NEW.event_id,NEW.attempt_id,NEW.outcome)::text THEN
    RAISE EXCEPTION 'UNAUTHORIZED_EVENT_WRITE';
  END IF;
  PERFORM set_config('lab.event_write','',true);
  IF TG_OP = 'INSERT' THEN
    IF NEW.outcome <> 'pending' OR NEW.saved_xid <> pg_current_xact_id() THEN
      RAISE EXCEPTION 'INVALID_EVENT_ORIGIN';
    END IF;
  ELSIF (to_jsonb(NEW) - ARRAY['outcome','applied_at','applied_xid'])
        IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['outcome','applied_at','applied_xid'])
        OR NEW.applied_xid IS DISTINCT FROM pg_current_xact_id()
        OR NOT ((OLD.outcome = 'pending' AND NEW.outcome = 'applying')
          OR (OLD.outcome = 'applying' AND NEW.outcome IN ('active','failed','review')
              AND OLD.applied_xid = NEW.applied_xid AND OLD.applied_at = NEW.applied_at)) THEN
    RAISE EXCEPTION 'IMMUTABLE_EVENT';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER protect_evidence BEFORE INSERT OR UPDATE OR DELETE ON lab.events
FOR EACH ROW EXECUTE FUNCTION lab.guard_event();
CREATE TRIGGER protect_unmatched BEFORE INSERT OR UPDATE OR DELETE ON lab.unmatched_events
FOR EACH ROW EXECUTE FUNCTION lab.guard_event();
CREATE TRIGGER protect_conflict BEFORE UPDATE OR DELETE ON lab.event_conflicts
FOR EACH ROW EXECUTE FUNCTION lab.guard_event();

-- Checked by the store before a new start, cancellation, replacement or slot transfer.
CREATE FUNCTION lab.payment_pending(p_order text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT FROM lab.attempts a WHERE a.order_id = p_order AND (
      EXISTS (SELECT FROM lab.events e WHERE e.attempt_id = a.attempt_id
              AND e.outcome IN ('pending','applying','review'))
      OR EXISTS (SELECT FROM lab.event_conflicts c WHERE c.attempt_id = a.attempt_id)
    )
  );
$$;

-- Only this transaction's application can authorize a capture. In particular
-- a raw pending event or an earlier failed attempt cannot bypass the store.
CREATE FUNCTION lab.payment_proven(p_order text, p_receipt text, p_amount bigint,
                                  p_currency text, p_paid timestamptz)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT FROM lab.attempts a
    JOIN lab.orders o ON o.id = a.order_id AND o.student = a.student
    JOIN lab.events e ON e.attempt_id = a.attempt_id
    WHERE a.order_id = p_order AND a.state = 'pending' AND a.closed_event_id IS NULL
      AND e.status = 'paid' AND e.outcome = 'applying'
      AND e.applied_xid = pg_current_xact_id_if_assigned()
      AND (e.receipt,e.amount,e.currency,e.occurred_at) = (p_receipt,p_amount,p_currency,p_paid)
      AND (a.receipt,a.amount,a.currency) = (p_receipt,p_amount,p_currency)
      AND (o.total_minor,o.currency) = (p_amount,p_currency) AND p_amount > 0
      AND o.accepted_at <= a.started_at AND a.started_at <= p_paid AND p_paid < o.payment_until
      AND p_paid <= e.applied_at
  );
$$;

-- The attempt closes only after the corresponding outcome and financial
-- evidence have been written in the same transaction.
CREATE FUNCTION lab.attempt_outcome_proven(p_attempt text, p_event text, p_state text)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT FROM lab.events e
    JOIN lab.attempts a USING(attempt_id)
    JOIN lab.orders o ON o.id = a.order_id AND o.student = a.student
    WHERE a.attempt_id = p_attempt AND e.event_id = p_event AND e.outcome = p_state
      AND e.applied_xid = pg_current_xact_id_if_assigned()
      AND CASE p_state
        WHEN 'active' THEN e.status = 'paid' AND o.state = 'active' AND EXISTS (
          SELECT FROM lab.captures c WHERE c.order_id = o.id
            AND (c.receipt,c.amount,c.currency,c.paid_at) =
                (e.receipt,e.amount,e.currency,e.occurred_at)
        )
        WHEN 'failed' THEN e.status = 'failed' AND o.state = 'accepted'
          AND (a.receipt,a.amount,a.currency) = (e.receipt,e.amount,e.currency)
          AND e.occurred_at >= a.started_at
          AND NOT EXISTS (SELECT FROM lab.captures c WHERE c.order_id = o.id)
        WHEN 'review' THEN EXISTS (
          SELECT FROM lab.reviews r WHERE r.order_id = o.id AND r.receipt = a.receipt
        )
        ELSE false END
  );
$$;

-- Look up immutable routing keys first. The store locks all people, then
-- the order, coupon, receipt and attempts. Lock events only after that.
CREATE FUNCTION lab.lock_event_attempt(p_attempt text) RETURNS lab.attempts
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  a lab.attempts%ROWTYPE;
BEGIN
  SELECT * INTO a FROM lab.attempts WHERE attempt_id = p_attempt;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM 1 FROM lab.lock_purchase(a.student,a.order_id,NULL,'settle',a.receipt);
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO STRICT a FROM lab.attempts WHERE attempt_id = p_attempt FOR UPDATE;
  RETURN a;
END;
$$;

CREATE FUNCTION lab.save_event(
  p_id text, p_attempt text, p_receipt text, p_status text, p_amount bigint, p_currency text,
  p_occurred timestamptz, p_verified boolean, p_provider text, p_merchant text, p_environment text
) RETURNS text LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  a lab.attempts%ROWTYPE;
  old_event lab.events%ROWTYPE;
  first_unmatched lab.unmatched_events%ROWTYPE;
  observed timestamptz;
BEGIN
  IF (p_verified AND (p_provider,p_merchant,p_environment) = ('fake','merchant1','isolated')
      AND btrim(p_id) <> '' AND btrim(p_attempt) <> '' AND p_status IN ('paid','failed')
      AND p_receipt IS NOT NULL AND p_amount IS NOT NULL AND p_currency IS NOT NULL
      AND isfinite(p_occurred)) IS NOT TRUE THEN RETURN 'ignored'; END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'LAB_REQUIRES_READ_COMMITTED';
  END IF;
  a := lab.lock_event_attempt(p_attempt);

  -- The id can be reused across two otherwise independent orders.
  PERFORM pg_advisory_xact_lock(hashtext('lab.event'),hashtext(p_id));
  SELECT * INTO old_event FROM lab.events WHERE event_id = p_id;
  SELECT * INTO first_unmatched FROM lab.unmatched_events
  WHERE event_id = p_id AND NOT conflicted;
  SELECT at_time INTO STRICT observed FROM lab.test_clock WHERE id;
  IF a.attempt_id IS NULL OR first_unmatched.event_id IS NOT NULL THEN
    IF (first_unmatched.attempt_id,first_unmatched.receipt,first_unmatched.status,
        first_unmatched.amount,first_unmatched.currency,first_unmatched.occurred_at)
       = (p_attempt,p_receipt,p_status,p_amount,p_currency,p_occurred) THEN
      RETURN 'unmatched';
    END IF;
    PERFORM set_config('lab.event_write',jsonb_build_array(p_id,p_attempt,'unmatched')::text,true);
    INSERT INTO lab.unmatched_events(event_id,attempt_id,receipt,status,amount,currency,
                                    occurred_at,received_at,provider,merchant,environment,conflicted)
    VALUES(p_id,p_attempt,p_receipt,p_status,p_amount,p_currency,
           p_occurred,observed,p_provider,p_merchant,p_environment,
           old_event.event_id IS NOT NULL OR first_unmatched.event_id IS NOT NULL)
    ON CONFLICT DO NOTHING;
    IF old_event.event_id IS NULL AND first_unmatched.event_id IS NULL THEN
      IF NOT FOUND THEN RAISE EXCEPTION 'EVENT_NOT_RECORDED'; END IF;
      RETURN 'unmatched';
    END IF;
    IF FOUND AND a.attempt_id IS NOT NULL THEN
      INSERT INTO lab.reviews(order_id,receipt,amount,currency,paid_at,received_at,reason)
      VALUES(a.order_id,a.receipt,p_amount,p_currency,p_occurred,observed,'event_id_conflict')
      ON CONFLICT DO NOTHING;
    END IF;
    RETURN 'conflict';
  END IF;
  IF old_event.event_id IS NULL THEN
    PERFORM set_config('lab.event_write',jsonb_build_array(p_id,p_attempt,'pending')::text,true);
    INSERT INTO lab.events(event_id,attempt_id,receipt,status,amount,currency,
                           occurred_at,received_at,provider,merchant,environment)
    VALUES(p_id,p_attempt,p_receipt,p_status,p_amount,p_currency,
           p_occurred,observed,p_provider,p_merchant,p_environment);
    IF NOT FOUND THEN RAISE EXCEPTION 'EVENT_NOT_RECORDED'; END IF;
    RETURN 'saved';
  END IF;
  IF (old_event.attempt_id,old_event.receipt,old_event.status,old_event.amount,
      old_event.currency,old_event.occurred_at)
     = (p_attempt,p_receipt,p_status,p_amount,p_currency,p_occurred) THEN
    RETURN 'duplicate';
  END IF;
  INSERT INTO lab.event_conflicts(event_id,attempt_id,receipt,status,amount,currency,
                                  occurred_at,received_at)
  VALUES(p_id,p_attempt,p_receipt,p_status,p_amount,p_currency,p_occurred,observed)
  ON CONFLICT DO NOTHING;
  IF FOUND THEN
    INSERT INTO lab.reviews(order_id,receipt,amount,currency,paid_at,received_at,reason)
    VALUES(a.order_id,a.receipt,p_amount,p_currency,p_occurred,observed,'event_id_conflict')
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN 'conflict';
END;
$$;

-- A separate transaction consumes a committed event. "waiting" leaves the
-- original evidence pending, including its first observed arrival time.
CREATE FUNCTION lab.apply_event(p_id text) RETURNS text
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  a lab.attempts%ROWTYPE;
  e lab.events%ROWTYPE;
  o lab.orders%ROWTYPE;
  observed timestamptz;
  owner_attempt text;
  decision text;
  issue text;
BEGIN
  SELECT attempt_id INTO owner_attempt FROM lab.events WHERE event_id = p_id;
  IF NOT FOUND THEN
    IF EXISTS (SELECT FROM lab.unmatched_events WHERE event_id = p_id AND NOT conflicted)
      THEN RETURN 'unmatched'; END IF;
    RETURN 'ignored';
  END IF;
  a := lab.lock_event_attempt(owner_attempt);
  IF a.attempt_id IS NULL THEN RAISE EXCEPTION 'EVENT_ATTEMPT_MISSING'; END IF;
  SELECT * INTO STRICT e FROM lab.events WHERE event_id = p_id FOR UPDATE;
  IF e.outcome <> 'pending' THEN RETURN e.outcome; END IF;
  SELECT * INTO STRICT o FROM lab.orders WHERE id = a.order_id AND student = a.student;
  SELECT at_time INTO STRICT observed FROM lab.test_clock WHERE id FOR SHARE;
  IF e.saved_xid = pg_current_xact_id() OR observed < e.received_at OR observed < e.occurred_at
    THEN RETURN 'waiting'; END IF;

  PERFORM set_config('lab.event_write',jsonb_build_array(p_id,owner_attempt,'applying')::text,true);
  UPDATE lab.events SET outcome = 'applying', applied_xid = pg_current_xact_id(),
                        applied_at = observed
  WHERE event_id = p_id AND outcome = 'pending';
  IF NOT FOUND THEN RAISE EXCEPTION 'EVENT_NOT_CLAIMED'; END IF;

  IF e.receipt <> a.receipt THEN issue := 'attempt_receipt';
  ELSIF (e.amount,e.currency) <> (a.amount,a.currency)
        OR (a.amount,a.currency) <> (o.total_minor,o.currency) OR a.amount <= 0 THEN
    issue := 'amount_or_currency';
  ELSIF e.occurred_at < a.started_at OR a.started_at < o.accepted_at
        OR (e.status = 'paid' AND e.occurred_at >= o.payment_until) THEN
    issue := 'payment_time';
  ELSIF a.state <> 'pending' THEN
    -- A late contradiction is reviewed, never a reversal. The exact same
    -- evidence delivered under another id is harmless even after a retry.
    IF EXISTS (
      SELECT FROM lab.events first_event
      WHERE first_event.event_id = a.closed_event_id AND first_event.attempt_id = a.attempt_id
        AND first_event.outcome = a.state AND a.state IN ('active','failed')
        AND (first_event.receipt,first_event.status,first_event.amount,
             first_event.currency,first_event.occurred_at)
          = (e.receipt,e.status,e.amount,e.currency,e.occurred_at)
    ) THEN decision := a.state;
    ELSE issue := 'attempt_conflict'; END IF;
  ELSIF EXISTS (SELECT FROM lab.event_conflicts c WHERE c.attempt_id = a.attempt_id)
     OR EXISTS (
       SELECT FROM lab.events other
       WHERE other.attempt_id = a.attempt_id AND other.event_id <> e.event_id
         AND (other.receipt,other.status,other.amount,other.currency,other.occurred_at)
          <> (e.receipt,e.status,e.amount,e.currency,e.occurred_at)
     ) THEN
    -- Both versions are already known. Neither processing order may grant
    -- access or release the hold for another payment.
    issue := 'attempt_conflict';
  ELSIF o.state <> 'accepted' OR o.payment_until IS NULL OR o.accepted_at IS NULL THEN
    issue := 'order_conflict';
  ELSIF e.status = 'failed' THEN
    -- Failure can be reported beyond the payment window. Only the store
    -- decides whether a new start is still possible.
    decision := 'failed';
  ELSE
    decision := lab.settle(o.id,o.student,a.receipt,e.amount,e.currency,e.occurred_at,observed);
    IF decision IS NULL OR decision NOT IN ('active','review') THEN
      RAISE EXCEPTION 'EVENT_SETTLEMENT_REJECTED';
    END IF;
  END IF;

  IF issue IS NOT NULL THEN
    INSERT INTO lab.reviews(order_id,receipt,amount,currency,paid_at,received_at,reason)
    VALUES(o.id,a.receipt,e.amount,e.currency,e.occurred_at,e.received_at,issue)
    ON CONFLICT DO NOTHING;
    decision := 'review';
  END IF;
  PERFORM set_config('lab.event_write',jsonb_build_array(p_id,owner_attempt,decision)::text,true);
  UPDATE lab.events SET outcome = decision WHERE event_id = p_id AND outcome = 'applying';
  IF NOT FOUND THEN RAISE EXCEPTION 'EVENT_NOT_APPLIED'; END IF;
  IF a.state = 'pending' THEN
    UPDATE lab.attempts SET state = decision, closed_event_id = p_id
    WHERE attempt_id = a.attempt_id AND state = 'pending';
    IF NOT FOUND THEN RAISE EXCEPTION 'EVENT_ATTEMPT_NOT_CLOSED'; END IF;
  END IF;
  RETURN decision;
END;
$$;

REVOKE ALL ON lab.events, lab.event_conflicts, lab.unmatched_events FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION lab.save_event(text,text,text,text,bigint,text,timestamptz,
                                          boolean,text,text,text),
                           lab.apply_event(text), lab.lock_event_attempt(text) FROM PUBLIC;
