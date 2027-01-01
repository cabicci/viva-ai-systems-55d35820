-- Retain grants and recorded reviews in both directions.
DO $late_return$
DECLARE
  fn constant regprocedure := 'public.package_stripe_adjust(uuid,uuid,text,text,text,text,bigint,text,timestamptz,jsonb)'::regprocedure;
  source text;
  permissions aclitem[];
  edited text;
BEGIN
  PERFORM pg_catalog.set_config('lock_timeout','2s',true);
  SELECT pg_get_functiondef(oid),proacl INTO STRICT source,permissions FROM pg_catalog.pg_proc
    WHERE oid=fn AND proowner=current_user::regrole AND prosecdef
      AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='8d8d03e98193b9f3f74f3b3f3fbd9f6107fcd4a42d4e55adc6b361d93ec89d62';
  edited:=replace(source,$old$ -- Also handles a refund notification arriving before the paid notification.$old$,$new$ -- Failed returns can flag an existing refund, never settle a payment.
 IF EXISTS (SELECT FROM jsonb_array_elements(changes) e
            WHERE e->>'state' IN ('refund_failed','refund_canceled')) THEN
   item:=changes->0; ref:=item->>'id';
   IF jsonb_array_length(changes)<>1 OR num_nulls(buyer,target,checkout,notification,
      intent,charge,amount,denomination,paid_at,ref)<>0
      OR notification!~'^evt_[A-Za-z0-9]{1,180}$' OR ref!~'^re_[A-Za-z0-9]{1,180}$'
      OR jsonb_typeof(item->'amount') IS DISTINCT FROM 'number'
      OR (item->>'amount')!~'^[1-9][0-9]*$' OR (item->>'amount')::bigint>amount
   THEN RAISE EXCEPTION 'PACKAGE_RISK_EVIDENCE'; END IF;
   part:=(item->>'amount')::bigint;
   PERFORM billing.commercial_lock(buyer);
   PERFORM pg_advisory_xact_lock(219,hashtext(notification));
   PERFORM pg_advisory_xact_lock(220,hashtext(intent));
   SELECT * INTO STRICT o FROM billing.commerce_orders WHERE id=target AND method='stripe'
     AND package_selection_id IS NOT NULL AND user_id=buyer
     AND final_minor=amount AND currency=denomination FOR UPDATE;
   SELECT payment_id INTO STRICT funds FROM billing.commerce_provider_references
     WHERE provider='stripe' AND order_id=o.id AND reference=checkout FOR UPDATE;
   IF funds IS NOT NULL THEN
     PERFORM 1 FROM billing.commerce_payments p WHERE p.id=funds AND p.method='stripe'
       AND p.user_id=buyer AND p.currency=denomination AND p.amount_minor=amount
       AND p.transaction_reference=intent AND p.received_at=paid_at
       AND p.parameters->>'charge'=charge AND p.parameters->>'session'=checkout FOR UPDATE;
     IF NOT FOUND THEN RAISE EXCEPTION 'PACKAGE_RISK_EVIDENCE'; END IF;
   END IF;
   PERFORM pg_advisory_xact_lock(221,hashtext(ref));
   SELECT * INTO r FROM billing.commerce_refunds WHERE request_key='stripe:adjust:'||ref;
   IF NOT FOUND THEN RETURN 'ignored'; END IF;
   IF funds IS NULL OR (r.payment_id,r.order_id,r.reason::text,r.reference::text,r.amount_minor,
        r.parameters->>'charge',r.parameters->>'provider_amount')
        IS DISTINCT FROM (funds,o.id,'stripe_refund'::text,ref,part,charge,part::text)
   THEN RAISE EXCEPTION 'PACKAGE_RISK_EVIDENCE'; END IF;
   INSERT INTO billing.commerce_audit(action,target_id,user_id,details)
   SELECT 'package_stripe_review',o.id,buyer,jsonb_build_object('event',notification,
     'reason','refund_failed_after_success','refund',ref,'state',item->>'state',
     'charge',charge,'amount',part,'currency',denomination)
   WHERE NOT EXISTS(SELECT FROM billing.commerce_audit a WHERE a.target_id=o.id
     AND a.action='package_stripe_review' AND a.details->>'reason'='refund_failed_after_success'
     AND a.details->>'refund'=ref);
   RETURN 'review';
 END IF;
 -- Also handles a refund notification arriving before the paid notification.$new$);
  IF edited=source THEN RAISE EXCEPTION 'PACKAGE_RETURN_BASELINE'; END IF;
  EXECUTE edited;
  IF NOT EXISTS(SELECT FROM pg_catalog.pg_proc WHERE oid=fn AND proowner=current_user::regrole
    AND prosecdef AND proacl IS NOT DISTINCT FROM permissions AND pg_get_functiondef(oid)=edited
    AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='b31c6385d2cdd5ae20ef4909ddd0d3caa8945217d3b3feb4b7fc53cbf2da8779')
  THEN RAISE EXCEPTION 'PACKAGE_RETURN_MISMATCH'; END IF;
END $late_return$;
