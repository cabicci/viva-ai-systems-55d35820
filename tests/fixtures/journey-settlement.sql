-- Isolated fake-card lab. First attempts and retries share one guarded start.
-- The trusted simulator supplies the actor, authorization and time. The order's
-- independent retry deadline is a fixture, not a real-world price policy.
CREATE TABLE lab.attempts (
  order_id text NOT NULL REFERENCES lab.orders(order_id),
  attempt_id text PRIMARY KEY CHECK (btrim(attempt_id) <> ''),
  provider text NOT NULL CHECK (btrim(provider) <> ''),
  merchant text NOT NULL CHECK (btrim(merchant) <> ''),
  environment text NOT NULL CHECK (btrim(environment) <> ''),
  capture text NOT NULL CHECK (btrim(capture) <> ''),
  closed_event_id text,
  started_by text NOT NULL,
  started_at timestamptz NOT NULL CHECK (isfinite(started_at)),
  authorized boolean NOT NULL CHECK (authorized),
  UNIQUE (provider, merchant, environment, capture)
);

CREATE UNIQUE INDEX one_active_attempt ON lab.attempts (order_id)
WHERE closed_event_id IS NULL;

CREATE TABLE lab.events (
  event_id text PRIMARY KEY CHECK (btrim(event_id) <> ''),
  attempt_id text NOT NULL REFERENCES lab.attempts(attempt_id),
  body jsonb NOT NULL CHECK (jsonb_typeof(body) = 'object'),
  received_at timestamptz NOT NULL CHECK (isfinite(received_at)),
  outcome text NOT NULL DEFAULT 'pending'
    CHECK (outcome IN ('pending', 'granted', 'duplicate', 'failed', 'review', 'closed'))
);

ALTER TABLE lab.attempts ADD FOREIGN KEY (closed_event_id) REFERENCES lab.events(event_id);

-- A trusted conflict is attached only to the verified incoming attempt.
CREATE TABLE lab.conflicts (
  event_id text NOT NULL REFERENCES lab.events(event_id),
  attempt_id text NOT NULL REFERENCES lab.attempts(attempt_id),
  body jsonb NOT NULL CHECK (jsonb_typeof(body) = 'object'),
  received_at timestamptz NOT NULL CHECK (isfinite(received_at))
);

CREATE TABLE lab.allocations (
  order_id text PRIMARY KEY REFERENCES lab.orders(order_id),
  event_id text NOT NULL UNIQUE REFERENCES lab.events(event_id),
  provider text NOT NULL,
  merchant text NOT NULL,
  environment text NOT NULL,
  capture text NOT NULL,
  amount integer NOT NULL CHECK (amount > 0),
  currency text NOT NULL,
  occurred_at timestamptz NOT NULL,
  UNIQUE (provider, merchant, environment, capture)
);

CREATE TABLE lab.grants (
  order_id text PRIMARY KEY REFERENCES lab.orders(order_id),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL CHECK (ends_at > starts_at),
  processed_at timestamptz NOT NULL CHECK (processed_at <= starts_at),
  chain_anchor timestamptz NOT NULL,
  chain_months integer NOT NULL CHECK (chain_months > 0)
);

-- Calendar offsets are measured from the same local anchor every time.
-- The conversion back to an instant resolves a nonexistent Cairo wall time
-- only for that boundary, without changing the next month's original clock.
CREATE FUNCTION lab.cairo_month_end(p_anchor timestamptz, p_months integer)
RETURNS timestamptz LANGUAGE sql STABLE STRICT SET search_path = pg_catalog AS $$
  SELECT ((p_anchor AT TIME ZONE 'Africa/Cairo') + make_interval(months => p_months))
         AT TIME ZONE 'Africa/Cairo';
$$;

-- The latest completion includes prepaid and waived months.
-- The trusted server supplies the owned student and plan. No lock is taken here.
CREATE FUNCTION lab.last_grant(p_student text, p_plan text)
RETURNS SETOF lab.grants
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog AS $$
  SELECT g.* FROM lab.grants g
  JOIN lab.orders prior ON prior.order_id = g.order_id
  WHERE prior.student = p_student AND prior.plan = p_plan AND prior.completed_at IS NOT NULL
  ORDER BY g.ends_at DESC, g.order_id LIMIT 1;
$$;

-- A preview uses the same server time for completion and availability.
-- Payment may precede availability. A waiver is effective on acceptance.
CREATE FUNCTION lab.grant_period(
  p_previous_end timestamptz, p_chain_anchor timestamptz, p_chain_months integer,
  p_term text, p_completed_at timestamptz, p_available_at timestamptz
) RETURNS TABLE(
  starts_at timestamptz, ends_at timestamptz, chain_anchor timestamptz,
  chain_months integer, start_mode text
)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
  added_months integer;
  promised_days integer;
  protected_end timestamptz;
BEGIN
  -- All three predecessor values are absent on the first purchase.
  IF num_nonnulls(p_previous_end, p_chain_anchor, p_chain_months) NOT IN (0, 3)
     OR p_term IS NULL OR p_term NOT IN ('month', 'year')
     OR p_completed_at IS NULL OR NOT isfinite(p_completed_at)
     OR p_available_at IS NULL OR NOT isfinite(p_available_at)
     OR p_completed_at > p_available_at THEN
    RETURN;
  END IF;

  start_mode := CASE WHEN p_previous_end > p_available_at
                     THEN 'after_balance' ELSE 'from_availability' END;
  added_months := CASE p_term WHEN 'month' THEN 1 WHEN 'year' THEN 12 END;
  starts_at := greatest(p_available_at, p_previous_end);
  chain_anchor := starts_at;
  chain_months := added_months;

  IF p_previous_end IS NOT NULL THEN
    -- Keep the original day and clock only while the last actual instant
    -- still lies on that calendar. An extended promise may have moved it.
    IF p_previous_end = lab.cairo_month_end(
         p_chain_anchor, p_chain_months
       ) THEN
      chain_anchor := p_chain_anchor;
      chain_months := p_chain_months + added_months;
    ELSE
      chain_anchor := p_previous_end;
    END IF;

    IF p_available_at > p_previous_end THEN
      -- Only a verified early payment can have promised a period before
      -- delayed activation. Preserve its number of Cairo calendar days.
      IF p_completed_at < p_previous_end THEN
        promised_days :=
          (lab.cairo_month_end(chain_anchor, chain_months) AT TIME ZONE 'Africa/Cairo')::date
          - (p_previous_end AT TIME ZONE 'Africa/Cairo')::date;
        protected_end := ((starts_at AT TIME ZONE 'Africa/Cairo')
                          + make_interval(days => promised_days)) AT TIME ZONE 'Africa/Cairo';
      END IF;
      chain_anchor := starts_at;
      chain_months := added_months;
    END IF;
  END IF;

  ends_at := greatest(lab.cairo_month_end(chain_anchor, chain_months), protected_end);
  RETURN NEXT;
END;
$$;

-- The sole permitted change is the first proven final closure of this attempt.
CREATE FUNCTION lab.guard_attempt() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.closed_event_id IS NULL AND NEW.closed_event_id IS NOT NULL
       AND (to_jsonb(NEW) - 'closed_event_id') = (to_jsonb(OLD) - 'closed_event_id')
       AND EXISTS (
         SELECT 1 FROM lab.events e JOIN lab.orders o ON o.order_id = OLD.order_id
         WHERE e.event_id = NEW.closed_event_id AND e.attempt_id = OLD.attempt_id
           AND e.outcome = 'closed' AND lab.can_close_attempt(e, OLD::lab.attempts, o)
       ) THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'IMMUTABLE attempt';
END;
$$;

CREATE TRIGGER immutable_attempt BEFORE UPDATE OR DELETE ON lab.attempts
FOR EACH ROW EXECUTE FUNCTION lab.guard_attempt();

-- Historical status of one order only. User actions are decided by order_action.
CREATE FUNCTION lab.payment_state(p_order text, p_now timestamptz)
RETURNS text LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
BEGIN
  RETURN (
  WITH purchase AS (
    SELECT replaced_by,
           p_now IS NOT NULL AND isfinite(p_now) AND retry_until_ms IS NOT NULL
           AND extract(epoch FROM p_now) * 1000 >= accepted_at_ms
           AND extract(epoch FROM p_now) * 1000 < retry_until_ms AS in_time
    FROM lab.orders WHERE order_id = p_order
  ), attempts AS (
    SELECT attempt_id, closed_event_id FROM lab.attempts WHERE order_id = p_order
  ), evidence AS (
    SELECT e.outcome FROM lab.events e JOIN attempts USING (attempt_id)
  )
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM evidence WHERE outcome = 'review')
      OR EXISTS (SELECT 1 FROM lab.conflicts JOIN attempts USING (attempt_id)) THEN 'review'
    WHEN EXISTS (SELECT 1 FROM lab.grants WHERE order_id = p_order) THEN 'granted'
    WHEN EXISTS (SELECT 1 FROM attempts WHERE closed_event_id IS NULL)
      OR EXISTS (SELECT 1 FROM evidence WHERE outcome = 'pending')
      OR EXISTS (SELECT 1 FROM lab.allocations WHERE order_id = p_order) THEN 'awaiting'
    WHEN replaced_by IS NOT NULL THEN 'replaced'
    WHEN EXISTS (
      SELECT 1 FROM lab.renewal_dispatches d
      WHERE d.order_id = p_order AND lab.renewal_cycle_state(d.anchor_order_id, d.due_at_ms) = 'closed'
    ) THEN 'closed'
    WHEN in_time AND EXISTS (SELECT 1 FROM attempts WHERE closed_event_id IS NOT NULL) THEN 'retry'
    WHEN NOT in_time THEN 'expired'
    ELSE 'created'
  END FROM purchase
  );
END;
$$;

-- The owner can always read the slot, even with no pending order.
-- Only the pending order supplies payment options. Completed periods contribute
-- to access and all orders supply evidence that can suspend a new purchase.
CREATE FUNCTION lab.order_action(p_actor text, p_order text, p_now timestamptz)
RETURNS TABLE(
  current_id text, action text, under_review boolean, declined boolean,
  covered boolean, access_until timestamptz, can_purchase_again boolean
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog AS $$
  WITH owned AS (
    SELECT o.order_id, o.replaced_by, o.completed_at, o.accepted_at_ms, o.retry_until_ms,
           o.previous_paid_id, o.student, o.plan
    FROM lab.orders requested
    JOIN lab.orders o ON o.student = requested.student AND o.plan = requested.plan
    WHERE requested.order_id = p_order AND requested.student = p_actor
      AND requested.buyer = p_actor AND o.buyer = p_actor
      AND btrim(p_actor) <> '' AND p_now IS NOT NULL AND isfinite(p_now)
  ), attempts AS (
    SELECT a.attempt_id, a.order_id, a.closed_event_id
    FROM lab.attempts a JOIN owned o ON o.order_id = a.order_id
  ), evidence AS (
    SELECT e.event_id, e.outcome, e.received_at, e.body->>'occurredAt' AS occurred,
           a.order_id, a.closed_event_id
    FROM lab.events e JOIN attempts a ON a.attempt_id = e.attempt_id
  ), coverage AS (
    -- Union adjacent [start,end) ranges. Never jump across a gap.
    SELECT range_agg(tstzrange(g.starts_at, g.ends_at, '[)')) AS spans
    FROM lab.grants g JOIN owned o ON o.order_id = g.order_id
    WHERE o.completed_at IS NOT NULL
  ), slot AS (
    SELECT c.order_id, c.accepted_at_ms, c.retry_until_ms,
           EXISTS (SELECT 1 FROM evidence WHERE outcome = 'review')
             OR EXISTS (SELECT 1 FROM lab.conflicts JOIN attempts USING (attempt_id))
             OR (c.order_id IS NOT NULL AND c.previous_paid_id IS DISTINCT FROM (
               SELECT g.order_id FROM lab.last_grant(c.student, c.plan) g
             )) AS flagged,
           (SELECT upper(r.span) FROM unnest(b.spans) AS r(span) WHERE r.span @> p_now) AS until_at
    FROM coverage b
    LEFT JOIN owned c ON c.replaced_by IS NULL AND c.completed_at IS NULL
    WHERE EXISTS (SELECT 1 FROM owned)
  ), decision AS (
    SELECT s.order_id, s.flagged, s.until_at,
      CASE
        WHEN s.flagged THEN 'review'
        WHEN EXISTS (SELECT 1 FROM evidence WHERE outcome = 'pending') THEN 'wait'
        WHEN s.order_id IS NULL THEN 'none'
        WHEN EXISTS (SELECT 1 FROM lab.allocations a WHERE a.order_id = s.order_id)
          OR extract(epoch FROM p_now) * 1000 < s.accepted_at_ms THEN 'wait'
        WHEN EXISTS (SELECT 1 FROM attempts a
                     WHERE a.order_id = s.order_id AND a.closed_event_id IS NULL) THEN 'continue'
        WHEN extract(epoch FROM p_now) * 1000 >= s.retry_until_ms THEN 'price'
        ELSE 'pay'
      END AS next_action
    FROM slot s
  )
  SELECT d.order_id, d.next_action, d.flagged,
         d.next_action = 'continue' AND coalesce((
           SELECT e.outcome = 'failed'
           FROM evidence e WHERE e.order_id = d.order_id AND e.closed_event_id IS NULL
           ORDER BY e.occurred COLLATE "C" DESC, e.received_at DESC, e.event_id DESC
           LIMIT 1
         ), false),
         d.until_at IS NOT NULL, d.until_at,
         d.next_action = 'none' AND EXISTS (SELECT 1 FROM owned WHERE completed_at IS NOT NULL)
  FROM decision d;
$$;

-- Check every insert here, including a direct attempt to seed the old fixture.
-- An INSERT rejected by this trigger produces no row and no attempt identifier.
CREATE FUNCTION lab.guard_start() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  slot_student text;
  slot_plan text;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'LAB_REQUIRES_READ_COMMITTED';
  END IF;
  IF NEW.authorized IS NOT TRUE OR NEW.started_by IS NULL OR btrim(NEW.started_by) = ''
     OR NEW.started_at IS NULL OR NOT isfinite(NEW.started_at)
     OR NEW.closed_event_id IS NOT NULL OR NEW.attempt_id IS NOT NULL OR NEW.capture IS NOT NULL
     OR num_nonnulls(NEW.anchor_order_id, NEW.consent_seq, NEW.amount, NEW.currency) <> 0
     OR NEW.provider IS DISTINCT FROM 'fake' OR NEW.merchant IS DISTINCT FROM 'merchant1'
     OR NEW.environment IS DISTINCT FROM 'isolated' THEN
    RETURN NULL;
  END IF;

  -- Only immutable routing fields are read before taking the common slot lock.
  SELECT o.student, o.plan INTO slot_student, slot_plan
  FROM lab.orders o WHERE o.order_id = NEW.order_id
    AND o.buyer = NEW.started_by AND o.student = NEW.started_by;
  IF NOT FOUND THEN RETURN NULL; END IF;

  PERFORM pg_advisory_xact_lock(hashtext(slot_student), hashtext(slot_plan));
  PERFORM o.order_id FROM lab.orders o
  WHERE o.student = slot_student AND o.plan = slot_plan
  ORDER BY o.order_id FOR UPDATE;

  IF NOT EXISTS (
    SELECT 1 FROM lab.orders o
    WHERE o.order_id = NEW.order_id AND o.amount > 0 AND o.completed_at IS NULL
      AND o.replaced_by IS NULL
      AND NOT EXISTS (SELECT 1 FROM lab.coupon_outcomes c
                      WHERE c.order_id = o.order_id AND c.state = 'released')
  ) THEN RETURN NULL; END IF;

  -- A renewal is the sole exception to the manual wait. Its dispatch already
  -- exists, and the caller cannot supply either identifier or a partial match.
  IF EXISTS (SELECT 1 FROM lab.renewal_dispatches d WHERE d.order_id = NEW.order_id) THEN
    SELECT d.attempt_id, d.anchor_order_id, d.consent_seq, d.amount, d.currency
      INTO NEW.attempt_id, NEW.anchor_order_id, NEW.consent_seq, NEW.amount, NEW.currency
    FROM lab.renewal_dispatches d
    JOIN lab.orders o ON o.order_id = d.order_id
    JOIN lab.renewal_agreements a ON a.anchor_order_id = d.anchor_order_id
    WHERE d.order_id = NEW.order_id AND d.student = NEW.started_by
      AND a.enabled AND a.superseded_by IS NULL AND a.attempt_at_ms = d.due_at_ms
      AND extract(epoch FROM NEW.started_at) * 1000 = d.due_at_ms
      AND o.completed_at IS NULL AND o.paid_at IS NULL AND o.replaced_by IS NULL AND lab.renewal_order_matches(o)
      AND NOT EXISTS (SELECT 1 FROM lab.attempts t WHERE t.order_id = d.order_id);
    IF NOT FOUND THEN RETURN NULL; END IF;
    NEW.capture := gen_random_uuid()::text;
    RETURN NEW;
  END IF;

  -- Read after both waits. A stale request may see the replacement's action
  -- but can never start a payment on either order through the obsolete ID.
  IF NOT EXISTS (
    SELECT 1 FROM lab.order_action(NEW.started_by, NEW.order_id, NEW.started_at) d
    WHERE d.current_id = NEW.order_id AND d.action = 'pay'
  ) THEN
    RETURN NULL;
  END IF;

  NEW.attempt_id := gen_random_uuid()::text;
  NEW.capture := gen_random_uuid()::text;
  RETURN NEW;
END;
$$;

CREATE TRIGGER guard_start BEFORE INSERT ON lab.attempts
FOR EACH ROW EXECUTE FUNCTION lab.guard_start();

CREATE FUNCTION lab.start_attempt(
  p_actor text, p_order text, p_now timestamptz, p_authorized boolean
) RETURNS TABLE(
  attempt_id text, current_id text, action text, under_review boolean, declined boolean
) LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  new_id text;
BEGIN
  IF p_authorized IS NOT TRUE THEN RETURN; END IF;

  -- The BEFORE INSERT trigger locks the entire slot even when a valid owner
  -- requests a stale order. Only a newly created attempt returns its identifier.
  INSERT INTO lab.attempts AS fresh
    (order_id, provider, merchant, environment, started_by, started_at, authorized)
  VALUES (p_order, 'fake', 'merchant1', 'isolated', p_actor, p_now, p_authorized)
  ON CONFLICT (order_id) WHERE closed_event_id IS NULL DO NOTHING
  RETURNING fresh.attempt_id INTO new_id;

  -- Read again while the locks are still held. A successful insert now yields
  -- continue. On refusal the owner gets the current action, never an implicit start.
  RETURN QUERY
    SELECT new_id, d.current_id, d.action, d.under_review, d.declined
    FROM lab.order_action(p_actor, p_order, p_now) d;
END;
$$;

-- Evidence and the grant precede completion on the same unreplaced order.
CREATE FUNCTION lab.guard_settlement_order() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  PERFORM 1 FROM lab.orders WHERE order_id = NEW.order_id
    AND replaced_by IS NULL AND completed_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ORDER_NOT_CURRENT'; END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER current_allocation BEFORE INSERT ON lab.allocations
FOR EACH ROW EXECUTE FUNCTION lab.guard_settlement_order();

CREATE TRIGGER current_grant BEFORE INSERT ON lab.grants
FOR EACH ROW EXECUTE FUNCTION lab.guard_settlement_order();

-- The order schema checks a paid marker against its allocation and grant.
-- Also reject a standalone allocation that never completed the same transaction.
CREATE FUNCTION lab.assert_settlement_complete() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM lab.orders o JOIN lab.grants g ON g.order_id = o.order_id
    JOIN lab.events e ON e.event_id = NEW.event_id AND e.outcome = 'granted'
    WHERE o.order_id = NEW.order_id AND o.replaced_by IS NULL
      AND o.completed_at = o.paid_at AND o.paid_at = NEW.occurred_at AND o.amount = NEW.amount AND o.currency = NEW.currency
  ) THEN
    RAISE EXCEPTION 'INCOMPLETE_SETTLEMENT';
  END IF;
  IF EXISTS (
    SELECT 1 FROM lab.renewal_dispatches d
    JOIN lab.renewal_agreements a ON a.anchor_order_id = d.anchor_order_id
    WHERE d.order_id = NEW.order_id AND (
      NOT lab.renewal_grant_proven(d.order_id)
      OR a.attempt_at_ms = d.due_at_ms
    )
  ) THEN RAISE EXCEPTION 'INCOMPLETE_RENEWAL_SETTLEMENT'; END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER complete_settlement AFTER INSERT ON lab.allocations
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION lab.assert_settlement_complete();

CREATE TRIGGER immutable_allocation BEFORE UPDATE OR DELETE ON lab.allocations
FOR EACH ROW EXECUTE FUNCTION lab.reject_snapshot_change();

CREATE TRIGGER immutable_grant BEFORE UPDATE OR DELETE ON lab.grants
FOR EACH ROW EXECUTE FUNCTION lab.reject_snapshot_change();

-- Both types of completion require the exact calendar period and one evidence path.
CREATE FUNCTION lab.assert_completed_grant() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM lab.orders o
    LEFT JOIN lab.grants prior ON prior.order_id = o.previous_paid_id
    CROSS JOIN LATERAL lab.grant_period(
      prior.ends_at, prior.chain_anchor, prior.chain_months, o.term, o.completed_at, NEW.processed_at
    ) p
    WHERE o.order_id = NEW.order_id AND o.replaced_by IS NULL AND o.completed_at IS NOT NULL
      AND (o.previous_paid_id IS NULL OR prior.order_id IS NOT NULL)
      AND (NEW.starts_at, NEW.ends_at, NEW.chain_anchor, NEW.chain_months) =
          (p.starts_at, p.ends_at, p.chain_anchor, p.chain_months)
      AND (
        (o.amount > 0 AND o.completed_at = o.paid_at AND EXISTS (
          SELECT 1 FROM lab.allocations x WHERE x.order_id = o.order_id
            AND x.amount = o.amount AND x.currency = o.currency AND x.occurred_at = o.paid_at
        )) OR (
          o.amount = 0 AND o.anchor_order_id IS NULL AND o.paid_at IS NULL
          AND extract(epoch FROM o.completed_at) * 1000 = o.accepted_at_ms
          AND NEW.processed_at = o.completed_at AND lab.has_exemption(o.order_id)
          AND NOT EXISTS (SELECT 1 FROM lab.attempts t WHERE t.order_id = o.order_id)
          AND NOT EXISTS (SELECT 1 FROM lab.allocations x WHERE x.order_id = o.order_id)
        )
      )
  ) THEN RAISE EXCEPTION 'INCOMPLETE_GRANT'; END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER complete_grant AFTER INSERT ON lab.grants
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION lab.assert_completed_grant();

-- A gap or a dispatched renewal must retain its original history.
CREATE FUNCTION lab.release_adjacent_reservation(p_order text) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  cycle record;
BEGIN
  SELECT ag.anchor_order_id, ag.attempt_at_ms AS due_at_ms INTO cycle
  FROM lab.orders o
  JOIN lab.grants g ON g.order_id = o.order_id
  JOIN lab.grants prior ON prior.order_id = o.previous_paid_id
  JOIN lab.renewal_agreements ag ON ag.student = o.student AND ag.plan = o.plan
  WHERE o.order_id = p_order AND o.completed_at IS NOT NULL AND o.anchor_order_id IS NULL
    AND g.starts_at = prior.ends_at AND g.processed_at = g.starts_at
    AND NOT ag.enabled AND ag.superseded_by IS NULL
    AND ag.attempt_at_ms = extract(epoch FROM g.starts_at) * 1000
    AND lab.renewal_cycle_state(ag.anchor_order_id, ag.attempt_at_ms) = 'stopped';
  IF FOUND THEN
    INSERT INTO lab.renewal_releases(anchor_order_id, due_at_ms, order_id, released_at_ms)
    VALUES (cycle.anchor_order_id, cycle.due_at_ms, p_order, cycle.due_at_ms);
    IF NOT FOUND THEN RAISE EXCEPTION 'INVALID_RENEWAL_RELEASE'; END IF;
  END IF;
END;
$$;

-- Called by the acceptance transaction after it locks the slot and redeems the coupon.
CREATE FUNCTION lab.complete_waived_order(p_order text) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog SET timezone = 'UTC' AS $$
DECLARE
  o lab.orders%ROWTYPE;
  prior lab.grants%ROWTYPE;
  activated timestamptz;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'LAB_REQUIRES_READ_COMMITTED';
  END IF;
  SELECT * INTO o FROM lab.orders WHERE order_id = p_order;
  IF NOT FOUND THEN RAISE EXCEPTION 'INVALID_EXEMPTION'; END IF;
  -- Do not wait for an earlier lock while holding the coupon lock.
  IF NOT pg_try_advisory_xact_lock(hashtext(o.student), hashtext(o.plan)) THEN
    RAISE EXCEPTION 'RENEWAL_SLOT_BUSY';
  END IF;
  SELECT * INTO o FROM lab.orders WHERE order_id = p_order FOR UPDATE NOWAIT;
  IF NOT FOUND OR o.buyer <> o.student OR o.amount <> 0 OR o.original_minor <= 0
     OR o.term <> 'month' OR o.anchor_order_id IS NOT NULL OR o.consent_seq IS NOT NULL
     OR o.replaced_by IS NOT NULL OR o.paid_at IS NOT NULL
     OR lab.has_exemption(p_order) IS NOT TRUE
     OR EXISTS (SELECT 1 FROM lab.attempts t WHERE t.order_id = p_order)
     OR EXISTS (SELECT 1 FROM lab.allocations x WHERE x.order_id = p_order)
     OR NOT EXISTS (
       SELECT 1 FROM lab.quotes q WHERE q.quote_id = o.quote_id
         AND to_jsonb(q) = to_jsonb(o) - ARRAY['order_id','accepted_at_ms','retry_until_ms',
           'replaced_by','previous_paid_id','paid_at','completed_at','anchor_order_id','consent_seq']
     ) THEN RAISE EXCEPTION 'INVALID_EXEMPTION'; END IF;
  activated := timestamptz 'epoch' + o.accepted_at_ms * interval '1 millisecond';
  IF o.completed_at IS NOT NULL THEN
    IF o.completed_at = activated AND EXISTS (
      SELECT 1 FROM lab.grants g WHERE g.order_id = p_order AND g.processed_at = activated
    ) THEN RETURN; END IF;
    RAISE EXCEPTION 'INVALID_EXEMPTION';
  END IF;

  SELECT * INTO prior FROM lab.last_grant(o.student, o.plan);
  IF prior.order_id IS DISTINCT FROM o.previous_paid_id OR NOT EXISTS (
    SELECT 1 FROM lab.order_action(o.student, p_order, activated) a
    WHERE a.current_id = p_order AND a.action = 'pay' AND NOT a.under_review
  ) THEN RAISE EXCEPTION 'EXEMPTION_NOT_CURRENT'; END IF;

  INSERT INTO lab.grants(order_id, starts_at, ends_at, processed_at, chain_anchor, chain_months)
  SELECT p_order, p.starts_at, p.ends_at, activated, p.chain_anchor, p.chain_months
  FROM lab.grant_period(prior.ends_at, prior.chain_anchor, prior.chain_months,
                        o.term, activated, activated) p;
  IF NOT FOUND THEN RAISE EXCEPTION 'MISSING_EXEMPT_GRANT'; END IF;
  UPDATE lab.orders SET completed_at = activated
  WHERE order_id = p_order AND completed_at IS NULL AND paid_at IS NULL AND replaced_by IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'EXEMPTION_NOT_RECORDED'; END IF;
  PERFORM lab.release_adjacent_reservation(p_order);
END;
$$;

-- The simulator records its receipt separately from the event outcome. An
-- unverified raw pending row is insufficient to close a payment. No live credential.
CREATE TABLE lab.verified_closure_receipts (
  event_id text PRIMARY KEY REFERENCES lab.events(event_id),
  attempt_id text NOT NULL REFERENCES lab.attempts(attempt_id),
  provider text NOT NULL,
  merchant text NOT NULL,
  environment text NOT NULL,
  body jsonb NOT NULL CHECK (body->>'status' IS NOT DISTINCT FROM 'closed_unpaid'),
  received_at timestamptz NOT NULL CHECK (isfinite(received_at))
);

CREATE TRIGGER immutable_closure_receipt BEFORE UPDATE OR DELETE ON lab.verified_closure_receipts
FOR EACH ROW EXECUTE FUNCTION lab.reject_snapshot_change();

CREATE FUNCTION lab.has_closure_receipt(e lab.events, a lab.attempts)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1 FROM lab.verified_closure_receipts r
    WHERE r.event_id = e.event_id AND r.attempt_id = e.attempt_id AND r.attempt_id = a.attempt_id
      AND r.body::text = e.body::text AND r.received_at = e.received_at
      AND (r.provider, r.merchant, r.environment) = (a.provider, a.merchant, a.environment)
  );
$$;

-- The verification flag and scope are supplied only by the trusted fake channel.
-- Commit before acknowledging. Apply later in an independent transaction.
CREATE FUNCTION lab.save_event(
  p_id text, p_body jsonb, p_received timestamptz, p_verified boolean,
  p_provider text, p_merchant text, p_environment text
) RETURNS text LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  incoming_attempt text := p_body->>'attemptId';
  slot_student text;
  slot_plan text;
  routed_order text;
BEGIN
  IF p_verified IS NOT TRUE OR jsonb_typeof(p_body->'attemptId') IS DISTINCT FROM 'string'
     OR incoming_attempt IS NULL OR btrim(incoming_attempt) = '' THEN
    RETURN 'ignored';
  END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'LAB_REQUIRES_READ_COMMITTED';
  END IF;

  -- Route via immutable identity only, without reading the attempt's closure state.
  SELECT o.student, o.plan, o.order_id INTO slot_student, slot_plan, routed_order
  FROM lab.orders o JOIN lab.attempts a ON a.order_id = o.order_id
  WHERE a.attempt_id = incoming_attempt AND a.provider = p_provider AND a.merchant = p_merchant
    AND a.environment = p_environment AND o.buyer = o.student;
  IF NOT FOUND THEN RETURN 'ignored'; END IF;
  -- Order receipt arrival against closure, replacement and payment start in the same slot.
  PERFORM pg_advisory_xact_lock(hashtext(slot_student), hashtext(slot_plan));
  PERFORM 1 FROM lab.orders WHERE order_id = routed_order FOR UPDATE;
  IF NOT FOUND THEN RETURN 'ignored'; END IF;

  INSERT INTO lab.events (event_id, attempt_id, body, received_at)
  VALUES (p_id, incoming_attempt, p_body, p_received)
  ON CONFLICT (event_id) DO NOTHING;
  IF FOUND THEN
    IF p_body->>'status' = 'closed_unpaid' THEN
      INSERT INTO lab.verified_closure_receipts
        (event_id, attempt_id, provider, merchant, environment, body, received_at)
      VALUES (p_id, incoming_attempt, p_provider, p_merchant, p_environment, p_body, p_received);
      IF NOT FOUND THEN RAISE EXCEPTION 'CLOSURE_RECEIPT_NOT_RECORDED'; END IF;
    END IF;
    RETURN 'saved';
  END IF;
  IF EXISTS (SELECT 1 FROM lab.events WHERE event_id = p_id
             AND attempt_id = incoming_attempt AND body::text = p_body::text) THEN
    RETURN 'duplicate';
  END IF;
  INSERT INTO lab.conflicts (event_id, attempt_id, body, received_at)
  VALUES (p_id, incoming_attempt, p_body, p_received);
  RETURN 'conflict';
END;
$$;

-- One receipt contract for settlement and the immutable renewal evidence guard.
CREATE FUNCTION lab.verified_receipt_time(e lab.events, a lab.attempts, o lab.orders)
RETURNS timestamptz LANGUAGE plpgsql STABLE SET search_path = pg_catalog SET timezone = 'UTC' AS $$
DECLARE
  stamp text;
  occurred timestamptz;
BEGIN
  -- Only six fields belong to the message. Price and currency are frozen on the order.
  stamp := e.body->>'occurredAt';
  IF stamp IS NULL OR stamp !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$'
     OR (e.body->>'status') IS NULL OR (e.body->>'status') NOT IN ('paid', 'failed', 'closed_unpaid')
     OR e.body::text IS DISTINCT FROM jsonb_build_object(
       'attemptId', a.attempt_id, 'capture', a.capture, 'amount', o.amount,
       'currency', o.currency, 'occurredAt', stamp, 'status', e.body->>'status'
     )::text THEN
    RETURN NULL;
  END IF;

  BEGIN
    occurred := stamp::timestamptz;
  EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
    RETURN NULL;
  END;
  IF occurred < a.started_at OR extract(epoch FROM occurred) * 1000 < o.accepted_at_ms
     OR occurred > e.received_at OR to_char(occurred, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') <> stamp THEN
    RETURN NULL;
  END IF;
  RETURN occurred;
END;
$$;

-- A final unpaid receipt must stand alone. Scan the locked slot for any
-- unresolved evidence, while past allocations on other orders remain valid.
CREATE FUNCTION lab.can_close_attempt(e lab.events, a lab.attempts, o lab.orders)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
BEGIN
  IF a.order_id IS DISTINCT FROM o.order_id OR e.attempt_id IS DISTINCT FROM a.attempt_id
     OR a.closed_event_id IS NOT NULL OR o.completed_at IS NOT NULL OR o.paid_at IS NOT NULL OR o.replaced_by IS NOT NULL
     OR e.body->>'status' IS DISTINCT FROM 'closed_unpaid'
     OR NOT lab.has_closure_receipt(e, a)
     OR lab.verified_receipt_time(e, a, o) IS NULL THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM lab.allocations x WHERE x.order_id = o.order_id)
     OR EXISTS (
       SELECT 1 FROM lab.orders sibling JOIN lab.attempts t ON t.order_id = sibling.order_id
       JOIN lab.conflicts c ON c.attempt_id = t.attempt_id
       WHERE sibling.student = o.student AND sibling.plan = o.plan
     ) OR EXISTS (
       SELECT 1 FROM lab.orders sibling JOIN lab.attempts t ON t.order_id = sibling.order_id
       JOIN lab.events other ON other.attempt_id = t.attempt_id
       WHERE sibling.student = o.student AND sibling.plan = o.plan AND other.event_id <> e.event_id AND (
         other.outcome IN ('pending','review')
         OR (sibling.order_id = o.order_id AND other.outcome = 'granted')
         OR (t.attempt_id = a.attempt_id AND other.outcome IN ('closed','duplicate'))
       )
     ) THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM lab.renewal_dispatches d WHERE d.order_id = o.order_id) THEN
    RETURN lab.renewal_link_matches(o.order_id) AND EXISTS (
      SELECT 1 FROM lab.renewal_dispatches d
      JOIN lab.renewal_agreements ag ON ag.anchor_order_id = d.anchor_order_id
      WHERE d.order_id = o.order_id AND d.attempt_id = a.attempt_id
        AND ag.attempt_at_ms = d.due_at_ms AND ag.superseded_by IS NULL
    );
  END IF;
  RETURN true;
END;
$$;

-- An event with another ID is a replay only if the already recorded closure
-- has the identical body, including its original provider timestamp.
CREATE FUNCTION lab.is_closure_replay(e lab.events, a lab.attempts)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1 FROM lab.events original
    WHERE original.event_id = a.closed_event_id AND original.event_id <> e.event_id
      AND original.attempt_id = a.attempt_id AND e.attempt_id = a.attempt_id
      AND original.outcome = 'closed' AND original.body->>'status' = 'closed_unpaid'
      AND lab.has_closure_receipt(original, a) AND lab.has_closure_receipt(e, a)
      AND original.body::text = e.body::text
  );
$$;

CREATE FUNCTION lab.apply_event(p_id text, p_now timestamptz)
RETURNS text LANGUAGE plpgsql SET search_path = pg_catalog SET timezone = 'UTC' AS $$
DECLARE
  e lab.events%ROWTYPE;
  o lab.orders%ROWTYPE;
  a lab.attempts%ROWTYPE;
  slot_student text;
  slot_plan text;
  target_order text;
  previous_grant lab.grants%ROWTYPE;
  first_instant timestamptz;
  last_instant timestamptz;
  anchor_instant timestamptz;
  total_months integer;
  occurred timestamptz;
  result text := 'review';
  cycle record;
  renewal boolean;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'LAB_REQUIRES_READ_COMMITTED';
  END IF;
  -- Locate only immutable routing fields before the shared purchase lock.
  SELECT ord.order_id, ord.student, ord.plan INTO target_order, slot_student, slot_plan
  FROM lab.orders ord JOIN lab.attempts att ON att.order_id = ord.order_id
  JOIN lab.events ev ON ev.attempt_id = att.attempt_id
  WHERE ev.event_id = p_id;
  IF NOT FOUND THEN RETURN 'review'; END IF;

  PERFORM pg_advisory_xact_lock(hashtext(slot_student), hashtext(slot_plan));
  PERFORM ord.order_id FROM lab.orders ord
  WHERE ord.student = slot_student AND ord.plan = slot_plan
  ORDER BY ord.order_id FOR UPDATE;

  PERFORM 1 FROM lab.renewal_agreements agreement
  WHERE agreement.student = slot_student AND agreement.plan = slot_plan
  ORDER BY agreement.anchor_order_id FOR UPDATE;

  -- Re-read mutable state after all waits, in fresh READ COMMITTED statements.
  SELECT * INTO o FROM lab.orders WHERE order_id = target_order;
  IF NOT FOUND THEN RETURN 'review'; END IF;
  SELECT * INTO e FROM lab.events WHERE event_id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'review'; END IF;
  IF e.outcome <> 'pending' THEN RETURN e.outcome; END IF;
  SELECT d.anchor_order_id, d.due_at_ms, d.attempt_id INTO cycle
  FROM lab.renewal_dispatches d WHERE d.order_id = o.order_id;
  renewal := FOUND;

  <<decide>>
  BEGIN
    SELECT * INTO a FROM lab.attempts
    WHERE order_id = o.order_id AND attempt_id = e.attempt_id;
    IF NOT FOUND OR o.buyer <> o.student OR o.amount <= 0 OR o.term NOT IN ('month', 'year')
       OR p_now IS NULL OR NOT isfinite(p_now) OR p_now < e.received_at THEN
      EXIT decide;
    END IF;

    -- A linked payment must retain the complete dispatch and acceptance.
    IF renewal AND (cycle.attempt_id IS DISTINCT FROM a.attempt_id
                    OR NOT lab.renewal_link_matches(o.order_id)) THEN EXIT decide; END IF;

    occurred := lab.verified_receipt_time(e, a, o);
    IF occurred IS NULL THEN EXIT decide; END IF;

    IF a.closed_event_id IS NOT NULL THEN
      IF lab.is_closure_replay(e, a) THEN result := 'duplicate'; END IF;
      EXIT decide;
    END IF;
    IF e.body->>'status' = 'closed_unpaid' THEN
      IF lab.can_close_attempt(e, a, o) THEN result := 'closed'; END IF;
      EXIT decide;
    END IF;
    -- A transient decline never closes the attempt or disqualifies a valid payment.
    IF e.body->>'status' = 'failed' THEN
      result := 'failed';
      EXIT decide;
    END IF;
    IF o.replaced_by IS NOT NULL THEN EXIT decide; END IF;

    -- A new event for a settled capture cannot extend its original grant.
    IF o.paid_at IS NOT NULL THEN
      IF EXISTS (SELECT 1 FROM lab.allocations prev
                 WHERE prev.order_id = o.order_id AND prev.provider = a.provider
                   AND prev.merchant = a.merchant AND prev.environment = a.environment
                   AND prev.capture = a.capture AND prev.occurred_at = occurred
                   AND prev.amount = o.amount AND prev.currency = o.currency) THEN
        result := 'duplicate';
      END IF;
      EXIT decide;
    END IF;

    -- A pending or disputed closure on this same attempt also blocks payment
    -- when the success is applied first. A different attempt already in flight
    -- retains its own payment and its own right to a single grant.
    IF EXISTS (
      SELECT 1 FROM lab.events other
      WHERE other.attempt_id = a.attempt_id AND other.event_id <> e.event_id
        AND other.body->>'status' = 'closed_unpaid'
    ) OR EXISTS (
      SELECT 1 FROM lab.conflicts c
      WHERE c.attempt_id = a.attempt_id AND c.body->>'status' = 'closed_unpaid'
    ) THEN EXIT decide; END IF;

    -- A purchase appends after the last completed period for this student and plan.
    -- A broken predecessor link needs review instead of an inferred extension.
    SELECT g.* INTO previous_grant FROM lab.last_grant(slot_student, slot_plan) g;
    IF previous_grant.order_id IS DISTINCT FROM o.previous_paid_id THEN EXIT decide; END IF;

    -- Check only the first allocation, after the identical-capture replay path.
    -- No truncation, backdating or reuse of the current catalog after a charge.
    IF renewal THEN
      IF lab.renewal_cycle_state(cycle.anchor_order_id, cycle.due_at_ms) <> 'pending'
         OR cycle.due_at_ms % 1000 <> 0
         OR extract(epoch FROM occurred) * 1000 <> cycle.due_at_ms
         OR occurred IS DISTINCT FROM previous_grant.ends_at
         OR occurred IS DISTINCT FROM e.received_at OR occurred IS DISTINCT FROM p_now THEN
        EXIT decide;
      END IF;
    END IF;

    SELECT p.starts_at, p.ends_at, p.chain_anchor, p.chain_months
      INTO first_instant, last_instant, anchor_instant, total_months
    FROM lab.grant_period(
      previous_grant.ends_at, previous_grant.chain_anchor, previous_grant.chain_months,
      o.term, occurred, p_now
    ) p;
    IF NOT FOUND THEN EXIT decide; END IF;

    -- Old evidence can block new purchases but cannot withhold a valid
    -- payment on this active attempt. All settlement effects are atomic.
    INSERT INTO lab.allocations
      (order_id, event_id, provider, merchant, environment, capture, amount, currency, occurred_at)
    VALUES (o.order_id, e.event_id, a.provider, a.merchant, a.environment,
            a.capture, o.amount, o.currency, occurred)
    ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN EXIT decide; END IF;

    INSERT INTO lab.grants
      (order_id, starts_at, ends_at, processed_at, chain_anchor, chain_months)
    VALUES (o.order_id, first_instant, last_instant, p_now, anchor_instant, total_months);

    UPDATE lab.orders SET paid_at = occurred, completed_at = occurred
    WHERE order_id = o.order_id AND paid_at IS NULL AND completed_at IS NULL AND replaced_by IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'PAID_MARKER_NOT_RECORDED'; END IF;
    result := 'granted';
  END decide;

  -- The outcome and its corresponding closure or grant commit atomically.
  UPDATE lab.events SET outcome = result WHERE event_id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'EVENT_OUTCOME_NOT_RECORDED'; END IF;
  IF result = 'closed' THEN
    UPDATE lab.attempts SET closed_event_id = p_id
    WHERE attempt_id = e.attempt_id AND order_id = o.order_id AND closed_event_id IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'LAB_CLOSURE_NOT_RECORDED'; END IF;
  END IF;
  IF result IN ('granted','closed') AND renewal THEN
    -- The marker is the only mutable field. A stop after dispatch is retained.
    UPDATE lab.renewal_agreements SET attempt_at_ms = NULL
    WHERE anchor_order_id = cycle.anchor_order_id AND attempt_at_ms = cycle.due_at_ms
      AND student = slot_student AND plan = slot_plan AND superseded_by IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'INCOMPLETE_RENEWAL_SETTLEMENT'; END IF;
  ELSIF result = 'granted' THEN
    PERFORM lab.release_adjacent_reservation(o.order_id);
  END IF;
  RETURN result;
END;
$$;
