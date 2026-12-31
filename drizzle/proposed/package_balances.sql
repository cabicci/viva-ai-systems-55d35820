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
 duration text, available timestamptz, coverage tstzmultirange, agreed tstzrange DEFAULT NULL
) RETURNS TABLE(starts_at timestamptz,ends_at timestamptz,anchor_at timestamptz,months integer,nominal tstzrange)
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
 nominal:=coalesce(agreed,tstzrange(original_start,original_end,'[)'));
 IF isempty(nominal) OR lower_inf(nominal) OR upper_inf(nominal) THEN RAISE EXCEPTION 'INVALID_PERIOD'; END IF;
 starts_at:=original_start;
 IF coverage @> starts_at THEN
   SELECT upper(w) INTO STRICT starts_at FROM unnest(coverage) w WHERE w @> original_start;
   IF starts_at IS NULL THEN RETURN NEXT; RETURN; END IF;
   anchor_at:=starts_at;
   months:=added;
 END IF;
 -- Compare the promised elapsed time and the local calendar separately across DST.
 local_end:=greatest(billing.package_month_end(anchor_at,months),
   ((starts_at AT TIME ZONE zone_name) + ((upper(nominal) AT TIME ZONE zone_name)
   -(lower(nominal) AT TIME ZONE zone_name))) AT TIME ZONE zone_name);
 -- A shifted Cairo calendar day need not contain 24 hours. Preserve the
 -- promised local interval first, then measure actual interruptions as well.
 -- Pin the duration the learner actually saw at activation. A pre-existing
 -- window may defer this very first start to a longer calendar month.
 IF agreed IS NULL THEN nominal:=tstzrange(starts_at,local_end,'[)'); END IF;
 elapsed_end:=local_end;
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
REVOKE ALL ON FUNCTION billing.package_term_span(timestamptz,timestamptz,integer,text,timestamptz,tstzmultirange,tstzrange)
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
-- Expand both an activated edition and a proposed edition identically.
CREATE FUNCTION billing.package_components(pid uuid, doc jsonb, selected_term text)
RETURNS TABLE(scope_key text,scopes text[],allowance integer,cycle integer,duration text,
 videos boolean,reviews boolean)
LANGUAGE sql IMMUTABLE STRICT SECURITY INVOKER SET search_path='' AS $parts$
 WITH input AS (
   SELECT ARRAY(SELECT jsonb_array_elements_text(doc->'lines')
       UNION ALL SELECT jsonb_array_elements_text(doc->'courses')) AS targets,
     (doc#>>'{rights,monthlyQuestions}')::integer AS quota
 )
 SELECT c,ARRAY[c],0,1,selected_term,
   (doc#>>'{rights,videos}')::boolean,(doc#>>'{rights,reviews}')::boolean
 FROM input i CROSS JOIN LATERAL unnest(i.targets) c
 UNION ALL
 SELECT CASE WHEN cardinality(i.targets)=0 THEN 'questions:assistant' ELSE 'questions:'||pid::text END,
    CASE WHEN cardinality(i.targets)=0 THEN ARRAY['platform'] ELSE i.targets END,
    i.quota,n,'month',false,false
 FROM input i CROSS JOIN LATERAL generate_series(1,CASE WHEN selected_term='year' THEN 12 ELSE 1 END) n
 WHERE i.quota>0;
$parts$;
REVOKE ALL ON FUNCTION billing.package_components(uuid,jsonb,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE VIEW billing.package_right_parts WITH (security_invoker=true) AS
 SELECT t.selection_id,t.source_line,t.package_id,t.revision,s.buyer,t.beneficiary,a.activated_at,p.*
 FROM billing.package_chosen_terms t JOIN billing.package_activations a USING(selection_id,source_line)
 JOIN billing.package_selections s ON s.id=t.selection_id
 CROSS JOIN LATERAL billing.package_components(t.package_id,t.document,t.term) p;
REVOKE ALL ON billing.package_right_parts FROM PUBLIC,anon,authenticated,service_role;

-- Preserve exactly what was promised for this addition when its line began.
-- No freeze time is included in the interval. A later campaign can delay
-- this term, but never shorten it or award the same free time twice.
CREATE TABLE billing.package_term_promises (
 source_line uuid NOT NULL REFERENCES billing.package_activations(source_line),
 scope_key text NOT NULL,
 cycle integer NOT NULL CHECK (cycle BETWEEN 1 AND 12),
 promise tstzrange NOT NULL CHECK(NOT isempty(promise) AND isfinite(lower(promise))
   AND isfinite(upper(promise)) AND lower_inc(promise) AND NOT upper_inc(promise)),
 PRIMARY KEY(source_line,scope_key,cycle)
);
ALTER TABLE billing.package_term_promises ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON billing.package_term_promises FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER immutable_package_term_promises BEFORE UPDATE OR DELETE OR TRUNCATE ON billing.package_term_promises
 FOR EACH STATEMENT EXECUTE FUNCTION billing.package_editor_immutable();

-- Read only. No caller-supplied instant or allowance, and no mutation on refresh.
-- One server-only calculation. A preview appends one hypothetical reviewed
-- edition after existing credit and returns only that edition, with no writes.
CREATE FUNCTION billing.package_calendar(who uuid,recipient uuid,region_code text,preview_choice jsonb)
RETURNS TABLE(
 source_line uuid,package_id uuid,revision integer,scope_key text,cycle integer,
 starts_at timestamptz,ends_at timestamptz,paused boolean,permanent boolean,
 questions integer,videos boolean,reviews boolean,nominal tstzrange,
 after_credit boolean,free_delay boolean,as_of timestamptz,recipient_id uuid,selected_term text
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
 edition jsonb;
BEGIN
 IF who IS NULL OR recipient IS NULL OR billing.commercial_account_allowed(who) IS NOT TRUE THEN RETURN; END IF;
 IF who<>recipient AND curriculum_private.child_allowed(who,recipient) IS NOT TRUE THEN RETURN; END IF;
 as_of:=statement_timestamp();
 recipient_id:=recipient;
 selected_term:=preview_choice->>'term';
 IF preview_choice IS NOT NULL THEN
   -- Only the reference is accepted. Never trust a duration, date or document
   -- from the caller, including a price term absent in this market.
   SELECT e INTO edition FROM jsonb_array_elements(billing.package_catalog(region_code)) e
     WHERE e->>'packageId'=preview_choice->>'packageId'
       AND e->'revision'=preview_choice->'revision'
       AND preview_choice->>'beneficiaryId'=recipient::text
       AND EXISTS(SELECT FROM jsonb_array_elements(e#>'{draft,prices}') price
                   WHERE price->>'term'=preview_choice->>'term');
   IF billing.package_recipient_ok(who,recipient,edition->'draft') IS NOT TRUE THEN RETURN; END IF;
 END IF;
 FOR p IN
   WITH parts AS (
     SELECT x.source_line,x.package_id,x.revision,x.activated_at,x.scope_key,x.scopes,x.allowance,
            x.cycle,x.duration,x.videos,x.reviews,m.promise
     FROM billing.package_right_parts x
     LEFT JOIN billing.package_term_promises m ON (m.source_line,m.scope_key,m.cycle)=(x.source_line,x.scope_key,x.cycle)
     WHERE x.beneficiary=recipient AND x.buyer=who
     UNION ALL
     SELECT NULL::uuid,(edition->>'packageId')::uuid,(edition->>'revision')::integer,as_of,
       c.*,NULL::tstzrange
     FROM billing.package_components((edition->>'packageId')::uuid,edition->'draft',preview_choice->>'term') c
     WHERE edition IS NOT NULL
   )
   SELECT x.* FROM parts x
   ORDER BY x.scope_key,x.source_line IS NULL,x.activated_at,x.source_line,x.cycle
 LOOP
   IF prev_scope IS DISTINCT FROM p.scope_key THEN
     last_end:=NULL;anchor:=NULL;count_months:=NULL;pending:=false;prev_scope:=p.scope_key;
   END IF;
   source_line:=p.source_line;package_id:=p.package_id;revision:=p.revision;
   scope_key:=p.scope_key;cycle:=p.cycle;questions:=p.allowance;
   videos:=p.videos;reviews:=p.reviews;
   nominal:=p.promise;
   permanent:=p.duration='permanent';
   after_credit:=NOT permanent AND (pending OR coalesce(last_end>p.activated_at,false));
   free_delay:=false;
   IF permanent THEN
     starts_at:=p.activated_at;ends_at:=NULL;paused:=false;
   ELSIF pending THEN
     starts_at:=NULL;ends_at:=NULL;paused:=true;free_delay:=true;
   ELSE
     cover:=billing.package_coverage(p.scopes,p.allowance>0);
     SELECT * INTO STRICT span FROM billing.package_term_span(
       last_end,anchor,count_months,p.duration,p.activated_at,cover,p.promise);
     nominal:=span.nominal;
     starts_at:=span.starts_at;ends_at:=span.ends_at;
     free_delay:=starts_at IS NULL OR starts_at>greatest(last_end,p.activated_at)
       OR ends_at IS NULL OR cover && tstzrange(starts_at,ends_at,'[)');
     pending:=ends_at IS NULL;
     paused:=pending OR ((cover @> statement_timestamp()) AND statement_timestamp()>=p.activated_at
                      AND statement_timestamp()<ends_at);
     last_end:=ends_at;anchor:=span.anchor_at;count_months:=span.months;
   END IF;
   IF (preview_choice IS NULL)=(p.source_line IS NOT NULL) THEN RETURN NEXT; END IF;
 END LOOP;
END $periods$;
REVOKE ALL ON FUNCTION billing.package_calendar(uuid,uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION billing.package_periods(who uuid,recipient uuid)
RETURNS TABLE(
 source_line uuid,package_id uuid,revision integer,scope_key text,cycle integer,
 starts_at timestamptz,ends_at timestamptz,paused boolean,permanent boolean,
 questions integer,videos boolean,reviews boolean,nominal tstzrange
)
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $actual$
 SELECT p.source_line,p.package_id,p.revision,p.scope_key,p.cycle,p.starts_at,p.ends_at,
   p.paused,p.permanent,p.questions,p.videos,p.reviews,p.nominal
 FROM billing.package_calendar(who,recipient,NULL,NULL) p;
$actual$;
REVOKE ALL ON FUNCTION billing.package_periods(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Capture all components together. The original terms, recipient and time
-- come from the locked selection. Only this statement's new lines are pinned.
CREATE FUNCTION billing.package_capture_promises() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $capture$
BEGIN
 INSERT INTO billing.package_term_promises(source_line,scope_key,cycle,promise)
   SELECT p.source_line,p.scope_key,p.cycle,p.nominal
   FROM (
      SELECT DISTINCT s.buyer,t.beneficiary FROM activated a
        JOIN billing.package_chosen_terms t USING(selection_id,source_line)
        JOIN billing.package_selections s ON s.id=t.selection_id
   ) person
   CROSS JOIN LATERAL billing.package_periods(person.buyer,person.beneficiary) p
   JOIN activated fresh ON fresh.source_line=p.source_line
   WHERE NOT p.permanent AND p.nominal IS NOT NULL;
 IF EXISTS(
   SELECT FROM activated a JOIN billing.package_right_parts r USING(selection_id,source_line)
   WHERE r.duration<>'permanent' AND NOT EXISTS (
     SELECT FROM billing.package_term_promises q
     WHERE (q.source_line,q.scope_key,q.cycle)=(r.source_line,r.scope_key,r.cycle))
 ) THEN RAISE EXCEPTION 'UNVERIFIED_PERIOD'; END IF;
 RETURN NULL;
END $capture$;
REVOKE ALL ON FUNCTION billing.package_capture_promises() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER capture_package_promises AFTER INSERT ON billing.package_activations
 REFERENCING NEW TABLE AS activated FOR EACH STATEMENT EXECUTE FUNCTION billing.package_capture_promises();
