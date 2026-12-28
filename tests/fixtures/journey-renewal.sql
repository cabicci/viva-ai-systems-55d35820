-- Isolated synthetic agreements. Checkout and settlement use the same locked slot.
-- Consent is a distinct, immutable monthly offer. Its identifier can never
-- satisfy the foreign key to a checkout quote. Both use the one terms catalog.
ALTER TABLE lab.quotes ADD CONSTRAINT purchase_quote_namespace
  CHECK (left(quote_id, 8) <> 'consent-');

CREATE TABLE lab.renewal_offers (
  LIKE lab.quotes,
  terms_version text NOT NULL,
  amount_unit text GENERATED ALWAYS AS ('minor'::text) STORED,
  PRIMARY KEY (quote_id),
  CONSTRAINT renewal_quote_namespace
    CHECK (left(quote_id, 8) = 'consent-' AND btrim(substr(quote_id, 9)) <> '')
);

CREATE TRIGGER immutable_renewal_offer BEFORE UPDATE OR DELETE ON lab.renewal_offers
FOR EACH ROW EXECUTE FUNCTION lab.reject_snapshot_change();

-- One comparison for both the snapshot reader and decisions under a lock.
-- Offer expiry limits when the learner may accept, not how long consent lasts.
CREATE FUNCTION lab.renewal_offer_status(
  p_student text, p_plan text, p_quote text, p_accepted_ms bigint
) RETURNS text LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT coalesce((
    SELECT CASE
      WHEN t.product_id IS NULL OR p_accepted_ms IS NULL OR q.term <> 'month'
        OR btrim(q.product_id) = '' OR btrim(q.market) = '' OR q.currency !~ '^[A-Z]{3}$'
        OR q.amount <= 0 OR q.amount <> q.original_minor OR q.revision <= 0
        OR q.issued_at_ms < -8640000000000000 OR q.expires_at_ms > 8640000000000000
        OR p_accepted_ms < q.issued_at_ms OR p_accepted_ms >= q.expires_at_ms
        THEN 'unavailable'
      WHEN q.terms_version <> 'renewal-v1'
        OR (q.plan, q.revision, q.amount, q.currency)
           IS DISTINCT FROM (t.plan, t.revision, t.amount, t.currency)
        THEN 'changed'
      ELSE 'valid'
    END
    FROM lab.renewal_offers q
    LEFT JOIN lab.terms t ON t.product_id = q.product_id AND t.market = q.market AND t.term = q.term
    WHERE q.quote_id = p_quote AND q.student = p_student AND q.buyer = p_student AND q.plan = p_plan
  ), 'unavailable');
$$;

-- Wait by catalog key even on a revision-only change, then compare in a fresh
-- statement. The caller samples its clock while the price remains locked.
CREATE FUNCTION lab.lock_renewal_offer(p_student text, p_plan text, p_quote text)
RETURNS TABLE(terms_match boolean, valid_from_ms bigint, valid_until_ms bigint)
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog AS $$
BEGIN
  SELECT q.issued_at_ms, q.expires_at_ms INTO valid_from_ms, valid_until_ms
  FROM lab.renewal_offers q
  JOIN lab.terms t ON t.product_id = q.product_id AND t.market = q.market AND t.term = q.term
  WHERE q.quote_id = p_quote AND q.student = p_student AND q.buyer = p_student AND q.plan = p_plan
  FOR SHARE OF t;
  IF NOT FOUND THEN RETURN; END IF;
  terms_match := lab.renewal_offer_status(p_student, p_plan, p_quote, valid_from_ms) = 'valid';
  RETURN NEXT;
END;
$$;

CREATE TABLE lab.renewal_agreements (
  anchor_order_id text PRIMARY KEY REFERENCES lab.grants(order_id),
  student text NOT NULL,
  plan text NOT NULL,
  lesson text NOT NULL CHECK (lesson = 'intro'),
  anchor_ms bigint NOT NULL CHECK (anchor_ms BETWEEN -8640000000000000 AND 8640000000000000),
  -- Immutable origin. A legacy pair of nulls can acquire new proof only in the ledger.
  consent_quote_id text UNIQUE REFERENCES lab.renewal_offers(quote_id),
  consented_at_ms bigint,
  enabled boolean NOT NULL DEFAULT true,
  last_seq integer NOT NULL DEFAULT 0 CHECK (last_seq >= 0),
  attempt_at_ms bigint CHECK (attempt_at_ms > anchor_ms AND attempt_at_ms <= 8640000000000000),
  superseded_by text UNIQUE CHECK (superseded_by IS NULL OR superseded_by <> anchor_order_id),
  CHECK ((consent_quote_id IS NULL AND consented_at_ms IS NULL) OR
         (consent_quote_id IS NOT NULL AND consented_at_ms IS NOT NULL
          AND consented_at_ms BETWEEN anchor_ms AND 8640000000000000
          AND (attempt_at_ms IS NULL OR consented_at_ms < attempt_at_ms))),
  UNIQUE (anchor_order_id, student, plan),
  UNIQUE (anchor_order_id, attempt_at_ms),
  FOREIGN KEY (superseded_by, student, plan)
    REFERENCES lab.renewal_agreements(anchor_order_id, student, plan)
    DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (anchor_order_id, student, plan) REFERENCES lab.orders(order_id, student, plan),
  FOREIGN KEY (plan, lesson) REFERENCES lab.plan_lessons(plan, lesson)
);

CREATE UNIQUE INDEX one_current_renewal ON lab.renewal_agreements (student, plan)
WHERE superseded_by IS NULL;

-- Consent ordering is independent of the device revision used by stop/resume.
CREATE TABLE lab.renewal_consents (
  anchor_order_id text NOT NULL REFERENCES lab.renewal_agreements(anchor_order_id),
  consent_seq integer NOT NULL CHECK (consent_seq > 0),
  consent_quote_id text NOT NULL UNIQUE REFERENCES lab.renewal_offers(quote_id),
  consented_at_ms bigint NOT NULL CHECK (consented_at_ms BETWEEN -8640000000000000 AND 8640000000000000),
  PRIMARY KEY (anchor_order_id, consent_seq)
);

-- Select before matching. Never fall back to an older acceptance.
CREATE FUNCTION lab.latest_renewal_consent(p_anchor text)
RETURNS SETOF lab.renewal_consents LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT c.* FROM lab.renewal_consents c
  WHERE c.anchor_order_id = p_anchor ORDER BY c.consent_seq DESC LIMIT 1;
$$;

CREATE FUNCTION lab.renewal_consent_status(a lab.renewal_agreements)
RETURNS text LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
DECLARE
  latest lab.renewal_consents%ROWTYPE;
BEGIN
  SELECT * INTO latest FROM lab.latest_renewal_consent(a.anchor_order_id);
  IF NOT FOUND THEN
    IF a.consent_quote_id IS NULL AND a.consented_at_ms IS NULL THEN RETURN 'missing'; END IF;
    RETURN 'unavailable';
  END IF;
  IF latest.consented_at_ms < a.anchor_ms OR
     (a.attempt_at_ms IS NOT NULL AND latest.consented_at_ms >= a.attempt_at_ms) THEN
    RETURN 'unavailable';
  END IF;
  RETURN lab.renewal_offer_status(
    a.student, a.plan, latest.consent_quote_id, latest.consented_at_ms
  );
END;
$$;

CREATE TABLE lab.renewal_commands (
  anchor_order_id text NOT NULL REFERENCES lab.renewal_agreements(anchor_order_id),
  command_id text NOT NULL CHECK (btrim(command_id) <> ''),
  seq integer NOT NULL CHECK (seq > 0),
  kind text NOT NULL CHECK (kind IN ('stop', 'resume')),
  PRIMARY KEY (anchor_order_id, command_id),
  UNIQUE (anchor_order_id, seq)
);

-- History is immutable. The insert guard verifies the pointer at reservation
-- time. The reverse deferred key still requires a matching row for a live pointer.
CREATE TABLE lab.renewal_reservations (
  anchor_order_id text NOT NULL,
  student text NOT NULL,
  plan text NOT NULL,
  due_at_ms bigint NOT NULL,
  PRIMARY KEY (student, plan, due_at_ms),
  UNIQUE (anchor_order_id, due_at_ms),
  FOREIGN KEY (anchor_order_id, student, plan)
    REFERENCES lab.renewal_agreements(anchor_order_id, student, plan)
);

-- No transaction can commit a pending marker without the corresponding reservation.
ALTER TABLE lab.renewal_agreements ADD CONSTRAINT pending_has_reservation
  FOREIGN KEY (anchor_order_id, attempt_at_ms)
  REFERENCES lab.renewal_reservations(anchor_order_id, due_at_ms)
  DEFERRABLE INITIALLY DEFERRED;

CREATE FUNCTION lab.renewal_period_matches(
  a lab.renewal_agreements, p_accepted_ms bigint, p_due_ms bigint, p_initial boolean
) RETURNS boolean LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
BEGIN
  IF p_accepted_ms IS NULL OR p_accepted_ms < a.anchor_ms THEN RETURN false; END IF;
  -- Include contiguous completed months. A gap after this anchor, an overlap,
  -- a missing period or submillisecond boundaries invalidate the proof.
  RETURN EXISTS (
    WITH periods AS (
      SELECT g.order_id, extract(epoch FROM g.starts_at) * 1000 AS lo,
             extract(epoch FROM g.ends_at) * 1000 AS hi
      FROM lab.read_grants(a.student, a.anchor_order_id, a.lesson) g
    ), ordered AS (
      SELECT p.*, lag(p.hi) OVER (ORDER BY p.lo, p.order_id) AS prior_end FROM periods p
    )
    SELECT 1 FROM ordered p
    HAVING count(*) = (
      SELECT count(*) FROM lab.orders o
      WHERE o.student = a.student AND o.plan = a.plan AND o.completed_at IS NOT NULL
    )
      AND bool_and(p.lo >= -8640000000000000 AND p.hi <= 8640000000000000
                   AND trunc(p.lo) = p.lo AND trunc(p.hi) = p.hi
                   AND (p.prior_end IS NULL OR p.lo >= p.prior_end)
                   AND (p.lo <= a.anchor_ms OR p.lo = p.prior_end))
      AND bool_or(p.order_id = a.anchor_order_id AND p.lo = a.anchor_ms)
      AND p_accepted_ms < max(p.hi)
      AND (p_due_ms IS NULL OR p_due_ms = max(p.hi))
      AND (NOT p_initial OR NOT EXISTS (
        SELECT 1 FROM lab.renewal_agreements old WHERE old.superseded_by = a.anchor_order_id
      ) OR p_accepted_ms < max(p.hi) FILTER (WHERE p.order_id = a.anchor_order_id))
  );
END;
$$;

-- Read the latest acceptance under the slot lock, then lock its price.
-- The display function stays lock-free even inside a read-only transaction.
CREATE FUNCTION lab.valid_renewal_consent(a lab.renewal_agreements, p_due_ms bigint)
RETURNS boolean LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog AS $$
DECLARE
  latest lab.renewal_consents%ROWTYPE;
BEGIN
  SELECT * INTO latest FROM lab.latest_renewal_consent(a.anchor_order_id);
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM 1 FROM lab.lock_renewal_offer(a.student, a.plan, latest.consent_quote_id);
  IF NOT FOUND THEN RETURN false; END IF;
  IF lab.renewal_consent_status(a) IS DISTINCT FROM 'valid' THEN RETURN false; END IF;
  RETURN lab.renewal_period_matches(a, latest.consented_at_ms, p_due_ms, false);
END;
$$;

-- The same validation applies to a new agreement and a later explicit acceptance.
CREATE FUNCTION lab.acceptable_renewal_offer(
  a lab.renewal_agreements, p_quote text, p_accepted_ms bigint, p_initial boolean
) RETURNS boolean LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog AS $$
BEGIN
  IF p_quote IS NULL OR p_accepted_ms IS NULL OR EXISTS (
    SELECT 1 FROM lab.renewal_consents c WHERE c.consent_quote_id = p_quote
  ) THEN RETURN false; END IF;
  PERFORM 1 FROM lab.lock_renewal_offer(a.student, a.plan, p_quote);
  IF NOT FOUND THEN RETURN false; END IF;
  RETURN lab.renewal_offer_status(a.student, a.plan, p_quote, p_accepted_ms) = 'valid'
    AND lab.renewal_period_matches(a, p_accepted_ms, NULL, p_initial);
END;
$$;

CREATE FUNCTION lab.guard_agreement() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.consent_quote_id IS NOT NULL OR NEW.consented_at_ms IS NOT NULL THEN
      IF current_setting('transaction_isolation') <> 'read committed' THEN
        RAISE EXCEPTION 'LAB_REQUIRES_READ_COMMITTED';
      END IF;
      IF NOT pg_try_advisory_xact_lock(hashtext(NEW.student), hashtext(NEW.plan)) THEN
        RAISE EXCEPTION 'RENEWAL_SLOT_BUSY';
      END IF;
      IF lab.acceptable_renewal_offer(
        NEW::lab.renewal_agreements, NEW.consent_quote_id, NEW.consented_at_ms, true
      ) IS NOT TRUE THEN RAISE EXCEPTION 'INVALID_RENEWAL_CONSENT'; END IF;
    ELSIF EXISTS (
      SELECT 1 FROM lab.renewal_agreements previous WHERE previous.superseded_by = NEW.anchor_order_id
    ) THEN
      RAISE EXCEPTION 'INVALID_RENEWAL_CONSENT';
    END IF;
    IF NEW.superseded_by IS NULL AND NEW.enabled AND NEW.last_seq = 0
       AND NEW.attempt_at_ms IS NULL AND EXISTS (
      SELECT 1 FROM lab.orders o JOIN lab.grants g ON g.order_id = o.order_id
      WHERE o.order_id = NEW.anchor_order_id AND o.student = NEW.student
        AND o.buyer = NEW.student AND o.plan = NEW.plan AND o.paid_at IS NOT NULL
        AND o.amount = o.original_minor AND o.completed_at = o.paid_at
        AND extract(epoch FROM g.starts_at) * 1000 = NEW.anchor_ms
    ) THEN RETURN NEW; END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF (OLD.consent_quote_id, OLD.consented_at_ms) IS DISTINCT FROM
       (NEW.consent_quote_id, NEW.consented_at_ms) THEN
      RAISE EXCEPTION 'IMMUTABLE_RENEWAL_CONSENT';
    END IF;
    IF OLD.superseded_by IS NOT NULL THEN
      RAISE EXCEPTION 'INVALID_RENEWAL_TRANSITION';
    END IF;
    IF OLD.attempt_at_ms IS NOT NULL AND NEW.attempt_at_ms IS NULL THEN
      IF current_setting('transaction_isolation') <> 'read committed' THEN
        RAISE EXCEPTION 'LAB_REQUIRES_READ_COMMITTED';
      END IF;
      IF NOT pg_try_advisory_xact_lock(hashtext(OLD.student), hashtext(OLD.plan)) THEN
        RAISE EXCEPTION 'RENEWAL_SLOT_BUSY';
      END IF;
      IF (to_jsonb(NEW) - 'attempt_at_ms') IS DISTINCT FROM (to_jsonb(OLD) - 'attempt_at_ms')
         OR NOT (
           EXISTS (
             SELECT 1 FROM lab.renewal_dispatches d
             WHERE d.anchor_order_id = OLD.anchor_order_id AND d.due_at_ms = OLD.attempt_at_ms
               AND (lab.renewal_grant_proven(d.order_id)
                    OR lab.renewal_cycle_state(d.anchor_order_id, d.due_at_ms) = 'closed')
           ) OR (NOT OLD.enabled AND EXISTS (
             SELECT 1 FROM lab.renewal_releases r
             WHERE r.anchor_order_id = OLD.anchor_order_id AND r.due_at_ms = OLD.attempt_at_ms
           ) AND NOT EXISTS (
             SELECT 1 FROM lab.renewal_dispatches d
             WHERE d.anchor_order_id = OLD.anchor_order_id AND d.due_at_ms = OLD.attempt_at_ms
           ))
         ) THEN RAISE EXCEPTION 'INVALID_RENEWAL_TRANSITION'; END IF;
      RETURN NEW;
    END IF;
    IF NEW.enabled AND NOT OLD.enabled THEN
      IF current_setting('transaction_isolation') <> 'read committed' THEN
        RAISE EXCEPTION 'LAB_REQUIRES_READ_COMMITTED';
      END IF;
      IF NOT pg_try_advisory_xact_lock(hashtext(OLD.student), hashtext(OLD.plan)) THEN
        RAISE EXCEPTION 'RENEWAL_SLOT_BUSY';
      END IF;
      IF NOT lab.renewal_history_clear(OLD.student, OLD.plan)
         OR lab.valid_renewal_consent(OLD::lab.renewal_agreements, NULL) IS NOT TRUE THEN
        RAISE EXCEPTION 'INVALID_RENEWAL_CONSENT';
      END IF;
    END IF;
    IF NEW.superseded_by IS NOT NULL THEN
      -- The successor link is the only permitted change when freezing history.
      IF (to_jsonb(NEW) - 'superseded_by') IS DISTINCT FROM (to_jsonb(OLD) - 'superseded_by') THEN
        RAISE EXCEPTION 'INVALID_RENEWAL_TRANSITION';
      END IF;
      IF current_setting('transaction_isolation') <> 'read committed' THEN
        RAISE EXCEPTION 'LAB_REQUIRES_READ_COMMITTED';
      END IF;
      -- The store already owns the slot. A direct UPDATE already has the row,
      -- so never block here behind a worker acquiring locks in the normal order.
      IF NOT pg_try_advisory_xact_lock(hashtext(OLD.student), hashtext(OLD.plan)) THEN
        RAISE EXCEPTION 'RENEWAL_SLOT_BUSY';
      END IF;

      -- A cleared pointer is not evidence that history stayed free of conflicts.
      IF EXISTS (
        SELECT 1 FROM lab.renewal_reservations r
        WHERE r.student = OLD.student AND r.plan = OLD.plan
          AND lab.renewal_cycle_state(r.anchor_order_id, r.due_at_ms)
              IN ('pending','review','missing')
      ) THEN RAISE EXCEPTION 'RENEWAL_DISPATCH_UNRESOLVED'; END IF;
      IF OLD.attempt_at_ms IS NOT NULL THEN
        IF OLD.enabled THEN RAISE EXCEPTION 'RENEWAL_RESERVATION_ACTIVE'; END IF;
        IF lab.renewal_cycle_state(OLD.anchor_order_id, OLD.attempt_at_ms)
           IS DISTINCT FROM 'stopped' THEN
          RAISE EXCEPTION 'RENEWAL_RESERVATION_UNPROVEN';
        END IF;
      END IF;

      -- The paid order must already exist. Its agreement must be inserted
      -- after this UPDATE, before the composite foreign key is checked.
      IF EXISTS (
        SELECT 1 FROM lab.renewal_agreements a WHERE a.anchor_order_id = NEW.superseded_by
      ) OR NOT EXISTS (
        WITH paid AS (
          SELECT g.order_id, g.starts_at, g.ends_at
          FROM lab.read_grants(OLD.student, OLD.anchor_order_id, OLD.lesson) g
        ), coverage AS (
          SELECT range_agg(tstzrange(p.starts_at, p.ends_at, '[)')) AS spans FROM paid p
        )
        SELECT 1 FROM paid prior
        JOIN paid successor ON successor.order_id = NEW.superseded_by
        CROSS JOIN coverage c CROSS JOIN LATERAL unnest(c.spans) AS s(span)
        WHERE prior.order_id = OLD.anchor_order_id AND s.span @> prior.starts_at
          AND upper(s.span) < successor.starts_at
      ) THEN RAISE EXCEPTION 'INVALID_RENEWAL_TRANSITION'; END IF;
      RETURN NEW;
    END IF;

    IF (OLD.anchor_order_id, OLD.student, OLD.plan, OLD.lesson, OLD.anchor_ms)
       IS NOT DISTINCT FROM
       (NEW.anchor_order_id, NEW.student, NEW.plan, NEW.lesson, NEW.anchor_ms) THEN
      IF NEW.last_seq = OLD.last_seq + 1
         AND NEW.attempt_at_ms IS NOT DISTINCT FROM OLD.attempt_at_ms
         AND (OLD.attempt_at_ms IS NULL OR NOT NEW.enabled) THEN RETURN NEW; END IF;
      IF NEW.last_seq = OLD.last_seq AND OLD.enabled AND NEW.enabled
         AND OLD.attempt_at_ms IS NULL AND NEW.attempt_at_ms IS NOT NULL
         AND NOT EXISTS (
           SELECT 1 FROM lab.renewal_reservations r WHERE r.anchor_order_id = OLD.anchor_order_id
             AND r.due_at_ms = NEW.attempt_at_ms
         ) THEN RETURN NEW; END IF;
    END IF;
  END IF;
  RAISE EXCEPTION 'INVALID_RENEWAL_TRANSITION';
END;
$$;

-- Direct inserts must obey the same slot and timing rules as the store.
CREATE FUNCTION lab.guard_renewal_consent() RETURNS trigger
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog AS $$
DECLARE
  a lab.renewal_agreements%ROWTYPE;
  prior lab.renewal_consents%ROWTYPE;
  initial boolean;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'LAB_REQUIRES_READ_COMMITTED';
  END IF;
  SELECT r.* INTO a FROM lab.renewal_agreements r WHERE r.anchor_order_id = NEW.anchor_order_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'INVALID_RENEWAL_CONSENT'; END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext(a.student), hashtext(a.plan)) THEN
    RAISE EXCEPTION 'RENEWAL_SLOT_BUSY';
  END IF;
  PERFORM 1 FROM lab.orders o
  WHERE o.student = a.student AND o.plan = a.plan ORDER BY o.order_id FOR UPDATE;
  SELECT r.* INTO a FROM lab.renewal_agreements r
  WHERE r.anchor_order_id = NEW.anchor_order_id AND r.superseded_by IS NULL FOR UPDATE;
  IF NOT FOUND OR a.attempt_at_ms IS NOT NULL
     OR NOT lab.renewal_history_clear(a.student, a.plan) THEN
    RAISE EXCEPTION 'INVALID_RENEWAL_CONSENT';
  END IF;

  -- A new approval cannot rewrite the acceptance retained by an earlier dispatch.
  SELECT * INTO prior FROM lab.latest_renewal_consent(NEW.anchor_order_id);
  initial := prior.consent_seq IS NULL AND a.consent_quote_id IS NOT NULL;
  IF NEW.consent_seq IS DISTINCT FROM (coalesce(prior.consent_seq, 0)::bigint + 1)
     OR (prior.consent_seq IS NOT NULL AND NEW.consented_at_ms < prior.consented_at_ms)
     OR (initial AND (NEW.consent_quote_id, NEW.consented_at_ms)
         IS DISTINCT FROM (a.consent_quote_id, a.consented_at_ms))
     OR lab.acceptable_renewal_offer(
       a, NEW.consent_quote_id, NEW.consented_at_ms, initial
     ) IS NOT TRUE THEN
    RAISE EXCEPTION 'INVALID_RENEWAL_CONSENT';
  END IF;
  RETURN NEW;
END;
$$;

-- The first acceptance and its agreement commit or fail together. Do not
-- reconstruct any earlier acceptance on a legacy agreement without evidence.
CREATE FUNCTION lab.save_first_renewal_consent() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  INSERT INTO lab.renewal_consents(anchor_order_id, consent_seq, consent_quote_id, consented_at_ms)
  VALUES (NEW.anchor_order_id, 1, NEW.consent_quote_id, NEW.consented_at_ms);
  IF NOT FOUND THEN RAISE EXCEPTION 'INVALID_RENEWAL_CONSENT'; END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER validate_renewal_consent BEFORE INSERT ON lab.renewal_consents
FOR EACH ROW EXECUTE FUNCTION lab.guard_renewal_consent();
CREATE TRIGGER immutable_renewal_consent BEFORE UPDATE OR DELETE ON lab.renewal_consents
FOR EACH ROW EXECUTE FUNCTION lab.reject_snapshot_change();
CREATE TRIGGER first_renewal_consent AFTER INSERT ON lab.renewal_agreements
FOR EACH ROW WHEN (NEW.consent_quote_id IS NOT NULL) EXECUTE FUNCTION lab.save_first_renewal_consent();

-- Freezing an agreement also closes its command and reservation history.
CREATE FUNCTION lab.require_current_agreement() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  PERFORM 1 FROM lab.renewal_agreements a
  WHERE a.anchor_order_id = NEW.anchor_order_id AND a.superseded_by IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'INVALID_RENEWAL_TRANSITION'; END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER current_command BEFORE INSERT ON lab.renewal_commands
FOR EACH ROW EXECUTE FUNCTION lab.require_current_agreement();

-- Both INSERT paths must own the same slot even when bypassing the store.
-- Only the exact checkout from a verified, already inserted dispatch can enter it.
CREATE FUNCTION lab.guard_renewal_slot() RETURNS trigger
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog AS $$
DECLARE
  decision record;
  agreement lab.renewal_agreements%ROWTYPE;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'LAB_REQUIRES_READ_COMMITTED';
  END IF;
  -- A direct writer may already hold the agreement or predecessor row.
  -- Fail on contention instead of waiting for the slot in reverse lock order.
  IF NOT pg_try_advisory_xact_lock(hashtext(NEW.student), hashtext(NEW.plan)) THEN
    RAISE EXCEPTION 'RENEWAL_SLOT_BUSY';
  END IF;

  -- Only an explicit replacement can follow a clean unpaid closure. The schema
  -- requires a unique successor in this transaction with the same completed predecessor.
  IF TG_TABLE_NAME = 'orders' THEN
    IF EXISTS (SELECT 1 FROM lab.renewal_dispatches d WHERE d.order_id = NEW.order_id) THEN
      IF TG_OP = 'UPDATE' THEN
        IF OLD.replaced_by IS NULL AND NEW.replaced_by IS NOT NULL AND OLD.completed_at IS NULL
           AND (to_jsonb(NEW) - 'replaced_by') = (to_jsonb(OLD) - 'replaced_by')
           AND EXISTS (
             SELECT 1 FROM lab.renewal_dispatches d
             JOIN lab.attempts t ON t.attempt_id = d.attempt_id
             JOIN lab.events e ON e.event_id = t.closed_event_id
             CROSS JOIN LATERAL lab.order_action(OLD.student, OLD.order_id, e.received_at) choice
             WHERE d.order_id = OLD.order_id AND choice.current_id = OLD.order_id
               AND choice.action = 'price' AND NOT choice.under_review
               AND lab.renewal_cycle_state(d.anchor_order_id, d.due_at_ms) = 'closed'
           ) THEN RETURN NEW; END IF;
        RAISE EXCEPTION 'INVALID_RENEWAL_LINK';
      END IF;
      IF TG_OP <> 'INSERT' OR NEW.paid_at IS NOT NULL OR NEW.completed_at IS NOT NULL
          OR NEW.replaced_by IS NOT NULL
         OR NOT lab.renewal_order_matches(NEW::lab.orders)
         OR EXISTS (SELECT 1 FROM lab.orders o WHERE o.order_id = NEW.order_id)
         OR NOT EXISTS (
           SELECT 1 FROM lab.renewal_dispatches d
           JOIN lab.renewal_agreements a ON a.anchor_order_id = d.anchor_order_id
           WHERE d.order_id = NEW.order_id AND d.due_at_ms = a.attempt_at_ms
             AND a.enabled AND a.superseded_by IS NULL
         ) THEN RAISE EXCEPTION 'INVALID_RENEWAL_LINK'; END IF;
      RETURN NEW;
    END IF;
    IF NEW.anchor_order_id IS NOT NULL OR NEW.consent_seq IS NOT NULL THEN
      RAISE EXCEPTION 'INVALID_RENEWAL_LINK';
    END IF;
    IF NOT lab.renewal_history_clear(NEW.student, NEW.plan) THEN
      -- Abort a replacement together with the preceding replaced_by update.
      RAISE EXCEPTION 'RENEWAL_SLOT_HELD';
    END IF;
    IF TG_OP = 'INSERT' AND EXISTS (
      SELECT 1 FROM lab.orders prior
      WHERE prior.replaced_by = NEW.order_id AND prior.anchor_order_id IS NOT NULL
    ) THEN
      -- A quote selected by the learner is separate from both the consent offer
      -- and the abandoned checkout. Match its stored terms under the catalog lock.
      PERFORM 1 FROM lab.terms t
      WHERE t.product_id = NEW.product_id AND t.market = NEW.market AND t.term = NEW.term
      FOR SHARE;
      IF NOT FOUND OR NOT EXISTS (
        SELECT 1 FROM lab.orders prior
        JOIN lab.renewal_dispatches d ON d.order_id = prior.order_id
        JOIN lab.attempts att ON att.attempt_id = d.attempt_id
        JOIN lab.events e ON e.event_id = att.closed_event_id
        JOIN lab.quotes q ON q.quote_id = NEW.quote_id
        JOIN lab.terms t ON t.product_id = q.product_id AND t.market = q.market AND t.term = q.term
        WHERE prior.replaced_by = NEW.order_id AND prior.quote_id <> NEW.quote_id
          AND prior.student = NEW.student AND prior.plan = NEW.plan
          AND prior.previous_paid_id = NEW.previous_paid_id
          AND lab.renewal_cycle_state(d.anchor_order_id, d.due_at_ms) = 'closed'
          AND NEW.accepted_at_ms >= extract(epoch FROM e.received_at) * 1000
          AND (q.plan, q.revision, q.original_minor, q.currency) = (t.plan, t.revision, t.amount, t.currency)
          AND to_jsonb(q) = to_jsonb(NEW) - ARRAY['order_id','accepted_at_ms','retry_until_ms',
            'replaced_by','previous_paid_id','paid_at','completed_at','anchor_order_id','consent_seq']
      ) THEN RAISE EXCEPTION 'INVALID_RENEWAL_REPLACEMENT'; END IF;
    END IF;
    RETURN NEW;
  END IF;

  PERFORM 1 FROM lab.orders o
  WHERE o.student = NEW.student AND o.plan = NEW.plan ORDER BY o.order_id FOR UPDATE;
  SELECT a.* INTO agreement FROM lab.renewal_agreements a
  WHERE a.anchor_order_id = NEW.anchor_order_id AND a.student = NEW.student
    AND a.plan = NEW.plan AND a.superseded_by IS NULL
    AND a.enabled AND a.attempt_at_ms = NEW.due_at_ms
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'INVALID_RENEWAL_TRANSITION'; END IF;

  -- The reservation is not visible yet. Reuse the checkout decision to reject
  -- an open order (including an expired quote), pending evidence or a conflict.
  SELECT d.current_id, d.action, d.under_review INTO STRICT decision
  FROM lab.order_action(
    NEW.student, NEW.anchor_order_id, timestamptz 'epoch' + NEW.due_at_ms * interval '1 millisecond'
  ) d;
  IF decision.current_id IS NOT NULL THEN RAISE EXCEPTION 'RENEWAL_OPEN_ORDER'; END IF;
  IF decision.action IS DISTINCT FROM 'none' OR decision.under_review IS NOT FALSE THEN
    RAISE EXCEPTION 'RENEWAL_SLOT_UNAVAILABLE';
  END IF;
  IF lab.valid_renewal_consent(agreement, NEW.due_at_ms) IS NOT TRUE THEN
    RAISE EXCEPTION 'INVALID_RENEWAL_CONSENT';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER current_reservation BEFORE INSERT ON lab.renewal_reservations
FOR EACH ROW EXECUTE FUNCTION lab.guard_renewal_slot();
CREATE TRIGGER guard_manual_order BEFORE INSERT OR UPDATE OF replaced_by ON lab.orders
FOR EACH ROW EXECUTE FUNCTION lab.guard_renewal_slot();

CREATE TRIGGER protect_agreement BEFORE INSERT OR UPDATE OR DELETE ON lab.renewal_agreements
FOR EACH ROW EXECUTE FUNCTION lab.guard_agreement();
CREATE TRIGGER protect_renewal_command BEFORE UPDATE OR DELETE ON lab.renewal_commands
FOR EACH ROW EXECUTE FUNCTION lab.reject_snapshot_change();
CREATE TRIGGER protect_reservation BEFORE UPDATE OR DELETE ON lab.renewal_reservations
FOR EACH ROW EXECUTE FUNCTION lab.reject_snapshot_change();
