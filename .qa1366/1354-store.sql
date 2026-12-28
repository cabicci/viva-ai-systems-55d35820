-- 1366. Isolated lab only. Load the event routines before any purchase.
-- The fixture server authenticates the adult and supplies the payer. Only a
-- committed start with created=true may hand off to the simulated provider.
-- Requires lab.grant_period and lab.cairo_month_end. No payment or renewal worker.
CREATE TABLE lab.catalog (
  id boolean PRIMARY KEY CHECK (id),
  snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object')
);
CREATE TABLE lab.test_clock (
  id boolean PRIMARY KEY CHECK (id),
  at_time timestamptz NOT NULL CHECK (isfinite(at_time))
);
CREATE TABLE lab.child_links (
  payer text NOT NULL,
  child text NOT NULL CHECK (child <> payer),
  level text NOT NULL CHECK (btrim(level) <> ''),
  consented boolean NOT NULL,
  active boolean NOT NULL,
  PRIMARY KEY (payer,child)
);

-- On the order student is the payer, on the line and grant it is the beneficiary.
CREATE TABLE lab.orders (
  id text PRIMARY KEY,
  student text NOT NULL,
  quote jsonb NOT NULL,
  total_minor bigint NOT NULL CHECK (total_minor >= 0),
  currency text NOT NULL,
  coupon_id text,
  offered_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL CHECK (expires_at > offered_at),
  accepted_at timestamptz,
  payment_until timestamptz,
  cancelled_at timestamptz,
  activated_at timestamptz,
  state text NOT NULL DEFAULT 'offered' CHECK (state IN ('offered','accepted','active','expired','cancelled')),
  UNIQUE (id, student),
  UNIQUE (id, student, coupon_id),
  CHECK (accepted_at IS NULL OR (accepted_at >= offered_at AND accepted_at < expires_at)),
  CHECK ((accepted_at IS NULL) = (payment_until IS NULL)),
  CHECK (payment_until IS NULL OR payment_until > accepted_at),
  CHECK (state IN ('offered','expired') OR accepted_at IS NOT NULL),
  CHECK ((state = 'cancelled') = (cancelled_at IS NOT NULL)),
  CHECK (cancelled_at IS NULL OR (accepted_at <= cancelled_at AND cancelled_at < payment_until)),
  CHECK ((state = 'active') = (activated_at IS NOT NULL)),
  CHECK (activated_at IS NULL OR activated_at >= accepted_at)
);

CREATE TABLE lab.lines (
  order_id text NOT NULL,
  student text NOT NULL,
  item_id text NOT NULL,
  target_level text,
  product_id text NOT NULL,
  term text NOT NULL CHECK (term IN ('month','year','permanent')),
  rights_revision bigint NOT NULL CHECK (rights_revision > 0),
  final_minor bigint NOT NULL CHECK (final_minor >= 0),
  -- The full predecessor is retained for history and optimistic concurrency.
  -- The calendar predecessor is fixed at offer time for this beneficiary.
  term_parent_id text,
  previous_order_id text,
  previous_end timestamptz,
  previous_anchor timestamptz,
  previous_months integer,
  PRIMARY KEY (order_id, student, product_id),
  UNIQUE (order_id, item_id),
  UNIQUE (order_id, student, product_id, rights_revision),
  FOREIGN KEY (order_id) REFERENCES lab.orders(id),
  CHECK (num_nonnulls(previous_order_id, previous_end, previous_anchor, previous_months) IN (0,4))
);

CREATE FUNCTION lab.immutable_line() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'IMMUTABLE_LINE';
END;
$$;
CREATE TRIGGER freeze_line BEFORE UPDATE OR DELETE ON lab.lines
FOR EACH ROW EXECUTE FUNCTION lab.immutable_line();

CREATE TABLE lab.grants (
  order_id text NOT NULL,
  student text NOT NULL,
  product_id text NOT NULL,
  rights_revision bigint NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz,
  kind text NOT NULL,
  chain_anchor timestamptz,
  chain_months integer,
  PRIMARY KEY (order_id, student, product_id),
  FOREIGN KEY (order_id, student, product_id, rights_revision)
    REFERENCES lab.lines(order_id, student, product_id, rights_revision),
  CHECK ((kind = 'permanent' AND num_nonnulls(ends_at,chain_anchor,chain_months) = 0)
      OR (kind = 'timed' AND num_nonnulls(ends_at,chain_anchor,chain_months) = 3
          AND ends_at > starts_at AND chain_months > 0))
);
ALTER TABLE lab.lines ADD CONSTRAINT term_parent_grant
  FOREIGN KEY (term_parent_id,student,product_id)
  REFERENCES lab.grants(order_id,student,product_id);
CREATE INDEX grant_balance ON lab.grants(student, product_id, ends_at DESC);
CREATE UNIQUE INDEX permanent_once ON lab.grants(student, product_id) WHERE kind = 'permanent';

CREATE TABLE lab.coupons (
  id text PRIMARY KEY,
  capacity integer NOT NULL CHECK (capacity >= 0)
);
-- One permanent assignment record per claim. Reuse advances the generation of
-- that exact place, even when the new owner later cancels without paying.
CREATE TABLE lab.coupon_slots (
  order_id text PRIMARY KEY,
  coupon_id text NOT NULL REFERENCES lab.coupons(id),
  student text NOT NULL,
  slot_no bigint NOT NULL CHECK (slot_no > 0),
  generation bigint NOT NULL CHECK (generation > 0),
  assigned_at timestamptz NOT NULL,
  UNIQUE (coupon_id,slot_no,generation),
  UNIQUE (order_id,student,coupon_id),
  FOREIGN KEY (order_id,student,coupon_id) REFERENCES lab.orders(id,student,coupon_id)
);
-- Live claims only. A consumed claim stays in this table.
CREATE TABLE lab.uses (
  order_id text PRIMARY KEY,
  coupon_id text NOT NULL REFERENCES lab.coupons(id),
  student text NOT NULL,
  UNIQUE (coupon_id, student),
  FOREIGN KEY (order_id, student, coupon_id) REFERENCES lab.coupon_slots(order_id, student, coupon_id)
);
CREATE VIEW lab.held_slots AS
  SELECT h.* FROM lab.coupon_slots h JOIN lab.uses u USING(order_id,student,coupon_id);

CREATE FUNCTION lab.holds_coupon(target text, person text, code text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1 FROM lab.held_slots h
    WHERE h.order_id = target AND h.coupon_id = code AND h.student = person
      AND NOT EXISTS (
        SELECT 1 FROM lab.coupon_slots later
        WHERE later.coupon_id = code AND later.slot_no = h.slot_no AND later.generation > h.generation
      )
  );
$$;

CREATE TABLE lab.captures (
  order_id text PRIMARY KEY REFERENCES lab.orders(id),
  receipt text NOT NULL UNIQUE CHECK (btrim(receipt) <> ''),
  amount bigint NOT NULL CHECK (amount > 0),
  currency text NOT NULL,
  paid_at timestamptz NOT NULL CHECK (isfinite(paid_at))
);
CREATE TABLE lab.reviews (
  order_id text NOT NULL REFERENCES lab.orders(id),
  receipt text,
  amount bigint,
  currency text,
  paid_at timestamptz,
  received_at timestamptz NOT NULL,
  reason text NOT NULL,
  UNIQUE NULLS NOT DISTINCT (order_id,receipt,amount,currency,paid_at)
);

CREATE TABLE lab.attempts (
  attempt_id text PRIMARY KEY,
  order_id text NOT NULL,
  student text NOT NULL,
  start_key text NOT NULL CHECK (length(start_key) BETWEEN 1 AND 160 AND start_key !~ '[[:space:]]'),
  receipt text NOT NULL UNIQUE,
  started_at timestamptz NOT NULL CHECK (isfinite(started_at)),
  amount bigint NOT NULL CHECK (amount > 0),
  currency text NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','failed','active','review')),
  closed_event_id text UNIQUE,
  CHECK ((state = 'pending') = (closed_event_id IS NULL)),
  UNIQUE (start_key),
  FOREIGN KEY (order_id,student) REFERENCES lab.orders(id,student)
);
CREATE UNIQUE INDEX one_active_attempt ON lab.attempts(order_id) WHERE state = 'pending';

-- A saved signal can still be awaiting application after an earlier attempt
-- failed. No timer can clear either hold. The event module owns that evidence.
CREATE FUNCTION lab.charge_unresolved(p_id text) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
BEGIN
  RETURN EXISTS (SELECT 1 FROM lab.attempts t WHERE t.order_id = p_id AND t.state = 'pending')
    OR lab.open_review(p_id) IS NOT FALSE
    OR lab.payment_pending(p_id) IS NOT FALSE
    OR lab.payment_hold(p_id) IS NOT FALSE;
END;
$$;

-- This is history, not an open hold. Never re-arm an unfulfilled order
-- once disputed, even if its failed attempt would otherwise allow a retry.
CREATE FUNCTION lab.retired_charge(p_id text) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
BEGIN
  RETURN EXISTS (SELECT 1 FROM lab.review_evidence e WHERE e.order_id = p_id)
      OR EXISTS (SELECT 1 FROM lab.reviews r WHERE r.order_id = p_id)
      OR EXISTS (SELECT 1 FROM lab.attempts a WHERE a.order_id = p_id AND a.state = 'review');
END;
$$;

-- Kept for single-person lab fixtures. Multi-person writers sort all keys together.
CREATE FUNCTION lab.lock_student(person text) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'LAB_REQUIRES_READ_COMMITTED';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('lab.student'), hashtext(person));
END;
$$;

CREATE FUNCTION lab.order_targets(p_payer text,p_id text) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT jsonb_object_agg(l.item_id,l.student)
  FROM lab.lines l JOIN lab.orders o ON o.id = l.order_id
  WHERE o.id = p_id AND o.student = p_payer;
$$;

CREATE FUNCTION lab.same_purchase(a text,b text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1 FROM lab.lines wanted JOIN lab.lines held USING(student,product_id)
    WHERE wanted.order_id = a AND held.order_id = b
  );
$$;

-- All purchase paths take locks in one order. The initial read discovers keys only.
-- A missing link blocks a quote but must not discard incoming payment evidence.
CREATE FUNCTION lab.lock_purchase(p_payer text,p_id text,p_targets jsonb,p_mode text,p_receipt text)
RETURNS TABLE(snapshot jsonb,stamp timestamptz,targets jsonb,linked boolean)
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  k integer;
  codes text[] := '{}';
  row_locked record;
  links jsonb := '{}';
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'LAB_REQUIRES_READ_COMMITTED';
  END IF;
  IF (p_mode IN ('offer','accept','cancel','settle','start') AND p_payer ~ '^[^[:space:]]+$'
      AND p_id ~ '^[^[:space:]]+$') IS NOT TRUE THEN RETURN; END IF;
  targets := CASE WHEN p_mode = 'offer' THEN p_targets ELSE lab.order_targets(p_payer,p_id) END;
  IF jsonb_typeof(targets) IS DISTINCT FROM 'object' OR targets = '{}'::jsonb THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_each(targets) AS x
             WHERE x.key !~ '^[^[:space:]]+$' OR jsonb_typeof(x.value) <> 'string'
               OR (x.value #>> '{}') !~ '^[^[:space:]]+$') THEN RETURN; END IF;
  FOR k IN
    SELECT hashtext(p_payer) UNION SELECT hashtext(x.value) FROM jsonb_each_text(targets) x ORDER BY 1
  LOOP
    PERFORM pg_advisory_xact_lock(hashtext('lab.student'),k);
  END LOOP;
  IF p_mode <> 'offer' AND lab.order_targets(p_payer,p_id) IS DISTINCT FROM targets THEN RETURN; END IF;

  FOR row_locked IN
    SELECT c.child,c.level,c.consented,c.active FROM lab.child_links c
    WHERE c.payer = p_payer AND c.child IN (SELECT value FROM jsonb_each_text(targets))
    ORDER BY c.child FOR SHARE
  LOOP
    IF row_locked.consented AND row_locked.active THEN
      links := links || jsonb_build_object(row_locked.child,row_locked.level);
    END IF;
  END LOOP;
  IF p_mode IN ('offer','accept') THEN
    SELECT c.snapshot INTO snapshot FROM lab.catalog c WHERE c.id FOR SHARE;
    IF jsonb_typeof(snapshot->'items') IS DISTINCT FROM 'array'
       OR jsonb_typeof(snapshot->'audience') IS DISTINCT FROM 'object' THEN RETURN; END IF;
    IF EXISTS (
      SELECT 1 FROM jsonb_each_text(targets) t
      WHERE (SELECT count(*) FROM jsonb_array_elements(snapshot->'items') i WHERE i->>'id' = t.key) <> 1
         OR CASE WHEN t.value = p_payer THEN
              (snapshot->'audience'->t.key) IS DISTINCT FROM '{"type":"self"}'::jsonb
            ELSE NOT (links ? t.value) OR (snapshot->'audience'->t.key) IS DISTINCT FROM
              jsonb_build_object('type','child','level',links->t.value)
            END
    ) THEN RETURN; END IF;
  END IF;

  -- Only acceptance can supersede another buyer's overlapping hold.
  FOR row_locked IN
    SELECT o.id,o.coupon_id FROM lab.orders o
    WHERE o.id = p_id OR (p_mode IN ('accept','start') AND o.state = 'accepted' AND (
      lab.same_purchase(p_id,o.id) OR (o.student = p_payer AND
        o.coupon_id = (SELECT src.coupon_id FROM lab.orders src WHERE src.id = p_id))
    ))
    ORDER BY o.id FOR UPDATE
  LOOP
    IF row_locked.coupon_id IS NOT NULL THEN
      codes := array_append(codes,row_locked.coupon_id);
    END IF;
  END LOOP;
  PERFORM 1 FROM lab.coupons c WHERE c.id = ANY(codes) ORDER BY c.id FOR UPDATE;
  IF p_mode = 'settle' AND p_receipt IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('lab.receipt'),hashtext(p_receipt));
  END IF;
  IF p_mode IN ('start','cancel','settle') THEN
    PERFORM 1 FROM lab.attempts a WHERE a.order_id = p_id ORDER BY a.attempt_id FOR UPDATE;
  END IF;
  IF p_mode <> 'offer' AND lab.order_targets(p_payer,p_id) IS DISTINCT FROM targets THEN RETURN; END IF;
  SELECT NOT EXISTS (
    SELECT 1 FROM lab.lines l WHERE l.order_id = p_id AND CASE WHEN l.student = p_payer
      THEN l.target_level IS NOT NULL
      ELSE l.target_level IS NULL OR (links->>l.student) IS DISTINCT FROM l.target_level END
  ) INTO linked;
  IF p_mode = 'accept' AND NOT linked THEN RETURN; END IF;
  -- The clock advances independently of this transaction, including while it waits.
  SELECT t.at_time INTO stamp FROM lab.test_clock t WHERE t.id;
  IF FOUND THEN RETURN NEXT; END IF;
END;
$$;

CREATE FUNCTION lab.lock_selection(p_payer text,p_id text,p_targets jsonb)
RETURNS TABLE(catalog jsonb,at_time timestamptz)
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  mode text := CASE WHEN p_targets IS NULL THEN 'accept' ELSE 'offer' END;
  who jsonb;
BEGIN
  -- Transaction-local pairing for the trusted connector. No browser SQL access.
  PERFORM set_config('lab.selection','',true);
  SELECT w.snapshot,w.stamp,w.targets INTO catalog,at_time,who
  FROM lab.lock_purchase(p_payer,p_id,p_targets,mode,NULL) w;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM set_config('lab.selection',
    jsonb_build_array(mode,p_payer,p_id,who,extract(epoch FROM at_time))::text,true);
  RETURN NEXT;
END;
$$;

CREATE FUNCTION lab.matches_selection(mode text,payer text,id text,q jsonb,stamp timestamptz)
RETURNS boolean LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog AS $$
DECLARE
  ticket text := nullif(current_setting('lab.selection',true),'');
  who jsonb;
BEGIN
  PERFORM set_config('lab.selection','',true);
  IF ticket IS NULL OR jsonb_typeof(q->'lines') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
  SELECT jsonb_object_agg(x->>'id',x->'beneficiaryId') INTO who
  FROM jsonb_array_elements(q->'lines') x WHERE x->>'id' IS NOT NULL;
  RETURN ticket::jsonb = jsonb_build_array(mode,payer,id,who,extract(epoch FROM stamp));
END;
$$;

CREATE FUNCTION lab.units(v jsonb) RETURNS bigint
LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog AS $$
  SELECT CASE WHEN jsonb_typeof(v) = 'number' AND v::text ~ '^[0-9]{1,16}$'
              THEN CASE WHEN v::numeric <= 9007199254740991 THEN v::bigint END END;
$$;

CREATE FUNCTION lab.balance(person text, product text) RETURNS SETOF lab.grants
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  -- The last granted child may end earlier than a refunded ancestor.
  -- An open, unfulfilled offer cannot supersede an entry in this chain.
  SELECT g.* FROM lab.grants g WHERE g.student = person AND g.product_id = product
    AND NOT EXISTS (
      SELECT FROM lab.lines l JOIN lab.grants issued USING(order_id,student,product_id)
      WHERE l.student=g.student AND l.product_id=g.product_id AND l.previous_order_id=g.order_id
    )
  ORDER BY g.ends_at DESC NULLS FIRST, g.order_id LIMIT 1;
$$;

-- Only for new calendar promises. A later refund never rewrites a line
-- already quoted, even when the lab clock has not advanced between writes.
-- Keep expired history that ran its full course for ordinary calendar chaining.
CREATE FUNCTION lab.term_balance(person text, product text) RETURNS SETOF lab.grants
LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
BEGIN
  RETURN QUERY
  SELECT g.* FROM lab.grants g
  WHERE g.student=person AND g.product_id=product
    AND (g.kind<>'timed' OR (lab.subscription_refund_at(g.order_id)<g.ends_at) IS NOT TRUE)
  ORDER BY g.ends_at DESC NULLS FIRST, g.order_id LIMIT 1;
END;
$$;

CREATE FUNCTION lab.balance_changed(target text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1 FROM lab.lines l
    LEFT JOIN LATERAL lab.balance(l.student,l.product_id) b ON true
    WHERE l.order_id = target AND
      (l.previous_order_id, l.previous_end, l.previous_anchor, l.previous_months)
      IS DISTINCT FROM (b.order_id, b.ends_at, b.chain_anchor, b.chain_months)
  );
$$;

-- Check the trusted price result's shape and conservation of units. Do not reprice.
CREATE FUNCTION lab.offer(p_id text,p_student text,p_quote jsonb,p_at timestamptz,p_exp timestamptz)
RETURNS text LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  v jsonb;
  catalog jsonb;
  first_line jsonb := p_quote->'lines'->0;
  coupon jsonb := nullif(p_quote->'coupon','null'::jsonb);
  bundle jsonb := nullif(p_quote->'bundle','null'::jsonb);
  original numeric := 0;
  grouped numeric := 0;
  discounted numeric := 0;
  total numeric := 0;
  n integer;
BEGIN
  IF (p_id ~ '^[^[:space:]]+$' AND p_student ~ '^[^[:space:]]+$'
      AND isfinite(p_at) AND isfinite(p_exp) AND p_at < p_exp
      AND p_quote->'ok' = 'true'::jsonb AND jsonb_typeof(p_quote->'lines') = 'array'
      AND p_quote ?& ARRAY['coupon','bundle']) IS NOT TRUE THEN RETURN 'invalid'; END IF;
  n := jsonb_array_length(p_quote->'lines');
  IF n = 0 OR (first_line->>'kind' = 'assistant' AND n <> 1)
     OR (SELECT count(DISTINCT x->>'id') <> n OR count(DISTINCT (x->>'beneficiaryId',x->>'productId')) <> n
         FROM jsonb_array_elements(p_quote->'lines') x) THEN RETURN 'invalid'; END IF;

  IF NOT lab.matches_selection('offer',p_student,p_id,p_quote,p_at) THEN RETURN 'invalid'; END IF;
  SELECT c.snapshot INTO catalog FROM lab.catalog c WHERE c.id;
  IF NOT FOUND THEN RETURN 'invalid'; END IF;

  IF bundle IS NOT NULL AND (n >= 2 AND jsonb_typeof(bundle->'id') = 'string'
     AND btrim(bundle->>'id') <> '' AND lab.units(bundle->'revision') > 0
     AND lab.units(bundle->'bps') BETWEEN 1 AND 9999
     AND jsonb_typeof(bundle->'eligibleIds') = 'array') IS NOT TRUE THEN RETURN 'invalid'; END IF;
  IF coupon IS NOT NULL AND (jsonb_typeof(coupon->'id') = 'string' AND btrim(coupon->>'id') <> ''
     AND jsonb_typeof(coupon->'code') = 'string' AND btrim(coupon->>'code') <> ''
     AND lab.units(coupon->'revision') > 0 AND lab.units(coupon->'bps') BETWEEN 1 AND 10000
     AND jsonb_typeof(coupon->'eligibleIds') = 'array'
     AND coupon->'person' IN ('null'::jsonb,to_jsonb(p_student))
     AND lab.units(coupon->'startsAtMs') <= extract(epoch FROM p_at)*1000
     AND lab.units(coupon->'endsAtMs') > extract(epoch FROM p_at)*1000
  ) IS NOT TRUE THEN RETURN 'invalid'; END IF;

  FOR v IN SELECT value FROM jsonb_array_elements(p_quote->'lines') LOOP
    IF (jsonb_typeof(v->'id') = 'string' AND v->>'id' ~ '^[^[:space:]]+$'
        AND jsonb_typeof(v->'beneficiaryId') = 'string' AND v->>'beneficiaryId' ~ '^[^[:space:]]+$'
        AND EXISTS (SELECT 1 FROM jsonb_array_elements(catalog->'items') i WHERE i =
          v - ARRAY['beneficiaryId','originalMinor','bundleDiscountMinor','couponDiscountMinor',
                    'finalMinor','renewalMinor'])
        AND jsonb_typeof(v->'productId') = 'string' AND v->>'productId' ~ '^[^[:space:]]+$'
        AND v->'enabled' = 'true'::jsonb AND lab.units(v->'revision') > 0
        AND lab.units(v->'rightsRevision') > 0
        AND (v->>'market',v->>'currency') IN (('EG','EGP'),('INTL','USD'))
        AND (v->>'market',v->>'kind',v->>'term') =
            (first_line->>'market',first_line->>'kind',first_line->>'term')
        AND (v->>'kind',v->>'term') IN (('track','month'),('track','year'),
             ('assistant','month'),('course','permanent'))
        AND lab.units(v->'amountMinor') > 0 AND v->'amountMinor' = v->'originalMinor'
        AND lab.units(v->'originalMinor') = lab.units(v->'bundleDiscountMinor')
             + lab.units(v->'couponDiscountMinor') + lab.units(v->'finalMinor')
        AND CASE WHEN v->>'term' = 'permanent' THEN v->'renewalMinor' = 'null'::jsonb
                 ELSE lab.units(v->'renewalMinor') =
                      lab.units(v->'originalMinor') - lab.units(v->'bundleDiscountMinor') END
        AND (coupon IS NULL OR (coupon->'eligibleIds') ? (v->>'id'))
        AND (bundle IS NULL OR (bundle->'eligibleIds') ? (v->>'id'))
    ) IS NOT TRUE THEN RETURN 'invalid'; END IF;
    original := original + lab.units(v->'originalMinor');
    grouped := grouped + lab.units(v->'bundleDiscountMinor');
    discounted := discounted + lab.units(v->'couponDiscountMinor');
    total := total + lab.units(v->'finalMinor');
  END LOOP;
  IF (original = lab.units(p_quote->'originalMinor') AND grouped = lab.units(p_quote->'bundleDiscountMinor')
      AND discounted = lab.units(p_quote->'couponDiscountMinor') AND total = lab.units(p_quote->'totalMinor')
      AND (grouped = 0 OR bundle IS NOT NULL) AND grouped < original
      AND (discounted = 0 OR coupon IS NOT NULL)
      AND (total = 0) = (coalesce(lab.units(coupon->'bps'),0) = 10000)
  ) IS NOT TRUE THEN RETURN 'invalid'; END IF;

  IF EXISTS (
    SELECT 1 FROM lab.orders WHERE id = p_id AND student = p_student AND state = 'offered'
      AND quote = p_quote AND offered_at = p_at AND expires_at = p_exp
  ) THEN RETURN 'offered'; END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_quote->'lines') x
    JOIN lab.grants g ON g.student = x->>'beneficiaryId' AND g.product_id = x->>'productId'
    WHERE g.kind = 'permanent' OR x->>'term' = 'permanent'
  ) THEN RETURN 'invalid'; END IF;
  INSERT INTO lab.orders(id,student,quote,total_minor,currency,coupon_id,offered_at,expires_at)
  VALUES (p_id,p_student,p_quote,total,first_line->>'currency',coupon->>'id',p_at,p_exp)
  ON CONFLICT (id) DO NOTHING;
  IF NOT FOUND THEN RETURN 'invalid'; END IF;
  INSERT INTO lab.lines(order_id,student,item_id,target_level,product_id,term,rights_revision,final_minor,
                        term_parent_id,previous_order_id,previous_end,previous_anchor,previous_months)
  SELECT p_id,x->>'beneficiaryId',x->>'id',catalog->'audience'->(x->>'id')->>'level',
         x->>'productId',x->>'term',lab.units(x->'rightsRevision'),lab.units(x->'finalMinor'),
         CASE WHEN x->>'term' IN ('month','year') THEN t.order_id ELSE b.order_id END,
         b.order_id,b.ends_at,b.chain_anchor,b.chain_months
  FROM jsonb_array_elements(p_quote->'lines') x
  LEFT JOIN LATERAL lab.balance(x->>'beneficiaryId',x->>'productId') b ON true
  LEFT JOIN LATERAL lab.term_balance(x->>'beneficiaryId',x->>'productId') t ON x->>'term' IN ('month','year');
  IF (SELECT count(*) FROM lab.lines WHERE order_id = p_id) <> n THEN
    RAISE EXCEPTION 'INCOMPLETE_LINES';
  END IF;
  RETURN 'offered';
END;
$$;

-- Owner-only re-entry. A repeatable read does not depend on the UI or on a
-- new price. The prepaid right remains valid if contradictory evidence arrives.
CREATE FUNCTION lab.order_state_at(p_student text,p_id text,stamp timestamptz) RETURNS text
LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
DECLARE
  o lab.orders%ROWTYPE;
BEGIN
  SELECT * INTO o FROM lab.orders WHERE id = p_id AND student = p_student;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF o.state = 'active' THEN RETURN 'active'; END IF;
  IF lab.open_review(p_id) IS NOT FALSE OR lab.payment_hold(p_id) IS NOT FALSE
    THEN RETURN 'review'; END IF;
  IF lab.charge_unresolved(p_id) THEN RETURN 'pending'; END IF;
  IF o.state IN ('expired','cancelled') THEN RETURN o.state; END IF;
  IF lab.retired_charge(p_id) THEN RETURN 'expired'; END IF;
  IF stamp IS NULL OR stamp < coalesce(o.accepted_at,o.offered_at) THEN RETURN 'unavailable'; END IF;
  IF stamp >= coalesce(o.payment_until,o.expires_at) THEN RETURN 'expired'; END IF;
  IF o.state = 'offered' THEN RETURN 'offered'; END IF;

  -- Refuse broken links, moved balances and a lost reservation even on a retry.
  IF o.state <> 'accepted' OR o.total_minor <= 0 OR o.payment_until IS NULL
     OR o.total_minor IS DISTINCT FROM lab.units(o.quote->'totalMinor')
     OR o.currency IS DISTINCT FROM (o.quote->'lines'->0->>'currency')
     OR o.coupon_id IS DISTINCT FROM (o.quote->'coupon'->>'id')
     OR o.total_minor IS DISTINCT FROM (SELECT sum(l.final_minor) FROM lab.lines l WHERE l.order_id=p_id)
     OR jsonb_array_length(o.quote->'lines') IS DISTINCT FROM
        (SELECT count(*) FROM lab.lines l WHERE l.order_id=p_id)
     OR (o.coupon_id IS NOT NULL AND NOT lab.holds_coupon(p_id,p_student,o.coupon_id))
     OR EXISTS (SELECT 1 FROM lab.captures WHERE order_id=p_id)
     OR EXISTS (SELECT 1 FROM lab.attempts WHERE order_id=p_id AND state <> 'failed')
     OR lab.balance_changed(p_id)
     OR EXISTS (
       SELECT 1 FROM lab.lines l WHERE l.order_id=p_id AND CASE WHEN l.student=p_student
         THEN l.target_level IS NOT NULL
         ELSE NOT EXISTS (
           SELECT 1 FROM lab.child_links c WHERE c.payer=p_student AND c.child=l.student
             AND c.active AND c.consented AND c.level=l.target_level
         ) END
     ) OR EXISTS (
       SELECT 1 FROM lab.lines wanted JOIN lab.lines held USING(student,product_id)
       WHERE wanted.order_id=p_id AND held.order_id<>p_id
         AND lab.charge_unresolved(held.order_id)
     ) THEN RETURN 'unavailable'; END IF;
  RETURN 'pay';
END;
$$;

CREATE FUNCTION lab.order_status(p_student text,p_id text) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT lab.order_state_at(p_student,p_id,(SELECT t.at_time FROM lab.test_clock t WHERE t.id));
$$;

-- A server may recover this pointer after reload. It never authorizes a new attempt.
CREATE FUNCTION lab.pending_attempt(p_student text,p_id text) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT a.attempt_id FROM lab.attempts a JOIN lab.orders o ON o.id=a.order_id
  WHERE o.id=p_id AND o.student=p_student AND a.student=p_student AND a.state='pending';
$$;

-- All starts, including direct inserts, must pass the same eligibility check.
-- Neither the caller's clock nor any caller-provided money or receipt is used.
CREATE FUNCTION lab.guard_attempt() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  ready boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.state IS DISTINCT FROM 'pending' OR NEW.start_key IS NULL
       OR length(NEW.start_key) NOT BETWEEN 1 AND 160 OR NEW.start_key ~ '[[:space:]]'
       OR num_nonnulls(NEW.attempt_id,NEW.receipt,NEW.started_at,NEW.amount,
                       NEW.currency,NEW.closed_event_id) <> 0 THEN RETURN NULL; END IF;
    SELECT w.linked,w.stamp INTO ready,NEW.started_at
    FROM lab.lock_purchase(NEW.student,NEW.order_id,NULL,'start',NULL) w;
    IF ready IS NOT TRUE OR lab.order_state_at(NEW.student,NEW.order_id,NEW.started_at) IS DISTINCT FROM 'pay'
       OR EXISTS (SELECT 1 FROM lab.attempts a
                  WHERE a.start_key=NEW.start_key)
      THEN RETURN NULL; END IF;
    SELECT o.total_minor,o.currency INTO STRICT NEW.amount,NEW.currency
    FROM lab.orders o WHERE o.id=NEW.order_id AND o.student=NEW.student;
    NEW.attempt_id := gen_random_uuid()::text;
    NEW.receipt := gen_random_uuid()::text;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.state = 'pending' AND NEW.state IN ('failed','active','review')
     AND NEW.closed_event_id IS NOT NULL
     AND (to_jsonb(OLD) - ARRAY['state','closed_event_id']) =
         (to_jsonb(NEW) - ARRAY['state','closed_event_id'])
     AND lab.attempt_outcome_proven(OLD.attempt_id,NEW.closed_event_id,NEW.state) IS TRUE
    THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'IMMUTABLE_ATTEMPT';
END;
$$;
CREATE TRIGGER guard_attempt BEFORE INSERT OR UPDATE OR DELETE ON lab.attempts
FOR EACH ROW EXECUTE FUNCTION lab.guard_attempt();

CREATE FUNCTION lab.start_attempt(p_student text,p_id text,p_key text)
RETURNS TABLE(attempt_id text,state text,created boolean)
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  fresh text;
BEGIN
  INSERT INTO lab.attempts AS a(order_id,student,start_key) VALUES(p_id,p_student,p_key)
  ON CONFLICT DO NOTHING RETURNING a.attempt_id INTO fresh;
  RETURN QUERY SELECT fresh,lab.order_status(p_student,p_id),fresh IS NOT NULL
    FROM lab.orders o WHERE o.id=p_id AND o.student=p_student;
END;
$$;

-- A capture is an output of applying a matching event, never the authorization.
CREATE FUNCTION lab.guard_capture() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' AND lab.payment_proven(NEW.order_id,NEW.receipt,NEW.amount,
                                               NEW.currency,NEW.paid_at) IS TRUE
    THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'UNVERIFIED_CAPTURE';
END;
$$;
CREATE TRIGGER guard_capture BEFORE INSERT OR UPDATE OR DELETE ON lab.captures
FOR EACH ROW EXECUTE FUNCTION lab.guard_capture();

CREATE FUNCTION lab.check_attempt_commit() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF lab.capture_proven(NEW.order_id) IS NOT TRUE THEN RAISE EXCEPTION 'INCOMPLETE_CAPTURE'; END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER complete_capture AFTER INSERT ON lab.captures
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION lab.check_attempt_commit();

-- Only the transition to active issues grants. A suppressed insert or a failed
-- calendar check aborts the entire statement, including the capture or coupon use.
CREATE FUNCTION lab.on_activation() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  completed timestamptz;
  l lab.lines%ROWTYPE;
  basis lab.grants%ROWTYPE;
  seen integer := 0;
BEGIN
  IF NEW.coupon_id IS NOT NULL AND NOT lab.holds_coupon(NEW.id,NEW.student,NEW.coupon_id)
  THEN RAISE EXCEPTION 'COUPON_NOT_RESERVED'; END IF;
  IF NEW.total_minor = 0 THEN
    IF OLD.state <> 'offered' OR NEW.coupon_id IS NULL OR
       NEW.quote->'coupon'->'bps' IS DISTINCT FROM '10000'::jsonb OR
       NEW.activated_at IS DISTINCT FROM NEW.accepted_at OR
       EXISTS (SELECT 1 FROM lab.captures WHERE order_id = NEW.id)
    THEN RAISE EXCEPTION 'MISSING_WAIVER'; END IF;
    completed := NEW.accepted_at;
  ELSE
    SELECT c.paid_at INTO completed FROM lab.captures c
    WHERE c.order_id = NEW.id AND c.amount = NEW.total_minor AND c.currency = NEW.currency
      AND lab.source_time_ok(NEW.id,c.receipt,c.paid_at,NEW.accepted_at) IS TRUE
      AND c.paid_at < NEW.payment_until AND c.paid_at <= NEW.activated_at
      AND lab.payment_proven(c.order_id,c.receipt,c.amount,c.currency,c.paid_at) IS TRUE;
    IF NOT FOUND OR OLD.state <> 'accepted' THEN RAISE EXCEPTION 'MISSING_RECEIPT'; END IF;
  END IF;
  IF lab.balance_changed(NEW.id) THEN RAISE EXCEPTION 'BALANCE_CHANGED'; END IF;

  FOR l IN SELECT * FROM lab.lines WHERE order_id = NEW.id ORDER BY student,product_id LOOP
    IF l.term = 'permanent' THEN
      INSERT INTO lab.grants(order_id,student,product_id,rights_revision,starts_at,kind)
      VALUES (NEW.id,l.student,l.product_id,l.rights_revision,NEW.activated_at,'permanent');
    ELSE
      SELECT g.* INTO basis FROM lab.grants g
      WHERE g.order_id=l.term_parent_id AND g.student=l.student AND g.product_id=l.product_id;
      IF basis.order_id IS DISTINCT FROM l.term_parent_id THEN RAISE EXCEPTION 'MISSING_TERM_PARENT'; END IF;
      INSERT INTO lab.grants(order_id,student,product_id,rights_revision,starts_at,ends_at,
                             kind,chain_anchor,chain_months)
      SELECT NEW.id,l.student,l.product_id,l.rights_revision,p.starts_at,p.ends_at,
             'timed',p.chain_anchor,p.chain_months
      FROM lab.grant_period(basis.ends_at,basis.chain_anchor,basis.chain_months,
                            l.term,completed,NEW.activated_at) p;
    END IF;
    IF NOT FOUND THEN RAISE EXCEPTION 'INCOMPLETE_GRANT'; END IF;
    seen := seen + 1;
  END LOOP;
  IF seen = 0 OR seen <> jsonb_array_length(NEW.quote->'lines') OR
     seen <> (SELECT count(*) FROM lab.grants WHERE order_id = NEW.id)
  THEN RAISE EXCEPTION 'INCOMPLETE_ORDER'; END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER activate_order AFTER UPDATE OF state ON lab.orders
FOR EACH ROW WHEN (NEW.state = 'active' AND OLD.state <> 'active')
EXECUTE FUNCTION lab.on_activation();

-- Repricing and acceptance share the lock_selection transaction and clock sample.
CREATE FUNCTION lab.accept(p_id text,p_student text,p_current jsonb,p_at timestamptz)
RETURNS text LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  o lab.orders%ROWTYPE;
  slots integer;
  occupied bigint;
  seat bigint;
  former text;
BEGIN
  IF p_student IS NULL OR p_at IS NULL OR NOT isfinite(p_at) THEN RETURN 'invalid'; END IF;
  IF NOT lab.matches_selection('accept',p_student,p_id,p_current,p_at) THEN RETURN 'stale'; END IF;
  SELECT * INTO o FROM lab.orders WHERE id = p_id AND student = p_student;
  IF NOT FOUND OR o.state = 'cancelled' OR p_at < coalesce(o.accepted_at,o.offered_at)
    THEN RETURN 'invalid'; END IF;
  IF o.quote IS DISTINCT FROM p_current THEN RETURN 'stale'; END IF;
  IF o.state IN ('active','expired') THEN RETURN o.state; END IF;
  IF o.state = 'accepted' THEN
    IF lab.open_review(p_id) IS NOT FALSE OR lab.payment_hold(p_id) IS NOT FALSE
      THEN RETURN 'busy'; END IF;
    IF lab.charge_unresolved(p_id) THEN RETURN 'pending'; END IF;
    -- A replay cannot move the hold. A timely receipt may still be in transit.
    IF p_at >= o.payment_until OR lab.retired_charge(p_id) THEN RETURN 'expired'; END IF;
    IF o.coupon_id IS NOT NULL AND NOT lab.holds_coupon(p_id,p_student,o.coupon_id)
      THEN RETURN 'invalid'; END IF;
    RETURN 'accepted';
  END IF;
  IF p_at >= o.expires_at OR (o.coupon_id IS NOT NULL AND extract(epoch FROM p_at)*1000 >=
      lab.units(o.quote->'coupon'->'endsAtMs')) THEN
    UPDATE lab.orders SET state = 'expired' WHERE id = p_id;
    RETURN 'expired';
  END IF;

  -- An open review follows its products even after cancellation or expiration.
  -- It does not invalidate a different, already accepted order.
  IF EXISTS (
    SELECT 1 FROM lab.lines wanted JOIN lab.lines held USING(product_id,student)
    WHERE wanted.order_id = p_id
      AND lab.charge_unresolved(held.order_id)
  ) THEN RETURN 'busy'; END IF;
  IF lab.balance_changed(p_id) THEN RETURN 'stale'; END IF;
  -- Only an unaccepted subscription needs a fresh quote if its calendar
  -- predecessor changed. Previously accepted terms remain independently valid.
  IF p_current->'lines'->0->>'term' IN ('month','year') AND EXISTS (
    SELECT FROM lab.lines l
    LEFT JOIN LATERAL lab.term_balance(l.student,l.product_id) t ON true
    WHERE l.order_id=p_id AND l.term_parent_id IS DISTINCT FROM t.order_id
  ) THEN RETURN 'stale'; END IF;
  IF EXISTS (
    SELECT 1 FROM lab.orders other WHERE other.state = 'accepted'
      AND ((other.payment_until > p_at AND NOT lab.retired_charge(other.id))
           OR lab.charge_unresolved(other.id))
      AND ((other.student = p_student AND other.coupon_id = o.coupon_id)
           OR lab.same_purchase(p_id,other.id))
  ) THEN RETURN 'busy'; END IF;

  IF o.coupon_id IS NOT NULL THEN
    SELECT capacity INTO slots FROM lab.coupons WHERE id = o.coupon_id;
    IF NOT FOUND OR slots = 0 THEN RETURN 'unavailable'; END IF;

    -- Count all claims after the coupon lock, including expired holds awaiting
    -- transfer. A lower capacity never invalidates an existing assignment.
    SELECT count(*) INTO occupied FROM lab.uses WHERE coupon_id = o.coupon_id;
    IF occupied > slots THEN RETURN 'unavailable'; END IF;

    -- Reuse an expiring claim of this owner first. Never displace a paid claim.
    SELECT h.slot_no,h.order_id INTO seat,former FROM lab.held_slots h
    WHERE h.coupon_id = o.coupon_id AND h.student = p_student;
    IF FOUND THEN
      IF NOT EXISTS (
        SELECT 1 FROM lab.orders WHERE id = former AND state = 'accepted'
          AND (payment_until <= p_at OR lab.retired_charge(former))
      ) OR lab.charge_unresolved(former)
        OR EXISTS (SELECT 1 FROM lab.captures WHERE order_id = former)
      THEN RETURN 'unavailable'; END IF;
    ELSIF occupied < slots THEN
      -- An empty number can be assigned only when the count can increase.
      SELECT min(x.n) INTO seat FROM (
        SELECT 1::bigint AS n UNION ALL
        SELECT slot_no + 1 FROM lab.held_slots WHERE coupon_id = o.coupon_id
      ) x WHERE NOT EXISTS (
        SELECT 1 FROM lab.held_slots h WHERE h.coupon_id = o.coupon_id AND h.slot_no = x.n
      );
      IF seat IS NULL THEN RETURN 'unavailable'; END IF;
    ELSE
      -- At capacity only a one-for-one transfer is possible, even across gaps.
      SELECT h.slot_no,h.order_id INTO seat,former
      FROM lab.held_slots h JOIN lab.orders old_order ON old_order.id = h.order_id
      WHERE h.coupon_id = o.coupon_id
        AND old_order.state = 'accepted'
        AND (old_order.payment_until <= p_at OR lab.retired_charge(old_order.id))
        AND NOT lab.charge_unresolved(h.order_id)
        AND NOT EXISTS (SELECT 1 FROM lab.captures WHERE order_id = h.order_id)
      ORDER BY old_order.payment_until,h.slot_no LIMIT 1;
      IF NOT FOUND THEN RETURN 'unavailable'; END IF;
    END IF;
  END IF;

  -- Expire only superseded holds, including overlapping lines under other payers.
  WITH expired AS (
    UPDATE lab.orders old_order SET state = 'expired'
    WHERE old_order.state = 'accepted'
      AND (old_order.payment_until <= p_at OR lab.retired_charge(old_order.id))
      AND ((old_order.student = p_student AND old_order.coupon_id = o.coupon_id)
           OR lab.same_purchase(p_id,old_order.id))
      AND NOT lab.charge_unresolved(old_order.id)
      AND NOT EXISTS (SELECT 1 FROM lab.captures WHERE order_id = old_order.id)
    RETURNING id
  )
  DELETE FROM lab.uses u USING expired e WHERE u.order_id = e.id;

  IF o.coupon_id IS NOT NULL THEN
    -- Transfer just the live slot, without writing or locking another student's order.
    IF former IS NOT NULL THEN DELETE FROM lab.uses WHERE order_id = former; END IF;
    INSERT INTO lab.coupon_slots(order_id,coupon_id,student,slot_no,generation,assigned_at)
    SELECT p_id,o.coupon_id,p_student,seat,coalesce(max(h.generation),0)+1,p_at
    FROM lab.coupon_slots h WHERE h.coupon_id = o.coupon_id AND h.slot_no = seat;
    INSERT INTO lab.uses(order_id,coupon_id,student) VALUES (p_id,o.coupon_id,p_student);
    IF NOT FOUND THEN RAISE EXCEPTION 'COUPON_NOT_RESERVED'; END IF;
  END IF;
  UPDATE lab.orders SET accepted_at = p_at, payment_until = expires_at,
    state = CASE WHEN total_minor = 0 THEN 'active' ELSE 'accepted' END,
    activated_at = CASE WHEN total_minor = 0 THEN p_at END
  WHERE id = p_id AND state = 'offered' RETURNING * INTO o;
  IF NOT FOUND THEN RAISE EXCEPTION 'ACCEPTANCE_NOT_RECORDED'; END IF;
  RETURN o.state;
END;
$$;

CREATE FUNCTION lab.cancel(p_id text,p_student text,p_at timestamptz)
RETURNS text LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  o lab.orders%ROWTYPE;
  observed_at timestamptz;
BEGIN
  IF p_student IS NULL OR p_at IS NULL OR NOT isfinite(p_at) THEN RETURN 'invalid'; END IF;
  SELECT w.stamp INTO observed_at FROM lab.lock_purchase(p_student,p_id,NULL,'cancel',NULL) w;
  IF NOT FOUND THEN RETURN 'invalid'; END IF;
  SELECT * INTO STRICT o FROM lab.orders WHERE id = p_id AND student = p_student;
  IF lab.charge_unresolved(p_id) OR EXISTS (SELECT 1 FROM lab.captures WHERE order_id = p_id)
     OR lab.retired_charge(p_id) THEN RETURN 'invalid'; END IF;
  IF o.state = 'cancelled' AND o.cancelled_at = observed_at THEN RETURN 'cancelled'; END IF;
  IF o.state <> 'accepted' OR observed_at < o.accepted_at OR observed_at >= o.payment_until OR
     (o.coupon_id IS NOT NULL AND NOT lab.holds_coupon(p_id,p_student,o.coupon_id))
  THEN RETURN 'invalid'; END IF;
  UPDATE lab.orders SET state = 'cancelled',cancelled_at = observed_at WHERE id = p_id;
  DELETE FROM lab.uses WHERE order_id = p_id;
  RETURN 'cancelled';
END;
$$;

CREATE FUNCTION lab.settle(p_id text,p_student text,p_receipt text,p_amount bigint,
                           p_currency text,p_paid timestamptz,p_at timestamptz)
RETURNS text LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  o lab.orders%ROWTYPE;
  retained lab.captures%ROWTYPE;
  issue text;
  valid_links boolean;
  observed_at timestamptz;
BEGIN
  IF p_student IS NULL OR p_at IS NULL OR NOT isfinite(p_at) THEN RETURN 'invalid'; END IF;
  SELECT w.linked,w.stamp INTO valid_links,observed_at
  FROM lab.lock_purchase(p_student,p_id,NULL,'settle',p_receipt) w;
  IF NOT FOUND OR p_paid > observed_at THEN RETURN 'invalid'; END IF;
  -- Recheck after every wait, including a receipt already used on another account.
  SELECT * INTO o FROM lab.orders WHERE id = p_id AND student = p_student;
  IF NOT FOUND OR o.state = 'offered' OR observed_at < o.offered_at THEN RETURN 'invalid'; END IF;
  SELECT * INTO retained FROM lab.captures WHERE receipt = p_receipt;
  IF o.total_minor = 0 AND o.state = 'active' AND p_amount = 0 AND p_currency = o.currency
      AND p_receipt IS NULL AND p_paid IS NULL THEN RETURN 'active'; END IF;
  IF o.state = 'active' AND retained.order_id = p_id AND retained.amount = p_amount
     AND retained.currency = p_currency AND retained.paid_at = p_paid AND observed_at >= p_paid
  THEN RETURN 'active'; END IF;

  IF o.total_minor > 0 AND lab.payment_proven(p_id,p_receipt,p_amount,p_currency,p_paid) IS NOT TRUE
    THEN RETURN 'invalid'; END IF;
  IF o.state IN ('expired','cancelled') THEN issue := o.state;
  ELSIF o.total_minor = 0 THEN issue := 'waived';
  ELSIF p_receipt IS NULL OR btrim(p_receipt) = '' THEN issue := 'missing_receipt';
  ELSIF o.state = 'active' OR retained.order_id IS NOT NULL THEN issue := 'receipt_conflict';
  ELSIF p_amount IS DISTINCT FROM o.total_minor OR p_currency IS DISTINCT FROM o.currency
    THEN issue := 'amount_or_currency';
  ELSIF p_paid IS NULL OR NOT isfinite(p_paid) OR
        lab.source_time_ok(p_id,p_receipt,p_paid,o.accepted_at) IS NOT TRUE OR
        p_paid >= o.payment_until THEN issue := 'payment_time';
  ELSIF o.coupon_id IS NOT NULL AND NOT lab.holds_coupon(p_id,p_student,o.coupon_id)
    THEN issue := 'slot_transferred';
  -- A prior failure's late contradiction stays on file, but cannot cancel
  -- a separately proven charge already started before the contradiction.
  -- At equal clock values the order lock serializes start and event intake:
  -- start rejects any previously saved unresolved event or review.
  -- The only other authorization is an exact, independently reviewed grant
  -- decision created in this transaction. It never reopens the attempt.
  ELSIF NOT lab.grant_authorized(p_id,p_receipt,p_amount,p_currency,p_paid) AND EXISTS (
    -- Test every received claim, including resolved ones. A legacy row can
    -- describe several incoming receipts, and must itself still be explained.
    WITH eligible AS (
      SELECT d.* FROM lab.review_evidence d
      JOIN lab.attempts f ON f.attempt_id = d.attempt_id AND f.order_id = d.order_id
                         AND f.receipt = d.receipt
      JOIN lab.attempts a ON a.order_id = f.order_id AND a.receipt = p_receipt
      WHERE d.order_id = p_id AND f.state = 'failed' AND f.receipt <> p_receipt
        AND a.state = 'pending'
        AND f.started_at <= a.started_at AND a.started_at <= d.received_at
        AND (
          (d.reason IN ('attempt_conflict','amount_or_currency','payment_time') AND EXISTS (
            SELECT 1 FROM lab.events e
            WHERE e.attempt_id = d.attempt_id AND e.outcome = 'review'
              AND (e.receipt,e.status,e.amount,e.currency,e.occurred_at,e.received_at) =
                  (d.receipt,d.status,d.amount,d.currency,d.occurred_at,d.received_at)
          )) OR (d.reason = 'event_id_conflict' AND EXISTS (
            SELECT 1 FROM lab.event_conflicts c
            WHERE c.attempt_id = d.attempt_id
              AND (c.receipt,c.status,c.amount,c.currency,c.occurred_at,c.received_at) =
                  (d.receipt,d.status,d.amount,d.currency,d.occurred_at,d.received_at)
          ))
        )
    )
    SELECT 1 FROM lab.review_evidence d
    WHERE (d.order_id = p_id OR d.receipt = p_receipt)
      AND NOT EXISTS (SELECT 1 FROM eligible x WHERE x.evidence_key = d.evidence_key)
    UNION ALL
    SELECT 1 FROM lab.reviews r
    WHERE (r.order_id = p_id OR r.receipt = p_receipt) AND NOT EXISTS (
      SELECT 1 FROM eligible x
      WHERE (x.order_id,x.receipt,x.amount,x.currency,x.occurred_at,x.received_at,x.reason) =
            (r.order_id,r.receipt,r.amount,r.currency,r.paid_at,r.received_at,r.reason)
    )
  ) THEN issue := 'unresolved';
  ELSIF NOT valid_links THEN issue := 'beneficiary_link';
  ELSIF lab.balance_changed(p_id) THEN issue := 'balance_changed';
  END IF;
  IF issue IS NOT NULL THEN
    INSERT INTO lab.reviews(order_id,receipt,amount,currency,paid_at,received_at,reason)
    VALUES(p_id,p_receipt,p_amount,p_currency,p_paid,observed_at,issue)
    ON CONFLICT (order_id,receipt,amount,currency,paid_at) DO NOTHING;
    RETURN 'review';
  END IF;

  INSERT INTO lab.captures(order_id,receipt,amount,currency,paid_at)
  VALUES (p_id,p_receipt,p_amount,p_currency,p_paid);
  IF NOT FOUND THEN RAISE EXCEPTION 'RECEIPT_NOT_RECORDED'; END IF;
  UPDATE lab.orders SET state = 'active', activated_at = observed_at
  WHERE id = p_id AND state = 'accepted';
  IF NOT FOUND THEN RAISE EXCEPTION 'ACTIVATION_NOT_RECORDED'; END IF;
  RETURN 'active';
END;
$$;
