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
 -- Both direct and renewal orders read the same package's deferred terms.
 -- Lock before either start calculation, including the existing renewal branch.
 IF o.start_rule IN ('confirmation','after_expiry') AND o.requested_start IS NULL
    AND o.package IN ('pro','pro_plus') AND o.billing_interval='month' AND o.duration_days IS NULL
    AND o.method IN ('bank','instapay','wallet') AND o.final_minor>0 AND o.confirmed_at IS NOT NULL
    AND o.group_id IS NULL AND i.id IS NULL AND o.commercial_purchase_id IS NULL
    AND (o.start_rule='after_expiry' OR NOT o.discount_term_renewal) THEN
   PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
     'commerce-month-confirmation:'||o.user_id::text||':'||o.package,0));
 END IF;
$before_start$;
  addition text := $before_end$
 -- Only direct, confirmed adult monthly transfers use this boundary.
 IF o.start_rule='confirmation' AND o.requested_start IS NULL
    AND o.package IN ('pro','pro_plus') AND o.billing_interval='month' AND o.duration_days IS NULL
    AND o.method IN ('bank','instapay','wallet') AND o.final_minor>0 AND o.confirmed_at IS NOT NULL
    AND o.group_id IS NULL AND i.id IS NULL AND o.commercial_purchase_id IS NULL
    AND NOT o.discount_term_renewal THEN
   SELECT greatest(v_start,o.confirmed_at,
     CASE WHEN billing.free_access_has(o.user_id,'ai') THEN (
       SELECT w.ends_at FROM billing.free_access_windows w
       WHERE w.enabled AND w.starts_at<=now() AND now()<w.ends_at
         AND billing.campaign_matches(w.targets,'ai')
       ORDER BY w.ends_at DESC,w.id LIMIT 1 FOR SHARE
     ) END,
     (SELECT max(e.ends_at)
      FROM billing.commerce_entitlements e
      JOIN billing.commerce_orders previous_order
        ON previous_order.id=e.order_id AND previous_order.user_id=e.user_id
      WHERE e.user_id=o.user_id AND e.package=o.package AND e.revoked_at IS NULL
        AND e.starts_at>now() AND previous_order.confirmed_at<e.starts_at
        AND previous_order.review_status='confirmed' AND previous_order.final_minor>0 AND previous_order.package=o.package
        AND previous_order.start_rule IN ('confirmation','after_expiry') AND previous_order.billing_interval='month'
        AND previous_order.method IN ('bank','instapay','wallet')
        AND previous_order.duration_days IS NULL AND previous_order.group_id IS NULL
        AND previous_order.requested_start IS NULL AND previous_order.commercial_purchase_id IS NULL)
   ) INTO v_start;
 END IF;
$before_end$;
BEGIN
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
