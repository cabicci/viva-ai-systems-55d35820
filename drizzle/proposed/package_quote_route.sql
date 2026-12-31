-- Trial after package_month_order. No client role may read private pricing
-- policies, nominate a buyer, or write a quote. No privileges are installed.
CREATE FUNCTION billing.package_quote_recipients(principal uuid, choices jsonb)
RETURNS uuid[] LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $people$
DECLARE
  permitted uuid[];
BEGIN
  PERFORM billing.commercial_require_service();
  IF billing.commercial_account_allowed(principal) IS NOT TRUE
     OR jsonb_typeof(choices) IS DISTINCT FROM 'array'
  THEN RAISE EXCEPTION 'PACKAGE_ACCOUNT_REQUIRED' USING ERRCODE='42501'; END IF;
  permitted:=array_prepend(principal,ARRAY(
    SELECT k.id FROM public.kids_profiles k WHERE k.parent_id=principal
      AND curriculum_private.child_allowed(principal,k.id) IS TRUE
  ));
  IF EXISTS (SELECT FROM jsonb_array_elements(choices) c
      WHERE ((c->>'beneficiaryId')::uuid=ANY(permitted)) IS NOT TRUE)
  THEN RAISE EXCEPTION 'INVALID_BENEFICIARY'; END IF;
  RETURN permitted;
END $people$;
REVOKE ALL ON FUNCTION billing.package_quote_recipients(uuid,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.package_quote_snapshot(principal uuid, region_code text, choices jsonb, entered_code text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $snapshot$
DECLARE
  permitted uuid[];
BEGIN
  permitted:=billing.package_quote_recipients(principal,choices);
  RETURN jsonb_build_object(
    'catalog',billing.package_catalog(region_code),
    'pricing',billing.package_pricing_context(principal,permitted,region_code,choices,entered_code),
    'recipients',permitted
  );
END $snapshot$;
REVOKE ALL ON FUNCTION public.package_quote_snapshot(uuid,text,jsonb,text)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.package_quote_dates(principal uuid, region_code text, choices jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $dates$
BEGIN
  PERFORM billing.package_quote_recipients(principal,choices);
  RETURN (
    SELECT coalesce(jsonb_agg(to_jsonb(d)),'[]'::jsonb) FROM jsonb_array_elements(choices) c
    CROSS JOIN LATERAL billing.package_dates(principal,(c->>'beneficiaryId')::uuid,region_code,c) d
  );
END $dates$;
REVOKE ALL ON FUNCTION public.package_quote_dates(uuid,text,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;

-- A saved quote is only an offer. The order rechecks eligibility, expiry,
-- prices and discount evidence before committing any use of a coupon.
CREATE FUNCTION public.package_quote_save(principal uuid, region_code text, quote_id uuid, terms jsonb, amount bigint)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $save$
BEGIN
  PERFORM billing.commercial_require_service();
  PERFORM billing.commercial_lock(principal);
  PERFORM billing.commerce_assert_identity(principal);
  PERFORM billing.package_quote_recipients(principal,terms);
  IF amount IS NULL OR amount<=0 THEN RAISE EXCEPTION 'PACKAGE_ORDER_UNAVAILABLE'; END IF;
  PERFORM 1 FROM billing.commerce_control a JOIN billing.package_order_control b USING(singleton)
    WHERE a.singleton AND a.enabled AND b.enabled FOR SHARE OF a,b;
  IF NOT FOUND THEN RAISE EXCEPTION 'PACKAGE_SALES_PAUSED'; END IF;
  INSERT INTO billing.package_quotes(id,buyer,region,allocation,shown_minor)
    VALUES(quote_id,principal,region_code,terms,amount);
  RETURN quote_id;
END $save$;
REVOKE ALL ON FUNCTION public.package_quote_save(uuid,text,uuid,jsonb,bigint)
  FROM PUBLIC,anon,authenticated,service_role;

-- Unlike the private pricing calls this command always runs for the signed-in
-- buyer. It accepts only the saved offer, selected transfer method and retry key.
CREATE FUNCTION public.package_transfer_order(quote_id uuid, rail text, request_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $transfer$
DECLARE
  claims jsonb:=auth.jwt();
BEGIN
  IF auth.uid() IS NULL OR claims->>'role' IS DISTINCT FROM 'authenticated'
     OR coalesce(claims->>'is_anonymous','false')<>'false'
  THEN RAISE EXCEPTION 'PACKAGE_ACCOUNT_REQUIRED' USING ERRCODE='42501'; END IF;
  RETURN billing.prepare_package_month_order(quote_id,rail,request_id);
END $transfer$;
REVOKE ALL ON FUNCTION public.package_transfer_order(uuid,text,uuid)
  FROM PUBLIC,anon,authenticated,service_role;
