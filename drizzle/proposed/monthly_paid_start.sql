-- Private proposal only. Apply as one transaction. Both callers share the
-- locked booking and ledger. A worker iteration may book only its own window.
-- Install the compatible clock before recording overlapping manual windows.
-- The clock and allowance reader share a single eligibility condition.
-- 0075 owns targeting. Preserve the existing readers' identities and privileges.
DO $clock$
DECLARE
  c pg_catalog.pg_proc%ROWTYPE;
  r record;
  body text;
  digest text;
  monthly constant text := $eligible$FROM billing.commerce_entitlements e
   JOIN billing.commerce_orders o ON o.id=e.order_id AND o.user_id=e.user_id
   WHERE p_area='ai' AND e.user_id=p_user AND e.revoked_at IS NULL AND e.package IN ('pro','pro_plus')
    AND o.confirmed_at<=p_at AND o.review_status='confirmed' AND o.billing_interval='month' AND o.duration_days IS NULL AND o.final_minor>0
    AND o.method IN ('bank','instapay','wallet') AND o.group_id IS NULL AND o.commercial_purchase_id IS NULL
    AND o.start_rule IN ('confirmation','after_expiry') AND o.requested_start IS NULL
    AND (o.start_rule='after_expiry' OR NOT o.discount_term_renewal)
    AND NOT EXISTS(SELECT FROM billing.commerce_invitations i WHERE i.order_id=o.id)
    AND EXISTS(SELECT FROM billing.campaign_manual_time_awards ma
     WHERE ma.user_id=e.user_id AND ma.frozen_entitlement_id=e.id AND ma.package=e.package
      AND ma.freeze_from<=p_at AND ma.new_end>ma.old_end)$eligible$;
BEGIN
 FOR r IN SELECT * FROM (VALUES
  ('billing.campaign_paid_clock(uuid,text,timestamptz,text,text,timestamptz)','5bd3ffde12de69a3a5c2fb98de8d8be2a54756c758def80378f20cdd12e9afa4','651108d04827c98094c3ad3c4a000f2a964a34994dc60350267079053f758015'),
  ('billing.assistant_source_specs(uuid,text,text,uuid,timestamptz)','9a18c0d2455a9b20449d949c852fd7f77e77c5e33abec9e0e1a80993b945c4d9','f33247f31fbf2f2ac4282131c8c6c1f6515aa413ad2bd60943b09e7fe56a9061')
 ) AS readers(signature,expected,compatible) LOOP
  SELECT * INTO STRICT c FROM pg_catalog.pg_proc WHERE oid=r.signature::regprocedure;
  body:=pg_catalog.replace(c.prosrc,E'\r\n',E'\n');
  digest:=pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(body,'UTF8')),'hex');
  IF c.proowner<>current_user::regrole::oid OR NOT c.prosecdef OR c.prokind<>'f'
     OR NOT c.proretset OR c.prorettype<>'record'::regtype OR c.provolatile<>'s'
     OR c.prolang<>(SELECT oid FROM pg_catalog.pg_language WHERE lanname='sql')
     OR (c.proconfig IS DISTINCT FROM ARRAY['search_path=""']
         AND c.proconfig IS DISTINCT FROM ARRAY['search_path='])
     OR EXISTS (SELECT FROM pg_catalog.aclexplode(coalesce(c.proacl,
          pg_catalog.acldefault('f',c.proowner))) a WHERE a.grantee<>c.proowner)
     OR digest NOT IN (r.expected,r.compatible)
  THEN RAISE EXCEPTION 'MONTH_READER_MISMATCH: %',r.signature; END IF;
  IF digest=r.compatible THEN CONTINUE; END IF;
  IF c.proname='campaign_paid_clock' THEN
   body:=pg_catalog.replace(body,$old$coalesce(sum(greatest(interval '0',least(p_at,b.resume_at)-b.freeze_from))
     FILTER(WHERE b.booked AND p_at>=b.resume_at),interval '0')$old$,$new$CASE WHEN split_part(p_source,':',1)='commerce' THEN (
     SELECT coalesce(sum(upper(part)-lower(part)),interval '0')
     FROM unnest((SELECT range_agg(tstzrange(x.freeze_from,x.resume_at,'[)'))
                  FROM bounds x WHERE x.booked AND x.resume_at>x.freeze_from AND p_at>=x.resume_at)) AS u(part)
   ) ELSE coalesce(sum(greatest(interval '0',least(p_at,b.resume_at)-b.freeze_from))
     FILTER(WHERE b.booked AND p_at>=b.resume_at),interval '0') END$new$);
   body:=pg_catalog.replace(body,$old$ SELECT a.paused OR EXISTS(SELECT 1 FROM prebooking),a.elapsed,a.stripe_until,
  a.original_end+a.elapsed,a.stripe_paid_end
 FROM accumulated a$old$,$new$ , manual_month AS (
  SELECT e.ends_at,EXISTS(
   SELECT FROM windows w WHERE w.covers_paid_scope AND w.enabled AND w.stripe_renewal_eligible
    AND w.starts_at<=p_at AND p_at<w.ends_at
  ) AS active_offer
  @monthly@
    AND e.starts_at=p_anchor AND p_source='commerce:'||e.id::text
 )
 -- Use current coverage even if the same offer was extended before the next job.
 -- Once coverage stops, use the saved end, including any longer promise.
 SELECT coalesce(m.active_offer,a.paused OR EXISTS(SELECT 1 FROM prebooking)),
  CASE WHEN NOT m.active_offer THEN m.ends_at-a.original_end ELSE a.elapsed END,a.stripe_until,
  CASE WHEN NOT m.active_offer THEN m.ends_at ELSE a.original_end+a.elapsed END,a.stripe_paid_end
 FROM accumulated a LEFT JOIN manual_month m ON true$new$);
  ELSE
   body:=pg_catalog.replace(body,$old$        ELSE s.recurring END,s.per_lesson$old$,$new$        -- One allowance for the entire credited month, never a second allocation.
        WHEN c.paid_until IS NOT NULL AND EXISTS(
          SELECT 1 @monthly@
           AND e.starts_at=s.anchor AND s.source_key='commerce:'||e.id::text
        ) THEN false
        ELSE s.recurring END,s.per_lesson$new$);
  END IF;
  body:=pg_catalog.replace(body,'@monthly@',monthly);
  IF pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(body,'UTF8')),'hex')<>r.compatible
  THEN RAISE EXCEPTION 'MONTH_READER_BODY'; END IF;
  EXECUTE pg_catalog.replace(pg_catalog.pg_get_functiondef(c.oid),c.prosrc,body);
  IF NOT EXISTS (
    SELECT FROM pg_catalog.pg_proc v WHERE v.oid=c.oid AND v.proowner=c.proowner
      AND v.proacl IS NOT DISTINCT FROM c.proacl AND v.prosecdef=c.prosecdef
      AND v.proconfig IS NOT DISTINCT FROM c.proconfig AND v.prosrc=body
  ) THEN RAISE EXCEPTION 'MONTH_READER_VERIFY'; END IF;
 END LOOP;
END $clock$;

CREATE FUNCTION billing.monthly_book_due_freeze(p_user uuid,p_package text,p_window uuid DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $due$
DECLARE candidate record; window_row billing.free_access_windows%ROWTYPE; term_ids uuid[];
 first_term uuid; last_term uuid; frozen_from timestamptz; first_end timestamptz; original_end timestamptz;
 shifts interval[]; awarded integer:=0;
BEGIN
 PERFORM billing.commercial_lock(p_user);
 FOR candidate IN
  SELECT DISTINCT w.id AS window_id,e.user_id,e.package
  FROM billing.free_access_windows w
  JOIN billing.commerce_entitlements e ON e.starts_at<w.ends_at AND e.ends_at>w.starts_at
   AND e.starts_at<=now() AND e.revoked_at IS NULL
  JOIN billing.commerce_orders o ON o.id=e.order_id AND o.user_id=e.user_id
  WHERE e.user_id=p_user AND e.package=p_package AND (p_window IS NULL OR p_window=w.id)
    AND w.enabled AND w.stripe_renewal_eligible AND w.starts_at<=now()
   AND o.confirmed_at IS NOT NULL AND o.confirmed_at<w.ends_at AND o.review_status='confirmed' AND o.final_minor>0
   AND (e.ends_at>now() OR (now()<w.ends_at AND e.package IN ('pro','pro_plus')
        AND billing.campaign_matches(w.targets,'ai') AND o.billing_interval='month' AND o.duration_days IS NULL AND o.final_minor>0
    AND o.method IN ('bank','instapay','wallet') AND o.group_id IS NULL AND o.commercial_purchase_id IS NULL
    AND o.start_rule IN ('confirmation','after_expiry') AND o.requested_start IS NULL
    AND (o.start_rule='after_expiry' OR NOT o.discount_term_renewal)
    AND NOT EXISTS(SELECT FROM billing.commerce_invitations i WHERE i.order_id=o.id)))
   AND o.confirmed_at<=now() AND greatest(w.starts_at,e.starts_at,o.confirmed_at)<least(w.ends_at,e.ends_at)
   AND billing.commercial_account_allowed(e.user_id)
   -- Keep the original rule for other products. Exclude already covered
   -- windows before pagination, even when another offer booked the days.
   AND (NOT EXISTS(SELECT 1 FROM billing.campaign_manual_time_awards a
     WHERE a.user_id=e.user_id AND a.package=e.package AND (a.window_id=w.id
      OR (a.freeze_from<w.ends_at AND w.starts_at<a.freeze_until)))
    OR (e.package IN ('pro','pro_plus') AND billing.campaign_matches(w.targets,'ai')
    AND o.billing_interval='month' AND o.duration_days IS NULL AND o.final_minor>0
    AND o.method IN ('bank','instapay','wallet') AND o.group_id IS NULL AND o.commercial_purchase_id IS NULL
    AND o.start_rule IN ('confirmation','after_expiry') AND o.requested_start IS NULL
    AND (o.start_rule='after_expiry' OR NOT o.discount_term_renewal)
    AND NOT EXISTS(SELECT FROM billing.commerce_invitations i WHERE i.order_id=o.id)
    AND NOT EXISTS(SELECT FROM billing.campaign_manual_time_awards a
     WHERE a.user_id=e.user_id AND a.package=e.package AND a.window_id=w.id
      AND a.frozen_entitlement_id IS DISTINCT FROM e.id)
    AND NOT (tstzrange(least(w.ends_at,greatest(w.starts_at,e.starts_at,o.confirmed_at)),w.ends_at,'[)')
      <@ coalesce((SELECT range_agg(tstzrange(a.freeze_from,a.freeze_until,'[)'))
       FROM billing.campaign_manual_time_awards a WHERE a.user_id=e.user_id AND a.package=e.package
        AND a.freeze_from IS NOT NULL AND a.freeze_until>a.freeze_from),'{}'::tstzmultirange))))
  ORDER BY e.user_id,e.package,w.id
 LOOP
  SELECT * INTO window_row FROM billing.free_access_windows WHERE id=candidate.window_id FOR SHARE;
  IF NOT FOUND OR NOT window_row.enabled OR NOT window_row.stripe_renewal_eligible OR now()<window_row.starts_at
   OR NOT billing.commercial_account_allowed(candidate.user_id)
  THEN CONTINUE; END IF;
  -- Recover an expired balance only inside a still-open AI-wide window.
  -- Preserve 0059 for terms that are still current, including adjacent windows.
  -- Recheck under the account and window locks. Subtract all previously
  -- booked time for this package, not just the most recent window.
  WITH RECURSIVE booked AS (
   SELECT * FROM billing.campaign_manual_time_awards a
   WHERE a.user_id=candidate.user_id AND a.package=candidate.package
  ), paid AS (
   SELECT e.id,e.starts_at,e.ends_at,o.confirmed_at,
    (o.billing_interval='month' AND o.duration_days IS NULL AND o.final_minor>0
    AND o.method IN ('bank','instapay','wallet') AND o.group_id IS NULL AND o.commercial_purchase_id IS NULL
    AND o.start_rule IN ('confirmation','after_expiry') AND o.requested_start IS NULL
    AND (o.start_rule='after_expiry' OR NOT o.discount_term_renewal)
    AND NOT EXISTS(SELECT FROM billing.commerce_invitations i WHERE i.order_id=o.id)) AS monthly,
    row_number() OVER (ORDER BY e.starts_at,e.id) AS seq
   FROM billing.commerce_entitlements e
   JOIN billing.commerce_orders o ON o.id=e.order_id AND o.user_id=e.user_id
   WHERE e.user_id=candidate.user_id AND e.package=candidate.package AND e.revoked_at IS NULL
    AND o.confirmed_at IS NOT NULL AND o.review_status='confirmed' AND o.final_minor>0
  ), first AS (
   SELECT *,greatest(window_row.starts_at,starts_at,confirmed_at) AS pause_at FROM paid
   WHERE starts_at<=now() AND confirmed_at<=now()
    AND (ends_at>now() OR (monthly AND now()<window_row.ends_at AND candidate.package IN ('pro','pro_plus')
         AND billing.campaign_matches(window_row.targets,'ai')))
    AND greatest(window_row.starts_at,starts_at,confirmed_at)<least(window_row.ends_at,ends_at)
   ORDER BY seq LIMIT 1
  ), credit AS (
   SELECT f.*,
    (SELECT sum(upper(part)-lower(part)) FROM unnest(
      tstzmultirange(tstzrange(f.pause_at,window_row.ends_at,'[)')) -
      coalesce((SELECT range_agg(tstzrange(b.freeze_from,b.freeze_until,'[)')) FROM booked b
        WHERE b.freeze_from IS NOT NULL AND b.freeze_until>b.freeze_from),'{}'::tstzmultirange)
    ) AS u(part)) AS delay
   FROM first f
   WHERE NOT EXISTS(SELECT FROM booked b WHERE b.window_id=window_row.id
       OR (b.freeze_from<window_row.ends_at AND window_row.starts_at<b.freeze_until))
    OR (f.monthly AND candidate.package IN ('pro','pro_plus') AND billing.campaign_matches(window_row.targets,'ai')
     AND NOT EXISTS(SELECT FROM booked b WHERE b.window_id=window_row.id
      AND b.frozen_entitlement_id IS DISTINCT FROM f.id))
  ), chain AS (
   SELECT id,seq,ends_at,delay,monthly AND now()<window_row.ends_at
     AND candidate.package IN ('pro','pro_plus') AND billing.campaign_matches(window_row.targets,'ai')
     AS bridge_gap FROM credit WHERE delay>interval '0'
   UNION ALL
   -- A prior reservation at the end of the offer absorbs the gap. Move it
   -- only by the remaining overlap and keep its entire paid duration.
   SELECT p.id,p.seq,p.ends_at,c.ends_at+c.delay-p.starts_at,c.bridge_gap
   FROM chain c JOIN paid p ON p.seq=c.seq+1
   WHERE p.starts_at=c.ends_at OR (c.bridge_gap AND p.starts_at>c.ends_at AND p.starts_at<c.ends_at+c.delay)
  )
  SELECT ARRAY(SELECT id FROM chain ORDER BY seq),ARRAY(SELECT delay FROM chain ORDER BY seq),
   (SELECT id FROM chain ORDER BY seq LIMIT 1),(SELECT pause_at FROM first),
   (SELECT least(f.ends_at,(SELECT min(b.frozen_end) FROM booked b
     WHERE b.frozen_entitlement_id=f.id)) FROM first f),
   (SELECT id FROM chain ORDER BY seq DESC LIMIT 1),(SELECT max(ends_at) FROM chain)
   INTO term_ids,shifts,first_term,frozen_from,first_end,last_term,original_end;
  IF first_term IS NULL THEN CONTINUE; END IF;
  INSERT INTO billing.campaign_manual_time_awards AS prior(
   window_id,entitlement_id,user_id,package,old_end,new_end,freeze_from,freeze_until,frozen_end,frozen_entitlement_id
  ) VALUES(window_row.id,last_term,candidate.user_id,candidate.package,original_end,
    original_end+shifts[cardinality(shifts)],frozen_from,window_row.ends_at,first_end,first_term)
  ON CONFLICT (window_id,user_id,package) DO UPDATE SET
   freeze_from=least(prior.freeze_from,excluded.freeze_from),
   freeze_until=greatest(prior.freeze_until,excluded.freeze_until),
   new_end=prior.new_end+(excluded.new_end-excluded.old_end)
  WHERE prior.frozen_entitlement_id=excluded.frozen_entitlement_id;
  IF NOT FOUND THEN CONTINUE; END IF;
  UPDATE billing.commerce_entitlements e SET
   starts_at=CASE WHEN e.id=first_term THEN e.starts_at ELSE e.starts_at+q.delay END,
   ends_at=e.ends_at+q.delay
  FROM unnest(term_ids,shifts) AS q(id,delay) WHERE e.id=q.id;
  awarded:=awarded+1;
 END LOOP;
 RETURN awarded;
END $due$;
REVOKE ALL ON FUNCTION billing.monthly_book_due_freeze(uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Proposed correction to the existing subscription writer after 0030 and 0075.
-- Keep the function identity, owner, ACLs and the original duration calculation.
DO $monthly_paid_start$
DECLARE
  job pg_catalog.pg_proc%ROWTYPE;
  job_hash text;
  job_src text;
  target regprocedure := 'billing.commerce_subscription_activate(uuid)'::regprocedure;
  definition text := pg_catalog.pg_get_functiondef(target);
  start_anchor text := ' v_start:=CASE o.start_rule WHEN ''date'' THEN greatest(o.requested_start,now()) ELSE now() END;';
  anchor text := ' v_end:=v_start+CASE WHEN o.duration_days IS NOT NULL THEN make_interval(days=>o.duration_days)';
  clause text;
  lock_step text := $before_start$
 -- Direct and renewal orders read the same package's unrevoked terms.
 -- Lock before either start calculation, including the existing renewal branch.
 IF o.start_rule IN ('confirmation','after_expiry') AND o.requested_start IS NULL
    AND o.package IN ('pro','pro_plus') AND o.billing_interval='month' AND o.duration_days IS NULL
    AND o.method IN ('bank','instapay','wallet') AND o.final_minor>0 AND o.confirmed_at IS NOT NULL
    AND o.group_id IS NULL AND i.id IS NULL AND o.commercial_purchase_id IS NULL
    AND (o.start_rule='after_expiry' OR NOT o.discount_term_renewal) THEN
   PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
     'commerce-month-confirmation:'||o.user_id::text||':'||o.package,0));
   PERFORM billing.monthly_book_due_freeze(o.user_id,o.package);
 END IF;
$before_start$;
  addition text := $before_end$
 -- Preserve the renewal branch's existing lower bounds, including card terms.
 IF o.start_rule IN ('confirmation','after_expiry') AND o.requested_start IS NULL
    AND o.package IN ('pro','pro_plus') AND o.billing_interval='month' AND o.duration_days IS NULL
    AND o.method IN ('bank','instapay','wallet') AND o.final_minor>0 AND o.confirmed_at IS NOT NULL
    AND o.group_id IS NULL AND i.id IS NULL AND o.commercial_purchase_id IS NULL
    AND (o.start_rule='after_expiry' OR NOT o.discount_term_renewal) THEN
   SELECT greatest(v_start,o.confirmed_at,
     CASE WHEN billing.free_access_has(o.user_id,'ai') THEN (
       SELECT w.ends_at FROM billing.free_access_windows w
       WHERE w.enabled AND w.starts_at<=now() AND now()<w.ends_at
         AND billing.campaign_matches(w.targets,'ai')
       ORDER BY w.ends_at DESC,w.id LIMIT 1 FOR SHARE
     ) END,
     (SELECT max(e.ends_at)
      FROM billing.commerce_entitlements e
      WHERE e.user_id=o.user_id AND e.package=o.package AND e.revoked_at IS NULL)
   ) INTO v_start;
 END IF;
$before_end$;
BEGIN
  IF NOT EXISTS (
    SELECT FROM pg_catalog.pg_proc w JOIN pg_catalog.pg_proc h
      ON h.oid='billing.monthly_book_due_freeze(uuid,text,uuid)'::regprocedure
    WHERE w.oid=target AND w.prosecdef AND w.proowner=h.proowner AND NOT h.prosecdef
      AND NOT EXISTS (SELECT FROM pg_catalog.aclexplode(h.proacl) a
                      WHERE a.privilege_type='EXECUTE' AND a.grantee<>h.proowner)
  ) THEN
    RAISE EXCEPTION 'Expected a private monthly helper with the activation owner';
  END IF;
  IF pg_catalog.to_regprocedure('billing.free_access_has(uuid,text)') IS NULL
     OR pg_catalog.to_regprocedure('billing.campaign_matches(text[],text)') IS NULL
     OR pg_catalog.strpos(definition,'commerce-month-confirmation:')<>0 THEN
    RAISE EXCEPTION 'Unexpected monthly activation prerequisites or duplicate patch';
  END IF;
  FOREACH clause IN ARRAY ARRAY[
    'IF o.user_id IS NULL OR o.review_status<>''confirmed'' THEN RETURN NULL; END IF;',
    'SELECT * INTO i FROM billing.commerce_invitations WHERE order_id=o.id;',
    'SELECT id INTO v_id FROM billing.commerce_entitlements WHERE order_id=o.id;',
    'IF FOUND THEN RETURN v_id; END IF;',
    start_anchor,
    'IF o.start_rule=''after_expiry'' THEN',
    anchor,
    'WHEN o.billing_interval=''year'' THEN interval ''1 year'' ELSE interval ''1 month'' END;',
    'INSERT INTO billing.commerce_entitlements(user_id,package,order_id,starts_at,ends_at) VALUES(o.user_id,o.package,o.id,v_start,v_end)'
  ] LOOP
    IF length(definition)-length(replace(definition,clause,''))<>length(clause) THEN
      RAISE EXCEPTION 'Unexpected subscription activation definition';
    END IF;
  END LOOP;
  SELECT * INTO STRICT job FROM pg_catalog.pg_proc
   WHERE oid='public.award_campaign_manual_time()'::regprocedure;
  job_hash:=pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.replace(job.prosrc,E'\r\n',E'\n'),'UTF8')),'hex');
  IF job.proowner<>current_user::regrole::oid OR NOT job.prosecdef
     OR job.prorettype<>'jsonb'::regtype OR job.prokind<>'f' OR job.proretset
     OR job.prolang<>(SELECT oid FROM pg_catalog.pg_language WHERE lanname='plpgsql')
     OR (job.proconfig IS DISTINCT FROM ARRAY['search_path=""']
         AND job.proconfig IS DISTINCT FROM ARRAY['search_path='])
     OR job.provolatile<>'v' OR job.proisstrict OR job.proparallel<>'u' OR job.proleakproof
     OR job.prosupport<>0 OR job_hash<>'354bdd40e6d1f09052458dfc4becb1380005ef3c2127c61ace720e5584833571'
  THEN RAISE EXCEPTION 'MONTH_WORKER_MISMATCH'; END IF;
  job_src:=$worker$
DECLARE candidate record; awarded integer:=0; failed integer:=0;
 failed_schema text; failed_table text; failed_check text;
BEGIN
 PERFORM billing.commercial_require_service();
 IF NOT pg_try_advisory_xact_lock(hashtextextended('campaign-manual-time',0)) THEN
  RETURN jsonb_build_object('awarded',0);
 END IF;
 FOR candidate IN
  SELECT DISTINCT w.id AS window_id,e.user_id,e.package
  FROM billing.free_access_windows w
  JOIN billing.commerce_entitlements e ON e.starts_at<w.ends_at AND e.ends_at>w.starts_at
   AND e.starts_at<=now() AND e.revoked_at IS NULL
  JOIN billing.commerce_orders o ON o.id=e.order_id AND o.user_id=e.user_id
  WHERE w.enabled AND w.stripe_renewal_eligible AND w.starts_at<=now()
   AND o.confirmed_at IS NOT NULL AND o.confirmed_at<w.ends_at AND o.review_status='confirmed' AND o.final_minor>0
   AND (e.ends_at>now() OR (now()<w.ends_at AND e.package IN ('pro','pro_plus')
        AND billing.campaign_matches(w.targets,'ai') AND o.billing_interval='month' AND o.duration_days IS NULL AND o.final_minor>0
    AND o.method IN ('bank','instapay','wallet') AND o.group_id IS NULL AND o.commercial_purchase_id IS NULL
    AND o.start_rule IN ('confirmation','after_expiry') AND o.requested_start IS NULL
    AND (o.start_rule='after_expiry' OR NOT o.discount_term_renewal)
    AND NOT EXISTS(SELECT FROM billing.commerce_invitations i WHERE i.order_id=o.id)))
   AND o.confirmed_at<=now() AND greatest(w.starts_at,e.starts_at,o.confirmed_at)<least(w.ends_at,e.ends_at)
   AND billing.commercial_account_allowed(e.user_id)
   -- Keep the original rule for other products. Exclude already covered
   -- windows before pagination, even when another offer booked the days.
   AND (NOT EXISTS(SELECT 1 FROM billing.campaign_manual_time_awards a
     WHERE a.user_id=e.user_id AND a.package=e.package AND (a.window_id=w.id
      OR (a.freeze_from<w.ends_at AND w.starts_at<a.freeze_until)))
    OR (e.package IN ('pro','pro_plus') AND billing.campaign_matches(w.targets,'ai')
    AND o.billing_interval='month' AND o.duration_days IS NULL AND o.final_minor>0
    AND o.method IN ('bank','instapay','wallet') AND o.group_id IS NULL AND o.commercial_purchase_id IS NULL
    AND o.start_rule IN ('confirmation','after_expiry') AND o.requested_start IS NULL
    AND (o.start_rule='after_expiry' OR NOT o.discount_term_renewal)
    AND NOT EXISTS(SELECT FROM billing.commerce_invitations i WHERE i.order_id=o.id)
    AND NOT EXISTS(SELECT FROM billing.campaign_manual_time_awards a
     WHERE a.user_id=e.user_id AND a.package=e.package AND a.window_id=w.id
      AND a.frozen_entitlement_id IS DISTINCT FROM e.id)
    AND NOT (tstzrange(least(w.ends_at,greatest(w.starts_at,e.starts_at,o.confirmed_at)),w.ends_at,'[)')
      <@ coalesce((SELECT range_agg(tstzrange(a.freeze_from,a.freeze_until,'[)'))
       FROM billing.campaign_manual_time_awards a WHERE a.user_id=e.user_id AND a.package=e.package
        AND a.freeze_from IS NOT NULL AND a.freeze_until>a.freeze_from),'{}'::tstzmultirange))))
  ORDER BY e.user_id,e.package,w.id LIMIT 40
 LOOP
  -- Only the worker isolates a single booking. A direct confirmation stays atomic.
  BEGIN
   awarded:=awarded+billing.monthly_book_due_freeze(candidate.user_id,candidate.package,candidate.window_id);
  EXCEPTION WHEN check_violation OR datetime_field_overflow OR interval_field_overflow THEN
   GET STACKED DIAGNOSTICS failed_schema=SCHEMA_NAME, failed_table=TABLE_NAME, failed_check=CONSTRAINT_NAME;
   IF SQLSTATE='23514' AND (failed_schema IS DISTINCT FROM 'billing'
      OR coalesce(failed_table,'') NOT IN ('commerce_entitlements','campaign_manual_time_awards')) THEN
    RAISE;
   END IF;
   failed:=failed+1;
   -- Never log student IDs, payment details or the database error text.
   RAISE WARNING 'MONTH_BOOKING_FAILED state=% check=% window=% package=%',
     SQLSTATE, nullif(failed_check,''), candidate.window_id, candidate.package;
  END;
 END LOOP;
 IF failed>0 THEN RETURN jsonb_build_object('awarded',awarded,'failed',failed); END IF;
 RETURN jsonb_build_object('awarded',awarded);
END $worker$;
  EXECUTE pg_catalog.replace(pg_catalog.pg_get_functiondef(job.oid),job.prosrc,job_src);
  IF NOT EXISTS (
    SELECT FROM pg_catalog.pg_proc r WHERE r.oid=job.oid AND r.proowner=job.proowner
      AND r.proacl IS NOT DISTINCT FROM job.proacl AND r.prosecdef=job.prosecdef
      AND r.proconfig IS NOT DISTINCT FROM job.proconfig AND r.prosrc=job_src
  ) THEN RAISE EXCEPTION 'MONTH_WORKER_VERIFY'; END IF;
  definition := pg_catalog.replace(definition,start_anchor,lock_step||start_anchor);
  EXECUTE pg_catalog.replace(definition,anchor,addition||anchor);
END;
$monthly_paid_start$;
