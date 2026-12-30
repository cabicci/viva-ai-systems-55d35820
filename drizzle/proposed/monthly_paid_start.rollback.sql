-- Proposed inverse of monthly_paid_start.sql. Do not run during confirmation.
-- Keep new sales paused before and after restoration: the earlier direct-sale
-- writer does not queue a new purchase behind an already reserved month.
-- Retain both readers to respect credited ends and keep a single allowance.
-- Restoring the old clock would also count overlapping manual bookings twice.
-- The original writer and worker do not award further overlap extensions.
-- No order, payment, entitlement or campaign award is rolled back here.
DO $return_month$
DECLARE
  job pg_catalog.pg_proc%ROWTYPE;
  job_hash text;
  job_src text;
  writer_id oid := 'billing.commerce_subscription_activate(uuid)'::regprocedure;
  helper_id oid := pg_catalog.to_regprocedure('billing.monthly_book_due_freeze(uuid,text,uuid)');
  w pg_catalog.pg_proc%ROWTYPE;
  h pg_catalog.pg_proc%ROWTYPE;
  body text;
  restored text;
  before_hash text;
  -- SHA-256 of LF-normalized prosrc: foundation (renamed by 0030), patched writer, helper.
  original_hash constant text := 'd3d67bae0b87779f224143af512004c22ab78ec5c6404a36d1ada88febc00492';
  patched_hash constant text := 'd4138423053d2cf927d97396e77d322c08cf7ed68400d150d1f23a2e067899ff';
  helper_hash constant text := 'd5ab1de4a167db90d597caaa0bfcad03f016e24d5a39ed0c39f21125a920bada';
  left_start integer;
  left_end integer;
  right_start integer;
  right_end integer;
BEGIN
  SELECT * INTO STRICT w FROM pg_catalog.pg_proc WHERE oid=writer_id;
  -- Run only as the original function owner, with no client execute grants.
  IF w.proowner<>current_user::regrole::oid OR NOT w.prosecdef
     OR w.prorettype<>'uuid'::regtype OR w.prokind<>'f' OR w.proretset
     OR w.prolang<>(SELECT oid FROM pg_catalog.pg_language WHERE lanname='plpgsql')
     OR w.proconfig IS DISTINCT FROM ARRAY['search_path=billing, public, pg_temp']
     OR w.proargnames IS DISTINCT FROM ARRAY['p_order']
     OR w.provolatile<>'v' OR w.proisstrict OR w.pronargdefaults<>0
     OR w.proparallel<>'u' OR w.proleakproof OR w.prosupport<>0
     OR EXISTS (SELECT FROM pg_catalog.aclexplode(coalesce(w.proacl,
          pg_catalog.acldefault('f',w.proowner))) a WHERE a.grantee<>w.proowner)
  THEN RAISE EXCEPTION 'MONTH_RETURN_WRITER_ATTRIBUTES'; END IF;

  body:=pg_catalog.replace(w.prosrc,E'\r\n',E'\n');
  before_hash:=pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(body,'UTF8')),'hex');
  SELECT * INTO STRICT job FROM pg_catalog.pg_proc
   WHERE oid='public.award_campaign_manual_time()'::regprocedure;
  job_hash:=pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.replace(job.prosrc,E'\r\n',E'\n'),'UTF8')),'hex');
  IF helper_id IS NULL AND before_hash=original_hash AND job_hash='354bdd40e6d1f09052458dfc4becb1380005ef3c2127c61ace720e5584833571' THEN RETURN; END IF;
  IF NOT EXISTS (
    SELECT FROM pg_catalog.pg_proc c
    WHERE c.oid='billing.campaign_paid_clock(uuid,text,timestamptz,text,text,timestamptz)'::regprocedure
     AND c.proowner=w.proowner AND c.prosecdef AND c.provolatile='s'
     AND c.proconfig IN (ARRAY['search_path=""'],ARRAY['search_path='])
     AND NOT EXISTS (SELECT FROM pg_catalog.aclexplode(coalesce(c.proacl,
       pg_catalog.acldefault('f',c.proowner))) a WHERE a.grantee<>c.proowner)
     AND pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
       pg_catalog.replace(c.prosrc,E'\r\n',E'\n'),'UTF8')),'hex')='651108d04827c98094c3ad3c4a000f2a964a34994dc60350267079053f758015'
  ) THEN RAISE EXCEPTION 'MONTH_RETURN_CLOCK'; END IF;
  IF NOT EXISTS (
    SELECT FROM pg_catalog.pg_proc c
    WHERE c.oid='billing.assistant_source_specs(uuid,text,text,uuid,timestamptz)'::regprocedure
     AND c.proowner=w.proowner AND c.prosecdef AND c.provolatile='s'
     AND c.proconfig IN (ARRAY['search_path=""'],ARRAY['search_path='])
     AND NOT EXISTS (SELECT FROM pg_catalog.aclexplode(coalesce(c.proacl,
       pg_catalog.acldefault('f',c.proowner))) a WHERE a.grantee<>c.proowner)
     AND pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
       pg_catalog.replace(c.prosrc,E'\r\n',E'\n'),'UTF8')),'hex')='f33247f31fbf2f2ac4282131c8c6c1f6515aa413ad2bd60943b09e7fe56a9061'
  ) THEN RAISE EXCEPTION 'MONTH_RETURN_SPECS'; END IF;
  IF helper_id IS NULL OR before_hash=original_hash THEN
    RAISE EXCEPTION 'MONTH_RETURN_INCOMPLETE';
  END IF;
  IF before_hash<>patched_hash THEN RAISE EXCEPTION 'MONTH_RETURN_WRITER_BODY'; END IF;

  SELECT * INTO STRICT h FROM pg_catalog.pg_proc WHERE oid=helper_id;
  IF h.proowner<>w.proowner OR h.prosecdef OR h.prokind<>'f' OR h.proretset
     OR h.prorettype<>'integer'::regtype OR h.prolang<>w.prolang
     OR h.proargnames IS DISTINCT FROM ARRAY['p_user','p_package','p_window']
     OR (h.proconfig IS DISTINCT FROM ARRAY['search_path=""']
         AND h.proconfig IS DISTINCT FROM ARRAY['search_path='])
     OR h.provolatile<>'v' OR h.proisstrict OR h.pronargdefaults<>1
     OR h.proparallel<>'u' OR h.proleakproof OR h.prosupport<>0
     OR EXISTS (SELECT FROM pg_catalog.aclexplode(coalesce(h.proacl,
          pg_catalog.acldefault('f',h.proowner))) a WHERE a.grantee<>h.proowner)
  THEN RAISE EXCEPTION 'MONTH_RETURN_HELPER_ATTRIBUTES'; END IF;
  IF pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
       pg_catalog.replace(h.prosrc,E'\r\n',E'\n'),'UTF8')),'hex')<>helper_hash
  THEN RAISE EXCEPTION 'MONTH_RETURN_HELPER_BODY'; END IF;

  -- The exact input and output digests pin both edits and the untouched middle.
  left_start:=pg_catalog.strpos(body,E'\n -- Direct and renewal orders read the same package''s unrevoked terms.');
  left_end:=pg_catalog.strpos(body,' v_start:=CASE o.start_rule WHEN ''date'' THEN greatest(o.requested_start,now()) ELSE now() END;');
  right_start:=pg_catalog.strpos(body,E'\n -- Preserve the renewal branch''s existing lower bounds, including card terms.');
  right_end:=pg_catalog.strpos(body,' v_end:=v_start+CASE WHEN o.duration_days IS NOT NULL THEN make_interval(days=>o.duration_days)');
  IF NOT (0<left_start AND left_start<left_end AND left_end<right_start AND right_start<right_end)
  THEN RAISE EXCEPTION 'MONTH_RETURN_BOUNDARIES'; END IF;
  restored:=pg_catalog.substr(body,1,left_start-1)
    ||pg_catalog.substr(body,left_end,right_start-left_end)||pg_catalog.substr(body,right_end);
  IF pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(restored,'UTF8')),'hex')<>original_hash
  THEN RAISE EXCEPTION 'MONTH_RETURN_ORIGINAL'; END IF;

  -- Restore the original 0059 body verbatim without undoing any balances.
  IF job.proowner<>current_user::regrole::oid OR NOT job.prosecdef
     OR job.prorettype<>'jsonb'::regtype OR job.prokind<>'f' OR job.proretset
     OR job.prolang<>(SELECT oid FROM pg_catalog.pg_language WHERE lanname='plpgsql')
     OR (job.proconfig IS DISTINCT FROM ARRAY['search_path=""']
         AND job.proconfig IS DISTINCT FROM ARRAY['search_path='])
     OR job.provolatile<>'v' OR job.proisstrict OR job.proparallel<>'u' OR job.proleakproof
     OR job.prosupport<>0 OR job_hash<>'2e62663b2ef2aa7e66abf074f2cb3641a358b1507a58ab48e34a38b537e45834'
  THEN RAISE EXCEPTION 'MONTH_WORKER_MISMATCH'; END IF;
  job_src:=$worker$
DECLARE candidate record; window_row billing.free_access_windows%ROWTYPE; term_ids uuid[];
 first_term uuid; last_term uuid; frozen_from timestamptz; first_end timestamptz; original_end timestamptz;
 paused_for interval; awarded integer:=0;
BEGIN
 PERFORM billing.commercial_require_service();
 IF NOT pg_try_advisory_xact_lock(hashtextextended('campaign-manual-time',0)) THEN
  RETURN jsonb_build_object('awarded',0);
 END IF;
 FOR candidate IN
  SELECT DISTINCT w.id AS window_id,e.user_id,e.package
  FROM billing.free_access_windows w
  JOIN billing.commerce_entitlements e ON e.starts_at<w.ends_at AND e.ends_at>w.starts_at
   AND e.starts_at<=now() AND e.ends_at>now() AND e.revoked_at IS NULL
  JOIN billing.commerce_orders o ON o.id=e.order_id AND o.user_id=e.user_id
  WHERE w.enabled AND w.stripe_renewal_eligible AND w.starts_at<=now()
   AND o.confirmed_at IS NOT NULL AND o.confirmed_at<w.ends_at AND o.review_status='confirmed' AND o.final_minor>0
   AND billing.commercial_account_allowed(e.user_id)
   AND NOT EXISTS(SELECT 1 FROM billing.campaign_manual_time_awards a
    WHERE a.user_id=e.user_id AND a.package=e.package AND (a.window_id=w.id
     OR (a.freeze_from<w.ends_at AND w.starts_at<a.freeze_until)))
  ORDER BY e.user_id,e.package,w.id LIMIT 40
 LOOP
  PERFORM billing.commercial_lock(candidate.user_id);
  SELECT * INTO window_row FROM billing.free_access_windows WHERE id=candidate.window_id FOR SHARE;
  IF NOT FOUND OR NOT window_row.enabled OR NOT window_row.stripe_renewal_eligible OR now()<window_row.starts_at
   OR NOT billing.commercial_account_allowed(candidate.user_id)
   OR EXISTS(SELECT 1 FROM billing.campaign_manual_time_awards a WHERE a.user_id=candidate.user_id
    AND a.package=candidate.package AND (a.window_id=window_row.id
      OR (a.freeze_from<window_row.ends_at AND window_row.starts_at<a.freeze_until)))
  THEN CONTINUE; END IF;
  -- Move the boundaries between already paid contiguous terms as well as the
  -- final expiry, keeping each term's purchased days and its content grants.
  WITH RECURSIVE paid AS (
   SELECT e.id,e.starts_at,e.ends_at,o.confirmed_at FROM billing.commerce_entitlements e
   JOIN billing.commerce_orders o ON o.id=e.order_id AND o.user_id=e.user_id
   WHERE e.user_id=candidate.user_id AND e.package=candidate.package AND e.revoked_at IS NULL
    AND o.confirmed_at IS NOT NULL AND o.review_status='confirmed' AND o.final_minor>0
  ), first AS (
   SELECT * FROM paid WHERE starts_at<=now() AND ends_at>now()
    AND greatest(window_row.starts_at,starts_at,confirmed_at)<least(window_row.ends_at,ends_at)
   ORDER BY starts_at,id LIMIT 1
  ), chain AS (
   SELECT id,starts_at,ends_at FROM first
   UNION
   SELECT p.id,p.starts_at,p.ends_at FROM chain c JOIN paid p ON p.starts_at=c.ends_at
  )
  SELECT ARRAY(SELECT id FROM chain ORDER BY starts_at,id),
   (SELECT id FROM first),
   (SELECT greatest(window_row.starts_at,starts_at,confirmed_at) FROM first),
   (SELECT ends_at FROM first),
   (SELECT id FROM chain ORDER BY ends_at DESC,id LIMIT 1),
   (SELECT max(ends_at) FROM chain)
   INTO term_ids,first_term,frozen_from,first_end,last_term,original_end;
  IF first_term IS NULL THEN CONTINUE; END IF;
  paused_for:=window_row.ends_at-frozen_from;
  INSERT INTO billing.campaign_manual_time_awards(
   window_id,entitlement_id,user_id,package,old_end,new_end,freeze_from,freeze_until,frozen_end,frozen_entitlement_id
  ) VALUES(window_row.id,last_term,candidate.user_id,candidate.package,original_end,
    original_end+paused_for,frozen_from,window_row.ends_at,first_end,first_term)
  ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN CONTINUE; END IF;
  UPDATE billing.commerce_entitlements SET
   starts_at=CASE WHEN id=first_term THEN starts_at ELSE starts_at+paused_for END,
   ends_at=ends_at+paused_for
  WHERE id=ANY(term_ids);
  awarded:=awarded+1;
 END LOOP;
 RETURN jsonb_build_object('awarded',awarded);
END $worker$;
  EXECUTE pg_catalog.replace(pg_catalog.pg_get_functiondef(job.oid),job.prosrc,job_src);
  IF NOT EXISTS (
    SELECT FROM pg_catalog.pg_proc r WHERE r.oid=job.oid AND r.proowner=job.proowner
      AND r.proacl IS NOT DISTINCT FROM job.proacl AND r.prosecdef=job.prosecdef
      AND r.proconfig IS NOT DISTINCT FROM job.proconfig AND r.prosrc=job_src
  ) THEN RAISE EXCEPTION 'MONTH_WORKER_VERIFY'; END IF;
  EXECUTE pg_catalog.replace(pg_catalog.pg_get_functiondef(writer_id),w.prosrc,restored);
  IF NOT EXISTS (
    SELECT FROM pg_catalog.pg_proc r WHERE r.oid=writer_id AND r.proowner=w.proowner
      AND r.proacl IS NOT DISTINCT FROM w.proacl AND r.prosecdef=w.prosecdef
      AND r.proconfig IS NOT DISTINCT FROM w.proconfig AND r.prosrc=restored
      AND r.oid='billing.commerce_subscription_activate(uuid)'::regprocedure
  ) THEN RAISE EXCEPTION 'MONTH_RETURN_VERIFY'; END IF;
  DROP FUNCTION billing.monthly_book_due_freeze(uuid,text,uuid) RESTRICT;
  IF pg_catalog.to_regprocedure('billing.monthly_book_due_freeze(uuid,text,uuid)') IS NOT NULL
  THEN RAISE EXCEPTION 'MONTH_RETURN_HELPER_REMAINS'; END IF;
END;
$return_month$;
