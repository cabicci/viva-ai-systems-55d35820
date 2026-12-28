-- Isolated personal-month fixture. The link never establishes the caller's identity.
CREATE TABLE lab.invitations (
  reference text PRIMARY KEY CHECK (length(reference) BETWEEN 1 AND 120
                                    AND reference !~ '[[:space:]]'),
  code text UNIQUE NOT NULL REFERENCES lab.coupons(code),
  student text NOT NULL CHECK (length(student) BETWEEN 1 AND 120 AND student !~ '[[:space:]]'),
  CHECK (reference <> code)
);

CREATE TRIGGER immutable_invitation BEFORE UPDATE OR DELETE ON lab.invitations
FOR EACH ROW EXECUTE FUNCTION lab.reject_snapshot_change();

-- Provision once, before the first offer. A previously ordinary coupon cannot
-- retroactively turn a purchase into an invitation.
CREATE FUNCTION lab.bind_invitation() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  PERFORM 1 FROM lab.coupons c
    WHERE c.code = NEW.code AND c.capacity = 1 AND c.eligible_students = ARRAY[NEW.student]
      AND (c.plan, c.market, c.term, c.currency) = ('pro', 'EG', 'month', 'EGP')
    FOR UPDATE;
  IF NOT FOUND OR EXISTS (SELECT 1 FROM lab.coupon_quotes WHERE code = NEW.code) THEN
    RAISE EXCEPTION 'INVALID_PERSONAL_INVITATION';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER bind_invitation BEFORE INSERT ON lab.invitations
FOR EACH ROW EXECUTE FUNCTION lab.bind_invitation();

-- Withdrawal and expiry still use the existing coupon rules. Never broaden
-- eligibility, move the invite to another product or increase its capacity.
CREATE FUNCTION lab.protect_invitation_scope() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM lab.invitations WHERE code = OLD.code) AND
     (NEW.eligible_students, NEW.capacity, NEW.plan, NEW.market, NEW.term, NEW.currency)
       IS DISTINCT FROM
     (OLD.eligible_students, OLD.capacity, OLD.plan, OLD.market, OLD.term, OLD.currency) THEN
    RAISE EXCEPTION 'IMMUTABLE_INVITATION_SCOPE';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER protect_invitation_scope BEFORE UPDATE ON lab.coupons
FOR EACH ROW EXECUTE FUNCTION lab.protect_invitation_scope();

-- check_coupon_reservation already locks the coupon and checks capacity,
-- the revision and eligibility. Check the exact order after that guard.
CREATE FUNCTION lab.require_invitation_waiver() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM lab.invitations WHERE code = NEW.code) AND NOT EXISTS (
    SELECT 1 FROM lab.invitations i
    JOIN lab.coupon_quotes b ON b.code = i.code AND b.student = i.student
    JOIN lab.orders o ON o.quote_id = b.quote_id AND o.student = i.student
    WHERE i.code = NEW.code AND i.student = NEW.student AND o.order_id = NEW.order_id
      AND o.quote_id = NEW.quote_id AND o.buyer = i.student
      AND o.amount = 0 AND o.original_minor = b.discount_minor
  ) THEN
    RAISE EXCEPTION 'INVITATION_REQUIRES_WAIVER';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER require_invitation_waiver BEFORE INSERT ON lab.coupon_reservations
FOR EACH ROW EXECUTE FUNCTION lab.require_invitation_waiver();

-- Isolated overrides of 1305-schema.sql lines 184-232, after the invitation table exists.
-- The catalog price and revision must still match when the owner confirms the quote.
-- Personal invitations use the same three-minute limit as the month issuer and proof reader.
CREATE OR REPLACE FUNCTION lab.valid_coupon_quote(p_quote text, at_ms bigint, skip_id text)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1 FROM lab.quotes q JOIN lab.coupon_quotes b USING (quote_id)
    JOIN lab.coupons c ON c.code = b.code
    LEFT JOIN lab.invitations i ON i.code = c.code
    JOIN lab.terms t ON (t.product_id,t.market,t.term) = (q.product_id,q.market,q.term)
    WHERE q.quote_id = p_quote AND b.student = q.student AND q.buyer = q.student
      AND (q.product_id,q.plan,q.market,q.term,q.currency) = ('pro','pro','EG','month','EGP')
      AND (t.plan,t.revision,t.amount,t.currency) = (q.plan,q.revision,q.original_minor,q.currency)
      AND (c.plan,c.market,c.term,c.currency) = (q.plan,q.market,q.term,q.currency)
      AND (c.revision,c.starts_at_ms,c.ends_at_ms) = (b.revision,b.starts_at_ms,b.ends_at_ms)
      AND CASE WHEN i.code IS NULL THEN b.discount_minor = c.discount_minor
               ELSE i.student = q.student AND c.capacity = 1
                 AND c.eligible_students = ARRAY[i.student]
                 AND t.revision > 0 AND t.amount > 0
                 AND b.discount_minor = q.original_minor AND q.amount = 0
                 AND q.expires_at_ms = least(q.issued_at_ms + 180000, b.ends_at_ms)
          END
      AND c.enabled AND q.student = ANY(c.eligible_students)
      AND c.starts_at_ms <= q.issued_at_ms AND q.issued_at_ms <= at_ms
      AND at_ms < c.ends_at_ms AND at_ms < q.expires_at_ms
      AND q.amount = q.original_minor - b.discount_minor AND q.amount >= 0
      AND lab.coupon_room(c,q.student,skip_id)
  )
$$;

CREATE OR REPLACE FUNCTION lab.issue_coupon_quote(owner_id text, p_code text, at_ms bigint, expiry bigint)
RETURNS text LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  t lab.terms%ROWTYPE;
  c lab.coupons%ROWTYPE;
  recipient text;
  discount integer;
  skip_id text;
  id text := gen_random_uuid()::text;
BEGIN
  SELECT * INTO t FROM lab.terms WHERE product_id='pro' AND plan='pro' AND market='EG'
    AND term='month' AND currency='EGP' AND revision > 0 AND amount > 0 FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO c FROM lab.coupons WHERE code=p_code AND enabled
    AND (plan,market,term,currency)=(t.plan,t.market,t.term,t.currency)
    AND owner_id=ANY(eligible_students)
    AND starts_at_ms <= at_ms AND at_ms < ends_at_ms FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  -- Look up the binding by code alone, then reject any mismatch with its recipient.
  SELECT i.student INTO recipient FROM lab.invitations i WHERE i.code = c.code;
  IF FOUND THEN
    IF recipient IS DISTINCT FROM owner_id OR c.capacity <> 1
       OR c.eligible_students IS DISTINCT FROM ARRAY[recipient]
       OR expiry IS NULL OR least(expiry,c.ends_at_ms) <> least(at_ms + 180000,c.ends_at_ms)
    THEN RETURN NULL; END IF;
    discount := t.amount;
  ELSE
    IF c.discount_minor > t.amount THEN RETURN NULL; END IF;
    discount := c.discount_minor;
  END IF;

  SELECT order_id INTO skip_id FROM lab.orders WHERE student=owner_id AND buyer=owner_id
    AND plan=t.plan AND completed_at IS NULL AND replaced_by IS NULL;
  IF NOT lab.coupon_room(c,owner_id,skip_id) THEN RETURN NULL; END IF;

  INSERT INTO lab.quotes(product_id,plan,market,term,revision,currency,amount,
                         quote_id,buyer,student,expires_at_ms,original_minor,issued_at_ms)
  VALUES(t.product_id,t.plan,t.market,t.term,t.revision,t.currency,t.amount-discount,
         id,owner_id,owner_id,least(expiry,c.ends_at_ms),t.amount,at_ms);
  INSERT INTO lab.coupon_quotes VALUES(id,c.code,c.revision,discount,owner_id,
                                       c.starts_at_ms,c.ends_at_ms);
  RETURN id;
END;
$$;
