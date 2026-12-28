CREATE TABLE lab.plan_lessons (
  plan text NOT NULL,
  lesson text NOT NULL,
  PRIMARY KEY (plan, lesson)
);

-- The receipt follows only its own replacement chain. A subsequent purchase
-- with the same plan is a different receipt. Its action is reported separately.
CREATE FUNCTION lab.read_order(p_actor text, p_order text, p_lesson text, p_now timestamptz)
RETURNS TABLE (
  order_id text, student text, plan text, lesson text,
  amount integer, currency text, term text,
  starts_at timestamptz, ends_at timestamptz, state text, replaced_by text,
  action text, under_review boolean, declined boolean,
  current_id text, covered boolean, access_until timestamptz, can_purchase_again boolean,
  paid_at timestamptz, previous_paid_id text
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog AS $$
  WITH RECURSIVE successors AS (
    SELECT r.order_id, r.student, r.plan, r.replaced_by
    FROM lab.orders r
    WHERE r.order_id = p_order AND r.buyer = p_actor AND r.student = p_actor
    UNION
    SELECT n.order_id, n.student, n.plan, n.replaced_by
    FROM successors s JOIN lab.orders n ON n.order_id = s.replaced_by
    WHERE n.student = s.student AND n.plan = s.plan AND n.buyer = p_actor
  )
  SELECT o.order_id, o.student, o.plan, l.lesson, o.amount, o.currency, o.term,
         g.starts_at, g.ends_at, lab.payment_state(o.order_id, p_now), o.replaced_by,
         d.action, d.under_review, d.declined, d.current_id, d.covered, d.access_until,
         d.can_purchase_again, o.paid_at, o.previous_paid_id
  FROM successors s JOIN lab.orders o ON o.order_id = s.order_id
  JOIN lab.plan_lessons l ON l.plan = o.plan AND l.lesson = p_lesson
  LEFT JOIN lab.grants g ON g.order_id = o.order_id AND o.completed_at IS NOT NULL
  CROSS JOIN lab.order_action(p_actor, p_order, p_now) d
  WHERE s.replaced_by IS NULL AND o.student = p_actor AND o.buyer = p_actor;
$$;

-- Feed these individual periods to readPersonalCoverage, with order_id as
-- the stable grant ID. No lesson mapping or no ownership means zero rows.
CREATE FUNCTION lab.read_grants(p_actor text, p_order text, p_lesson text)
RETURNS TABLE (
  order_id text, student text, plan text, lesson text,
  starts_at timestamptz, ends_at timestamptz
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog AS $$
  SELECT o.order_id, o.student, o.plan, l.lesson, g.starts_at, g.ends_at
  FROM lab.orders requested
  JOIN lab.orders o ON o.student = requested.student AND o.plan = requested.plan
  JOIN lab.plan_lessons l ON l.plan = o.plan AND l.lesson = p_lesson
  JOIN lab.grants g ON g.order_id = o.order_id
  WHERE requested.order_id = p_order AND requested.buyer = p_actor
    AND requested.student = p_actor AND o.buyer = p_actor AND btrim(p_actor) <> ''
    AND o.completed_at IS NOT NULL
  ORDER BY g.starts_at, o.order_id;
$$;
