-- Isolated scheduler only. A committed dispatch identifies exactly one checkout.
-- No caller chooses a purchase kind, charge identifier or consent revision.
CREATE TABLE lab.renewal_dispatches (
  student text NOT NULL,
  plan text NOT NULL,
  due_at_ms bigint NOT NULL,
  request_id text NOT NULL UNIQUE CHECK (btrim(request_id) <> ''),
  order_id text NOT NULL UNIQUE,
  attempt_id text NOT NULL UNIQUE,
  quote_id text NOT NULL UNIQUE,
  previous_paid_id text NOT NULL,
  amount integer NOT NULL CHECK (amount > 0),
  currency text NOT NULL,
  FOREIGN KEY (order_id, student, plan) REFERENCES lab.orders(order_id, student, plan)
    DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (attempt_id) REFERENCES lab.attempts(attempt_id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (quote_id) REFERENCES lab.quotes(quote_id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (previous_paid_id, student, plan) REFERENCES lab.orders(order_id, student, plan),
  claimed_at_ms bigint NOT NULL CHECK (claimed_at_ms = due_at_ms),
  anchor_order_id text NOT NULL,
  consent_seq integer NOT NULL,
  FOREIGN KEY (anchor_order_id, consent_seq)
    REFERENCES lab.renewal_consents(anchor_order_id, consent_seq),
  FOREIGN KEY (anchor_order_id, due_at_ms)
    REFERENCES lab.renewal_reservations(anchor_order_id, due_at_ms),
  PRIMARY KEY (student, plan, due_at_ms),
  UNIQUE (order_id, anchor_order_id, consent_seq, amount, currency),
  UNIQUE (attempt_id, order_id, anchor_order_id, consent_seq, amount, currency),
  FOREIGN KEY (student, plan, due_at_ms)
    REFERENCES lab.renewal_reservations(student, plan, due_at_ms)
);

-- The manual path carries no renewal acceptance. A linked checkout must agree
-- with the entire dispatch, even when an older acceptance has the same price.
ALTER TABLE lab.orders
  ADD COLUMN anchor_order_id text,
  ADD COLUMN consent_seq integer,
  ADD FOREIGN KEY (anchor_order_id, consent_seq)
    REFERENCES lab.renewal_consents(anchor_order_id, consent_seq) MATCH FULL
    DEFERRABLE INITIALLY DEFERRED,
  ADD FOREIGN KEY (order_id, anchor_order_id, consent_seq, amount, currency)
    REFERENCES lab.renewal_dispatches(order_id, anchor_order_id, consent_seq, amount, currency)
    DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE lab.attempts
  ADD COLUMN anchor_order_id text,
  ADD COLUMN consent_seq integer,
  ADD COLUMN amount integer,
  ADD COLUMN currency text,
  ADD CHECK (num_nonnulls(anchor_order_id, consent_seq, amount, currency) IN (0,4)),
  ADD FOREIGN KEY (anchor_order_id, consent_seq)
    REFERENCES lab.renewal_consents(anchor_order_id, consent_seq) MATCH FULL
    DEFERRABLE INITIALLY DEFERRED,
  ADD FOREIGN KEY (attempt_id, order_id, anchor_order_id, consent_seq, amount, currency)
    REFERENCES lab.renewal_dispatches(attempt_id, order_id, anchor_order_id, consent_seq, amount, currency)
    DEFERRABLE INITIALLY DEFERRED;

-- Compare immutable facts across the full lifetime of a checkout. Payment,
-- closure and replacement change eligibility, never the original identity.
-- This same predicate is used for the order, attempt and committed evidence.
CREATE FUNCTION lab.renewal_order_matches(o lab.orders)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1 FROM lab.renewal_dispatches d
    JOIN lab.renewal_consents c USING (anchor_order_id, consent_seq)
    JOIN lab.renewal_offers f ON f.quote_id = c.consent_quote_id
    JOIN lab.quotes q ON q.quote_id = d.quote_id
    JOIN lab.orders p ON p.order_id = d.previous_paid_id
    JOIN lab.grants g ON g.order_id = p.order_id
    WHERE d.order_id = o.order_id AND d.student = o.student AND d.plan = o.plan
      AND o.previous_paid_id = p.order_id AND p.completed_at IS NOT NULL AND p.replaced_by IS NULL
      AND extract(epoch FROM g.ends_at) * 1000 = d.due_at_ms
      AND o.buyer = d.student AND o.term = 'month'
      AND o.anchor_order_id = d.anchor_order_id AND o.consent_seq = d.consent_seq
      AND o.amount = d.amount AND o.currency = d.currency AND o.original_minor = o.amount
      AND o.quote_id = d.quote_id AND o.quote_id <> c.consent_quote_id
      AND o.accepted_at_ms = d.due_at_ms AND o.issued_at_ms = d.due_at_ms
      AND o.expires_at_ms = d.due_at_ms + 1 AND o.retry_until_ms = o.expires_at_ms
      AND c.consented_at_ms >= f.issued_at_ms AND c.consented_at_ms < f.expires_at_ms
      AND c.consented_at_ms < d.due_at_ms AND f.terms_version = 'renewal-v1'
      AND to_jsonb(q) = to_jsonb(o) - ARRAY['order_id','accepted_at_ms','retry_until_ms',
                                            'replaced_by','previous_paid_id','paid_at','completed_at',
                                            'anchor_order_id','consent_seq']
      AND to_jsonb(q) - ARRAY['quote_id','issued_at_ms','expires_at_ms']
        = to_jsonb(f) - ARRAY['quote_id','issued_at_ms','expires_at_ms','terms_version','amount_unit']
  );
$$;

CREATE FUNCTION lab.renewal_link_matches(p_order text)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1 FROM lab.renewal_dispatches d
    JOIN lab.orders o ON o.order_id = d.order_id
    JOIN lab.attempts t ON t.order_id = d.order_id AND t.attempt_id = d.attempt_id
    WHERE d.order_id = p_order AND lab.renewal_order_matches(o)
      AND t.started_by = d.student AND t.authorized
      AND (t.anchor_order_id, t.consent_seq, t.amount, t.currency)
          = (d.anchor_order_id, d.consent_seq, d.amount, d.currency)
      AND extract(epoch FROM t.started_at) * 1000 = d.due_at_ms
      AND (t.provider, t.merchant, t.environment) = ('fake','merchant1','isolated')
      AND NOT EXISTS (
        SELECT 1 FROM lab.attempts other
        WHERE other.order_id = d.order_id AND other.attempt_id <> d.attempt_id
      )
  );
$$;

-- Only a verified manual purchase at the previous coverage boundary can retire
-- a stopped, unsent reservation. Preserve its key, evidence and decision time.
CREATE TABLE lab.renewal_releases (
  anchor_order_id text NOT NULL,
  due_at_ms bigint NOT NULL,
  order_id text NOT NULL UNIQUE REFERENCES lab.grants(order_id),
  released_at_ms bigint NOT NULL,
  PRIMARY KEY (anchor_order_id, due_at_ms),
  FOREIGN KEY (anchor_order_id, due_at_ms)
    REFERENCES lab.renewal_reservations(anchor_order_id, due_at_ms)
);

CREATE FUNCTION lab.guard_renewal_release() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  slot_student text;
  slot_plan text;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'LAB_REQUIRES_READ_COMMITTED';
  END IF;
  SELECT r.student, r.plan INTO slot_student, slot_plan FROM lab.renewal_reservations r
  WHERE r.anchor_order_id = NEW.anchor_order_id AND r.due_at_ms = NEW.due_at_ms;
  IF NOT FOUND THEN RAISE EXCEPTION 'INVALID_RENEWAL_RELEASE'; END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext(slot_student), hashtext(slot_plan)) THEN
    RAISE EXCEPTION 'RENEWAL_SLOT_BUSY';
  END IF;
  PERFORM 1 FROM lab.orders o
  WHERE o.student = slot_student AND o.plan = slot_plan ORDER BY o.order_id FOR UPDATE;
  PERFORM 1 FROM lab.renewal_agreements a
  WHERE a.student = slot_student AND a.plan = slot_plan ORDER BY a.anchor_order_id FOR UPDATE;
  IF NOT EXISTS (
    SELECT 1 FROM lab.renewal_agreements a
    JOIN lab.orders o ON o.student = a.student AND o.plan = a.plan AND o.order_id = NEW.order_id
    JOIN lab.grants g ON g.order_id = o.order_id
    JOIN lab.grants previous ON previous.order_id = o.previous_paid_id
    WHERE a.anchor_order_id = NEW.anchor_order_id AND a.attempt_at_ms = NEW.due_at_ms
      AND NOT a.enabled AND a.superseded_by IS NULL
      AND o.anchor_order_id IS NULL AND o.replaced_by IS NULL
      AND (
        (o.amount = 0 AND o.paid_at IS NULL AND o.completed_at = g.processed_at
         AND lab.has_exemption(o.order_id)
         AND NOT EXISTS (SELECT 1 FROM lab.attempts t WHERE t.order_id = o.order_id)
         AND NOT EXISTS (SELECT 1 FROM lab.allocations x WHERE x.order_id = o.order_id))
        OR (o.amount > 0 AND o.completed_at = o.paid_at AND EXISTS (
          SELECT 1 FROM lab.allocations x
          JOIN lab.events e ON e.event_id = x.event_id AND e.outcome = 'granted'
          JOIN lab.attempts t ON t.order_id = o.order_id AND t.attempt_id = e.attempt_id
          WHERE x.order_id = o.order_id AND x.occurred_at = o.paid_at
            AND t.anchor_order_id IS NULL AND t.closed_event_id IS NULL
            AND e.body->>'status' = 'paid' AND lab.verified_receipt_time(e, t, o) = o.paid_at
            AND x.amount = o.amount AND x.currency = o.currency
            AND (x.provider, x.merchant, x.environment, x.capture) =
                (t.provider, t.merchant, t.environment, t.capture)
        ))
      )
      AND previous.ends_at = g.starts_at AND g.processed_at = g.starts_at
      AND extract(epoch FROM g.starts_at) * 1000 = NEW.due_at_ms
      AND extract(epoch FROM g.processed_at) * 1000 = NEW.released_at_ms
  ) OR EXISTS (
    SELECT 1 FROM lab.renewal_dispatches d
    WHERE d.anchor_order_id = NEW.anchor_order_id AND d.due_at_ms = NEW.due_at_ms
  ) OR EXISTS (
    SELECT 1 FROM lab.orders o WHERE o.anchor_order_id = NEW.anchor_order_id
      AND o.accepted_at_ms = NEW.due_at_ms
  ) OR EXISTS (
    SELECT 1 FROM lab.attempts t WHERE t.anchor_order_id = NEW.anchor_order_id
      AND extract(epoch FROM t.started_at) * 1000 = NEW.due_at_ms
  ) THEN RAISE EXCEPTION 'INVALID_RENEWAL_RELEASE'; END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION lab.retire_released_reservation() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  UPDATE lab.renewal_agreements SET attempt_at_ms = NULL
  WHERE anchor_order_id = NEW.anchor_order_id AND attempt_at_ms = NEW.due_at_ms
    AND NOT enabled AND superseded_by IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'INVALID_RENEWAL_RELEASE'; END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER guard_release BEFORE INSERT ON lab.renewal_releases
FOR EACH ROW EXECUTE FUNCTION lab.guard_renewal_release();
CREATE TRIGGER retire_reservation AFTER INSERT ON lab.renewal_releases
FOR EACH ROW EXECUTE FUNCTION lab.retire_released_reservation();
CREATE TRIGGER immutable_release BEFORE UPDATE OR DELETE ON lab.renewal_releases
FOR EACH ROW EXECUTE FUNCTION lab.reject_snapshot_change();

-- Proof of an existing grant is distinct from clearance for another action.
-- A later message may still be pending without invalidating this paid period.
CREATE FUNCTION lab.renewal_grant_proven(p_order text)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1 FROM lab.renewal_dispatches d
    JOIN lab.orders o ON o.order_id = d.order_id
    JOIN lab.attempts t ON t.attempt_id = d.attempt_id AND t.order_id = o.order_id
    JOIN lab.allocations x ON x.order_id = o.order_id AND x.occurred_at = o.paid_at
    JOIN lab.events e ON e.event_id = x.event_id AND e.attempt_id = t.attempt_id
    JOIN lab.grants g ON g.order_id = o.order_id
    JOIN lab.grants prev ON prev.order_id = d.previous_paid_id
    CROSS JOIN LATERAL lab.grant_period(prev.ends_at, prev.chain_anchor, prev.chain_months,
                                        o.term, o.paid_at, g.processed_at) expected
    WHERE d.order_id = p_order AND lab.renewal_link_matches(d.order_id)
      AND t.closed_event_id IS NULL AND o.replaced_by IS NULL
      AND o.completed_at = o.paid_at AND o.paid_at = prev.ends_at AND o.paid_at = t.started_at
      AND e.outcome = 'granted' AND e.received_at = o.paid_at AND g.processed_at = o.paid_at
      AND x.amount = d.amount AND x.currency = d.currency
      AND (x.provider, x.merchant, x.environment, x.capture) =
          (t.provider, t.merchant, t.environment, t.capture)
      AND e.body->>'status' = 'paid' AND lab.verified_receipt_time(e, t, o) = o.paid_at
      AND d.due_at_ms % 1000 = 0
      AND (g.starts_at, g.ends_at, g.chain_anchor, g.chain_months) =
          (expected.starts_at, expected.ends_at, expected.chain_anchor, expected.chain_months)
  );
$$;

-- The closure remains a fact after replacement. New evidence is considered
-- separately before the cycle can be treated as clear.
CREATE FUNCTION lab.renewal_closure_proven(p_order text)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1 FROM lab.renewal_dispatches d
    JOIN lab.orders o ON o.order_id = d.order_id
    JOIN lab.attempts t ON t.order_id = d.order_id AND t.attempt_id = d.attempt_id
    JOIN lab.events e ON e.event_id = t.closed_event_id AND e.attempt_id = t.attempt_id
    WHERE d.order_id = p_order AND lab.renewal_link_matches(d.order_id)
      AND o.paid_at IS NULL AND o.completed_at IS NULL AND e.outcome = 'closed' AND e.body->>'status' = 'closed_unpaid'
      AND lab.has_closure_receipt(e, t) AND lab.verified_receipt_time(e, t, o) IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM lab.allocations x WHERE x.order_id = d.order_id)
      AND NOT EXISTS (SELECT 1 FROM lab.grants g WHERE g.order_id = d.order_id)
  );
$$;

-- One read-only decision for the current pointer and every historical cycle.
-- Every completed cycle needs a proven grant or a verified unpaid closure.
CREATE FUNCTION lab.renewal_cycle_state(p_anchor text, p_due_ms bigint)
RETURNS text LANGUAGE plpgsql STABLE SET search_path = pg_catalog SET timezone = 'UTC' AS $$
DECLARE
  a lab.renewal_agreements%ROWTYPE;
  d lab.renewal_dispatches%ROWTYPE;
BEGIN
  SELECT * INTO a FROM lab.renewal_agreements WHERE anchor_order_id = p_anchor;
  IF NOT FOUND THEN RETURN 'missing'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM lab.renewal_reservations r
    WHERE r.anchor_order_id = p_anchor AND r.due_at_ms = p_due_ms
      AND r.student = a.student AND r.plan = a.plan
  ) THEN
    IF a.attempt_at_ms = p_due_ms THEN RETURN 'review'; END IF;
    RETURN 'missing';
  END IF;
  SELECT * INTO d FROM lab.renewal_dispatches
  WHERE anchor_order_id = p_anchor AND due_at_ms = p_due_ms;
  IF NOT FOUND THEN
    IF a.attempt_at_ms = p_due_ms THEN
      IF NOT a.enabled THEN RETURN 'stopped'; END IF;
      IF a.superseded_by IS NULL THEN RETURN 'reserved'; END IF;
    ELSIF EXISTS (
      SELECT 1 FROM lab.renewal_releases r
      WHERE r.anchor_order_id = p_anchor AND r.due_at_ms = p_due_ms
    ) THEN
      RETURN 'stopped';
    END IF;
    RETURN 'review';
  END IF;

  IF NOT lab.renewal_link_matches(d.order_id)
     OR EXISTS (SELECT 1 FROM lab.renewal_releases r
                WHERE r.anchor_order_id = p_anchor AND r.due_at_ms = p_due_ms)
     OR EXISTS (SELECT 1 FROM lab.conflicts c WHERE c.attempt_id = d.attempt_id)
     OR EXISTS (SELECT 1 FROM lab.events e WHERE e.attempt_id = d.attempt_id
                AND e.outcome = 'review') THEN
    RETURN 'review';
  END IF;
  IF lab.renewal_grant_proven(d.order_id) OR lab.renewal_closure_proven(d.order_id) THEN
    IF EXISTS (
      SELECT 1 FROM lab.events e WHERE e.attempt_id = d.attempt_id AND e.outcome = 'pending'
    ) THEN RETURN 'pending'; END IF;
    IF EXISTS (
      SELECT 1 FROM lab.attempts t WHERE t.attempt_id = d.attempt_id AND t.closed_event_id IS NOT NULL
    ) THEN RETURN 'closed'; END IF;
    RETURN 'granted';
  END IF;

  IF a.attempt_at_ms = p_due_ms AND a.superseded_by IS NULL
     AND EXISTS (
       SELECT 1 FROM lab.orders o JOIN lab.attempts t ON t.order_id = o.order_id
       WHERE o.order_id = d.order_id AND t.attempt_id = d.attempt_id
         AND o.paid_at IS NULL AND o.completed_at IS NULL AND o.replaced_by IS NULL AND t.closed_event_id IS NULL
     )
     AND NOT EXISTS (SELECT 1 FROM lab.allocations x WHERE x.order_id = d.order_id)
     THEN RETURN 'pending'; END IF;
  RETURN 'review';
END;
$$;

-- Every agreement in the same student/plan slot matters. Dispatch alone
-- excludes its own reservation after verifying the current marker and due time.
CREATE FUNCTION lab.renewal_history_clear(
  p_student text, p_plan text, p_skip_due bigint DEFAULT NULL
) RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM lab.renewal_reservations r
    WHERE r.student = p_student AND r.plan = p_plan AND r.due_at_ms IS DISTINCT FROM p_skip_due
      AND lab.renewal_cycle_state(r.anchor_order_id, r.due_at_ms)
          NOT IN ('granted','stopped','closed')
  );
$$;

-- Settlement can only finalize the outcome of a pending renewal message.
-- The source body, receipt time, final outcome and conflicting evidence survive.
CREATE FUNCTION lab.keep_renewal_evidence() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.outcome IS DISTINCT FROM 'pending'
       AND EXISTS (SELECT 1 FROM lab.renewal_dispatches WHERE attempt_id = NEW.attempt_id) THEN
      RAISE EXCEPTION 'IMMUTABLE_RENEWAL_EVIDENCE';
    END IF;
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM lab.renewal_dispatches WHERE attempt_id = OLD.attempt_id) THEN
    IF TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'events' THEN
      IF OLD.outcome = 'pending' AND NEW.outcome IN ('granted','duplicate','review','failed','closed')
         AND (to_jsonb(OLD) - 'outcome') = (to_jsonb(NEW) - 'outcome')
         AND (NEW.outcome = 'review' OR EXISTS (
           SELECT 1 FROM lab.renewal_dispatches d
           JOIN lab.orders o ON o.order_id = d.order_id
           JOIN lab.attempts t ON t.order_id = d.order_id AND t.attempt_id = d.attempt_id
           LEFT JOIN lab.allocations x ON x.order_id = d.order_id
           LEFT JOIN lab.events original ON original.event_id = x.event_id
           WHERE d.attempt_id = NEW.attempt_id AND lab.renewal_link_matches(d.order_id)
             AND lab.verified_receipt_time(NEW::lab.events, t, o) IS NOT NULL
             AND CASE NEW.outcome
               WHEN 'failed' THEN t.closed_event_id IS NULL AND NEW.body->>'status' = 'failed'
               WHEN 'closed' THEN lab.can_close_attempt(NEW::lab.events, t, o)
               WHEN 'duplicate' THEN
                 (lab.renewal_grant_proven(d.order_id) AND x.event_id <> NEW.event_id
                  AND original.body::text = NEW.body::text)
                 OR (lab.renewal_closure_proven(d.order_id)
                     AND lab.is_closure_replay(NEW::lab.events, t))
               WHEN 'granted' THEN
                 NEW.body->>'status' = 'paid' AND x.event_id = NEW.event_id
                 AND x.occurred_at = o.paid_at AND x.amount = d.amount AND x.currency = d.currency
                 AND x.capture = t.capture
               ELSE false
             END
         )) THEN RETURN NEW; END IF;
    END IF;
    RAISE EXCEPTION 'IMMUTABLE_RENEWAL_EVIDENCE';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF EXISTS (SELECT 1 FROM lab.renewal_dispatches WHERE attempt_id = NEW.attempt_id) THEN
    RAISE EXCEPTION 'IMMUTABLE_RENEWAL_EVIDENCE';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER preserve_renewal_event BEFORE INSERT OR UPDATE OR DELETE ON lab.events
FOR EACH ROW EXECUTE FUNCTION lab.keep_renewal_evidence();
CREATE TRIGGER preserve_renewal_conflict BEFORE UPDATE OR DELETE ON lab.conflicts
FOR EACH ROW EXECUTE FUNCTION lab.keep_renewal_evidence();

-- Reject a standalone "closed" label without a fixed receipt and retired marker.
-- Later evidence can suspend a new purchase but cannot erase the recorded closure.
CREATE FUNCTION lab.assert_renewal_closure() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM lab.renewal_dispatches d
    JOIN lab.attempts t ON t.attempt_id = d.attempt_id
    JOIN lab.renewal_agreements a ON a.anchor_order_id = d.anchor_order_id
    WHERE d.attempt_id = NEW.attempt_id AND (
      t.closed_event_id IS DISTINCT FROM NEW.event_id OR a.attempt_at_ms = d.due_at_ms
      OR NOT lab.renewal_closure_proven(d.order_id)
    )
  ) THEN RAISE EXCEPTION 'INCOMPLETE_RENEWAL_CLOSURE'; END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER complete_renewal_closure AFTER UPDATE ON lab.events
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.outcome = 'closed')
EXECUTE FUNCTION lab.assert_renewal_closure();

-- Both the scheduler and the insert guard use the same lock order as stop and checkout.
CREATE FUNCTION lab.lock_dispatch(p_actor text, p_anchor text)
RETURNS SETOF lab.renewal_agreements
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog AS $$
DECLARE
  slot_plan text;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'LAB_REQUIRES_READ_COMMITTED';
  END IF;
  SELECT a.plan INTO slot_plan FROM lab.renewal_agreements a
  JOIN lab.orders o ON o.order_id = a.anchor_order_id
  WHERE a.anchor_order_id = p_anchor AND a.student = p_actor AND o.buyer = p_actor;
  IF NOT FOUND THEN RETURN; END IF;

  PERFORM pg_advisory_xact_lock(hashtext(p_actor), hashtext(slot_plan));
  PERFORM 1 FROM lab.orders
  WHERE student = p_actor AND plan = slot_plan ORDER BY order_id FOR UPDATE;
  PERFORM 1 FROM lab.renewal_agreements
  WHERE student = p_actor AND plan = slot_plan ORDER BY anchor_order_id FOR UPDATE;

  RETURN QUERY SELECT a.* FROM lab.renewal_agreements a
  JOIN lab.orders o ON o.order_id = a.anchor_order_id
  WHERE a.anchor_order_id = p_anchor AND a.student = p_actor AND a.plan = slot_plan
    AND a.superseded_by IS NULL
    AND o.buyer = p_actor AND o.paid_at IS NOT NULL AND o.replaced_by IS NULL;
END;
$$;

CREATE FUNCTION lab.guard_dispatch() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  anchor_id text;
  agreement lab.renewal_agreements%ROWTYPE;
BEGIN
  SELECT r.anchor_order_id INTO anchor_id FROM lab.renewal_reservations r
  WHERE r.student = NEW.student AND r.plan = NEW.plan AND r.due_at_ms = NEW.due_at_ms;
  SELECT a.* INTO agreement FROM lab.lock_dispatch(NEW.student, anchor_id) a
  WHERE a.plan = NEW.plan AND a.attempt_at_ms = NEW.due_at_ms AND a.enabled;
  IF NOT FOUND THEN RAISE EXCEPTION 'RENEWAL_NOT_SENDABLE'; END IF;
  IF NEW.anchor_order_id IS NOT NULL OR NEW.consent_seq IS NOT NULL THEN
    RAISE EXCEPTION 'INVALID_RENEWAL_CONSENT';
  END IF;

  IF num_nonnulls(NEW.request_id, NEW.order_id, NEW.attempt_id, NEW.quote_id,
                  NEW.previous_paid_id, NEW.amount, NEW.currency) <> 0 THEN
    RAISE EXCEPTION 'INVALID_RENEWAL_LINK';
  END IF;
  IF lab.renewal_cycle_state(anchor_id, NEW.due_at_ms) IS DISTINCT FROM 'reserved'
     OR NOT lab.renewal_history_clear(NEW.student, NEW.plan, NEW.due_at_ms)
     OR NEW.claimed_at_ms IS DISTINCT FROM NEW.due_at_ms OR NEW.due_at_ms >= 8640000000000000 THEN
    RETURN NULL;
  END IF;

  -- Recheck the entire commitment, including the precise coverage boundary and
  -- the live catalog revision, even for a direct insert with a real reservation.
  IF lab.valid_renewal_consent(agreement, NEW.due_at_ms) IS NOT TRUE THEN
    RETURN NULL;
  END IF;

  -- The reservation itself produces wait. Inspect independent payment evidence.
  IF NOT EXISTS (
    SELECT 1 FROM lab.order_action(
      NEW.student, anchor_id, timestamptz 'epoch' + NEW.due_at_ms * interval '1 millisecond'
    ) d WHERE d.under_review IS FALSE AND d.current_id IS NULL AND d.action = 'wait'
  ) OR EXISTS (
    SELECT 1 FROM lab.orders o
    LEFT JOIN lab.attempts t ON t.order_id = o.order_id
    LEFT JOIN lab.events e ON e.attempt_id = t.attempt_id
    WHERE o.student = NEW.student AND o.plan = NEW.plan AND (
      e.outcome = 'pending'
      OR (o.completed_at IS NULL AND t.attempt_id IS NOT NULL AND t.closed_event_id IS NULL)
      OR (o.completed_at IS NULL AND EXISTS (
        SELECT 1 FROM lab.allocations x WHERE x.order_id = o.order_id
      ))
    )
  ) THEN RETURN NULL; END IF;
  -- Record the exact acceptance selected under the same lock as the checks.
  SELECT c.anchor_order_id, c.consent_seq, f.amount, f.currency, g.order_id
    INTO NEW.anchor_order_id, NEW.consent_seq, NEW.amount, NEW.currency, NEW.previous_paid_id
  FROM lab.latest_renewal_consent(anchor_id) c
  JOIN lab.renewal_offers f ON f.quote_id = c.consent_quote_id
  CROSS JOIN lab.last_grant(NEW.student, NEW.plan) g
  WHERE extract(epoch FROM g.ends_at) * 1000 = NEW.due_at_ms;
  IF NOT FOUND THEN RETURN NULL; END IF;
  NEW.request_id := gen_random_uuid()::text;
  NEW.order_id := gen_random_uuid()::text;
  NEW.attempt_id := gen_random_uuid()::text;
  NEW.quote_id := gen_random_uuid()::text;
  RETURN NEW;
END;
$$;

-- Only a successful dispatch insert can reach this trigger. The one-millisecond
-- window models the exact synthetic instant and never authorizes a manual retry.
CREATE FUNCTION lab.create_renewal_checkout() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  INSERT INTO lab.quotes (
    product_id, plan, market, term, revision, currency, amount, quote_id,
    buyer, student, expires_at_ms, original_minor, issued_at_ms
  )
  SELECT f.product_id, f.plan, f.market, f.term, f.revision, f.currency, f.amount, NEW.quote_id,
         f.buyer, f.student, NEW.due_at_ms + 1, f.original_minor, NEW.due_at_ms
  FROM lab.renewal_consents c
  JOIN lab.renewal_offers f ON f.quote_id = c.consent_quote_id
  WHERE c.anchor_order_id = NEW.anchor_order_id AND c.consent_seq = NEW.consent_seq
    AND f.student = NEW.student AND f.buyer = NEW.student AND f.plan = NEW.plan
    AND f.amount = NEW.amount AND f.currency = NEW.currency;
  IF NOT FOUND THEN RAISE EXCEPTION 'INCOMPLETE_RENEWAL_LINK'; END IF;

  INSERT INTO lab.orders (
    product_id, plan, market, term, revision, currency, amount, quote_id,
    buyer, student, expires_at_ms, original_minor, issued_at_ms, order_id,
    accepted_at_ms, retry_until_ms, previous_paid_id, anchor_order_id, consent_seq
  )
  SELECT q.product_id, q.plan, q.market, q.term, q.revision, q.currency, q.amount, q.quote_id,
         q.buyer, q.student, q.expires_at_ms, q.original_minor, q.issued_at_ms, NEW.order_id,
         NEW.due_at_ms, q.expires_at_ms, NEW.previous_paid_id, NEW.anchor_order_id, NEW.consent_seq
  FROM lab.quotes q WHERE q.quote_id = NEW.quote_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'INCOMPLETE_RENEWAL_LINK'; END IF;

  -- guard_start assigns the reserved attempt ID and generates the capture.
  INSERT INTO lab.attempts (
    order_id, provider, merchant, environment, started_by, started_at, authorized
  ) VALUES (
    NEW.order_id, 'fake', 'merchant1', 'isolated', NEW.student,
    timestamptz 'epoch' + NEW.due_at_ms * interval '1 millisecond', true
  );
  IF NOT FOUND OR NOT lab.renewal_link_matches(NEW.order_id) THEN
    RAISE EXCEPTION 'INCOMPLETE_RENEWAL_LINK';
  END IF;
  RETURN NULL;
END;
$$;

CREATE FUNCTION lab.assert_renewal_checkout() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NOT lab.renewal_link_matches(NEW.order_id) THEN
    RAISE EXCEPTION 'INCOMPLETE_RENEWAL_LINK';
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER protect_dispatch BEFORE INSERT ON lab.renewal_dispatches
FOR EACH ROW EXECUTE FUNCTION lab.guard_dispatch();
CREATE TRIGGER create_renewal_checkout AFTER INSERT ON lab.renewal_dispatches
FOR EACH ROW EXECUTE FUNCTION lab.create_renewal_checkout();
CREATE CONSTRAINT TRIGGER complete_renewal_checkout AFTER INSERT ON lab.renewal_dispatches
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION lab.assert_renewal_checkout();
CREATE TRIGGER immutable_dispatch BEFORE UPDATE OR DELETE ON lab.renewal_dispatches
FOR EACH ROW EXECUTE FUNCTION lab.reject_snapshot_change();

CREATE OR REPLACE FUNCTION lab.order_action(p_actor text, p_order text, p_now timestamptz)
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
  ), cycles AS (
    SELECT d.order_id, lab.renewal_cycle_state(r.anchor_order_id, r.due_at_ms) AS state
    FROM lab.renewal_reservations r JOIN owned o ON o.order_id = r.anchor_order_id
    LEFT JOIN lab.renewal_dispatches d ON d.anchor_order_id = r.anchor_order_id
      AND d.due_at_ms = r.due_at_ms
  ), coverage AS (
    -- Union adjacent [start,end) ranges. Never jump across a gap.
    SELECT range_agg(tstzrange(g.starts_at, g.ends_at, '[)')) AS spans
    FROM lab.grants g JOIN owned o ON o.order_id = g.order_id
    WHERE o.completed_at IS NOT NULL
  ), slot AS (
    SELECT c.order_id, c.accepted_at_ms, c.retry_until_ms,
           EXISTS (SELECT 1 FROM cycles WHERE state IN ('review', 'missing'))
             OR EXISTS (SELECT 1 FROM evidence WHERE outcome = 'review')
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
        WHEN EXISTS (SELECT 1 FROM cycles WHERE state IN ('reserved','pending')) THEN 'wait'
        WHEN s.order_id IS NULL THEN 'none'
        WHEN EXISTS (SELECT 1 FROM cycles c WHERE c.order_id = s.order_id AND c.state = 'closed')
          THEN 'price'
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
