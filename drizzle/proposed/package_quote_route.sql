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
  offers jsonb;
  result jsonb;
BEGIN
  permitted:=billing.package_quote_recipients(principal,choices);
  offers:=billing.package_catalog(region_code);
  result:=jsonb_build_object(
    'catalog',offers,
    'pricing',billing.package_pricing_context(principal,permitted,region_code,choices,entered_code),
    'recipients',permitted
  );
  IF choices<>'[]'::jsonb THEN RETURN result; END IF;
  -- The picker uses the same eligible accounts and published editions as the quote.
  RETURN result || jsonb_build_object(
    'methods',ARRAY(
      SELECT m.code FROM billing.commerce_methods m
      WHERE billing.package_accepts_method(m,CASE region_code WHEN 'EG' THEN 'EGP' WHEN 'INTL' THEN 'USD' END)
        AND EXISTS(SELECT FROM billing.commerce_control a JOIN billing.package_order_control b USING(singleton)
                   WHERE a.singleton AND a.enabled AND b.enabled)
      ORDER BY m.code
    ),
    'children',coalesce((
      SELECT jsonb_agg(jsonb_build_object('id',k.id,'name',k.display_name) ORDER BY k.id)
      FROM public.kids_profiles k WHERE k.parent_id=principal AND k.id=ANY(permitted)
    ),'[]'::jsonb),
    'courses',coalesce((
      WITH offered AS (
        SELECT DISTINCT jsonb_array_elements_text(o#>'{draft,courses}') AS code
        FROM jsonb_array_elements(offers) o
      )
      SELECT jsonb_object_agg(code,labels) FROM offered
      JOIN jsonb_array_elements(billing.free_access_targets()) t ON t->>'id'=code
      CROSS JOIN LATERAL (
        SELECT jsonb_object_agg(lang,coalesce(
          CASE WHEN jsonb_typeof(t->'titles'->lang)='string' AND t->'titles'->>lang ~ '[^[:space:]]'
            THEN t->'titles'->>lang END,
          CASE WHEN jsonb_typeof(t->'title')='string' AND t->>'title' ~ '[^[:space:]]'
            THEN t->>'title' END
        )) AS labels FROM (VALUES ('ar-EG'),('ar-MSA'),('ar-Gulf'),('en')) l(lang)
      ) names
      WHERE t->'published'='true'::jsonb
    ),'{}'::jsonb)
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
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $save$
DECLARE
  valid_until timestamptz;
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
    VALUES(quote_id,principal,region_code,terms,amount) RETURNING expires_at INTO valid_until;
  RETURN jsonb_build_object('quoteId',quote_id,'expiresAtMs',floor(extract(epoch FROM valid_until)*1000)::bigint);
END $save$;
REVOKE ALL ON FUNCTION public.package_quote_save(uuid,text,uuid,jsonb,bigint)
  FROM PUBLIC,anon,authenticated,service_role;

-- Unlike the private pricing calls this command always runs for the signed-in
-- buyer. It accepts only the saved offer, selected transfer method and retry key.
CREATE FUNCTION public.package_transfer_order(quote_id uuid, rail text, request_id uuid, path_titles jsonb DEFAULT '[]'::jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $transfer$
DECLARE
  claims jsonb:=auth.jwt();
BEGIN
  IF auth.uid() IS NULL OR claims->>'role' IS DISTINCT FROM 'authenticated'
     OR coalesce(claims->>'is_anonymous','false')<>'false'
  THEN RAISE EXCEPTION 'PACKAGE_ACCOUNT_REQUIRED' USING ERRCODE='42501'; END IF;
  IF rail IS NULL OR rail NOT IN ('instapay','wallet','bank')
  THEN RAISE EXCEPTION 'COMMERCE_METHOD_UNAVAILABLE'; END IF;
  RETURN billing.prepare_package_month_order(quote_id,rail,request_id,path_titles);
END $transfer$;
REVOKE ALL ON FUNCTION public.package_transfer_order(uuid,text,uuid,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;

-- Only the signed-in purchaser may prepare the immutable amount. No sale privileges here.
CREATE FUNCTION public.package_stripe_order(quote_id uuid, request_id uuid, path_titles jsonb DEFAULT '[]'::jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $card$
DECLARE
  buyer_id uuid:=auth.uid();
  claims jsonb:=auth.jwt();
  o billing.commerce_orders%ROWTYPE;
  oid_ uuid;
  bound text;
BEGIN
  IF buyer_id IS NULL OR claims->>'role' IS DISTINCT FROM 'authenticated'
     OR coalesce(claims->>'is_anonymous','false')<>'false'
  THEN RAISE EXCEPTION 'PACKAGE_ACCOUNT_REQUIRED' USING ERRCODE='42501'; END IF;
  oid_:=billing.prepare_package_month_order(quote_id,'stripe',request_id,path_titles);
  SELECT * INTO STRICT o FROM billing.commerce_orders WHERE id=oid_ AND user_id=buyer_id
    AND method='stripe' AND package_selection_id=quote_id FOR UPDATE;
  IF o.review_status<>'pending' OR o.expires_at<=clock_timestamp()
     OR NOT EXISTS(SELECT FROM billing.commerce_control a JOIN billing.package_order_control b USING(singleton)
         WHERE a.singleton AND a.enabled AND b.enabled)
     OR NOT EXISTS(SELECT FROM billing.commerce_methods m WHERE m.code='stripe' AND billing.package_accepts_method(m,o.currency))
  THEN
    IF path_titles IS NULL THEN
      IF o.review_status IN ('pending','expired','cancelled') THEN
        SELECT reference INTO bound FROM billing.commerce_provider_references r
          WHERE r.order_id=o.id AND r.provider='stripe' AND r.state='open' AND r.payment_id IS NULL;
        IF FOUND THEN
          RETURN jsonb_build_object('order',o.id,'unresolved',true,'session',bound,
            'amount',o.final_minor,'currency',o.currency,'expires',o.expires_at);
        END IF;
      END IF;
      RETURN jsonb_build_object('order',o.id);
    END IF;
    RAISE EXCEPTION 'PACKAGE_ORDER_UNAVAILABLE';
  END IF;
  SELECT reference INTO bound FROM billing.commerce_provider_references WHERE order_id=o.id AND provider='stripe';
  RETURN jsonb_build_object('order',o.id,'amount',o.final_minor,'currency',o.currency,'expires',o.expires_at,'session',bound);
END $card$;
REVOKE ALL ON FUNCTION public.package_stripe_order(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;

-- Called by the server after creating checkout and before returning its URL.
CREATE FUNCTION public.package_bind_stripe(buyer uuid, target uuid, checkout text, amount bigint, denomination text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $bind_card$
DECLARE o billing.commerce_orders%ROWTYPE;
BEGIN
  PERFORM billing.commercial_require_service();
  IF num_nulls(buyer,target,checkout,amount,denomination)<>0 OR checkout !~ '^cs_live_[A-Za-z0-9]{1,180}$'
  THEN RAISE EXCEPTION 'PACKAGE_SESSION_MISMATCH'; END IF;
  PERFORM billing.commercial_lock(buyer);
  SELECT * INTO o FROM billing.commerce_orders WHERE id=target AND method='stripe'
    AND user_id=buyer AND package_selection_id IS NOT NULL FOR UPDATE;
  IF NOT FOUND OR o.review_status<>'pending' OR o.expires_at<=clock_timestamp()
     OR o.currency<>denomination OR o.final_minor<>amount OR o.recipient_email=''
     OR billing.commercial_account_allowed(buyer) IS NOT TRUE
  THEN RAISE EXCEPTION 'PACKAGE_SESSION_MISMATCH'; END IF;
  PERFORM 1 FROM billing.commerce_control a JOIN billing.package_order_control b USING(singleton)
    JOIN billing.commerce_methods m ON m.code='stripe'
    WHERE a.singleton AND a.enabled AND b.enabled AND billing.package_accepts_method(m,o.currency)
    FOR SHARE OF a,b,m;
  IF NOT FOUND THEN RAISE EXCEPTION 'PACKAGE_SALES_PAUSED'; END IF;
  INSERT INTO billing.commerce_provider_references(order_id,provider,reference,state)
  VALUES(o.id,'stripe',checkout,'open') ON CONFLICT DO NOTHING;
  IF NOT EXISTS (SELECT FROM billing.commerce_provider_references WHERE order_id=o.id AND provider='stripe'
      AND reference=checkout AND state='open') THEN RAISE EXCEPTION 'PACKAGE_SESSION_MISMATCH'; END IF;
  RETURN true;
END $bind_card$;
REVOKE ALL ON FUNCTION public.package_bind_stripe(uuid,uuid,text,bigint,text) FROM PUBLIC,anon,authenticated,service_role;

-- Only the service that has just verified the bound expired, unpaid session
-- can record the outcome. It cannot create an order, settle funds or grant access.
CREATE FUNCTION public.package_stripe_unpaid(buyer uuid, target uuid, checkout text,
 amount bigint, denomination text, cutoff timestamptz)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $unpaid$
DECLARE
 o billing.commerce_orders%ROWTYPE;
 bound billing.commerce_provider_references%ROWTYPE;
BEGIN
 PERFORM billing.commercial_require_service();
 IF num_nulls(buyer,target,checkout,amount,denomination,cutoff)<>0
    OR checkout !~ '^cs_live_[A-Za-z0-9]{1,180}$' OR amount<=0 OR NOT isfinite(cutoff)
    OR NOT EXISTS (SELECT FROM billing.commerce_orders WHERE id=target AND user_id=buyer
       AND method='stripe' AND package_selection_id IS NOT NULL)
 THEN RETURN false; END IF;
 PERFORM billing.commercial_lock(buyer);
 SELECT * INTO o FROM billing.commerce_orders WHERE id=target AND method='stripe'
   AND user_id=buyer AND package_selection_id IS NOT NULL FOR UPDATE;
 IF NOT FOUND OR o.review_status NOT IN ('pending','expired','cancelled')
    OR o.expires_at IS DISTINCT FROM cutoff OR cutoff>clock_timestamp()
    OR o.final_minor<>amount OR o.currency<>denomination OR o.recipient_email=''
    OR billing.commercial_account_allowed(buyer) IS NOT TRUE
 THEN RETURN false; END IF;
 SELECT * INTO bound FROM billing.commerce_provider_references
   WHERE provider='stripe' AND order_id=o.id FOR UPDATE;
 IF NOT FOUND OR bound.reference<>checkout OR bound.state NOT IN ('open','expired_unpaid')
    OR bound.payment_id IS NOT NULL OR bound.event_id IS NOT NULL
    OR EXISTS (SELECT FROM billing.commerce_allocations WHERE order_id=o.id)
    OR EXISTS (SELECT FROM billing.commerce_receipts WHERE order_id=o.id)
    OR EXISTS (SELECT FROM billing.commerce_payments WHERE method='stripe'
        AND (request_key='stripe:package:'||o.id::text OR parameters->>'session'=checkout))
    OR EXISTS (SELECT FROM billing.commerce_audit WHERE action='package_stripe_review' AND target_id=o.id)
    OR EXISTS (SELECT FROM billing.package_activations WHERE selection_id=o.package_selection_id)
 THEN RETURN false; END IF;
 IF bound.state='expired_unpaid' THEN RETURN bound.verified_at IS NOT NULL; END IF;
 UPDATE billing.commerce_provider_references SET state='expired_unpaid',verified_at=clock_timestamp()
 WHERE id=bound.id;
 INSERT INTO billing.commerce_audit(action,target_id,user_id,details)
 VALUES('package_stripe_unpaid',o.id,buyer,jsonb_build_object('binding',bound.id,'cutoff',cutoff));
 RETURN true;
END $unpaid$;
REVOKE ALL ON FUNCTION public.package_stripe_unpaid(uuid,uuid,text,bigint,text,timestamptz)
 FROM PUBLIC,anon,authenticated,service_role;

-- The caller supplies a signed, retrieved live checkout/intent/charge, never browser input.
-- Payment, allocation and access commit together. A repeated notification is read-only.
CREATE FUNCTION public.package_stripe_paid(buyer uuid, target uuid, checkout text, notification text,
 intent text, charge text, amount bigint, denomination text, paid_at timestamptz)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $paid$
DECLARE
 o billing.commerce_orders%ROWTYPE;
 receipt billing.commerce_provider_references%ROWTYPE;
 funds uuid;
 issue text;
BEGIN
 PERFORM billing.commercial_require_service();
 IF num_nulls(buyer,target,checkout,notification,intent,charge,amount,denomination,paid_at)<>0
    OR checkout !~ '^cs_live_[A-Za-z0-9]{1,180}$' OR notification !~ '^evt_[A-Za-z0-9]{1,180}$'
    OR charge !~ '^ch_[A-Za-z0-9]{1,180}$' OR intent !~ '^pi_[A-Za-z0-9]{1,180}$'
    OR amount<=0 OR denomination !~ '^[A-Z]{3}$' OR NOT isfinite(paid_at)
 THEN RAISE EXCEPTION 'PACKAGE_PAYMENT_EVIDENCE'; END IF;
 PERFORM billing.commercial_lock(buyer);
 PERFORM pg_advisory_xact_lock(219,hashtext(notification));
 PERFORM pg_advisory_xact_lock(220,hashtext(intent));
 SELECT * INTO o FROM billing.commerce_orders WHERE id=target AND method='stripe'
   AND package_selection_id IS NOT NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'PACKAGE_ORDER_UNAVAILABLE'; END IF;
 SELECT * INTO receipt FROM billing.commerce_provider_references WHERE provider='stripe' AND order_id=o.id FOR UPDATE;
 IF receipt.id IS NULL THEN RAISE EXCEPTION 'PACKAGE_SESSION_UNBOUND'; END IF;
 IF receipt.reference<>checkout OR o.user_id IS DISTINCT FROM buyer OR o.final_minor<>amount OR o.currency<>denomination
 THEN issue:='mismatch';
 ELSIF receipt.payment_id IS NOT NULL THEN
    IF EXISTS(SELECT FROM billing.commerce_payments p WHERE p.id=receipt.payment_id AND p.method='stripe'
       AND p.transaction_reference=intent AND p.parameters->>'charge'=charge
       AND p.user_id=buyer AND p.amount_minor=amount AND p.currency=denomination AND p.received_at=paid_at)
    THEN RETURN 'duplicate'; END IF;
    issue:='different_payment';
 ELSIF receipt.state<>'open' OR o.review_status NOT IN ('pending','expired')
    OR o.recipient_email='' OR billing.commercial_account_allowed(buyer) IS NOT TRUE
 THEN issue:='closed_order';
 ELSIF paid_at<date_trunc('second',o.created_at) OR paid_at>=o.expires_at OR paid_at>clock_timestamp()
 THEN issue:='payment_time';
 ELSIF EXISTS(SELECT FROM billing.commerce_provider_references WHERE provider='stripe' AND event_id=notification)
    OR EXISTS(SELECT FROM billing.commerce_payments WHERE method='stripe' AND transaction_reference=intent)
    OR EXISTS(SELECT FROM billing.commerce_orders x WHERE x.package_selection_id=o.package_selection_id AND x.id<>o.id AND x.review_status<>'cancelled')
 THEN issue:='reference_conflict';
 END IF;
 IF issue IS NOT NULL THEN
    INSERT INTO billing.commerce_audit(action,target_id,user_id,details)
    SELECT 'package_stripe_review',o.id,o.user_id,jsonb_build_object('event',notification,'reason',issue,
       'amount',amount,'currency',denomination,'intent',intent,'charge',charge,'paid_at',paid_at)
    WHERE NOT EXISTS (SELECT FROM billing.commerce_audit WHERE action='package_stripe_review'
       AND target_id=o.id AND details->>'event'=notification);
    RETURN 'review';
 END IF;
 INSERT INTO billing.commerce_payments(user_id,method,currency,amount_minor,transaction_reference,received_at,request_key,parameters)
 VALUES(buyer,'stripe',o.currency,o.final_minor,intent,paid_at,'stripe:package:'||o.id::text,
   jsonb_build_object('charge',charge,'session',checkout)) RETURNING id INTO funds;
 INSERT INTO billing.commerce_allocations(payment_id,order_id,amount_minor) VALUES(funds,o.id,o.final_minor);
 UPDATE billing.commerce_provider_references SET state='paid',event_id=notification,payment_id=funds,verified_at=clock_timestamp()
 WHERE id=receipt.id;
 UPDATE billing.commerce_orders SET review_status='confirmed',confirmed_at=clock_timestamp() WHERE id=o.id;
 IF billing.commerce_activate(o.id) IS DISTINCT FROM o.id THEN RAISE EXCEPTION 'PACKAGE_ACTIVATION_FAILED'; END IF;
 RETURN 'confirmed';
END $paid$;
REVOKE ALL ON FUNCTION public.package_stripe_paid(uuid,uuid,text,text,text,text,bigint,text,timestamptz)
 FROM PUBLIC,anon,authenticated,service_role;
