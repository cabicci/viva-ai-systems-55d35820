-- After 0105. Restrict new paid starts without touching switches, methods or grants.
DO $package_instapay$
DECLARE
  calc constant text := $q$billing.academic_checkout_quote(p_data->>'package',p_data->>'market',p_data->>'billing_interval',p_data->>'code',v_email,coalesce((p_data->>'renewal')::boolean,false),coalesce((p_data->>'academicAssistant')::boolean,false));$q$;
  method_lookup constant text := $q$SELECT * INTO v_method FROM billing.commerce_methods WHERE code=p_data->>'method' FOR SHARE;$q$;
  only_free constant text := $q$IF v_price->>'offer_kind' IS DISTINCT FROM 'complimentary' OR v_price->>'final_minor' IS DISTINCT FROM '0' THEN RAISE EXCEPTION 'LEGACY_SALES_PAUSED'; END IF;$q$;
  edit record;
  original text;
  revised text;
  acl aclitem[];
BEGIN
  PERFORM pg_catalog.set_config('lock_timeout','2s',true);
  PERFORM 1 FROM billing.package_order_control WHERE singleton AND NOT enabled FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PACKAGE_CLOSE_SALES_FIRST'; END IF;
  -- The same predicate serves the picker, new orders, card recovery and checkout binding.
  IF to_regprocedure('public.package_account_manage(jsonb)') IS NULL OR EXISTS (
    SELECT FROM unnest(ARRAY[
      'public.package_quote_snapshot(uuid,text,jsonb,text)'::regprocedure,
      'billing.prepare_package_month_order(uuid,text,uuid,jsonb)'::regprocedure,
      'public.package_stripe_order(uuid,uuid,jsonb)'::regprocedure,
      'public.package_bind_stripe(uuid,uuid,text,bigint,text)'::regprocedure
    ]) f(fn)
    WHERE strpos(pg_get_functiondef(f.fn),'billing.package_accepts_method(')=0
  ) THEN RAISE EXCEPTION 'PACKAGE_INSTAPAY_DEPENDENCY'; END IF;

  -- Both legacy order creators check for an exact prior request before they
  -- price a new order. Preserve that path and the server-verified full waiver.
  -- The one-time manual quote is positive-only and shared by both old actions.
  FOR edit IN SELECT * FROM (VALUES
    (1,'billing.package_accepts_method(billing.commerce_methods,text)'::regprocedure,false,
     $q$(channel).code IN ('instapay','wallet','bank','stripe')$q$,
     $q$(channel).code='instapay' AND denomination='EGP'$q$),
    (2,'billing.commerce_previous_simple_command(text,jsonb)'::regprocedure,true,
     'RETURN '||calc, 'v_price:='||calc||' '||only_free||' RETURN v_price;'),
    (3,'billing.commerce_previous_simple_command(text,jsonb)'::regprocedure,true,
     method_lookup, only_free||' '||method_lookup),
    (4,'billing.commercial_manual_quote(uuid,jsonb)'::regprocedure,true,
     $q$RETURN q||jsonb_build_object('billing_interval','one_time','kind',v_kind);$q$,
     $q$RAISE EXCEPTION 'LEGACY_SALES_PAUSED';$q$)
  ) AS changes(step,fn,definer,marker,replacement) ORDER BY step
  LOOP
    SELECT pg_get_functiondef(oid),proacl INTO STRICT original,acl FROM pg_catalog.pg_proc
      WHERE oid=edit.fn AND proowner=current_user::regrole AND prosecdef=edit.definer;
    IF length(original)-length(replace(original,edit.marker,''))<>length(edit.marker)
       OR strpos(original,edit.replacement)>0
    THEN RAISE EXCEPTION 'PACKAGE_INSTAPAY_BASELINE'; END IF;
    revised:=replace(original,edit.marker,edit.replacement);
    EXECUTE revised;
    IF NOT EXISTS (SELECT FROM pg_catalog.pg_proc WHERE oid=edit.fn
        AND proowner=current_user::regrole AND prosecdef=edit.definer
        AND proacl IS NOT DISTINCT FROM acl AND pg_get_functiondef(oid)=revised)
    THEN RAISE EXCEPTION 'PACKAGE_INSTAPAY_MISMATCH'; END IF;
  END LOOP;
END $package_instapay$;
