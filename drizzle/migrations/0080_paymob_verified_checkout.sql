-- Paymob is an additional, disabled-by-default rail. Existing manual and Stripe
-- commands, provider identities, prices and grants remain their source of truth.
ALTER TABLE billing.commerce_control ADD COLUMN paymob_live_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE billing.commerce_provider_references ADD COLUMN details jsonb NOT NULL DEFAULT '{}';
--> statement-breakpoint
ALTER TABLE billing.commerce_orders DROP CONSTRAINT commerce_orders_method_check;
ALTER TABLE billing.commerce_orders ADD CONSTRAINT commerce_orders_no_stripe CHECK(method<>'stripe');
ALTER TABLE billing.commercial_purchases DROP CONSTRAINT commercial_purchases_payment_rail_check;
ALTER TABLE billing.commercial_purchases ADD CONSTRAINT commercial_purchases_payment_rail_check
 CHECK(payment_rail IN ('stripe','instapay','wallet','bank','paymob'));
ALTER TABLE billing.commerce_orders DROP CONSTRAINT commerce_one_time_binding;
ALTER TABLE billing.commerce_orders ADD CONSTRAINT commerce_one_time_binding CHECK(
 (package IN ('lifetime_course','question_topup') AND billing_interval='one_time'
  AND commercial_purchase_id IS NOT NULL AND group_id IS NULL AND duration_days IS NULL
  AND currency='EGP' AND method IN ('instapay','wallet','bank','paymob') AND final_minor>0)
 OR (package NOT IN ('lifetime_course','question_topup') AND billing_interval<>'one_time'
  AND commercial_purchase_id IS NULL));
--> statement-breakpoint
CREATE FUNCTION billing.paymob_hold(p_order uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE o billing.commerce_orders%ROWTYPE; p billing.commercial_purchases%ROWTYPE;
BEGIN
 SELECT * INTO STRICT o FROM billing.commerce_orders WHERE id=p_order AND method='paymob' FOR UPDATE;
 UPDATE billing.commerce_entitlements SET revoked_at=coalesce(revoked_at,now()) WHERE order_id=o.id;
 IF o.commercial_purchase_id IS NOT NULL THEN
  SELECT * INTO STRICT p FROM billing.commercial_purchases WHERE id=o.commercial_purchase_id AND payment_rail='paymob' FOR UPDATE;
  IF p.state='fulfilled' AND p.kind='question_topup' THEN
   INSERT INTO billing.ai_credit_ledger(user_id,entry_type,credit_units,balance_after,source_type,source_id,idempotency_key,occurred_at,metadata)
   VALUES(p.user_id,'refund',-p.quantity,billing.assistant_wallet_units(p.user_id,p.wallet_scope)-p.quantity,
    'commercial_purchase_hold',p.id,'commercial:hold:'||p.id,now(),jsonb_build_object('wallet_scope',p.wallet_scope,'payment_method','paymob'))
   ON CONFLICT(idempotency_key) DO NOTHING;
  END IF;
  UPDATE billing.commercial_purchases SET state='held',held_at=coalesce(held_at,now()),hold_reason='paymob_review' WHERE id=p.id;
 END IF;
 -- A hold is not evidence that money has been refunded.
 UPDATE billing.commerce_orders SET review_status='rejected',review_reason='paymob_review' WHERE id=o.id;
END $$;
REVOKE ALL ON FUNCTION billing.paymob_hold(uuid) FROM PUBLIC,anon,authenticated,service_role;
--> statement-breakpoint
CREATE FUNCTION public.paymob_command(p_action text,p_user uuid DEFAULT NULL,p_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE o billing.commerce_orders%ROWTYPE; p billing.commercial_purchases%ROWTYPE;
 r billing.commerce_provider_references%ROWTYPE; q jsonb; d jsonb; selection jsonb;
 email text; k uuid; uid uuid; oid uuid; tx text; desired text; existing uuid; active_id uuid;
BEGIN
 PERFORM billing.commercial_require_service();
 IF jsonb_typeof(p_data) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'PAYMOB_INVALID_INPUT'; END IF;
 IF p_action='available' THEN
  RETURN to_jsonb(EXISTS(SELECT 1 FROM billing.commerce_control WHERE enabled AND paymob_live_enabled));
 END IF;
 IF p_action='lookup' THEN
  SELECT * INTO r FROM billing.commerce_provider_references WHERE provider='paymob'
   AND reference='provider-order:'||(p_data->>'providerOrderId');
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO r FROM billing.commerce_provider_references WHERE provider='paymob' AND reference='order:'||r.order_id;
  RETURN r.details->'binding';
 END IF;
 IF p_action='reserve' THEN
  IF NOT EXISTS(SELECT 1 FROM billing.commerce_control WHERE enabled AND paymob_live_enabled)
   THEN RAISE EXCEPTION 'PAYMOB_DISABLED'; END IF;
  IF p_data->>'environment' IS DISTINCT FROM 'live' OR coalesce((p_data->>'integrationId')::bigint,0) NOT IN (4564356,2783594)
   OR (p_data->>'merchantId')::bigint IS DISTINCT FROM 495245 OR coalesce((p_data->>'ownerId')::bigint,0)<=0
   THEN RAISE EXCEPTION 'PAYMOB_CONFIGURATION_INVALID'; END IF;
  PERFORM billing.commercial_lock(p_user);
  email:=billing.commerce_assert_identity(p_user);
  IF NOT billing.commercial_account_allowed(p_user) THEN RAISE EXCEPTION 'PAYMOB_ACCOUNT_DENIED'; END IF;
  selection:=p_data->'selection';
  IF jsonb_typeof(selection) IS DISTINCT FROM 'object' OR selection-ARRAY['package','market','billing_interval','academicAssistant','renewal','kind','area','course','child_id','wallet_scope','code','phone','key']<>'{}'::jsonb
   THEN RAISE EXCEPTION 'PAYMOB_SELECTION_INVALID'; END IF;
  k:=(selection->>'key')::uuid;
  IF k IS NULL THEN RAISE EXCEPTION 'PAYMOB_REQUEST_KEY_REQUIRED'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('commerce-key:'||p_user::text||':'||k::text,0));
  SELECT * INTO o FROM billing.commerce_orders WHERE request_key=p_user::text||':'||k::text FOR UPDATE;
  IF FOUND THEN
   IF o.method<>'paymob' OR o.parameters IS DISTINCT FROM selection THEN RAISE EXCEPTION 'COMMERCE_RETRY_CONFLICT'; END IF;
   SELECT * INTO STRICT r FROM billing.commerce_provider_references WHERE provider='paymob' AND reference='order:'||o.id;
   IF r.details->'binding'->>'integrationId' IS DISTINCT FROM p_data->>'integrationId'
    OR r.details->'binding'->>'ownerId' IS DISTINCT FROM p_data->>'ownerId'
    THEN RAISE EXCEPTION 'PAYMOB_CONFIGURATION_CHANGED'; END IF;
   RETURN jsonb_build_object('orderId',o.id,'amountMinor',o.final_minor,'currency',o.currency,'title',o.package);
  END IF;
  IF selection ? 'kind' THEN
   q:=billing.commercial_manual_quote(p_user,selection);
   UPDATE billing.commercial_purchases cp SET state='expired'
    FROM billing.commerce_orders old_order WHERE old_order.commercial_purchase_id=cp.id
    AND cp.user_id=p_user AND cp.payment_rail='paymob' AND cp.state='pending' AND old_order.expires_at<=now();
   INSERT INTO billing.commercial_purchases(user_id,kind,area,course,child_id,wallet_scope,amount_minor,currency,request_id,parameters,payment_rail)
   VALUES(p_user,selection->>'kind',nullif(selection->>'area',''),nullif(selection->>'course',''),
    nullif(selection->>'child_id','')::uuid,selection->>'wallet_scope',(q->>'final_minor')::integer,'EGP',k,
    selection||jsonb_build_object('quote',q,'manual',true),'paymob') RETURNING * INTO p;
  ELSE
   IF selection->>'market' IS DISTINCT FROM 'EG' OR selection->>'package' IS NULL
    OR selection->>'package' NOT IN ('pro','pro_plus','academic','technical','kids')
    OR selection->>'billing_interval' IS NULL OR selection->>'billing_interval' NOT IN ('month','year')
    THEN RAISE EXCEPTION 'PAYMOB_SELECTION_INVALID'; END IF;
   IF selection->>'package'='kids' AND (NOT billing.commerce_kids_parent(p_user)
    OR NOT EXISTS(SELECT 1 FROM public.kids_parent_access_requests WHERE parent_id=p_user AND country_code='EG'))
    THEN RAISE EXCEPTION 'COMMERCE_PARENT_REQUIRED'; END IF;
   q:=billing.academic_checkout_quote(selection->>'package','EG',selection->>'billing_interval',selection->>'code',email,
    coalesce((selection->>'renewal')::boolean,false),coalesce((selection->>'academicAssistant')::boolean,false));
  END IF;
  IF q->>'currency' IS DISTINCT FROM 'EGP' OR coalesce((q->>'final_minor')::bigint,0)<=0
   OR q->>'offer_kind'='complimentary' THEN RAISE EXCEPTION 'PAYMOB_POSITIVE_EGP_REQUIRED'; END IF;
  INSERT INTO billing.commerce_orders(user_id,recipient_email,package,billing_interval,start_rule,original_minor,final_minor,currency,method,instructions_snapshot,offer_id,request_key,parameters,commercial_purchase_id,expires_at)
  VALUES(p_user,email,coalesce(selection->>'kind',selection->>'package'),CASE WHEN selection ? 'kind' THEN 'one_time' ELSE selection->>'billing_interval' END,
   CASE WHEN coalesce((selection->>'renewal')::boolean,false) THEN 'after_expiry' ELSE 'confirmation' END,
   (q->>'original_minor')::bigint,(q->>'final_minor')::bigint,'EGP','paymob','{}',nullif(q->>'offer_id','')::uuid,
   p_user::text||':'||k::text,selection,p.id,now()+interval '1 hour') RETURNING * INTO o;
  IF o.offer_id IS NOT NULL THEN
   IF q->>'phone_required'='true' THEN
    PERFORM billing.commerce_assert_offer_phone(o.offer_id,selection->>'phone',email,p_user,o.id,NULL);
    UPDATE billing.commerce_orders SET redemption_phone=selection->>'phone' WHERE id=o.id;
   END IF;
   UPDATE billing.commerce_orders SET expires_at=least(expires_at,(SELECT valid_until FROM billing.commerce_offers WHERE id=o.offer_id)) WHERE id=o.id RETURNING * INTO o;
  END IF;
  d:=jsonb_build_object('provider','paymob_eg','environment','live','localOrderId',o.id,'userId',p_user,
   'reference','masaarat-paymob-live-'||o.id,'amountMinor',o.final_minor,'currency','EGP',
   'integrationId',(p_data->>'integrationId')::bigint,'merchantId',495245,'ownerId',(p_data->>'ownerId')::bigint,'createdAt',o.created_at);
  INSERT INTO billing.commerce_provider_references(order_id,provider,reference,state,details)
   VALUES(o.id,'paymob','order:'||o.id,'new',jsonb_build_object('binding',d));
  RETURN jsonb_build_object('orderId',o.id,'amountMinor',o.final_minor,'currency','EGP','title',o.package);
 END IF;
 oid:=(p_data->>'orderId')::uuid;
 SELECT user_id INTO uid FROM billing.commerce_orders WHERE id=oid AND method='paymob';
 IF uid IS NULL OR p_user IS DISTINCT FROM uid THEN RAISE EXCEPTION 'PAYMOB_ORDER_FORBIDDEN'; END IF;
 PERFORM billing.commercial_lock(uid);
 SELECT * INTO STRICT o FROM billing.commerce_orders WHERE id=oid AND method='paymob' FOR UPDATE;
 SELECT * INTO STRICT r FROM billing.commerce_provider_references WHERE provider='paymob' AND reference='order:'||oid FOR UPDATE;
 IF p_action='status' THEN
  RETURN jsonb_build_object('orderId',o.id,'reference',o.reference,'state',r.state,'amountMinor',o.final_minor,'currency',o.currency);
 ELSIF p_action='claim' THEN
  IF NOT EXISTS(SELECT 1 FROM billing.commerce_control WHERE enabled AND paymob_live_enabled)
   OR r.state<>'new' OR o.expires_at<=now() OR o.review_status<>'awaiting_receipt'
   OR NOT billing.commercial_account_allowed(uid) THEN RETURN 'false'; END IF;
  PERFORM billing.commerce_assert_identity(uid);
  UPDATE billing.commerce_provider_references SET state='creating' WHERE id=r.id;
  RETURN 'true';
 ELSIF p_action='bind' THEN
  IF r.state<>'creating' OR coalesce(p_data->>'intentionId','') NOT LIKE 'pi_live_%' OR coalesce((p_data->>'providerOrderId')::bigint,0)<=0
   THEN RAISE EXCEPTION 'PAYMOB_BINDING_INVALID'; END IF;
  INSERT INTO billing.commerce_provider_references(order_id,provider,reference,state)
   VALUES(oid,'paymob','provider-order:'||(p_data->>'providerOrderId'),'bound');
  UPDATE billing.commerce_provider_references SET state='bound',details=jsonb_set(details,'{binding}',
   details->'binding'||jsonb_build_object('intentionId',p_data->>'intentionId','providerOrderId',(p_data->>'providerOrderId')::bigint)) WHERE id=r.id;
  RETURN 'true';
 ELSIF p_action='ambiguous' THEN
  UPDATE billing.commerce_provider_references SET state='ambiguous' WHERE id=r.id AND state='creating';
  RETURN 'true';
 ELSIF p_action<>'record' THEN RAISE EXCEPTION 'PAYMOB_ACTION_INVALID'; END IF;
 d:=p_data->'evidence'; tx:=d->>'transactionId'; desired:=d->>'state';
 IF desired IS NULL OR desired NOT IN ('pending','failed','paid','held') OR coalesce(tx,'')!~'^[1-9][0-9]*$'
  OR r.state IN ('new','creating','ambiguous') OR d->>'environment' IS DISTINCT FROM 'live'
  OR d->>'localOrderId' IS DISTINCT FROM oid::text OR d->>'userId' IS DISTINCT FROM uid::text
  OR (d->>'amountMinor')::bigint IS DISTINCT FROM o.final_minor
  OR d->>'providerOrderId' IS DISTINCT FROM r.details->'binding'->>'providerOrderId'
  OR d->>'intentionId' IS DISTINCT FROM r.details->'binding'->>'intentionId'
  THEN RAISE EXCEPTION 'PAYMOB_EVIDENCE_MISMATCH'; END IF;
 INSERT INTO billing.commerce_provider_references(order_id,provider,reference,state,verified_at)
  VALUES(oid,'paymob','transaction:'||tx,desired,now()) ON CONFLICT(provider,reference) DO NOTHING;
 SELECT order_id INTO existing FROM billing.commerce_provider_references WHERE provider='paymob' AND reference='transaction:'||tx;
 IF existing IS DISTINCT FROM oid THEN RAISE EXCEPTION 'PAYMOB_TRANSACTION_REUSED'; END IF;
 -- Holds are terminal. Out-of-order failures cannot revoke successful payments.
 IF r.state='held' THEN RETURN jsonb_build_object('state','held'); END IF;
 IF desired='paid' AND (r.details ? 'paidTransactionId') AND r.details->>'paidTransactionId'<>tx THEN desired:='held'; END IF;
 IF desired='paid' AND r.state<>'paid' AND (o.expires_at<=now() OR o.review_status IN ('cancelled','expired','refunded','rejected')
  OR NOT billing.commercial_account_allowed(uid) OR NOT EXISTS(SELECT 1 FROM auth.users au WHERE au.id=uid AND lower(au.email)=o.recipient_email AND au.email_confirmed_at IS NOT NULL)) THEN desired:='held'; END IF;
 IF desired='paid' AND r.state<>'paid' THEN
  IF o.package='kids' AND NOT billing.commerce_kids_parent(uid) THEN desired:='held'; END IF;
  IF o.commercial_purchase_id IS NOT NULL THEN
   SELECT * INTO STRICT p FROM billing.commercial_purchases WHERE id=o.commercial_purchase_id FOR UPDATE;
   IF p.payment_rail<>'paymob' OR p.user_id IS DISTINCT FROM uid OR p.amount_minor<>o.final_minor OR p.currency<>'EGP' OR p.kind<>o.package
    THEN RAISE EXCEPTION 'PAYMOB_PURCHASE_MISMATCH'; END IF;
   IF p.state<>'pending' OR (p.kind='lifetime_course' AND NOT billing.commercial_selection_valid(uid,p.area,p.course,p.child_id))
    THEN desired:='held'; END IF;
  END IF;
 END IF;
 IF desired='held' THEN
  UPDATE billing.commerce_provider_references SET state='held',verified_at=now() WHERE id=r.id;
  PERFORM billing.paymob_hold(oid);
 ELSIF r.state='paid' THEN RETURN jsonb_build_object('state','paid');
 ELSIF desired='paid' THEN
  PERFORM billing.commerce_assert_identity(uid);
  PERFORM 1 FROM billing.commerce_offers WHERE id=o.offer_id FOR UPDATE;
  UPDATE billing.commerce_provider_references SET state='paid',verified_at=now(),details=details||jsonb_build_object('paidTransactionId',tx) WHERE id=r.id;
  UPDATE billing.commerce_orders SET review_status='confirmed',confirmed_at=now(),offer_consumed=offer_id IS NOT NULL WHERE id=oid;
  IF o.commercial_purchase_id IS NULL THEN
   active_id:=billing.commerce_subscription_activate(oid);
   IF active_id IS NULL THEN RAISE EXCEPTION 'PAYMOB_ACTIVATION_INCOMPLETE'; END IF;
  ELSE
   SELECT * INTO STRICT p FROM billing.commercial_purchases WHERE id=o.commercial_purchase_id FOR UPDATE;
   IF p.payment_rail<>'paymob' OR p.user_id IS DISTINCT FROM uid OR p.amount_minor<>o.final_minor OR p.currency<>'EGP'
    OR p.kind<>o.package OR p.state<>'pending' OR (p.kind='lifetime_course' AND NOT billing.commercial_selection_valid(uid,p.area,p.course,p.child_id))
    THEN RAISE EXCEPTION 'PAYMOB_PURCHASE_MISMATCH'; END IF;
   UPDATE billing.commercial_purchases SET state='fulfilled',paid_at=now() WHERE id=p.id;
   IF p.kind='question_topup' THEN
    INSERT INTO billing.ai_credit_ledger(user_id,entry_type,credit_units,balance_after,source_type,source_id,expires_at,idempotency_key,occurred_at,metadata)
    VALUES(uid,'grant',p.quantity,billing.assistant_wallet_units(uid,p.wallet_scope)+p.quantity,'commercial_purchase',p.id,NULL,
     'commercial:purchase:'||p.id,now(),jsonb_build_object('wallet_scope',p.wallet_scope,'payment_method','paymob'));
   END IF;
  END IF;
  PERFORM billing.queue_commerce_payment_mail(oid);
 ELSE
  UPDATE billing.commerce_provider_references SET state=desired,verified_at=now() WHERE id=r.id;
 END IF;
 RETURN jsonb_build_object('state',(SELECT state FROM billing.commerce_provider_references WHERE id=r.id));
END $$;
REVOKE ALL ON FUNCTION public.paymob_command(text,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.paymob_command(text,uuid,jsonb) TO service_role;
--> statement-breakpoint
-- Manual admin actions cannot manufacture a provider-confirmed payment.
CREATE FUNCTION billing.paymob_order_guard() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF NEW.method='paymob' AND NEW.review_status='confirmed' AND NOT EXISTS(
  SELECT 1 FROM billing.commerce_provider_references WHERE provider='paymob' AND reference='order:'||NEW.id AND state='paid' AND verified_at IS NOT NULL)
  THEN RAISE EXCEPTION 'PAYMOB_VERIFIED_PAYMENT_REQUIRED'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION billing.paymob_order_guard() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER paymob_order_confirmation_guard BEFORE INSERT OR UPDATE ON billing.commerce_orders FOR EACH ROW EXECUTE FUNCTION billing.paymob_order_guard();
--> statement-breakpoint
-- Extend the existing scoped order projection, exposing state only, never
-- provider credentials, raw callbacks, transaction payloads or card details.
CREATE OR REPLACE FUNCTION billing.commercial_order_view(p_order jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce((SELECT p_order||jsonb_build_object('commercial_purchase',jsonb_build_object(
  'state',cp.state,'kind',cp.kind,'area',cp.area,'course',cp.course,'child_id',cp.child_id,'wallet_scope',cp.wallet_scope))
  FROM billing.commerce_orders co JOIN billing.commercial_purchases cp ON cp.id=co.commercial_purchase_id
  WHERE co.id=(p_order->>'id')::uuid),p_order)
  || CASE WHEN p_order->>'method'='paymob' THEN jsonb_build_object('paymob_state',
   (SELECT state FROM billing.commerce_provider_references WHERE provider='paymob' AND reference='order:'||(p_order->>'id')))
   ELSE '{}'::jsonb END;
$$;
REVOKE ALL ON FUNCTION billing.commercial_order_view(jsonb) FROM PUBLIC,anon,authenticated,service_role;
