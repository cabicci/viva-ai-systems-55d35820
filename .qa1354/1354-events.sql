-- Synthetic server channel. Load after 1354-store.sql. One isolated provider,
-- one fixture operator. No browser access, real credentials or financial actions.
-- The ledger is independent of deliveries. Its time is never inferred from a
-- message timestamp. In the fixture, a missing row means no record time yet.
CREATE TABLE lab.source_health (
  id boolean PRIMARY KEY CHECK(id),
  available boolean NOT NULL
);
INSERT INTO lab.source_health VALUES(true,true);
CREATE TABLE lab.source_payments (
  source_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  attempt_id text NOT NULL CHECK (btrim(attempt_id) <> ''),
  receipt text NOT NULL,
  status text NOT NULL CHECK (status IN ('paid','failed')),
  amount bigint NOT NULL,
  currency text NOT NULL,
  occurred_at timestamptz NOT NULL CHECK (isfinite(occurred_at)),
  time_unit text NOT NULL CHECK (time_unit IN ('exact','second')),
  CHECK (time_unit <> 'second' OR occurred_at = date_trunc('second',occurred_at)),
  UNIQUE (attempt_id,receipt,status,amount,currency,occurred_at)
);

-- The inbox persists even if the source is unavailable. Multiple deliveries of
-- one message preserve the original sending time, arrival and transaction.
CREATE TABLE lab.notice_inbox (
  event_id text NOT NULL CHECK (btrim(event_id) <> ''),
  attempt_id text NOT NULL REFERENCES lab.attempts(attempt_id),
  receipt text NOT NULL,
  status text NOT NULL CHECK (status IN ('paid','failed')),
  amount bigint NOT NULL,
  currency text NOT NULL,
  sent_at timestamptz NOT NULL CHECK (isfinite(sent_at)),
  received_at timestamptz NOT NULL CHECK (isfinite(received_at)),
  saved_xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
  first_claim boolean NOT NULL,
  PRIMARY KEY(event_id,attempt_id,receipt,status,amount,currency)
);
CREATE UNIQUE INDEX first_claim ON lab.notice_inbox(event_id) WHERE first_claim;
CREATE INDEX inbox_per_attempt ON lab.notice_inbox(attempt_id);

CREATE TABLE lab.events (
  event_id text PRIMARY KEY CHECK (btrim(event_id) <> ''),
  attempt_id text NOT NULL REFERENCES lab.attempts(attempt_id),
  receipt text NOT NULL,
  status text NOT NULL CHECK (status IN ('paid','failed')),
  amount bigint NOT NULL,
  currency text NOT NULL,
  source_id bigint NOT NULL REFERENCES lab.source_payments,
  sent_at timestamptz NOT NULL CHECK (isfinite(sent_at)),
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
  sent_at timestamptz NOT NULL CHECK (isfinite(sent_at)),
  received_at timestamptz NOT NULL CHECK (isfinite(received_at)),
  provider text NOT NULL CHECK (provider = 'fake'),
  merchant text NOT NULL CHECK (merchant = 'merchant1'),
  environment text NOT NULL CHECK (environment = 'isolated'),
  conflicted boolean NOT NULL,
  PRIMARY KEY (event_id,attempt_id,receipt,status,amount,currency)
);
CREATE UNIQUE INDEX one_unmatched_origin ON lab.unmatched_events(event_id) WHERE NOT conflicted;

-- A reused event id with a different message is independent evidence. Only
-- the verified incoming attempt is quarantined. Never overwrite the original.
CREATE TABLE lab.event_conflicts (
  event_id text NOT NULL,
  source_id bigint NOT NULL REFERENCES lab.source_payments,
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
    IF NEW.outcome <> 'pending' OR NOT EXISTS (
      SELECT FROM lab.notice_inbox n JOIN lab.source_payments s
        ON s.attempt_id=n.attempt_id AND s.receipt=n.receipt
      WHERE n.first_claim AND n.event_id=NEW.event_id AND n.saved_xid=NEW.saved_xid
        AND (n.attempt_id,n.receipt,n.status,n.amount,n.currency,n.sent_at,n.received_at)
          = (NEW.attempt_id,NEW.receipt,NEW.status,NEW.amount,NEW.currency,NEW.sent_at,NEW.received_at)
        AND s.source_id=NEW.source_id AND s.occurred_at=NEW.occurred_at
    ) THEN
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

-- One evidence key per distinct claim, independent of the delivery id,
-- delivery time and any coarser deduplication in lab.reviews.
CREATE TABLE lab.review_evidence (
  evidence_key text PRIMARY KEY,
  snapshot text NOT NULL,
  order_id text NOT NULL REFERENCES lab.orders(id),
  attempt_id text NOT NULL REFERENCES lab.attempts(attempt_id),
  receipt text NOT NULL,
  status text NOT NULL CHECK(status IN ('paid','failed')),
  amount bigint NOT NULL,
  currency text NOT NULL,
  occurred_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL,
  reason text NOT NULL,
  UNIQUE(evidence_key,snapshot),
  UNIQUE(attempt_id,receipt,status,amount,currency,occurred_at)
);
CREATE INDEX evidence_per_order ON lab.review_evidence(order_id);
CREATE TABLE lab.review_resolutions (
  evidence_key text PRIMARY KEY,
  snapshot text NOT NULL,
  actor text NOT NULL CHECK (actor='operator-1354'),
  reference text NOT NULL UNIQUE CHECK (reference ~ '[^[:space:]]'),
  reason text NOT NULL CHECK (reason ~ '[^[:space:]]'),
  resolved_at timestamptz NOT NULL CHECK (isfinite(resolved_at)),
  FOREIGN KEY (evidence_key,snapshot) REFERENCES lab.review_evidence(evidence_key,snapshot)
);

-- Reject mutation and stray inserts. Transaction markers protect the lab
-- driver from accidental direct writes, not from an administrator of PostgreSQL.
CREATE FUNCTION lab.append_only_evidence() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF TG_OP <> 'INSERT' OR current_setting('lab.append_to',true) IS DISTINCT FROM TG_TABLE_NAME::text
    THEN RAISE EXCEPTION 'IMMUTABLE_EVIDENCE'; END IF;
  PERFORM set_config('lab.append_to','',true);
  RETURN NEW;
END;
$$;
CREATE TRIGGER immutable_source BEFORE INSERT OR UPDATE OR DELETE ON lab.source_payments
FOR EACH ROW EXECUTE FUNCTION lab.append_only_evidence();
CREATE TRIGGER immutable_inbox BEFORE INSERT OR UPDATE OR DELETE ON lab.notice_inbox
FOR EACH ROW EXECUTE FUNCTION lab.append_only_evidence();
CREATE TRIGGER immutable_review BEFORE INSERT OR UPDATE OR DELETE ON lab.review_evidence
FOR EACH ROW EXECUTE FUNCTION lab.append_only_evidence();
CREATE TRIGGER immutable_resolution BEFORE INSERT OR UPDATE OR DELETE ON lab.review_resolutions
FOR EACH ROW EXECUTE FUNCTION lab.append_only_evidence();

CREATE VIEW lab.waiting_notices AS
SELECT n.* FROM lab.notice_inbox n
WHERE NOT EXISTS (SELECT FROM lab.events e WHERE
        (e.event_id,e.attempt_id,e.receipt,e.status,e.amount,e.currency)
      = (n.event_id,n.attempt_id,n.receipt,n.status,n.amount,n.currency))
  AND NOT EXISTS (SELECT FROM lab.event_conflicts c WHERE
        (c.event_id,c.attempt_id,c.receipt,c.status,c.amount,c.currency)
      = (n.event_id,n.attempt_id,n.receipt,n.status,n.amount,n.currency));

-- Missing delivery is visible and blocks another start. Only the normal
-- save/apply path can settle it. Records already linked to a conflict stay visible.
CREATE VIEW lab.undelivered_source AS
SELECT s.* FROM lab.source_payments s
WHERE NOT EXISTS (SELECT FROM lab.events e WHERE e.source_id=s.source_id)
  AND NOT EXISTS (SELECT FROM lab.event_conflicts c WHERE c.source_id=s.source_id);

CREATE VIEW lab.moving_attempts AS
SELECT attempt_id FROM lab.waiting_notices
UNION SELECT attempt_id FROM lab.undelivered_source
UNION SELECT attempt_id FROM lab.events WHERE outcome IN ('pending','applying')
UNION SELECT c.attempt_id FROM lab.event_conflicts c,lab.test_clock t
      WHERE t.id AND (c.occurred_at>t.at_time OR c.received_at>t.at_time);

CREATE VIEW lab.unresolved_evidence AS
SELECT e.* FROM lab.review_evidence e
WHERE NOT EXISTS (SELECT FROM lab.review_resolutions r
                  WHERE r.evidence_key=e.evidence_key AND r.snapshot=e.snapshot);

CREATE FUNCTION lab.open_review(p_order text) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT EXISTS (SELECT FROM lab.unresolved_evidence WHERE order_id=p_order);
$$;
CREATE FUNCTION lab.payment_pending(p_order text) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT lab.open_review(p_order) OR EXISTS (
    SELECT FROM lab.attempts a WHERE a.order_id=p_order AND
      (a.state='pending' OR EXISTS (SELECT FROM lab.moving_attempts m WHERE m.attempt_id=a.attempt_id))
  );
$$;

-- Use the precision of the exact trusted entry that was applied. No
-- truncation for expiry, observed times or different payment identities.
CREATE FUNCTION lab.source_time_ok(p_order text,p_receipt text,p_when timestamptz,p_floor timestamptz)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT EXISTS (
    SELECT FROM lab.attempts a
    JOIN lab.events e ON e.attempt_id=a.attempt_id
    JOIN lab.source_payments s ON s.source_id=e.source_id
    WHERE a.order_id=p_order AND a.receipt=p_receipt
      AND e.outcome IN ('applying','active','failed')
      AND (a.receipt,a.amount,a.currency)=(e.receipt,e.amount,e.currency)
      AND (s.attempt_id,s.receipt,s.status,s.amount,s.currency,s.occurred_at)
        = (e.attempt_id,e.receipt,e.status,e.amount,e.currency,e.occurred_at)
      AND s.occurred_at=p_when
      AND (p_when>=p_floor OR (s.time_unit='second' AND p_when=date_trunc('second',p_floor)))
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
      AND o.accepted_at <= a.started_at AND lab.source_time_ok(p_order,p_receipt,p_paid,a.started_at)
      AND p_paid < o.payment_until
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
          AND lab.source_time_ok(a.order_id,a.receipt,e.occurred_at,a.started_at)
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

-- Driver-only ledger feed. One source row can have no delivery, or many.
CREATE FUNCTION lab.record_source(p_attempt text,p_receipt text,p_status text,p_amount bigint,
                                  p_currency text,p_when timestamptz,p_unit text DEFAULT 'exact')
RETURNS boolean LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF (btrim(p_attempt)<>'' AND p_receipt IS NOT NULL AND p_status IN ('paid','failed')
      AND p_amount IS NOT NULL AND p_currency IS NOT NULL AND isfinite(p_when)
      AND (p_unit='exact' OR (p_unit='second' AND p_when=date_trunc('second',p_when))))
     IS NOT TRUE THEN RETURN false; END IF;
  PERFORM lab.lock_event_attempt(p_attempt);
  PERFORM set_config('lab.append_to','source_payments',true);
  INSERT INTO lab.source_payments(attempt_id,receipt,status,amount,currency,occurred_at,time_unit)
  VALUES(p_attempt,p_receipt,p_status,p_amount,p_currency,p_when,p_unit)
  ON CONFLICT DO NOTHING;
  RETURN EXISTS (
    SELECT FROM lab.source_payments s
    WHERE (s.attempt_id,s.receipt,s.status,s.amount,s.currency,s.occurred_at,s.time_unit)
         =(p_attempt,p_receipt,p_status,p_amount,p_currency,p_when,p_unit)
  );
END;
$$;

CREATE FUNCTION lab.record_review(a lab.attempts,p_receipt text,p_status text,p_amount bigint,
    p_currency text,p_when timestamptz,p_received timestamptz,p_reason text)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  identity_body jsonb := jsonb_build_array(a.attempt_id,p_receipt,p_status,p_amount,
                                           p_currency,extract(epoch FROM p_when));
  key_value text := encode(sha256(convert_to(identity_body::text,'UTF8')),'hex');
  body_snapshot text := encode(sha256(convert_to(jsonb_build_array(identity_body,
      a.order_id,a.receipt,extract(epoch FROM p_received),p_reason)::text,'UTF8')),'hex');
BEGIN
  PERFORM set_config('lab.append_to','review_evidence',true);
  INSERT INTO lab.review_evidence(evidence_key,snapshot,order_id,attempt_id,receipt,status,
                                  amount,currency,occurred_at,received_at,reason)
  VALUES(key_value,body_snapshot,a.order_id,a.attempt_id,p_receipt,p_status,
         p_amount,p_currency,p_when,p_received,p_reason)
  ON CONFLICT (evidence_key) DO NOTHING;
  -- Preserve the historical order/attempt receipt used by the settlement guard.
  INSERT INTO lab.reviews(order_id,receipt,amount,currency,paid_at,received_at,reason)
  VALUES(a.order_id,a.receipt,p_amount,p_currency,p_when,p_received,p_reason)
  ON CONFLICT DO NOTHING;
END;
$$;

-- A valid source must match the attempt and payment reference. If the record
-- disagrees with the sender on other fields, apply_event sends it to review.
CREATE FUNCTION lab.attach_notice(n lab.notice_inbox,a lab.attempts)
RETURNS text LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  src lab.source_payments%ROWTYPE;
BEGIN
  -- A retry of an attached inbox entry keeps its original source, even when
  -- another record with the same amount and a different time is still waiting.
  IF n.first_claim AND EXISTS (
    SELECT FROM lab.events e WHERE
      (e.event_id,e.attempt_id,e.receipt,e.status,e.amount,e.currency)=
      (n.event_id,n.attempt_id,n.receipt,n.status,n.amount,n.currency)
  ) THEN RETURN 'duplicate'; END IF;
  IF NOT n.first_claim AND EXISTS (
    SELECT FROM lab.event_conflicts c WHERE
      (c.event_id,c.attempt_id,c.receipt,c.status,c.amount,c.currency)=
      (n.event_id,n.attempt_id,n.receipt,n.status,n.amount,n.currency)
  ) THEN RETURN 'conflict'; END IF;
  IF NOT EXISTS (SELECT FROM lab.source_health WHERE id AND available) THEN RETURN 'waiting'; END IF;
  SELECT * INTO src FROM lab.source_payments s
  WHERE s.attempt_id=n.attempt_id AND s.receipt=n.receipt
  ORDER BY ((s.status,s.amount,s.currency)=(n.status,n.amount,n.currency)) DESC,
           EXISTS (SELECT FROM lab.undelivered_source u WHERE u.source_id=s.source_id) DESC,
           s.source_id DESC
  LIMIT 1;
  IF NOT FOUND THEN RETURN 'waiting'; END IF;
  IF n.first_claim THEN
    PERFORM set_config('lab.event_write',jsonb_build_array(n.event_id,n.attempt_id,'pending')::text,true);
    INSERT INTO lab.events(event_id,attempt_id,receipt,status,amount,currency,source_id,
                           sent_at,occurred_at,received_at,provider,merchant,environment,saved_xid)
    VALUES(n.event_id,n.attempt_id,n.receipt,n.status,n.amount,n.currency,src.source_id,
           n.sent_at,src.occurred_at,n.received_at,'fake','merchant1','isolated',n.saved_xid);
    IF NOT FOUND THEN RAISE EXCEPTION 'EVENT_NOT_RECORDED'; END IF;
    RETURN 'saved';
  END IF;
  INSERT INTO lab.event_conflicts(event_id,source_id,attempt_id,receipt,status,amount,currency,
                                  occurred_at,received_at)
  VALUES(n.event_id,src.source_id,n.attempt_id,n.receipt,n.status,n.amount,n.currency,
         src.occurred_at,n.received_at)
  ON CONFLICT DO NOTHING;
  IF FOUND THEN
    PERFORM lab.record_review(a,n.receipt,n.status,n.amount,n.currency,src.occurred_at,
                              n.received_at,'event_id_conflict');
  END IF;
  RETURN 'conflict';
END;
$$;

-- Compatibility signature. p_occurred here is strictly the sender's message
-- timestamp. The only path to events.occurred_at is through source_payments.
CREATE FUNCTION lab.save_event(
  p_id text, p_attempt text, p_receipt text, p_status text, p_amount bigint, p_currency text,
  p_occurred timestamptz, p_verified boolean, p_provider text, p_merchant text, p_environment text
) RETURNS text LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  a lab.attempts%ROWTYPE;
  n lab.notice_inbox%ROWTYPE;
  observed timestamptz;
  reserved boolean;
  fresh boolean;
  attached text;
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
  SELECT EXISTS (SELECT FROM lab.notice_inbox WHERE event_id=p_id)
      OR EXISTS (SELECT FROM lab.unmatched_events WHERE event_id=p_id)
    INTO reserved;
  SELECT at_time INTO STRICT observed FROM lab.test_clock WHERE id;
  IF a.attempt_id IS NULL THEN
    PERFORM set_config('lab.event_write',jsonb_build_array(p_id,p_attempt,'unmatched')::text,true);
    INSERT INTO lab.unmatched_events(event_id,attempt_id,receipt,status,amount,currency,
                                     sent_at,received_at,provider,merchant,environment,conflicted)
    VALUES(p_id,p_attempt,p_receipt,p_status,p_amount,p_currency,
           p_occurred,observed,p_provider,p_merchant,p_environment,reserved)
    ON CONFLICT DO NOTHING;
    IF EXISTS (SELECT FROM lab.unmatched_events u WHERE u.event_id=p_id AND NOT u.conflicted
        AND (u.attempt_id,u.receipt,u.status,u.amount,u.currency)
           =(p_attempt,p_receipt,p_status,p_amount,p_currency)) THEN RETURN 'unmatched'; END IF;
    RETURN 'conflict';
  END IF;
  PERFORM set_config('lab.append_to','notice_inbox',true);
  INSERT INTO lab.notice_inbox(event_id,attempt_id,receipt,status,amount,currency,
                               sent_at,received_at,first_claim)
  VALUES(p_id,p_attempt,p_receipt,p_status,p_amount,p_currency,p_occurred,observed,NOT reserved)
  ON CONFLICT DO NOTHING;
  fresh := FOUND;
  SELECT * INTO STRICT n FROM lab.notice_inbox
  WHERE (event_id,attempt_id,receipt,status,amount,currency)
       =(p_id,p_attempt,p_receipt,p_status,p_amount,p_currency);
  attached := lab.attach_notice(n,a);
  IF NOT n.first_claim OR attached='conflict' THEN RETURN 'conflict'; END IF;
  RETURN CASE WHEN fresh THEN 'saved' ELSE 'duplicate' END;
END;
$$;

-- Adapter only for the original synthetic fixtures, which supplied the
-- record timestamp directly. New source cases operate both feeds separately.
CREATE FUNCTION lab.fixture_notice(
  p_id text, p_attempt text, p_receipt text, p_status text, p_amount bigint, p_currency text,
  p_occurred timestamptz, p_verified boolean, p_provider text, p_merchant text, p_environment text
) RETURNS text LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF p_verified AND (p_provider,p_merchant,p_environment)=('fake','merchant1','isolated')
     AND btrim(p_id)<>'' AND p_status IN ('paid','failed') THEN
    IF NOT lab.record_source(p_attempt,p_receipt,p_status,p_amount,p_currency,p_occurred)
       THEN RETURN 'ignored'; END IF;
  END IF;
  RETURN lab.save_event(p_id,p_attempt,p_receipt,p_status,p_amount,p_currency,p_occurred,
                        p_verified,p_provider,p_merchant,p_environment);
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
  n lab.notice_inbox%ROWTYPE;
BEGIN
  SELECT attempt_id INTO owner_attempt FROM lab.notice_inbox WHERE event_id=p_id AND first_claim;
  IF NOT FOUND THEN
    IF EXISTS (SELECT FROM lab.unmatched_events WHERE event_id = p_id AND NOT conflicted)
      THEN RETURN 'unmatched'; END IF;
    RETURN 'ignored';
  END IF;
  a := lab.lock_event_attempt(owner_attempt);
  IF a.attempt_id IS NULL THEN RAISE EXCEPTION 'EVENT_ATTEMPT_MISSING'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('lab.event'),hashtext(p_id));
  FOR n IN SELECT w.* FROM lab.waiting_notices w
           WHERE w.attempt_id=owner_attempt AND w.event_id=p_id ORDER BY w.first_claim DESC
  LOOP
    PERFORM lab.attach_notice(n,a);
  END LOOP;
  SELECT * INTO e FROM lab.events WHERE event_id=p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'waiting'; END IF;
  IF e.outcome <> 'pending' THEN RETURN e.outcome; END IF;
  SELECT * INTO STRICT o FROM lab.orders WHERE id = a.order_id AND student = a.student;
  SELECT at_time INTO STRICT observed FROM lab.test_clock WHERE id FOR SHARE;
  IF NOT EXISTS (SELECT FROM lab.source_health WHERE id AND available)
     OR EXISTS (SELECT FROM lab.waiting_notices WHERE attempt_id=owner_attempt)
     OR EXISTS (SELECT FROM lab.event_conflicts WHERE attempt_id=owner_attempt
                AND (occurred_at>observed OR received_at>observed))
     OR EXISTS (SELECT FROM lab.events WHERE attempt_id=owner_attempt AND outcome='pending'
                AND (occurred_at>observed OR received_at>observed))
     OR e.saved_xid=pg_current_xact_id() THEN RETURN 'waiting'; END IF;

  PERFORM set_config('lab.event_write',jsonb_build_array(p_id,owner_attempt,'applying')::text,true);
  UPDATE lab.events SET outcome = 'applying', applied_xid = pg_current_xact_id(),
                        applied_at = observed
  WHERE event_id = p_id AND outcome = 'pending';
  IF NOT FOUND THEN RAISE EXCEPTION 'EVENT_NOT_CLAIMED'; END IF;

  IF e.receipt <> a.receipt THEN issue := 'attempt_receipt';
  ELSIF (e.amount,e.currency) <> (a.amount,a.currency)
        OR (a.amount,a.currency) <> (o.total_minor,o.currency) OR a.amount <= 0 THEN
    issue := 'amount_or_currency';
  ELSIF NOT EXISTS (SELECT FROM lab.source_payments s WHERE s.source_id=e.source_id
        AND (s.status,s.amount,s.currency)=(e.status,e.amount,e.currency)) THEN
    issue := 'source_mismatch';
  ELSIF NOT lab.source_time_ok(a.order_id,e.receipt,e.occurred_at,a.started_at)
        OR a.started_at < o.accepted_at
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
       SELECT FROM lab.source_payments s WHERE s.attempt_id=a.attempt_id
         AND (s.receipt,s.status,s.amount,s.currency,s.occurred_at)
          <> (e.receipt,e.status,e.amount,e.currency,e.occurred_at)
     )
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

  IF issue IS NOT NULL THEN decision := 'review'; END IF;
  IF decision='review' THEN
    IF issue IS NULL THEN
      SELECT r.reason INTO issue FROM lab.reviews r WHERE r.order_id=o.id AND r.receipt=a.receipt
        AND (r.amount,r.currency,r.paid_at)=(e.amount,e.currency,e.occurred_at);
    END IF;
    PERFORM lab.record_review(a,e.receipt,e.status,e.amount,e.currency,e.occurred_at,
                              e.received_at,coalesce(issue,'settlement_review'));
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

-- Only the mock operator may append a decision. This clears a blocker for
-- future purchases, never a payment, a grant, a review or an attempt.
CREATE FUNCTION lab.resolve_evidence(p_key text,p_snapshot text,p_actor text,
                                      p_reference text,p_reason text)
RETURNS boolean LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  e lab.review_evidence%ROWTYPE;
  a lab.attempts%ROWTYPE;
  prior lab.review_resolutions%ROWTYPE;
  stamp timestamptz;
  route text;
BEGIN
  IF (p_actor='operator-1354' AND p_reference ~ '[^[:space:]]'
      AND p_reason ~ '[^[:space:]]') IS NOT TRUE THEN RETURN false; END IF;
  SELECT attempt_id INTO route FROM lab.review_evidence WHERE evidence_key=p_key;
  IF NOT FOUND THEN RETURN false; END IF;
  a := lab.lock_event_attempt(route);
  IF a.attempt_id IS NULL THEN RETURN false; END IF;
  SELECT * INTO e FROM lab.review_evidence WHERE evidence_key=p_key FOR UPDATE;
  IF NOT FOUND OR e.snapshot IS DISTINCT FROM p_snapshot OR e.order_id<>a.order_id
     OR e.attempt_id<>a.attempt_id OR p_actor=a.student OR EXISTS (
       SELECT FROM lab.lines l WHERE l.order_id=a.order_id AND l.student=p_actor
     ) THEN RETURN false; END IF;
  SELECT * INTO prior FROM lab.review_resolutions WHERE evidence_key=p_key;
  IF FOUND THEN
    RETURN (prior.snapshot,prior.actor,prior.reference,prior.reason)
         = (p_snapshot,p_actor,p_reference,p_reason);
  END IF;
  SELECT at_time INTO STRICT stamp FROM lab.test_clock WHERE id FOR SHARE;
  IF a.state='pending' OR stamp<e.occurred_at OR stamp<e.received_at
    OR NOT EXISTS (SELECT FROM lab.source_health WHERE id AND available)
    OR EXISTS (SELECT FROM lab.moving_attempts m WHERE m.attempt_id=a.attempt_id)
    OR NOT EXISTS (
        SELECT FROM lab.events t WHERE t.event_id=a.closed_event_id AND t.attempt_id=a.attempt_id
          AND t.outcome=a.state AND t.applied_at<=stamp
    ) OR NOT EXISTS (
        SELECT 1 FROM lab.events t WHERE t.outcome='review' AND t.applied_at<=stamp AND
          (t.attempt_id,t.receipt,t.status,t.amount,t.currency,t.occurred_at)=
          (e.attempt_id,e.receipt,e.status,e.amount,e.currency,e.occurred_at)
        UNION ALL
        SELECT 1 FROM lab.event_conflicts c WHERE
          (c.attempt_id,c.receipt,c.status,c.amount,c.currency,c.occurred_at)=
          (e.attempt_id,e.receipt,e.status,e.amount,e.currency,e.occurred_at)
    ) THEN RETURN false; END IF;
  PERFORM set_config('lab.append_to','review_resolutions',true);
  INSERT INTO lab.review_resolutions(evidence_key,snapshot,actor,reference,reason,resolved_at)
  VALUES(p_key,p_snapshot,p_actor,p_reference,p_reason,stamp)
  ON CONFLICT (reference) DO NOTHING;
  RETURN FOUND;
END;
$$;

-- One snapshot. A single attempt with several symptoms contributes only once
-- to the total. Flags overlap, so never sum the separate category counts.
-- An unreported attempt is flagged for follow-up at its own existing deadline.
-- This alert never closes an attempt or makes a new payment possible.
CREATE FUNCTION lab.reconciliation_report(p_actor text) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE
  report jsonb;
BEGIN
  IF p_actor IS DISTINCT FROM 'operator-1354' THEN RETURN NULL; END IF;
  WITH live AS (
    SELECT t.at_time FROM lab.test_clock t JOIN lab.source_health h ON h.id=t.id
    WHERE t.id AND h.available
  ), paid AS (
    SELECT s.attempt_id,s.receipt, a.order_id,
           c.receipt IS NOT NULL AND c.receipt<>s.receipt
             AND NOT EXISTS (SELECT FROM lab.attempts other
                             WHERE other.receipt=s.receipt AND other.attempt_id<>a.attempt_id) AS extra,
           NOT (o.state='active' AND c.receipt IS NOT NULL AND a.state='active'
                AND (c.receipt,c.amount,c.currency,c.paid_at)=
                    (s.receipt,s.amount,s.currency,s.occurred_at)
                AND c.amount=o.total_minor AND c.currency=o.currency
                AND EXISTS (SELECT FROM lab.lines WHERE order_id=o.id)
                AND NOT EXISTS (
                  SELECT FROM lab.lines l WHERE l.order_id=o.id AND NOT EXISTS (
                    SELECT FROM lab.grants g WHERE (g.order_id,g.student,g.product_id)
                      =(l.order_id,l.student,l.product_id)
                    AND g.rights_revision=l.rights_revision
                  )
                )) AS missing
    FROM lab.source_payments s
    JOIN lab.attempts a USING(attempt_id)
    JOIN lab.orders o ON o.id=a.order_id
    LEFT JOIN lab.captures c ON c.order_id=o.id
    CROSS JOIN live
    WHERE s.status='paid' AND s.amount>0 AND s.occurred_at<=live.at_time
      -- A reference misrouted to another attempt remains review evidence.
      -- Once the owner's payment is visible, count it only on that attempt,
      -- including when the conflicting reference prevents activation.
      AND NOT EXISTS (
        SELECT FROM lab.attempts actual
        JOIN lab.source_payments own ON own.attempt_id=actual.attempt_id AND own.receipt=actual.receipt
        WHERE actual.receipt=s.receipt AND actual.attempt_id<>a.attempt_id
          AND own.status='paid' AND own.amount>0 AND own.occurred_at<=live.at_time
      )
  ), flags AS (
    SELECT a.attempt_id,
      (EXISTS (SELECT FROM lab.moving_attempts m WHERE m.attempt_id=a.attempt_id)
       OR (a.state='pending' AND o.payment_until<=live.at_time)) AS waiting,
      EXISTS (SELECT FROM lab.unresolved_evidence u WHERE u.attempt_id=a.attempt_id) AS review,
      EXISTS (SELECT FROM paid p WHERE p.attempt_id=a.attempt_id AND p.missing) AS ungranted,
      EXISTS (SELECT FROM paid p WHERE p.attempt_id=a.attempt_id AND p.extra) AS excess
    FROM lab.attempts a JOIN lab.orders o ON o.id=a.order_id CROSS JOIN live
  ), unknowns AS (
    SELECT receipt FROM lab.unmatched_events
    UNION SELECT s.receipt FROM lab.source_payments s
      WHERE NOT EXISTS (SELECT FROM lab.attempts a WHERE a.attempt_id=s.attempt_id)
  ), counts AS (
    SELECT count(*) FILTER (WHERE waiting OR review OR ungranted OR excess) AS affected,
           count(*) FILTER (WHERE waiting) AS waiting,
           count(*) FILTER (WHERE review) AS review,
           count(*) FILTER (WHERE ungranted) AS ungranted,
           count(*) FILTER (WHERE excess) AS excess,
           (SELECT count(*) FROM unknowns) AS unidentified
    FROM flags
  )
  SELECT jsonb_build_object('status','read','unmatched',affected+unidentified,
    'waiting',waiting,'review',review,'ungranted',ungranted,'unknown',unidentified,'excess',excess)
    INTO report FROM counts CROSS JOIN live;
  RETURN coalesce(report,jsonb_build_object('status','failed'));
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('status','failed');
END;
$$;

REVOKE ALL ON lab.events,lab.event_conflicts,lab.unmatched_events,lab.notice_inbox,
  lab.source_health,lab.source_payments,lab.review_evidence,lab.review_resolutions,
  lab.unresolved_evidence,lab.waiting_notices,lab.undelivered_source,lab.moving_attempts FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION
  lab.save_event(text,text,text,text,bigint,text,timestamptz,boolean,text,text,text),
  lab.fixture_notice(text,text,text,text,bigint,text,timestamptz,boolean,text,text,text),
  lab.record_source(text,text,text,bigint,text,timestamptz,text),
  lab.record_review(lab.attempts,text,text,bigint,text,timestamptz,timestamptz,text),
  lab.attach_notice(lab.notice_inbox,lab.attempts),lab.apply_event(text),lab.lock_event_attempt(text),
  lab.resolve_evidence(text,text,text,text,text),lab.reconciliation_report(text) FROM PUBLIC;
