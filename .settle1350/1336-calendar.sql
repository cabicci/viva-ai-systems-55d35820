CREATE SCHEMA lab;
CREATE FUNCTION lab.cairo_month_end(p_anchor timestamptz, p_months integer)
RETURNS timestamptz LANGUAGE sql STABLE STRICT SET search_path = pg_catalog AS $$
  SELECT ((p_anchor AT TIME ZONE 'Africa/Cairo') + make_interval(months => p_months))
         AT TIME ZONE 'Africa/Cairo';
$$;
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
