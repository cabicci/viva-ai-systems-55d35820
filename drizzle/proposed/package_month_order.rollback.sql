-- Run in the same isolated fixture. Never discard a binding or a customer's records.
LOCK TABLE billing.commerce_orders IN ACCESS EXCLUSIVE MODE;
DO $check$
BEGIN
 IF EXISTS (SELECT FROM billing.commerce_orders WHERE package_selection_id IS NOT NULL)
 THEN RAISE EXCEPTION 'PACKAGE_ORDERS_PRESENT'; END IF;
END $check$;
DO $coupon_count$
DECLARE
 x record;
 original text;
 replacement text;
 old_def text;
 next_def text;
 prior_owner oid;
 prior_acl aclitem[];
BEGIN
 FOR x IN SELECT * FROM (VALUES
  ('billing.package_pricing_context(uuid,uuid[],text,jsonb,text)'::regprocedure,'(SELECT count(*) FROM billing.package_confirmed_prices z WHERE z.coupon_id=d.id)'),
  ('billing.confirm_package_price(uuid,uuid,text,uuid[],jsonb)'::regprocedure,'(SELECT count(*) FROM billing.package_confirmed_prices WHERE coupon_id=d.id)')
 ) AS changes(target,base)
 LOOP
   original:='billing.package_coupon_uses(d.id)';
   replacement:=x.base;
   SELECT pg_get_functiondef(oid),proowner,proacl INTO STRICT old_def,prior_owner,prior_acl
     FROM pg_proc WHERE oid=x.target AND NOT prosecdef;
   next_def:=replace(old_def,original,replacement);
   IF length(old_def)-length(replace(old_def,original,''))<>length(original)
      OR strpos(old_def,replacement)>0
   THEN RAISE EXCEPTION 'PACKAGE_COUPON_BASELINE'; END IF;
   EXECUTE next_def;
   IF NOT EXISTS (SELECT FROM pg_proc WHERE oid=x.target AND NOT prosecdef AND proowner=prior_owner
     AND proacl IS NOT DISTINCT FROM prior_acl AND pg_get_functiondef(oid)=next_def)
   THEN RAISE EXCEPTION 'PACKAGE_COUPON_ACCESS'; END IF;
 END LOOP;
END $coupon_count$;
DROP FUNCTION billing.package_coupon_uses(uuid);
DROP TABLE billing.package_coupon_releases;
DO $package_review$
DECLARE
 target regprocedure:='billing.commerce_previous_simple_command(text,jsonb)'::regprocedure;
 original text:=$old$OR o.expires_at<=now() THEN RAISE EXCEPTION 'COMMERCE_ORDER_NOT_CONFIRMABLE';$old$;
 candidate text:=$new$OR ((o.expires_at<=now() OR
        (o.package_selection_id IS NOT NULL AND o.expires_at<=clock_timestamp())) AND NOT coalesce((
        o.package_selection_id IS NOT NULL AND billing.package_timely_proof(o.id)
        AND p_data->>'group_id' IS NULL AND jsonb_array_length(p_data->'allocations')=1
        AND (p_data->>'amount_minor')::bigint=o.final_minor
        AND (r.value->>'amount_minor')::bigint=o.final_minor
        AND NOT EXISTS (SELECT FROM billing.commerce_allocations applied WHERE applied.order_id=o.id)
      ),false)) THEN RAISE EXCEPTION 'COMMERCE_ORDER_NOT_CONFIRMABLE';$new$;
 current_def text:=pg_get_functiondef(target);
 base_def text:=replace(current_def,candidate,original);
 next_def text:=base_def;
 prior_owner oid;
 prior_acl aclitem[];
BEGIN
 SELECT proowner,proacl INTO STRICT prior_owner,prior_acl FROM pg_proc WHERE oid=target AND prosecdef;
 IF encode(sha256(convert_to(replace(base_def,chr(13)||chr(10),chr(10)),'UTF8')),'hex')
      <>'8672a38ff13d8a590a41a3f552b3f088e3220ef8ff0cfaadb6e683485569cfe4'
    OR length(base_def)-length(replace(base_def,original,''))<>length(original)
    OR next_def=current_def
    OR replace(base_def,original,candidate)<>current_def
 THEN RAISE EXCEPTION 'PACKAGE_REVIEW_BASELINE'; END IF;
 EXECUTE next_def;
 IF NOT EXISTS (SELECT FROM pg_proc WHERE oid=target AND prosecdef AND proowner=prior_owner
    AND proacl IS NOT DISTINCT FROM prior_acl AND pg_get_functiondef(oid)=next_def)
 THEN RAISE EXCEPTION 'PACKAGE_REVIEW_ACCESS'; END IF;
END $package_review$;

-- Preserve the existing receipt procedure and its exact owner/ACL.
DO $guard_receipt$
DECLARE
  target regprocedure:='public.commerce_receipt(uuid,text,jsonb)'::regprocedure;
  marker text:=$anchor$IF p_action='read' THEN RETURN$anchor$;
  guarded text:=$anchor$IF o.method='stripe' THEN RAISE EXCEPTION 'CARD_RECEIPT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF o.package_selection_id IS NOT NULL AND p_action IN ('authorize','attach')
    AND o.review_status NOT IN ('confirmed','refunded') AND o.expires_at<=clock_timestamp()
 THEN RAISE EXCEPTION 'COMMERCE_RECEIPT_ORDER_CLOSED'; END IF;
 IF p_action='read' THEN RETURN$anchor$;
  body text:=pg_get_functiondef(target);
  changed text:=replace(body,guarded,marker);
  owner_id oid;
  permissions aclitem[];
BEGIN
  SELECT proowner,proacl INTO STRICT owner_id,permissions FROM pg_proc WHERE oid=target AND prosecdef;
  IF length(body)-length(replace(body,guarded,''))<>length(guarded)
     OR replace(changed,marker,guarded)<>body
  THEN RAISE EXCEPTION 'PACKAGE_RECEIPT_BASELINE'; END IF;
  EXECUTE changed;
  IF NOT EXISTS(SELECT FROM pg_proc WHERE oid=target AND prosecdef AND proowner=owner_id
        AND proacl IS NOT DISTINCT FROM permissions AND pg_get_functiondef(oid)=changed)
  THEN RAISE EXCEPTION 'PACKAGE_RECEIPT_ACCESS'; END IF;
END $guard_receipt$;

DROP INDEX billing.package_stripe_session;
DROP INDEX billing.package_stripe_event;
DROP FUNCTION billing.prepare_package_month_order(uuid,text,uuid,jsonb);
DROP FUNCTION billing.package_accepts_method(billing.commerce_methods,text);
DROP TABLE billing.package_order_control;
DROP FUNCTION billing.commerce_activate(uuid);
DROP FUNCTION billing.package_timely_proof(uuid);
ALTER FUNCTION billing.commerce_activate_previous(uuid) RENAME TO commerce_activate;
DROP TRIGGER package_month_order_guard ON billing.commerce_orders;
DROP FUNCTION billing.check_package_month_order();
DROP FUNCTION billing.package_order_interval(uuid);
ALTER TABLE billing.commerce_orders
 DROP CONSTRAINT commerce_orders_method_check,
 ADD CONSTRAINT commerce_orders_method_check CHECK(method NOT IN ('stripe','paymob')),
 DROP CONSTRAINT catalogue_binding,
 DROP COLUMN package_selection_id,
 DROP CONSTRAINT commerce_orders_package_check,
 ADD CONSTRAINT commerce_orders_package_check CHECK(package IN
 ('pro','pro_plus','kids','technical','academic','lifetime_course','question_topup'));
