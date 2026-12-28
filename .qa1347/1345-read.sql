-- Isolated lesson bodies. The server supplies the session, active profile and time.
CREATE TABLE lab.samples (
  lesson_id text PRIMARY KEY,
  body text NOT NULL,
  published boolean NOT NULL
);

CREATE TABLE lab.lesson_map (
  lesson_id text NOT NULL,
  product_id text NOT NULL,
  rights_revision bigint NOT NULL,
  kind text NOT NULL CHECK (kind IN ('track','course')),
  level text,
  PRIMARY KEY (lesson_id,product_id,rights_revision)
);

-- No child profile means personal access only. A selected profile never falls back
-- to the payer's own grant. Every denial returns the same NULL without a reason.
CREATE FUNCTION lab.lesson(
  p_actor text, p_active_child text, p_lesson text, p_now timestamptz, p_complete boolean
) RETURNS text
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = pg_catalog AS $lesson$
  SELECT s.body
  FROM lab.samples s
  WHERE s.lesson_id = p_lesson AND s.published
    AND btrim(p_actor) <> '' AND btrim(p_lesson) <> '' AND isfinite(p_now)
    AND EXISTS (
      SELECT 1
      FROM lab.lesson_map m
      CROSS JOIN LATERAL lab.periods(coalesce(p_active_child,p_actor),m.product_id,p_complete) p
      JOIN lab.lines l ON l.order_id = p.order_id AND l.product_id = p.product_id
        AND l.student = coalesce(p_active_child,p_actor)
        AND l.rights_revision = m.rights_revision
      JOIN lab.orders o ON o.id = l.order_id AND o.state = 'active'
      WHERE m.lesson_id = s.lesson_id AND p.product_id = m.product_id
        AND p.starts_at <= p_now
        AND ((m.kind = 'track' AND p.status = 'timed' AND p_now < p.ends_at)
          OR (m.kind = 'course' AND p.status = 'permanent' AND p.ends_at IS NULL))
        -- A timed assistant grant is not a course or track. Use the purchased
        -- item from this beneficiary's immutable quote, not the current catalog.
        AND EXISTS (
          SELECT 1 FROM jsonb_array_elements(o.quote->'lines') AS v(line)
          WHERE v.line->>'id' = l.item_id AND v.line->>'beneficiaryId' = l.student
            AND v.line->>'productId' = l.product_id AND v.line->>'kind' = m.kind
        )
        AND (
          (p_active_child IS NULL AND o.student = p_actor
            AND l.target_level IS NULL AND m.level IS NULL)
          OR
          (p_active_child IS NOT NULL AND btrim(p_active_child) <> ''
            AND p_active_child <> p_actor AND l.student <> o.student
            AND btrim(l.target_level) <> '' AND m.level = l.target_level
            AND EXISTS (
              SELECT 1 FROM lab.child_links c
              WHERE c.payer = p_actor AND c.child = l.student
                AND c.active AND c.consented AND c.level = l.target_level
            ))
        )
    );
$lesson$;
