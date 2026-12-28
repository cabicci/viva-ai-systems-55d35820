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
