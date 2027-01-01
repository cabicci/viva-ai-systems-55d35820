-- Undo only this guard, before undoing any package prerequisite. Preserve
-- every counter if even one manual package order exists, including closed ones.
DO $package_receipt_review$
DECLARE
  patch record;
  previous text;
  revised text;
  rights aclitem[];
BEGIN
  PERFORM pg_catalog.set_config('lock_timeout','2s',true);
  LOCK TABLE billing.commerce_orders IN ACCESS EXCLUSIVE MODE;
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_class WHERE oid='billing.commerce_orders'::regclass
      AND relowner=current_user::regrole)
    OR NOT EXISTS (SELECT FROM pg_catalog.pg_trigger WHERE tgrelid='billing.commerce_orders'::regclass
      AND tgname='package_month_order_guard' AND tgfoid='billing.check_package_month_order()'::regprocedure
      AND NOT tgisinternal AND tgenabled='O')
    OR strpos(pg_catalog.pg_get_functiondef('billing.commerce_previous_simple_command(text,jsonb)'::regprocedure),
              'billing.package_timely_proof(o.id)')=0
  THEN RAISE EXCEPTION 'PACKAGE_REVIEW_BASELINE'; END IF;
  IF EXISTS (SELECT FROM billing.commerce_orders
      WHERE package_selection_id IS NOT NULL AND method IN ('instapay','wallet','bank'))
  THEN RAISE EXCEPTION 'PACKAGE_REVIEW_ORDERS_EXIST'; END IF;

  IF NOT EXISTS (SELECT FROM pg_catalog.pg_attribute
      WHERE attrelid='billing.commerce_orders'::regclass AND attname='review_version'
        AND atttypid='integer'::regtype AND attnotnull AND NOT attisdropped)
    OR NOT EXISTS (SELECT FROM pg_catalog.pg_trigger
      WHERE tgrelid='billing.commerce_orders'::regclass AND tgname='package_review_version'
        AND tgfoid='billing.check_package_month_order()'::regprocedure AND tgtype=19
        AND NOT tgisinternal AND tgenabled='O' AND tgqual IS NULL AND tgnargs=0)
  THEN RAISE EXCEPTION 'PACKAGE_REVIEW_BASELINE'; END IF;

  -- Match a single exact anchor per routine. Replacements preserve unrelated
  -- edits, including the 0104 deadline exception and 0106 sale restrictions.
  FOR patch IN SELECT * FROM (VALUES
    (1,'billing.commerce_previous_simple_command(text,jsonb)'::regprocedure,true,
     $q$IF NOT FOUND OR NOT (v_admin OR o.user_id=v_uid) THEN RAISE EXCEPTION 'COMMERCE_ORDER_FORBIDDEN'; END IF;$q$,
     $q$IF NOT FOUND OR NOT (v_admin OR o.user_id=v_uid) THEN RAISE EXCEPTION 'COMMERCE_ORDER_FORBIDDEN'; END IF;
   IF o.package_selection_id IS NOT NULL AND o.method IN ('instapay','wallet','bank')
      AND (p_data->'review_version') IS DISTINCT FROM to_jsonb(o.review_version)
   THEN RAISE EXCEPTION 'PACKAGE_REVIEW_CHANGED'; END IF;$q$),
    (2,'billing.commerce_previous_simple_command(text,jsonb)'::regprocedure,true,
     $q$IF NOT FOUND OR o.review_status IN ('confirmed','cancelled','expired','refunded') OR p_data->>'status' NOT IN ('rejected','more_info') OR length(btrim(coalesce(p_data->>'reason','')))=0 THEN RAISE EXCEPTION 'COMMERCE_INVALID_REVIEW'; END IF;$q$,
     $q$  IF o.package_selection_id IS NOT NULL AND o.method IN ('instapay','wallet','bank')
      AND (p_data->'review_version') IS DISTINCT FROM to_jsonb(o.review_version)
   THEN RAISE EXCEPTION 'PACKAGE_REVIEW_CHANGED'; END IF;
   IF o.package_selection_id IS NOT NULL AND o.method IN ('instapay','wallet','bank')
      AND p_data->>'status'='rejected'
      AND EXISTS (SELECT FROM billing.commerce_allocations a WHERE a.order_id=o.id)
   THEN RAISE EXCEPTION 'PACKAGE_REVIEW_HAS_FUNDS'; END IF;
 IF NOT FOUND OR o.review_status IN ('confirmed','cancelled','expired','refunded') OR p_data->>'status' NOT IN ('rejected','more_info') OR length(btrim(coalesce(p_data->>'reason','')))=0 THEN RAISE EXCEPTION 'COMMERCE_INVALID_REVIEW'; END IF;$q$),
    (3,'billing.commerce_previous_simple_command(text,jsonb)'::regprocedure,true,
     $q$SELECT * INTO o FROM billing.commerce_orders WHERE id=(r.value->>'order_id')::uuid FOR UPDATE;$q$,
     $q$SELECT * INTO o FROM billing.commerce_orders WHERE id=(r.value->>'order_id')::uuid FOR UPDATE;
     IF o.package_selection_id IS NOT NULL AND o.method IN ('instapay','wallet','bank')
        AND (r.value->'review_version') IS DISTINCT FROM to_jsonb(o.review_version)
     THEN RAISE EXCEPTION 'PACKAGE_REVIEW_CHANGED'; END IF;$q$),
    (4,'billing.commerce_allocate_existing(uuid,jsonb,text)'::regprocedure,true,
     $q$SELECT * INTO o FROM billing.commerce_orders WHERE id=(r.value->>'order_id')::uuid FOR UPDATE;$q$,
     $q$SELECT * INTO o FROM billing.commerce_orders WHERE id=(r.value->>'order_id')::uuid FOR UPDATE;
   IF o.package_selection_id IS NOT NULL AND o.method IN ('instapay','wallet','bank')
      AND (r.value->'review_version') IS DISTINCT FROM to_jsonb(o.review_version)
   THEN RAISE EXCEPTION 'PACKAGE_REVIEW_CHANGED'; END IF;$q$),
    (5,'billing.commerce_previous_simple_command(text,jsonb)'::regprocedure,true,
     $q$IF p_action='methods' THEN$q$,
     $q$IF p_action IN ('confirm','allocate') THEN
   -- Preserve the original input for locked row checks. Only the embedded
   -- per-order version is omitted from the identity of a payment attempt.
   v_parameters:=p_data;
   IF jsonb_typeof(p_data->'allocations')='array' THEN
     SELECT jsonb_set(p_data,'{allocations}',coalesce(jsonb_agg(
       CASE WHEN jsonb_typeof(part.item)='object' THEN part.item-'review_version' ELSE part.item END
       ORDER BY part.pos),'[]'::jsonb),false)
     INTO v_parameters FROM jsonb_array_elements(p_data->'allocations') WITH ORDINALITY AS part(item,pos);
   END IF;
 END IF;
 IF p_action='methods' THEN$q$),
    (6,'billing.commerce_previous_simple_command(text,jsonb)'::regprocedure,true,
     $q$p.parameters IS DISTINCT FROM p_data THEN$q$,
     $q$p.parameters IS DISTINCT FROM v_parameters THEN$q$),
    (7,'billing.commerce_previous_simple_command(text,jsonb)'::regprocedure,true,
     $q$v_uid,v_key,p_data) RETURNING * INTO p;$q$,
     $q$v_uid,v_key,v_parameters) RETURNING * INTO p;$q$),
    (8,'billing.commerce_previous_simple_command(text,jsonb)'::regprocedure,true,
     $q$'confirm',p.id,p_data-'key'$q$,
     $q$'confirm',p.id,v_parameters-'key'$q$),
    (9,'billing.commerce_previous_simple_command(text,jsonb)'::regprocedure,true,
     $q$action=v_key AND details=p_data)$q$,
     $q$action=v_key AND details=v_parameters)$q$),
    (10,'billing.commerce_previous_simple_command(text,jsonb)'::regprocedure,true,
     $q$v_key,(p_data->>'payment_id')::uuid,p_data);$q$,
     $q$v_key,(p_data->>'payment_id')::uuid,v_parameters);$q$),
    (11,'public.commerce_receipt(uuid,text,jsonb)'::regprocedure,true,
     $q$DELETE FROM billing.commerce_receipts WHERE id=(p_data->>'id')::uuid AND order_id=o.id;$q$,
     $q$DELETE FROM billing.commerce_receipts WHERE id=(p_data->>'id')::uuid AND order_id=o.id;
   IF FOUND AND o.package_selection_id IS NOT NULL AND o.method IN ('instapay','wallet','bank') THEN
     UPDATE billing.commerce_orders SET review_version=review_version+1 WHERE id=o.id;
   END IF;$q$),
    (12,'public.commerce_receipt(uuid,text,jsonb)'::regprocedure,true,
     $q$UPDATE billing.commerce_orders SET review_status='pending',review_reason=NULL WHERE id=o.id AND review_status NOT IN ('confirmed','refunded');$q$,
     $q$UPDATE billing.commerce_orders SET review_status='pending',review_reason=NULL WHERE id=o.id AND review_status NOT IN ('confirmed','refunded');
   IF NOT FOUND AND o.package_selection_id IS NOT NULL AND o.method IN ('instapay','wallet','bank')
      AND o.review_status IN ('confirmed','refunded') THEN
     UPDATE billing.commerce_orders SET review_version=review_version+1 WHERE id=o.id;
   END IF;$q$),
    (13,'billing.check_package_month_order()'::regprocedure,false,
     $q$IF TG_OP='UPDATE' AND NEW.package_selection_id IS DISTINCT FROM OLD.package_selection_id$q$,
     $q$IF TG_NAME='package_review_version' THEN
   IF OLD.package_selection_id IS NOT NULL AND OLD.method IN ('instapay','wallet','bank') THEN
     NEW.review_version:=OLD.review_version+1;
   END IF;
   RETURN NEW;
 END IF;
 IF TG_OP='UPDATE' AND NEW.package_selection_id IS DISTINCT FROM OLD.package_selection_id$q$)
  ) AS changes(step,fn,definer,replacement,marker) ORDER BY step DESC
  LOOP
    SELECT pg_catalog.pg_get_functiondef(oid),proacl INTO STRICT previous,rights
      FROM pg_catalog.pg_proc WHERE oid=patch.fn AND proowner=current_user::regrole
        AND prosecdef=patch.definer;
    IF length(previous)-length(replace(previous,patch.marker,''))<>length(patch.marker)
    THEN RAISE EXCEPTION 'PACKAGE_REVIEW_BASELINE'; END IF;
    revised:=replace(previous,patch.marker,patch.replacement);
    IF replace(revised,patch.replacement,patch.marker)<>previous
    THEN RAISE EXCEPTION 'PACKAGE_REVIEW_MISMATCH'; END IF;
    EXECUTE revised;
    IF NOT EXISTS (SELECT FROM pg_catalog.pg_proc WHERE oid=patch.fn
        AND proowner=current_user::regrole AND prosecdef=patch.definer
        AND proacl IS NOT DISTINCT FROM rights AND pg_catalog.pg_get_functiondef(oid)=revised)
    THEN RAISE EXCEPTION 'PACKAGE_REVIEW_MISMATCH'; END IF;
  END LOOP;

  DROP TRIGGER package_review_version ON billing.commerce_orders;
  ALTER TABLE billing.commerce_orders DROP COLUMN review_version;
END;
$package_receipt_review$;
