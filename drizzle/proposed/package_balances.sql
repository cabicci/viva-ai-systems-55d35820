-- Private catalogue proposal, after package_pricing.sql. No new public rights.
CREATE FUNCTION billing.package_month_end(p_anchor timestamptz, p_months integer)
RETURNS timestamptz LANGUAGE sql STABLE STRICT SET search_path = pg_catalog AS $$
  SELECT ((p_anchor AT TIME ZONE 'Africa/Cairo') + make_interval(months => p_months))
         AT TIME ZONE 'Africa/Cairo';
$$;
REVOKE ALL ON FUNCTION billing.package_month_end(timestamptz,integer) FROM PUBLIC,anon,authenticated,service_role;

-- Keep the Cairo anniversary while terms touch, including 31 Jan -> 28 Feb -> 31 Mar.
-- Boundaries are [start,end). Rebase only after a gap or a real extension.
CREATE FUNCTION billing.package_term_span(
 previous_end timestamptz, previous_anchor timestamptz, previous_months integer,
 duration text, available timestamptz, coverage tstzmultirange
) RETURNS TABLE(starts_at timestamptz,ends_at timestamptz,anchor_at timestamptz,months integer)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog SET timezone='UTC' AS $span$
DECLARE
 zone_name constant text:='Africa/Cairo';
 original_start timestamptz;
 original_end timestamptz;
 elapsed_end timestamptz;
 local_end timestamptz;
 span tstzrange;
 added integer:=CASE duration WHEN 'month' THEN 1 WHEN 'year' THEN 12 END;
BEGIN
 IF added IS NULL OR available IS NULL OR NOT isfinite(available) OR coverage IS NULL
   OR num_nonnulls(previous_end,previous_anchor,previous_months) NOT IN (0,3)
   OR previous_months<1 OR NOT isfinite(previous_end) OR NOT isfinite(previous_anchor)
 THEN RAISE EXCEPTION 'INVALID_PERIOD'; END IF;
 original_start:=greatest(previous_end,available);
 anchor_at:=original_start;
 months:=added;
 IF previous_end>=available AND previous_end=billing.package_month_end(previous_anchor,previous_months) THEN
   anchor_at:=previous_anchor;
   months:=previous_months+added;
 END IF;
 original_end:=billing.package_month_end(anchor_at,months);
 starts_at:=original_start;
 IF coverage @> starts_at THEN
   SELECT upper(w) INTO STRICT starts_at FROM unnest(coverage) w WHERE w @> original_start;
   IF starts_at IS NULL THEN RETURN NEXT; RETURN; END IF;
   anchor_at:=starts_at;
   months:=added;
 END IF;
 -- Compare the promised elapsed time and the local calendar separately across DST.
 local_end:=greatest(billing.package_month_end(anchor_at,months),
   ((starts_at AT TIME ZONE zone_name) + ((original_end AT TIME ZONE zone_name)
   -(original_start AT TIME ZONE zone_name))) AT TIME ZONE zone_name);
 elapsed_end:=greatest(billing.package_month_end(anchor_at,months),starts_at+(original_end-original_start));
 FOR span IN SELECT w FROM unnest(coverage) w WHERE lower(w)>starts_at ORDER BY lower(w) LOOP
   EXIT WHEN lower(span)>=greatest(local_end,elapsed_end);
   IF upper_inf(span) THEN RETURN NEXT; RETURN; END IF;
   local_end:=((upper(span) AT TIME ZONE zone_name) + greatest(interval '0',
     (local_end AT TIME ZONE zone_name)-(lower(span) AT TIME ZONE zone_name))) AT TIME ZONE zone_name;
   elapsed_end:=upper(span)+greatest(interval '0',elapsed_end-lower(span));
 END LOOP;
 ends_at:=greatest(local_end,elapsed_end);
 RETURN NEXT;
END $span$;
REVOKE ALL ON FUNCTION billing.package_term_span(timestamptz,timestamptz,integer,text,timestamptz,tstzmultirange)
 FROM PUBLIC,anon,authenticated,service_role;

-- Resolve earlier scopes from immutable audit snapshots, even after a window
-- was edited or disabled. A retroactive edit cannot rewrite an earlier scope.
CREATE VIEW billing.package_campaign_history WITH (security_invoker=true) AS
 WITH snapshots AS (
   SELECT w.id,w.targets,w.assistant_questions,
     greatest(w.starts_at,w.updated_at,w.created_at) AS begins,w.ends_at AS finishes
   FROM billing.free_access_windows w WHERE w.enabled
   UNION ALL
   SELECT a.window_id,s.targets,coalesce(s.assistant_questions,0),
     greatest(s.starts_at,s.updated_at,s.created_at),least(s.ends_at,a.created_at)
   FROM billing.free_access_window_audit a
   CROSS JOIN LATERAL jsonb_populate_record(NULL::billing.free_access_windows,
     CASE WHEN jsonb_typeof(a.details->'before')='object' THEN a.details->'before' END) s
   WHERE s.enabled AND s.starts_at IS NOT NULL AND s.ends_at IS NOT NULL
 )
 SELECT id,targets,assistant_questions,tstzrange(begins,finishes,'[)') AS span
 FROM snapshots WHERE begins<finishes;
REVOKE ALL ON billing.package_campaign_history FROM PUBLIC,anon,authenticated,service_role;

-- Union overlaps for each component, then intersect across all the components
-- served by a shared question allowance. One free course cannot pause a track.
CREATE FUNCTION billing.package_coverage(scopes text[], questions boolean)
RETURNS tstzmultirange LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $coverage$
 WITH per_component AS (
   SELECT t.target,coalesce(range_agg(h.span),'{}'::tstzmultirange) AS spans
   FROM unnest(scopes) AS t(target)
   LEFT JOIN billing.package_campaign_history h ON (NOT questions OR h.assistant_questions>0)
     AND billing.campaign_matches(h.targets,t.target)
   GROUP BY t.target
 )
 SELECT coalesce(range_intersect_agg(spans),'{}'::tstzmultirange) FROM per_component;
$coverage$;
REVOKE ALL ON FUNCTION billing.package_coverage(text[],boolean) FROM PUBLIC,anon,authenticated,service_role;

-- One entitlement per actual right, resolved against the immutable edition.
-- Annual question allowances are twelve consecutive monthly periods. A
-- bundled allowance is counted once even when a package has multiple tracks.
CREATE VIEW billing.package_right_parts WITH (security_invoker=true) AS
 WITH signed AS (
   SELECT t.*,a.activated_at,s.buyer,
     ARRAY(SELECT jsonb_array_elements_text(t.document->'lines')
       UNION ALL SELECT jsonb_array_elements_text(t.document->'courses')) AS scopes,
     (t.document#>>'{rights,monthlyQuestions}')::integer AS allowance
   FROM billing.package_chosen_terms t JOIN billing.package_activations a USING(selection_id,source_line)
   JOIN billing.package_selections s ON s.id=t.selection_id
 )
 SELECT i.selection_id,i.source_line,i.package_id,i.revision,i.buyer,i.beneficiary,i.activated_at,
   p.scope_key,p.scopes,p.allowance,p.cycle,p.duration,
   (i.document#>>'{rights,videos}')::boolean AND p.allowance=0 AS videos,
   (i.document#>>'{rights,reviews}')::boolean AND p.allowance=0 AS reviews
 FROM signed i CROSS JOIN LATERAL (
    SELECT c AS scope_key,ARRAY[c] AS scopes,0 AS allowance,1 AS cycle,i.term AS duration
      FROM unnest(i.scopes) c
    UNION ALL
    SELECT CASE WHEN cardinality(i.scopes)=0 THEN 'questions:assistant' ELSE 'questions:'||i.package_id::text END,
      CASE WHEN cardinality(i.scopes)=0 THEN ARRAY['platform'] ELSE i.scopes END,
      i.allowance,n,'month'
      FROM generate_series(1,CASE WHEN i.term='year' THEN 12 ELSE 1 END) n WHERE i.allowance>0
 ) p;
REVOKE ALL ON billing.package_right_parts FROM PUBLIC,anon,authenticated,service_role;

-- Read only. No caller-supplied instant or allowance, and no mutation on refresh.
CREATE FUNCTION billing.package_periods(who uuid,recipient uuid)
RETURNS TABLE(
 source_line uuid,package_id uuid,revision integer,scope_key text,cycle integer,
 starts_at timestamptz,ends_at timestamptz,paused boolean,permanent boolean,
 questions integer,videos boolean,reviews boolean
)
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $periods$
DECLARE
 p record;
 prev_scope text;
 last_end timestamptz;
 anchor timestamptz;
 count_months integer;
 cover tstzmultirange;
 span record;
 pending boolean;
BEGIN
 IF who IS NULL OR recipient IS NULL OR billing.commercial_account_allowed(who) IS NOT TRUE THEN RETURN; END IF;
 IF who<>recipient AND curriculum_private.child_allowed(who,recipient) IS NOT TRUE THEN RETURN; END IF;
 FOR p IN
   SELECT x.* FROM billing.package_right_parts x
   WHERE x.beneficiary=recipient AND x.buyer=who
   ORDER BY x.scope_key,x.activated_at,x.source_line,x.cycle
 LOOP
   IF prev_scope IS DISTINCT FROM p.scope_key THEN
     last_end:=NULL;anchor:=NULL;count_months:=NULL;pending:=false;prev_scope:=p.scope_key;
   END IF;
   source_line:=p.source_line;package_id:=p.package_id;revision:=p.revision;
   scope_key:=p.scope_key;cycle:=p.cycle;questions:=p.allowance;
   videos:=p.videos;reviews:=p.reviews;
   permanent:=p.duration='permanent';
   IF permanent THEN
     starts_at:=p.activated_at;ends_at:=NULL;paused:=false;
   ELSIF pending THEN
     starts_at:=NULL;ends_at:=NULL;paused:=true;
   ELSE
     cover:=billing.package_coverage(p.scopes,p.allowance>0);
     SELECT * INTO STRICT span FROM billing.package_term_span(
       last_end,anchor,count_months,p.duration,p.activated_at,cover);
     starts_at:=span.starts_at;ends_at:=span.ends_at;
     pending:=ends_at IS NULL;
     paused:=pending OR ((cover @> statement_timestamp()) AND statement_timestamp()>=p.activated_at
                      AND statement_timestamp()<ends_at);
     last_end:=ends_at;anchor:=span.anchor_at;count_months:=span.months;
   END IF;
   RETURN NEXT;
 END LOOP;
END $periods$;
REVOKE ALL ON FUNCTION billing.package_periods(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
