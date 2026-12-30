-- Book only this buyer's due pause before reading the next start. The periodic
-- worker (0059) owns its own batch, role check and global lock. Both paths
-- share the buyer lock, recheck the window and use the same one-time record.
-- The connected tests compare their dates and award records in both orders.
CREATE FUNCTION billing.monthly_book_due_freeze(p_user uuid,p_package text) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $due$
DECLARE candidate record; window_row billing.free_access_windows%ROWTYPE; term_ids uuid[];
 first_term uuid; last_term uuid; frozen_from timestamptz; first_end timestamptz; original_end timestamptz;
 paused_for interval;
BEGIN
 PERFORM billing.commercial_lock(p_user);
 FOR candidate IN
  SELECT DISTINCT w.id AS window_id,e.user_id,e.package
  FROM billing.free_access_windows w
  JOIN billing.commerce_entitlements e ON e.starts_at<w.ends_at AND e.ends_at>w.starts_at
   AND e.starts_at<=now() AND e.ends_at>now() AND e.revoked_at IS NULL
  JOIN billing.commerce_orders o ON o.id=e.order_id AND o.user_id=e.user_id
  WHERE e.user_id=p_user AND e.package=p_package
    AND w.enabled AND w.stripe_renewal_eligible AND w.starts_at<=now()
   AND o.confirmed_at IS NOT NULL AND o.confirmed_at<w.ends_at AND o.review_status='confirmed' AND o.final_minor>0
   AND billing.commercial_account_allowed(e.user_id)
   AND NOT EXISTS(SELECT 1 FROM billing.campaign_manual_time_awards a
    WHERE a.user_id=e.user_id AND a.package=e.package AND (a.window_id=w.id
     OR (a.freeze_from<w.ends_at AND w.starts_at<a.freeze_until)))
  ORDER BY e.user_id,e.package,w.id
 LOOP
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
 END LOOP;
END $due$;
REVOKE ALL ON FUNCTION billing.monthly_book_due_freeze(uuid,text) FROM PUBLIC,anon,authenticated,service_role;

-- Proposed correction to the existing subscription writer after 0030 and 0075.
-- Keep the function identity, owner, ACLs and the original duration calculation.
DO $monthly_paid_start$
DECLARE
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
      ON h.oid='billing.monthly_book_due_freeze(uuid,text)'::regprocedure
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
  definition := pg_catalog.replace(definition,start_anchor,lock_step||start_anchor);
  EXECUTE pg_catalog.replace(definition,anchor,addition||anchor);
END;
$monthly_paid_start$;
