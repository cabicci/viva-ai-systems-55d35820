-- Synthetic history of actual free access. All boundaries use [start,end).
-- A NULL end is an ongoing window, never a forecast of its closing time.
CREATE TABLE lab.windows (
  id text PRIMARY KEY,
  scope text NOT NULL CHECK (scope IN ('platform','track','course')),
  product_id text,
  starts_at timestamptz NOT NULL CHECK (isfinite(starts_at)),
  ends_at timestamptz,
  includes_assistant boolean NOT NULL DEFAULT false,
  CHECK ((scope = 'platform') = (product_id IS NULL)),
  CHECK (product_id IS NULL OR btrim(product_id) <> ''),
  CHECK (NOT includes_assistant OR scope = 'platform'),
  CHECK (ends_at IS NULL OR (isfinite(ends_at) AND starts_at < ends_at))
);

CREATE FUNCTION lab.periods(p_student text, p_product text, p_complete boolean)
RETURNS TABLE (
  order_id text, product_id text, starts_at timestamptz, ends_at timestamptz, status text
)
LANGUAGE plpgsql STABLE SECURITY INVOKER
SET search_path = pg_catalog
-- Interval addition here measures elapsed time. Calendar arithmetic names Cairo explicitly.
SET timezone = 'UTC' AS $$
DECLARE
  cairo constant text := 'Africa/Cairo';
  item record;
  computed record;
  coverage tstzmultirange;
  span tstzrange;
  prior_end timestamptz;
  cutoff timestamptz;
  elapsed_end timestamptz;
  local_end timestamptz;
  anchor_at timestamptz;
  months integer;
  waiting boolean := false;
BEGIN
  -- Bind the beneficiary to the grant and its exact line. The payer supplies
  -- no identity here. Only activated orders can contribute a period.
  FOR item IN
    WITH RECURSIVE source_rows AS (
      SELECT l.order_id AS oid, l.previous_order_id AS parent_id, l.term_parent_id, l.term,
             l.previous_end, l.previous_anchor, l.previous_months,
             g.order_id AS granted, g.kind, g.starts_at AS original_start,
             g.ends_at AS original_end, g.chain_anchor, g.chain_months,
             o.activated_at AS available_at, coalesce(c.paid_at,o.accepted_at) AS completed_at,
             q.category, o.total_minor,
             q.matches = 1 AND isfinite(o.activated_at) AND
               CASE WHEN o.total_minor = 0 THEN
                 c.order_id IS NULL AND o.activated_at = o.accepted_at
                 AND o.quote->'coupon'->'bps' = '10000'::jsonb
                 AND EXISTS (SELECT 1 FROM lab.uses u
                             WHERE u.order_id = o.id AND u.coupon_id = o.coupon_id
                               AND u.student = o.student)
               ELSE
                 c.amount = o.total_minor AND c.currency = o.currency
                 AND lab.source_time_ok(o.id,c.receipt,c.paid_at,o.accepted_at) IS TRUE
                 AND c.paid_at < o.payment_until
                 AND c.paid_at <= o.activated_at
               END AS evidenced
      FROM lab.lines l
      JOIN lab.orders o ON o.id = l.order_id AND o.state = 'active'
      LEFT JOIN lab.grants g ON g.order_id = l.order_id AND g.product_id = l.product_id
        AND g.student = l.student AND g.rights_revision = l.rights_revision
      LEFT JOIN lab.captures c ON c.order_id = o.id
      CROSS JOIN LATERAL (
        SELECT count(*) AS matches, min(v.line->>'kind') AS category
        FROM jsonb_array_elements(o.quote->'lines') AS v(line)
        WHERE v.line->>'beneficiaryId' = l.student AND v.line->>'productId' = l.product_id
          AND v.line->>'id' = l.item_id AND v.line->>'term' = l.term
          AND lab.units(v.line->'rightsRevision') = l.rights_revision
          AND lab.units(v.line->'finalMinor') = l.final_minor
      ) q
      WHERE l.student = p_student AND l.product_id = p_product
    ), chain AS (
      -- Each line has at most one parent. A cycle has no path from a root.
      SELECT s.oid, 1 AS pos FROM source_rows s WHERE s.parent_id IS NULL
      UNION ALL
      SELECT s.oid, prev.pos + 1 FROM chain prev JOIN source_rows s ON s.parent_id = prev.oid
    ), checked AS (
      SELECT s.*, path.pos,
             s.evidenced AND s.granted IS NOT NULL AND
             CASE WHEN s.term = 'permanent' THEN
               s.category = 'course' AND s.kind = 'permanent' AND s.parent_id IS NULL
               AND s.original_start = s.available_at AND s.term_parent_id IS NULL
             ELSE
               s.kind = 'timed' AND (s.category = 'track' OR
                 (s.category = 'assistant' AND s.term = 'month'))
               AND (s.parent_id,s.previous_end,s.previous_anchor,s.previous_months)
                 IS NOT DISTINCT FROM (prev.oid,prev.original_end,prev.chain_anchor,prev.chain_months)
               AND s.term_parent_id IS NOT DISTINCT FROM basis.oid
               AND (s.term_parent_id IS NULL OR earlier.pos < path.pos)
               AND (s.original_start,s.original_end,s.chain_anchor,s.chain_months)
                 IS NOT DISTINCT FROM (base.starts_at,base.ends_at,base.chain_anchor,base.chain_months)
             END AS valid
      FROM source_rows s
      LEFT JOIN chain path ON path.oid = s.oid
      LEFT JOIN source_rows prev ON prev.oid = s.parent_id
      -- Verify the unbroken historical chain and the separately frozen
      -- calendar promise before applying any later end to a specific receipt.
      LEFT JOIN source_rows basis ON basis.oid = s.term_parent_id
      LEFT JOIN chain earlier ON earlier.oid = basis.oid
      LEFT JOIN LATERAL lab.grant_period(basis.original_end,basis.chain_anchor,basis.chain_months,
                                        s.term,s.completed_at,s.available_at) base ON true
    ), audit AS (
      -- A missing parent or cycle loses a position. Branches and multiple roots share one.
      SELECT count(DISTINCT v.pos) = count(*) AND count(DISTINCT v.category) = 1
             AND bool_and(v.valid IS TRUE) AS intact
      FROM checked v
    )
    SELECT v.*, a.intact FROM checked v CROSS JOIN audit a
    WHERE v.granted IS NOT NULL ORDER BY v.pos
  LOOP
    order_id := item.oid;
    product_id := p_product;
    starts_at := NULL;
    ends_at := NULL;
    IF NOT item.intact OR (item.kind = 'timed' AND p_complete IS NOT TRUE) THEN
      status := 'review';
    ELSIF item.kind = 'permanent' THEN
      starts_at := item.original_start;
      status := 'permanent';
    ELSE
      cutoff := CASE WHEN item.term IN ('month','year') AND item.total_minor > 0
                     THEN lab.subscription_refund_at(item.oid) END;
      -- A refunded future term has no active instant. It must not replace
      -- the preceding balance, calendar anchor or open pause.
      IF waiting THEN
        IF cutoff IS NULL THEN
          status := 'paused';
        ELSE
          starts_at := cutoff;
          ends_at := cutoff;
          status := 'timed';
        END IF;
        RETURN NEXT;
        CONTINUE;
      END IF;
      IF coverage IS NULL THEN
        -- Merge duplicates, overlap and abutting windows once for this product.
        SELECT coalesce(range_agg(tstzrange(w.starts_at,w.ends_at,'[)')), '{}'::tstzmultirange)
        INTO coverage FROM lab.windows w
        WHERE (w.scope = 'platform' AND (item.category = 'track' OR w.includes_assistant))
           OR (w.scope = 'track' AND item.category = 'track' AND w.product_id = p_product);
      END IF;

      -- An existing promise keeps its recorded start. A new offer made after
      -- the refund already uses the remaining calendar balance in its grant.
      starts_at := greatest(prior_end,item.original_start);
      IF coverage @> starts_at THEN
        -- A term that has not begun waits for the first uncovered instant.
        SELECT upper(r.segment) INTO starts_at FROM unnest(coverage) AS r(segment)
        WHERE r.segment @> starts_at;
        waiting := starts_at IS NULL;
      END IF;

      IF cutoff IS NOT NULL AND (waiting OR cutoff <= starts_at) THEN
        waiting := false;
        starts_at := cutoff;
        ends_at := cutoff;
        status := 'timed';
        RETURN NEXT;
        CONTINUE;
      END IF;

      IF NOT waiting THEN
        IF starts_at = item.original_start THEN
          -- The verified grant already carries its calendar anchor and any delay protection.
          local_end := item.original_end;
          elapsed_end := item.original_end;
          anchor_at := item.chain_anchor;
          months := item.chain_months;
        ELSE
          -- Rebase the calendar without inferring a second promise from a shifted predecessor.
          SELECT * INTO STRICT computed
          FROM lab.grant_period(prior_end,anchor_at,months,item.term,starts_at,starts_at);
          anchor_at := computed.chain_anchor;
          months := computed.chain_months;

          -- Fixture assumption: the recorded interval is a proven minimum in both clocks.
          -- Never shorten that promise or add it on top of the new calendar term.
          local_end := greatest(computed.ends_at,
            ((starts_at AT TIME ZONE cairo) + ((item.original_end AT TIME ZONE cairo)
               - (item.original_start AT TIME ZONE cairo))) AT TIME ZONE cairo);
          elapsed_end := greatest(computed.ends_at, starts_at + (item.original_end - item.original_start));
        END IF;

        -- Either clock may reach another window, but neither inherits the other's adjustment.
        FOR span IN SELECT r.segment FROM unnest(coverage) AS r(segment)
                    WHERE lower(r.segment) > starts_at ORDER BY lower(r.segment)
        LOOP
          EXIT WHEN lower(span) >= greatest(local_end,elapsed_end);
          IF upper_inf(span) THEN
            waiting := true;
            EXIT;
          END IF;
          local_end := ((upper(span) AT TIME ZONE cairo)
            + greatest(interval '0', (local_end AT TIME ZONE cairo) - (lower(span) AT TIME ZONE cairo)))
            AT TIME ZONE cairo;
          elapsed_end := upper(span) + greatest(interval '0', elapsed_end - lower(span));
        END LOOP;
        IF NOT waiting THEN ends_at := greatest(local_end,elapsed_end); END IF;
      END IF;
      -- Clip the effective period once, including a term paused after it
      -- began. A late confirmation can never extend an expired subscription.
      IF cutoff IS NOT NULL THEN
        ends_at := least(ends_at,cutoff);
        waiting := false;
      END IF;
      prior_end := ends_at;
      status := CASE WHEN waiting THEN 'paused' ELSE 'timed' END;
    END IF;
    RETURN NEXT;
  END LOOP;
END;
$$;
