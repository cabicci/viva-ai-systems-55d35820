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
        WHEN EXISTS (
          SELECT 1 FROM lab.renewal_reservations r
          JOIN owned o ON o.student = r.student AND o.plan = r.plan
        ) THEN 'wait'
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
