-- Synthetic server channel. Load after the matching 1366 store. One isolated provider,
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
-- A review resolution records a finding. A separate decision directs the
-- disposition of a specific source payment, never a new payment attempt.
CREATE TABLE lab.payment_decisions (
  reference text PRIMARY KEY CHECK (reference ~ '[^[:space:]]'),
  source_id bigint NOT NULL UNIQUE REFERENCES lab.source_payments,
  order_id text NOT NULL REFERENCES lab.orders(id),
  attempt_id text NOT NULL REFERENCES lab.attempts,
  receipt text NOT NULL UNIQUE,
  snapshot text NOT NULL,
  actor text NOT NULL CHECK (actor='operator-1354'),
  reason text NOT NULL CHECK (reason ~ '[^[:space:]]'),
  action text NOT NULL CHECK (action IN ('grant','reserve_refund')),
  reserved_amount bigint,
  CHECK ((action='grant' AND reserved_amount IS NULL) OR
         (action='reserve_refund' AND reserved_amount IS NOT NULL AND reserved_amount>0)),
  decided_at timestamptz NOT NULL CHECK (isfinite(decided_at)),
  decision_xid xid8 NOT NULL DEFAULT pg_current_xact_id()
);
-- Multiple independent charges may each need a refund. Only one may grant.
CREATE UNIQUE INDEX one_decision_to_grant ON lab.payment_decisions(order_id) WHERE action='grant';
CREATE TABLE lab.refund_evidence (
  refund_id text PRIMARY KEY CHECK (refund_id ~ '[^[:space:]]'),
  reference text NOT NULL REFERENCES lab.payment_decisions,
  receipt text NOT NULL,
  amount bigint NOT NULL CHECK (amount>0),
  currency text NOT NULL,
  occurred_at timestamptz NOT NULL CHECK (isfinite(occurred_at)),
  received_at timestamptz NOT NULL CHECK (isfinite(received_at) AND received_at>=occurred_at),
  after_grant boolean NOT NULL
);
CREATE TRIGGER immutable_payment_decision BEFORE INSERT OR UPDATE OR DELETE ON lab.payment_decisions
FOR EACH ROW EXECUTE FUNCTION lab.append_only_evidence();
CREATE TRIGGER immutable_refund BEFORE INSERT OR UPDATE OR DELETE ON lab.refund_evidence
FOR EACH ROW EXECUTE FUNCTION lab.append_only_evidence();

-- A payment with two timestamps is ambiguous, not two collectible amounts.
-- A receipt routed to someone else's attempt remains review evidence there.
CREATE VIEW lab.reviewed_payments AS
SELECT s.*,a.order_id
FROM lab.source_payments s JOIN lab.attempts a USING(attempt_id)
WHERE s.status='paid' AND s.amount>0
  AND NOT EXISTS (SELECT FROM lab.attempts other
                  WHERE other.receipt=s.receipt AND other.attempt_id<>s.attempt_id)
  AND (EXISTS (SELECT FROM lab.events e WHERE e.source_id=s.source_id AND e.outcome='review')
    OR EXISTS (SELECT FROM lab.event_conflicts c WHERE c.source_id=s.source_id));

-- Independent, final source confirmations. One isolated test merchant only.
-- The complete tuple identifies a delivery replay. A reused id with different
-- facts is kept as contradictory evidence, never as another returned amount.
CREATE TABLE lab.source_refunds (
  refund_id text NOT NULL CHECK (refund_id ~ '[^[:space:]]'),
  receipt text NOT NULL CHECK (receipt ~ '[^[:space:]]'),
  amount bigint NOT NULL CHECK (amount>0),
  currency text NOT NULL CHECK (currency ~ '[^[:space:]]'),
  occurred_at timestamptz NOT NULL CHECK (isfinite(occurred_at)),
  received_at timestamptz NOT NULL CHECK (isfinite(received_at)),
  PRIMARY KEY (refund_id,receipt,amount,currency,occurred_at)
);
CREATE INDEX source_refunds_receipt ON lab.source_refunds(receipt);
CREATE TRIGGER immutable_source_refund BEFORE INSERT OR UPDATE OR DELETE ON lab.source_refunds
FOR EACH ROW EXECUTE FUNCTION lab.append_only_evidence();

-- Keep the original grant and its place in the chain. Periods consumes only
-- the time when the complete return of the captured receipt became certain.
CREATE TABLE lab.subscription_refunds (
  order_id text PRIMARY KEY REFERENCES lab.captures,
  receipt text NOT NULL UNIQUE REFERENCES lab.captures(receipt),
  confirmed_at timestamptz NOT NULL CHECK (isfinite(confirmed_at))
);
CREATE TRIGGER immutable_subscription_refund BEFORE INSERT OR UPDATE OR DELETE ON lab.subscription_refunds
FOR EACH ROW EXECUTE FUNCTION lab.append_only_evidence();
CREATE FUNCTION lab.subscription_refund_at(p_order text) RETURNS timestamptz
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT r.confirmed_at FROM lab.subscription_refunds r JOIN lab.captures c USING(order_id,receipt)
  WHERE r.order_id=p_order;
$$;
CREATE FUNCTION lab.subscription_refunded(p_order text) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT lab.subscription_refund_at(p_order) IS NOT NULL;
$$;

CREATE TABLE lab.refund_acknowledgements (
  receipt text NOT NULL,
  snapshot text NOT NULL,
  actor text NOT NULL CHECK (actor='operator-1354'),
  reference text NOT NULL UNIQUE CHECK (reference ~ '[^[:space:]]'),
  reason text NOT NULL CHECK (reason ~ '[^[:space:]]'),
  acknowledged_at timestamptz NOT NULL CHECK (isfinite(acknowledged_at)),
  PRIMARY KEY(receipt,snapshot)
);
CREATE TRIGGER immutable_refund_note BEFORE INSERT OR UPDATE OR DELETE ON lab.refund_acknowledgements
FOR EACH ROW EXECUTE FUNCTION lab.append_only_evidence();

-- Prefer the actual owner of a receipt. A bad route cannot manufacture a
-- second payment. An unattached reference stays visible to the reviewer.
CREATE VIEW lab.refund_totals AS
WITH versions AS (
  SELECT refund_id,count(*) AS n FROM lab.source_refunds GROUP BY refund_id
), parts AS (
  SELECT r.receipt,coalesce(sum(r.amount) FILTER (WHERE v.n=1),0) AS returned_amount,
         min(r.occurred_at) AS first_return,
         min(r.currency) AS currency,
         count(DISTINCT r.currency)>1 OR bool_or(r.occurred_at>r.received_at OR v.n>1) AS contradictory
  FROM lab.source_refunds r JOIN versions v USING(refund_id)
  GROUP BY r.receipt
)
SELECT p.receipt,p.returned_amount,origin.source_id,
       CASE WHEN p.contradictory OR origin.n>1 THEN 'conflict'
            WHEN origin.n=0 THEN 'unmatched'
            WHEN origin.currency<>p.currency OR origin.amount<p.returned_amount
              OR origin.paid_at>p.first_return THEN 'conflict'
            WHEN origin.amount=p.returned_amount THEN 'full'
            ELSE 'partial' END AS state
FROM parts p CROSS JOIN LATERAL (
  SELECT count(*) AS n,min(s.source_id) AS source_id,min(s.amount) AS amount,
         min(s.currency) AS currency,min(s.occurred_at) AS paid_at
  FROM lab.source_payments s JOIN lab.attempts a USING(attempt_id)
  WHERE s.receipt=p.receipt AND s.status='paid' AND s.amount>0
    AND (a.receipt=s.receipt OR NOT EXISTS (SELECT FROM lab.attempts actual
                                           WHERE actual.receipt=s.receipt))
) origin;
CREATE FUNCTION lab.refund_state(p_receipt text) RETURNS text
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT coalesce((SELECT state FROM lab.refund_totals WHERE receipt=p_receipt),'none');
$$;
CREATE VIEW lab.returned_payments AS
SELECT source_id FROM lab.refund_totals WHERE state='full';

-- Only this receipt contributes refund evidence to the payment fingerprint.
-- An additional installment on a second attempt cannot stale the first one.
CREATE FUNCTION lab.refund_snapshot(p_receipt text) RETURNS text
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT encode(sha256(convert_to(jsonb_build_array(p_receipt,t.state,t.source_id,
    (SELECT jsonb_agg(s.source_id ORDER BY s.source_id)
       FROM lab.source_payments s WHERE s.receipt=p_receipt AND s.status='paid'),
    (SELECT jsonb_agg(jsonb_build_array(r.refund_id,r.receipt,r.amount,r.currency,
              extract(epoch FROM r.occurred_at),extract(epoch FROM r.received_at))
              ORDER BY r.refund_id,r.receipt,r.amount,r.currency,r.occurred_at)
       FROM lab.source_refunds r WHERE EXISTS (
         SELECT FROM lab.source_refunds own WHERE own.receipt=p_receipt AND own.refund_id=r.refund_id
       ))
  )::text,'UTF8')),'hex')
  FROM lab.refund_totals t WHERE t.receipt=p_receipt;
$$;

-- One row per receipt. Acknowledging the alert never releases a money hold.
CREATE VIEW lab.refund_alerts AS
SELECT x.*,x.blocked OR x.state='conflict' OR x.refunded_active AS needs_review
FROM (
  SELECT t.receipt,t.state,a.order_id,a.attempt_id,
         a.attempt_id IS NULL AS unidentified,
         c.order_id IS NOT NULL AND t.state='full'
           AND NOT lab.subscription_refunded(c.order_id) AS refunded_active,
         (a.state IN ('failed','review') AND t.state IN ('unmatched','conflict')) IS TRUE AS blocked
  FROM lab.refund_totals t
  LEFT JOIN lab.attempts a ON a.receipt=t.receipt
  LEFT JOIN lab.captures c ON c.receipt=t.receipt AND c.order_id=a.order_id
) x;

CREATE FUNCTION lab.payment_pending(p_order text) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT lab.open_review(p_order) OR EXISTS (
    SELECT FROM lab.attempts a WHERE a.order_id=p_order AND
      (a.state='pending' OR EXISTS (SELECT FROM lab.moving_attempts m WHERE m.attempt_id=a.attempt_id))
  ) OR EXISTS (
    SELECT FROM lab.refund_alerts x WHERE x.order_id=p_order AND x.blocked
  );
$$;

-- Keep this proof valid after commit. A later event or link change must not
-- invalidate time already granted. Current links still govern lesson access.
CREATE VIEW lab.reviewed_grants AS
SELECT d.order_id,d.attempt_id,d.source_id,d.receipt,d.decision_xid,d.decided_at,
       s.amount,s.currency,s.occurred_at,s.time_unit
FROM lab.payment_decisions d JOIN lab.reviewed_payments s
  ON (s.source_id,s.attempt_id,s.order_id,s.receipt)=(d.source_id,d.attempt_id,d.order_id,d.receipt)
JOIN lab.orders o ON o.id=d.order_id
JOIN lab.attempts a ON a.attempt_id=d.attempt_id AND a.order_id=o.id AND a.student=o.student
JOIN lab.events terminal ON terminal.event_id=a.closed_event_id AND terminal.attempt_id=a.attempt_id
WHERE d.action='grant' AND a.state IN ('review','failed') AND terminal.outcome=a.state
  AND terminal.applied_at<=d.decided_at
  AND (a.receipt,a.amount,a.currency)=(s.receipt,s.amount,s.currency)
  AND (o.total_minor,o.currency)=(s.amount,s.currency)
  AND o.accepted_at<=a.started_at AND s.occurred_at<o.payment_until
  AND s.occurred_at<=d.decided_at
  AND (s.occurred_at>=a.started_at OR
       (s.time_unit='second' AND s.occurred_at=date_trunc('second',a.started_at)));

-- Only the transaction appending the decision can consume its authorization.
CREATE FUNCTION lab.grant_authorized(p_order text,p_receipt text,p_amount bigint,
                                     p_currency text,p_paid timestamptz)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT EXISTS (
    SELECT FROM lab.reviewed_grants g
    WHERE (g.order_id,g.receipt,g.amount,g.currency,g.occurred_at)=
          (p_order,p_receipt,p_amount,p_currency,p_paid)
      AND g.decision_xid=pg_current_xact_id_if_assigned()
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
  ) OR EXISTS (
    SELECT FROM lab.reviewed_grants g
    WHERE g.order_id=p_order AND g.receipt=p_receipt AND g.occurred_at=p_when
      AND (p_when>=p_floor OR (g.time_unit='second' AND p_when=date_trunc('second',p_floor)))
  );
$$;

-- Only a matching event or a reviewed grant in this transaction may be
-- consumed. An earlier failed attempt alone cannot authorize a payment.
CREATE FUNCTION lab.payment_proven(p_order text, p_receipt text, p_amount bigint,
                                  p_currency text, p_paid timestamptz)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT NOT EXISTS (SELECT FROM lab.source_refunds r WHERE r.receipt=p_receipt) AND (EXISTS (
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
  ) OR lab.grant_authorized(p_order,p_receipt,p_amount,p_currency,p_paid));
$$;

-- Shared post-activation proof for the deferred check, receipt and report.
-- Reads the committed financial facts, never the status of a later purchase.
CREATE FUNCTION lab.capture_proven(p_order text) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT EXISTS (
    SELECT FROM lab.orders o JOIN lab.captures c ON c.order_id=o.id
    JOIN lab.attempts a ON a.order_id=o.id AND a.student=o.student AND a.receipt=c.receipt
    WHERE o.id=p_order AND o.state='active' AND o.total_minor>0
      AND (o.total_minor,o.currency)=(c.amount,c.currency)
      AND (a.amount,a.currency)=(c.amount,c.currency)
      AND o.accepted_at<=a.started_at AND c.paid_at<o.payment_until AND c.paid_at<=o.activated_at
      AND lab.source_time_ok(o.id,c.receipt,c.paid_at,a.started_at)
      AND (EXISTS (
        SELECT FROM lab.events e JOIN lab.source_payments s USING(source_id)
        WHERE a.state='active' AND e.event_id=a.closed_event_id AND e.attempt_id=a.attempt_id
          AND e.status='paid' AND e.outcome='active' AND e.applied_at<=o.activated_at
          AND (e.receipt,e.amount,e.currency,e.occurred_at)=(c.receipt,c.amount,c.currency,c.paid_at)
          AND (s.attempt_id,s.receipt,s.status,s.amount,s.currency,s.occurred_at)=
              (a.attempt_id,c.receipt,'paid',c.amount,c.currency,c.paid_at)
      ) OR EXISTS (
        SELECT FROM lab.reviewed_grants d WHERE d.order_id=o.id AND d.attempt_id=a.attempt_id
          AND (d.receipt,d.amount,d.currency,d.occurred_at,d.decided_at)=
              (c.receipt,c.amount,c.currency,c.paid_at,o.activated_at)
      ))
      AND EXISTS (SELECT FROM lab.lines l WHERE l.order_id=o.id)
      AND NOT EXISTS (
        SELECT FROM lab.lines l WHERE l.order_id=o.id AND NOT EXISTS (
          SELECT FROM lab.grants g WHERE (g.order_id,g.student,g.product_id,g.rights_revision)=
                                       (l.order_id,l.student,l.product_id,l.rights_revision)
        )
      )
  );
$$;

CREATE FUNCTION lab.payment_hold(p_order text) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT EXISTS (
    SELECT FROM lab.reviewed_payments p JOIN lab.orders o ON o.id=p.order_id
    WHERE p.order_id=p_order AND NOT (o.state='active' AND lab.capture_proven(o.id))
      AND NOT EXISTS (SELECT FROM lab.returned_payments r WHERE r.source_id=p.source_id)
  );
$$;

CREATE FUNCTION lab.independent_reviewer(p_actor text,p_order text) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT EXISTS (
    SELECT FROM lab.orders o WHERE o.id=p_order AND p_actor='operator-1354' AND o.student<>p_actor
      AND NOT EXISTS (
        SELECT FROM lab.lines l WHERE l.order_id=o.id AND (l.student=p_actor OR EXISTS (
          SELECT FROM lab.child_links k WHERE k.payer=p_actor AND k.child=l.student
        ))
      )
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
  ELSIF e.status='paid' AND EXISTS (SELECT FROM lab.source_refunds r WHERE r.receipt=e.receipt) THEN
    issue := 'source_refund';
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
  PERFORM pg_advisory_xact_lock(hashtext('lab.review_reference'),hashtext(p_reference));
  SELECT * INTO e FROM lab.review_evidence WHERE evidence_key=p_key FOR UPDATE;
  IF NOT FOUND OR e.snapshot IS DISTINCT FROM p_snapshot OR e.order_id<>a.order_id
     OR e.attempt_id<>a.attempt_id OR NOT lab.independent_reviewer(p_actor,e.order_id)
     OR EXISTS (SELECT FROM lab.payment_decisions d WHERE d.reference=p_reference)
     OR EXISTS (SELECT FROM lab.refund_acknowledgements note WHERE note.reference=p_reference)
     THEN RETURN false; END IF;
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

-- The snapshot is per source, covering all attempts, source rows and review
-- findings on that order. Link eligibility is checked live, not cached here.
CREATE FUNCTION lab.payment_snapshot(p_source bigint) RETURNS text
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT encode(sha256(convert_to(jsonb_build_array(
    s.source_id,s.receipt,o.id,o.student,o.total_minor,o.currency,lab.refund_snapshot(s.receipt),
    (SELECT jsonb_agg(jsonb_build_array(t.attempt_id,t.state,t.closed_event_id) ORDER BY t.attempt_id)
       FROM lab.attempts t WHERE t.order_id=o.id),
    (SELECT jsonb_agg(p.source_id ORDER BY p.source_id)
       FROM lab.source_payments p JOIN lab.attempts t ON t.attempt_id=p.attempt_id
       WHERE t.order_id=o.id),
    (SELECT jsonb_agg(jsonb_build_array(d.evidence_key,d.snapshot,r.reference) ORDER BY d.evidence_key)
       FROM lab.review_evidence d LEFT JOIN lab.review_resolutions r USING(evidence_key,snapshot)
       WHERE d.order_id=o.id OR d.receipt=s.receipt)
  )::text,'UTF8')),'hex')
  FROM lab.source_payments s JOIN lab.attempts a USING(attempt_id)
  JOIN lab.orders o ON o.id=a.order_id WHERE s.source_id=p_source AND s.status='paid';
$$;

CREATE FUNCTION lab.decide_payment(p_source bigint,p_snapshot text,p_actor text,
                           p_reference text,p_reason text,p_action text)
RETURNS boolean LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  s lab.source_payments%ROWTYPE;
  a lab.attempts%ROWTYPE;
  o lab.orders%ROWTYPE;
  old_decision lab.payment_decisions%ROWTYPE;
  remaining bigint;
  linked_now boolean;
  stamp timestamptz;
BEGIN
  IF (p_actor='operator-1354' AND p_reference ~ '[^[:space:]]' AND p_reason ~ '[^[:space:]]'
      AND p_action IN ('grant','reserve_refund') AND p_snapshot IS NOT NULL)
      IS NOT TRUE THEN RETURN false; END IF;
  SELECT * INTO s FROM lab.source_payments WHERE source_id=p_source AND status='paid' AND amount>0;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO a FROM lab.attempts WHERE attempt_id=s.attempt_id;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT x.linked INTO linked_now FROM lab.lock_purchase(a.student,a.order_id,NULL,'settle',s.receipt) x;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO STRICT a FROM lab.attempts WHERE attempt_id=s.attempt_id;
  SELECT * INTO STRICT o FROM lab.orders WHERE id=a.order_id AND student=a.student;
  PERFORM pg_advisory_xact_lock(hashtext('lab.review_reference'),hashtext(p_reference));
  IF NOT lab.independent_reviewer(p_actor,o.id) THEN RETURN false; END IF;
  SELECT * INTO old_decision FROM lab.payment_decisions WHERE reference=p_reference;
  IF FOUND THEN
    RETURN (old_decision.source_id,old_decision.snapshot,old_decision.actor,
            old_decision.reason,old_decision.action)=(p_source,p_snapshot,p_actor,p_reason,p_action);
  END IF;
  SELECT at_time INTO STRICT stamp FROM lab.test_clock WHERE id FOR SHARE;
  IF p_snapshot IS DISTINCT FROM lab.payment_snapshot(p_source)
     OR NOT EXISTS (SELECT FROM lab.source_health WHERE id AND available)
     OR NOT EXISTS (SELECT FROM lab.reviewed_payments WHERE source_id=p_source)
     OR s.occurred_at>stamp OR s.receipt !~ '[^[:space:]]' OR s.currency !~ '[^[:space:]]'
     OR EXISTS (SELECT FROM lab.payment_decisions d WHERE d.source_id=p_source OR d.receipt=s.receipt)
     OR EXISTS (SELECT FROM lab.review_resolutions r WHERE r.reference=p_reference)
     OR EXISTS (SELECT FROM lab.refund_acknowledgements note WHERE note.reference=p_reference)
     OR EXISTS (SELECT FROM lab.captures c WHERE c.receipt=s.receipt)
     OR EXISTS (SELECT FROM lab.unresolved_evidence e WHERE e.order_id=o.id OR e.receipt=s.receipt)
     OR EXISTS (
       SELECT FROM lab.attempts t WHERE t.order_id=o.id
         AND (t.state='pending' OR EXISTS (SELECT FROM lab.moving_attempts m WHERE m.attempt_id=t.attempt_id))
     )
     OR NOT EXISTS (
       SELECT FROM lab.events e WHERE e.event_id=a.closed_event_id AND e.attempt_id=a.attempt_id
         AND e.outcome=a.state AND e.applied_at<=stamp
     )
     -- A second reported time for this receipt needs outside disambiguation.
     OR EXISTS (
       SELECT FROM lab.source_payments x WHERE x.attempt_id=a.attempt_id
         AND x.receipt=s.receipt AND x.status='paid' AND x.source_id<>s.source_id
     )
     OR NOT EXISTS (
       SELECT FROM lab.review_evidence e JOIN lab.review_resolutions r USING(evidence_key,snapshot)
       WHERE e.order_id=o.id AND e.attempt_id=a.attempt_id AND e.receipt=s.receipt
         AND e.occurred_at=s.occurred_at AND r.resolved_at<=stamp
     )
     THEN RETURN false; END IF;

  IF p_action='reserve_refund' THEN
    IF lab.refund_state(s.receipt) NOT IN ('none','partial') THEN RETURN false; END IF;
    SELECT s.amount-coalesce((SELECT t.returned_amount FROM lab.refund_totals t WHERE t.receipt=s.receipt),0)
    INTO remaining;
    IF remaining<=0 THEN RETURN false; END IF;
  END IF;
  IF p_action='grant' AND (
     EXISTS (SELECT FROM lab.source_refunds r WHERE r.receipt=s.receipt)
     OR o.state<>'accepted' OR linked_now IS NOT TRUE OR o.total_minor<=0 OR o.accepted_at IS NULL
     OR (a.receipt,a.amount,a.currency)<>(s.receipt,s.amount,s.currency)
     OR (o.total_minor,o.currency)<>(s.amount,s.currency)
     OR o.payment_until IS NULL OR s.occurred_at>=o.payment_until OR a.started_at<o.accepted_at
     OR (s.occurred_at<a.started_at AND
          (s.time_unit<>'second' OR s.occurred_at<>date_trunc('second',a.started_at)))
     OR a.state NOT IN ('failed','review') OR lab.balance_changed(o.id)
     OR (o.coupon_id IS NOT NULL AND NOT lab.holds_coupon(o.id,o.student,o.coupon_id))
     OR EXISTS (SELECT FROM lab.captures c WHERE c.order_id=o.id)
     OR EXISTS (SELECT FROM lab.grants g WHERE g.order_id=o.id)
     -- A prior decision blocks the grant unless a different attempt on this
     -- order has already had its own distinct receipt returned in full.
     OR EXISTS (
       SELECT FROM lab.payment_decisions d WHERE d.order_id=o.id AND NOT EXISTS (
         SELECT FROM lab.returned_payments r JOIN lab.attempts prior
           ON prior.order_id=d.order_id AND prior.attempt_id=d.attempt_id AND prior.receipt=d.receipt
         WHERE r.source_id=d.source_id AND d.action='reserve_refund'
           AND prior.attempt_id<>a.attempt_id AND prior.receipt<>s.receipt
       )
     )
     OR NOT EXISTS (
       SELECT FROM lab.review_evidence e WHERE e.order_id=o.id AND e.attempt_id=a.attempt_id
         AND (e.receipt,e.status,e.amount,e.currency,e.occurred_at)=
             (s.receipt,'paid',s.amount,s.currency,s.occurred_at)
     )
     OR EXISTS (
       SELECT FROM lab.attempts t WHERE t.order_id<>o.id AND lab.same_purchase(o.id,t.order_id)
         AND (t.state='pending' OR EXISTS (SELECT FROM lab.moving_attempts m WHERE m.attempt_id=t.attempt_id))
     )
  ) THEN RETURN false; END IF;

  -- The reservation and the grant take the same locks. A reservation alone
  -- never releases an ungranted charge. Additional receipts may be returned.
  PERFORM set_config('lab.append_to','payment_decisions',true);
  INSERT INTO lab.payment_decisions(reference,source_id,order_id,attempt_id,receipt,
                                   snapshot,actor,reason,action,decided_at,reserved_amount)
  VALUES(p_reference,p_source,o.id,a.attempt_id,s.receipt,p_snapshot,p_actor,p_reason,p_action,stamp,remaining)
  ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN false; END IF;
  IF p_action='grant' THEN
    IF lab.settle(o.id,o.student,s.receipt,s.amount,s.currency,s.occurred_at,stamp)
       IS DISTINCT FROM 'active' THEN RAISE EXCEPTION 'REVIEWED_SETTLEMENT_FAILED'; END IF;
    IF NOT lab.capture_proven(o.id) THEN RAISE EXCEPTION 'INCOMPLETE_REVIEWED_GRANT'; END IF;
  END IF;
  RETURN true;
END;
$$;

-- A second, independently paid receipt for this order must be reconciled.
-- It cannot be silently reassigned to the granted period.
CREATE FUNCTION lab.other_payment_retained(p_order text) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT EXISTS (
    SELECT FROM lab.captures c JOIN lab.attempts a ON a.order_id=c.order_id
    JOIN lab.source_payments s ON s.attempt_id=a.attempt_id
    WHERE c.order_id=p_order AND c.receipt<>s.receipt AND s.status='paid'
      AND NOT EXISTS (SELECT FROM lab.attempts actual WHERE actual.receipt=s.receipt
                      AND actual.order_id<>p_order)
      AND s.currency=c.currency AND s.amount>=c.amount
      AND NOT EXISTS (SELECT FROM lab.returned_payments r WHERE r.source_id=s.source_id)
  );
$$;

-- Server-side reconciliation, also used for a fresh notice and a replay.
-- The first read only locates the purchase. Re-read all financial evidence
-- after the shared purchase locks, even when another charge has no notice yet.
CREATE FUNCTION lab.recheck_source_refund(p_receipt text) RETURNS boolean
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  a lab.attempts%ROWTYPE;
  c lab.captures%ROWTYPE;
  stamp timestamptz;
BEGIN
  SELECT * INTO a FROM lab.attempts WHERE receipt=p_receipt;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM 1 FROM lab.lock_purchase(a.student,a.order_id,NULL,'settle',p_receipt);
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO c FROM lab.captures WHERE order_id=a.order_id AND receipt=p_receipt;
  IF NOT FOUND THEN RETURN false; END IF;
  -- Later contradictions remain visible without rewriting a confirmed end.
  IF lab.subscription_refunded(c.order_id) THEN RETURN true; END IF;
  PERFORM 1 FROM lab.source_health WHERE id AND available FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT at_time INTO STRICT stamp FROM lab.test_clock WHERE id FOR SHARE;
  IF lab.refund_state(c.receipt)<>'full'
    OR lab.other_payment_retained(c.order_id)
    OR NOT lab.capture_proven(c.order_id)
    OR NOT EXISTS (SELECT FROM lab.orders o WHERE o.id=c.order_id AND o.activated_at<=stamp)
    OR EXISTS (SELECT FROM lab.source_refunds r JOIN lab.attempts t ON t.receipt=r.receipt
               WHERE t.order_id=c.order_id AND r.received_at>stamp)
    -- Time-limited tracks and monthly assistant subscriptions only.
    OR NOT EXISTS (SELECT FROM lab.lines l WHERE l.order_id=c.order_id AND l.term IN ('month','year'))
    OR EXISTS (SELECT FROM lab.lines l WHERE l.order_id=c.order_id AND l.term='permanent')
  THEN RETURN false; END IF;
  PERFORM set_config('lab.append_to','subscription_refunds',true);
  INSERT INTO lab.subscription_refunds(order_id,receipt,confirmed_at)
  VALUES(c.order_id,c.receipt,stamp);
  IF NOT FOUND THEN RAISE EXCEPTION 'INCOMPLETE_REFUND_END'; END IF;
  RETURN true;
END;
$$;

-- Observe a final provider result. No outgoing transfer, retry, or decision.
-- Acquire the same purchase locks as the payment writer for a known attempt.
-- Without one, serialize by receipt and repeat the lookup before proceeding.
CREATE FUNCTION lab.record_source_refund(p_refund_id text,p_receipt text,p_amount bigint,
  p_currency text,p_when timestamptz,p_verified boolean,
  p_provider text,p_merchant text,p_environment text)
RETURNS text LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  a lab.attempts%ROWTYPE;
  captured_receipt text;
  stamp timestamptz;
  outcome text;
  replay boolean;
BEGIN
  IF (p_verified AND (p_provider,p_merchant,p_environment)=('fake','merchant1','isolated')
      AND p_refund_id ~ '[^[:space:]]' AND p_receipt ~ '[^[:space:]]'
      AND p_currency ~ '[^[:space:]]' AND p_amount>0 AND isfinite(p_when))
    IS NOT TRUE THEN RETURN 'ignored'; END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'LAB_REQUIRES_READ_COMMITTED';
  END IF;
  SELECT * INTO a FROM lab.attempts WHERE receipt=p_receipt;
  IF FOUND THEN
    PERFORM 1 FROM lab.lock_purchase(a.student,a.order_id,NULL,'settle',p_receipt);
    IF NOT FOUND THEN RAISE EXCEPTION 'REFUND_ATTEMPT_NOT_LOCKED'; END IF;
  ELSE
    PERFORM pg_advisory_xact_lock(hashtext('lab.receipt'),hashtext(p_receipt));
    -- A newly bound receipt must retry from the top in canonical lock order.
    IF EXISTS (SELECT FROM lab.attempts WHERE receipt=p_receipt) THEN
      RAISE EXCEPTION 'RETRY_REFUND_MATCH' USING ERRCODE='40001';
    END IF;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('lab.refund_id'),hashtext(p_refund_id));
  replay := EXISTS (SELECT FROM lab.source_refunds r WHERE
     (r.refund_id,r.receipt,r.amount,r.currency,r.occurred_at)=
     (p_refund_id,p_receipt,p_amount,p_currency,p_when));
  IF NOT replay THEN
    SELECT at_time INTO STRICT stamp FROM lab.test_clock WHERE id;
    PERFORM set_config('lab.append_to','source_refunds',true);
    INSERT INTO lab.source_refunds(refund_id,receipt,amount,currency,occurred_at,received_at)
    VALUES(p_refund_id,p_receipt,p_amount,p_currency,p_when,stamp);
    IF NOT FOUND THEN RAISE EXCEPTION 'REFUND_NOT_RECORDED'; END IF;
  END IF;
  outcome := lab.refund_state(p_receipt);
  IF outcome='full' AND a.order_id IS NOT NULL THEN
    -- This may be the return of the second charge that prevented closure.
    SELECT receipt INTO captured_receipt FROM lab.captures WHERE order_id=a.order_id;
    IF FOUND THEN PERFORM lab.recheck_source_refund(captured_receipt); END IF;
  END IF;
  RETURN CASE WHEN replay THEN 'duplicate' WHEN outcome='conflict' THEN 'conflict' ELSE 'saved' END;
END;
$$;

-- Compatibility adapter for the old decision-driven tests. Invalid proposed
-- installments return false without creating an incoming source claim. Both
-- entry points share the same external refund id and count it only once.
CREATE FUNCTION lab.fixture_refund(p_reference text,p_refund_id text,p_receipt text,
  p_amount bigint,p_currency text,p_when timestamptz,p_verified boolean,
  p_provider text,p_merchant text,p_environment text)
RETURNS boolean LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  d lab.payment_decisions%ROWTYPE;
  s lab.source_payments%ROWTYPE;
  a lab.attempts%ROWTYPE;
  stamp timestamptz;
  prior_amount numeric;
  linked_grant boolean;
BEGIN
  IF (p_verified AND (p_provider,p_merchant,p_environment)=('fake','merchant1','isolated')
      AND p_refund_id ~ '[^[:space:]]' AND p_amount>0 AND isfinite(p_when))
      IS NOT TRUE THEN RETURN false; END IF;
  SELECT * INTO d FROM lab.payment_decisions WHERE reference=p_reference;
  IF NOT FOUND OR d.receipt IS DISTINCT FROM p_receipt THEN RETURN false; END IF;
  SELECT * INTO STRICT s FROM lab.source_payments WHERE source_id=d.source_id;
  SELECT * INTO STRICT a FROM lab.attempts WHERE attempt_id=d.attempt_id;
  PERFORM 1 FROM lab.lock_purchase(a.student,d.order_id,NULL,'settle',d.receipt);
  IF NOT FOUND OR s.currency IS DISTINCT FROM p_currency THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('lab.refund_id'),hashtext(p_refund_id));
  IF EXISTS (SELECT FROM lab.source_refunds r WHERE r.refund_id=p_refund_id) THEN
    IF NOT EXISTS (SELECT FROM lab.source_refunds r WHERE
      (r.refund_id,r.receipt,r.amount,r.currency,r.occurred_at)=
      (p_refund_id,p_receipt,p_amount,p_currency,p_when)) THEN RETURN false; END IF;
    RETURN lab.record_source_refund(p_refund_id,p_receipt,p_amount,p_currency,p_when,
             p_verified,p_provider,p_merchant,p_environment)='duplicate';
  END IF;
  SELECT at_time INTO STRICT stamp FROM lab.test_clock WHERE id FOR SHARE;
  SELECT returned_amount INTO prior_amount FROM lab.refund_totals WHERE receipt=p_receipt;
  IF p_when<d.decided_at OR p_when>stamp OR p_when<s.occurred_at
    OR NOT EXISTS (SELECT FROM lab.source_health WHERE id AND available)
    OR lab.refund_state(p_receipt) NOT IN ('none','partial')
    OR coalesce(prior_amount,0)+p_amount>s.amount
    OR (d.action='reserve_refund' AND p_amount+(
          SELECT coalesce(sum(r.amount),0) FROM lab.refund_evidence r
          WHERE r.reference=p_reference)>d.reserved_amount)
  THEN RETURN false; END IF;
  SELECT EXISTS (SELECT FROM lab.captures c WHERE c.order_id=d.order_id AND c.receipt=p_receipt)
  INTO linked_grant;
  IF lab.record_source_refund(p_refund_id,p_receipt,p_amount,p_currency,p_when,
       p_verified,p_provider,p_merchant,p_environment)<>'saved'
    THEN RAISE EXCEPTION 'UNEXPECTED_REFUND_RESULT'; END IF;
  PERFORM set_config('lab.append_to','refund_evidence',true);
  INSERT INTO lab.refund_evidence(refund_id,reference,receipt,amount,currency,occurred_at,
                                  received_at,after_grant)
  VALUES(p_refund_id,p_reference,p_receipt,p_amount,p_currency,p_when,stamp,linked_grant);
  IF NOT FOUND THEN RAISE EXCEPTION 'REFUND_RECEIPT_NOT_RECORDED'; END IF;
  RETURN true;
END;
$$;


CREATE FUNCTION lab.acknowledge_refund(p_receipt text,p_snapshot text,p_actor text,
                                      p_reference text,p_reason text)
RETURNS boolean LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  a lab.attempts%ROWTYPE;
  previous lab.refund_acknowledgements%ROWTYPE;
  stamp timestamptz;
BEGIN
  IF (p_actor='operator-1354' AND p_reference ~ '[^[:space:]]' AND p_reason ~ '[^[:space:]]'
      AND p_snapshot IS NOT NULL) IS NOT TRUE THEN RETURN false; END IF;
  SELECT * INTO a FROM lab.attempts WHERE receipt=p_receipt;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM 1 FROM lab.lock_purchase(a.student,a.order_id,NULL,'settle',p_receipt);
  IF NOT FOUND OR NOT lab.independent_reviewer(p_actor,a.order_id) THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('lab.review_reference'),hashtext(p_reference));
  SELECT * INTO previous FROM lab.refund_acknowledgements WHERE reference=p_reference;
  IF FOUND THEN
    RETURN (previous.receipt,previous.snapshot,previous.actor,previous.reason)
          =(p_receipt,p_snapshot,p_actor,p_reason);
  END IF;
  SELECT at_time INTO STRICT stamp FROM lab.test_clock WHERE id FOR SHARE;
  IF p_snapshot IS DISTINCT FROM lab.refund_snapshot(p_receipt)
    OR NOT EXISTS (SELECT FROM lab.source_health WHERE id AND available)
    OR NOT EXISTS (SELECT FROM lab.refund_alerts x WHERE x.receipt=p_receipt AND x.needs_review)
    OR EXISTS (SELECT FROM lab.review_resolutions r WHERE r.reference=p_reference)
    OR EXISTS (SELECT FROM lab.payment_decisions d WHERE d.reference=p_reference)
    OR EXISTS (SELECT FROM lab.source_refunds r WHERE r.receipt=p_receipt AND r.received_at>stamp)
  THEN RETURN false; END IF;
  PERFORM set_config('lab.append_to','refund_acknowledgements',true);
  INSERT INTO lab.refund_acknowledgements(receipt,snapshot,actor,reference,reason,acknowledged_at)
  VALUES(p_receipt,p_snapshot,p_actor,p_reference,p_reason,stamp)
  ON CONFLICT DO NOTHING;
  RETURN FOUND;
END;
$$;

CREATE FUNCTION lab.refund_report(p_actor text) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE
  result jsonb;
BEGIN
  IF p_actor IS DISTINCT FROM 'operator-1354' THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT FROM lab.source_health WHERE id AND available)
    THEN RETURN jsonb_build_object('status','failed'); END IF;
  SELECT jsonb_build_object(
    'status','read',
    'unknown',count(*) FILTER (WHERE x.unidentified),
    'review',count(*) FILTER (WHERE x.needs_review AND NOT EXISTS (
      SELECT FROM lab.refund_acknowledgements ack
      WHERE ack.receipt=x.receipt AND ack.snapshot=lab.refund_snapshot(x.receipt)
    )),
    'conflict',count(*) FILTER (WHERE x.state='conflict'),
    'blocked',count(*) FILTER (WHERE x.blocked),
    'partial',count(*) FILTER (WHERE x.state='partial'),
    'full',count(*) FILTER (WHERE x.state='full'),
    'refundedActive',count(*) FILTER (WHERE x.refunded_active)
  ) INTO result FROM lab.refund_alerts x;
  RETURN result;
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('status','failed');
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
           NOT (lab.capture_proven(o.id) AND c.receipt IS NOT NULL AND a.receipt=c.receipt
                 AND (c.receipt,c.amount,c.currency,c.paid_at)=
                     (s.receipt,s.amount,s.currency,s.occurred_at)) AS missing
    FROM lab.source_payments s
    JOIN lab.attempts a USING(attempt_id)
    JOIN lab.orders o ON o.id=a.order_id
    LEFT JOIN lab.captures c ON c.order_id=o.id
    CROSS JOIN live
    WHERE s.status='paid' AND s.amount>0 AND s.occurred_at<=live.at_time
      AND NOT EXISTS (SELECT FROM lab.returned_payments r WHERE r.source_id=s.source_id)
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

REVOKE ALL ON lab.source_refunds,lab.subscription_refunds,lab.refund_acknowledgements,
  lab.refund_totals,lab.refund_alerts FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION
  lab.record_source_refund(text,text,bigint,text,timestamptz,boolean,text,text,text),
  lab.refund_state(text),lab.refund_snapshot(text),lab.acknowledge_refund(text,text,text,text,text),
  lab.subscription_refund_at(text),lab.subscription_refunded(text),
  lab.other_payment_retained(text),lab.recheck_source_refund(text),lab.refund_report(text) FROM PUBLIC;

REVOKE ALL ON lab.payment_decisions,lab.refund_evidence,lab.reviewed_payments,
  lab.reviewed_grants,lab.returned_payments FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION
  lab.decide_payment(bigint,text,text,text,text,text),
  lab.fixture_refund(text,text,text,bigint,text,timestamptz,boolean,text,text,text),
  lab.payment_snapshot(bigint),lab.capture_proven(text),lab.payment_hold(text),
  lab.independent_reviewer(text,text),lab.grant_authorized(text,text,bigint,text,timestamptz) FROM PUBLIC;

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
