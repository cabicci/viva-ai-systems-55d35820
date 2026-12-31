-- Disposable PostgreSQL fixture only. No endpoint, price editing, or live sale.
-- Install after the recorded account reader. The caller owns the transaction.
ALTER TABLE billing.commerce_orders
 DROP CONSTRAINT commerce_orders_method_check,
 ADD CONSTRAINT commerce_orders_method_check CHECK(method<>'paymob' AND (method<>'stripe' OR package='catalogue')),
 DROP CONSTRAINT commerce_orders_package_check,
 ADD CONSTRAINT commerce_orders_package_check CHECK(package IN
 ('pro','pro_plus','kids','technical','academic','lifetime_course','question_topup','catalogue')),
 ADD COLUMN package_selection_id uuid REFERENCES billing.package_confirmed_prices(selection_id),
 ADD CONSTRAINT catalogue_binding CHECK (
    (package<>'catalogue' AND package_selection_id IS NULL)
 OR (package='catalogue' AND package_selection_id IS NOT NULL
     AND commercial_purchase_id IS NULL AND group_id IS NULL AND offer_id IS NULL
     AND billing_interval IN ('month','year','custom') AND duration_days IS NULL AND requested_start IS NULL
     AND start_rule='confirmation' AND final_minor>0 AND method IN ('instapay','wallet','bank','stripe')));

CREATE UNIQUE INDEX package_active_order ON billing.commerce_orders(package_selection_id)
 WHERE package_selection_id IS NOT NULL AND review_status<>'cancelled';

-- Payment sessions are unique on both sides of the binding. An event cannot fund two orders.
CREATE UNIQUE INDEX package_stripe_session ON billing.commerce_provider_references(order_id)
 WHERE provider='stripe' AND order_id IS NOT NULL;
CREATE UNIQUE INDEX package_stripe_event ON billing.commerce_provider_references(event_id)
 WHERE provider='stripe' AND event_id IS NOT NULL;

-- Only a proven end to a reservation can release a limited coupon.
-- Never rewrite prices, allocations or the record of the original confirmation.
CREATE TABLE billing.package_coupon_releases (
 selection_id uuid PRIMARY KEY REFERENCES billing.package_confirmed_prices(selection_id),
 order_id uuid NOT NULL UNIQUE REFERENCES billing.commerce_orders(id),
 refund_id uuid NOT NULL UNIQUE REFERENCES billing.commerce_refunds(id),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE billing.package_coupon_releases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON billing.package_coupon_releases FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER immutable_coupon_release BEFORE UPDATE OR DELETE OR TRUNCATE ON billing.package_coupon_releases
 FOR EACH STATEMENT EXECUTE FUNCTION billing.package_editor_immutable();

-- A price is immutable. Releasing a reservation must not erase the old price.
-- Quote and acceptance share this count. Acceptance also holds lock 214 for the coupon.
CREATE FUNCTION billing.package_coupon_uses(coupon uuid) RETURNS bigint
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $uses$
DECLARE
 total bigint;
 candidate record;
BEGIN
 SELECT count(*) INTO total FROM billing.package_confirmed_prices price
 WHERE price.coupon_id=coupon AND NOT EXISTS (
   SELECT FROM billing.package_coupon_releases released WHERE released.selection_id=price.selection_id
 );
 -- Count each selection once. An order being reviewed or bound in another
 -- transaction stays reserved. Check its evidence again AFTER locking it.
 FOR candidate IN
   SELECT o.id,o.package_selection_id AS sid,o.review_status
   FROM billing.package_confirmed_prices p
   JOIN billing.commerce_orders o ON o.package_selection_id=p.selection_id
   JOIN billing.package_deals d ON d.id=p.coupon_id AND d.revision=p.coupon_revision
   WHERE p.coupon_id=coupon AND p.total_minor>0 AND d.bps<10000 AND d.kind='coupon'
     AND NOT EXISTS(SELECT FROM billing.package_coupon_releases released WHERE released.selection_id=p.selection_id)
     AND (o.review_status='cancelled' OR
       (o.expires_at<=clock_timestamp() AND
        ((o.method='stripe' AND o.review_status IN ('pending','expired'))
         OR (o.method IN ('bank','instapay','wallet') AND o.review_status IN ('awaiting_receipt','pending','more_info','expired','rejected')))))
     AND NOT EXISTS (SELECT FROM billing.commerce_orders x WHERE x.package_selection_id=p.selection_id AND x.id<>o.id)
   ORDER BY o.id FOR UPDATE OF o SKIP LOCKED
 LOOP
   IF (candidate.review_status='rejected' OR
       NOT EXISTS (SELECT FROM billing.commerce_receipts r WHERE r.order_id=candidate.id))
      AND NOT EXISTS (SELECT FROM billing.commerce_allocations a WHERE a.order_id=candidate.id)
      AND NOT EXISTS (SELECT FROM billing.commerce_provider_references f WHERE f.order_id=candidate.id
        AND NOT (f.provider='stripe' AND f.state='expired_unpaid' AND f.verified_at IS NOT NULL
                 AND f.payment_id IS NULL AND f.event_id IS NULL))
      AND NOT EXISTS (SELECT FROM billing.commerce_audit a WHERE a.target_id=candidate.id
        AND a.action='package_stripe_review')
      AND NOT EXISTS (SELECT FROM billing.package_activations g WHERE g.selection_id=candidate.sid)
      AND NOT EXISTS (SELECT FROM billing.commerce_orders x WHERE x.package_selection_id=candidate.sid AND x.id<>candidate.id)
   THEN total:=total-1; END IF;
 END LOOP;
 RETURN total;
END $uses$;
REVOKE ALL ON FUNCTION billing.package_coupon_uses(uuid) FROM PUBLIC,anon,authenticated,service_role;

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
   original:=x.base;
   replacement:='billing.package_coupon_uses(d.id)';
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
  changed text:=replace(body,marker,guarded);
  owner_id oid;
  permissions aclitem[];
BEGIN
  SELECT proowner,proacl INTO STRICT owner_id,permissions FROM pg_proc WHERE oid=target AND prosecdef;
  IF length(body)-length(replace(body,marker,''))<>length(marker)
     OR strpos(body,guarded)>0
  THEN RAISE EXCEPTION 'PACKAGE_RECEIPT_BASELINE'; END IF;
  EXECUTE changed;
  IF NOT EXISTS(SELECT FROM pg_proc WHERE oid=target AND prosecdef AND proowner=owner_id
        AND proacl IS NOT DISTINCT FROM permissions AND pg_get_functiondef(oid)=changed)
  THEN RAISE EXCEPTION 'PACKAGE_RECEIPT_ACCESS'; END IF;
END $guard_receipt$;

-- A single selection fixes the buyer and the price. A customer cannot repoint
-- a paid order or turn an older SKU into an order for these lines.
-- This is an order label, never an entitlement clock. The legacy one_time
-- category is reserved for commercial purchases by migration 0030.
CREATE FUNCTION billing.package_order_interval(selection uuid) RETURNS text
LANGUAGE sql STABLE STRICT SECURITY INVOKER SET search_path='' AS $interval$
 SELECT CASE WHEN bool_and(term='month') THEN 'month'
             WHEN bool_and(term='year') THEN 'year'
             WHEN count(*)>0 THEN 'custom' END
 FROM billing.package_chosen_terms WHERE selection_id=selection;
$interval$;
REVOKE ALL ON FUNCTION billing.package_order_interval(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION billing.check_package_month_order() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $bind$
BEGIN
 IF TG_OP='UPDATE' AND NEW.package_selection_id IS DISTINCT FROM OLD.package_selection_id
 THEN RAISE EXCEPTION 'PACKAGE_SELECTION_IMMUTABLE'; END IF;
 IF NEW.package_selection_id IS NULL THEN RETURN NEW; END IF;
 IF NEW.method='stripe' AND NEW.review_status NOT IN ('pending','expired','cancelled','confirmed','refunded')
 THEN RAISE EXCEPTION 'CARD_REVIEW_FORBIDDEN'; END IF;
 IF TG_OP='UPDATE' THEN
   -- Once a rejected transfer times out, its receipt cannot become payable
   -- after another buyer has used the released discount.
   IF OLD.method IN ('instapay','bank','wallet') AND OLD.review_status='rejected'
      AND OLD.expires_at<=clock_timestamp()
      AND NEW.review_status NOT IN ('rejected','expired','cancelled')
      AND NOT EXISTS (SELECT FROM billing.commerce_allocations a WHERE a.order_id=OLD.id)
   THEN RAISE EXCEPTION 'PACKAGE_ORDER_EXPIRED'; END IF;
   -- Account erasure clears contact and parameters together. It never
   -- changes the payer, the selection, the method or the amount.
   IF ROW(NEW.user_id,NEW.original_minor,NEW.final_minor,NEW.currency,NEW.method,NEW.billing_interval)
      IS DISTINCT FROM ROW(OLD.user_id,OLD.original_minor,OLD.final_minor,OLD.currency,OLD.method,OLD.billing_interval)
      OR (NEW.recipient_email IS DISTINCT FROM OLD.recipient_email
          AND (NEW.recipient_email IS DISTINCT FROM '' OR NEW.parameters IS DISTINCT FROM '{}'::jsonb))
   THEN RAISE EXCEPTION 'PACKAGE_ORDER_MISMATCH'; END IF;
   RETURN NEW;
 END IF;
 IF NOT EXISTS (
    SELECT FROM billing.package_selections s
    JOIN billing.package_confirmed_prices p ON p.selection_id=s.id
    JOIN auth.users u ON u.id=s.buyer
    WHERE s.id=NEW.package_selection_id AND s.buyer=NEW.user_id
      AND lower(btrim(u.email))=NEW.recipient_email
      AND NEW.currency=CASE s.region WHEN 'EG' THEN 'EGP' WHEN 'INTL' THEN 'USD' END
      AND p.total_minor=NEW.final_minor
      AND NEW.original_minor=(SELECT sum((x->>'original')::bigint) FROM jsonb_array_elements(p.terms) x)
      AND (SELECT count(*) FROM billing.package_chosen_terms l WHERE l.selection_id=s.id
        AND l.term IN ('month','year','permanent') AND l.price->>'currency'=NEW.currency)=jsonb_array_length(p.terms)
      AND NEW.billing_interval=billing.package_order_interval(s.id)
      AND jsonb_array_length(p.terms)>0
 ) THEN RAISE EXCEPTION 'PACKAGE_ORDER_MISMATCH'; END IF;
 -- A card session and its order share one cutoff. Receipt-based rails keep the normal deadline.
 IF NEW.method='stripe' THEN
   NEW.expires_at:=date_trunc('second',least(NEW.expires_at,NEW.created_at+interval '23 hours'));
 END IF;
 RETURN NEW;
END $bind$;
REVOKE ALL ON FUNCTION billing.check_package_month_order() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER package_month_order_guard BEFORE INSERT OR UPDATE OF package_selection_id,user_id,review_status,
 recipient_email,original_minor,final_minor,currency,method,billing_interval ON billing.commerce_orders
 FOR EACH ROW EXECUTE FUNCTION billing.check_package_month_order();

-- Alternative to monthly_receipt_review.sql for this disposable fixture.
-- Never install both patches to the private confirmation command.
CREATE FUNCTION billing.package_timely_proof(target uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $proof$
 SELECT EXISTS (
    SELECT FROM billing.commerce_orders o
    JOIN billing.commerce_receipts r ON r.order_id=o.id AND r.user_id=o.user_id AND r.attached_by=o.user_id
    JOIN storage.objects f ON f.bucket_id='commerce-receipts' AND f.name=r.storage_path
    WHERE o.id=target AND o.package='catalogue' AND o.package_selection_id IS NOT NULL
      AND o.billing_interval=billing.package_order_interval(o.package_selection_id)
      AND o.method IN ('instapay','bank','wallet')
      AND o.review_status IN ('pending','more_info','confirmed')
      AND r.storage_path=o.id::text||'/'||r.id::text
      AND r.created_at>=o.created_at AND r.created_at<o.expires_at
      AND NOT EXISTS (SELECT FROM billing.commerce_receipts newer
                       WHERE newer.order_id=o.id AND newer.id<>r.id AND newer.created_at>=r.created_at)
 );
$proof$;
REVOKE ALL ON FUNCTION billing.package_timely_proof(uuid) FROM PUBLIC,anon,authenticated,service_role;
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
 base_def text:=current_def;
 next_def text:=replace(base_def,original,candidate);
 prior_owner oid;
 prior_acl aclitem[];
BEGIN
 SELECT proowner,proacl INTO STRICT prior_owner,prior_acl FROM pg_proc WHERE oid=target AND prosecdef;
 IF encode(sha256(convert_to(replace(base_def,chr(13)||chr(10),chr(10)),'UTF8')),'hex')
      <>'8672a38ff13d8a590a41a3f552b3f088e3220ef8ff0cfaadb6e683485569cfe4'
    OR length(base_def)-length(replace(base_def,original,''))<>length(original)
    OR next_def=current_def
    OR NOT has_table_privilege(prior_owner,'storage.objects','SELECT')
 THEN RAISE EXCEPTION 'PACKAGE_REVIEW_BASELINE'; END IF;
 EXECUTE next_def;
 IF NOT EXISTS (SELECT FROM pg_proc WHERE oid=target AND prosecdef AND proowner=prior_owner
    AND proacl IS NOT DISTINCT FROM prior_acl AND pg_get_functiondef(oid)=next_def)
 THEN RAISE EXCEPTION 'PACKAGE_REVIEW_ACCESS'; END IF;
END $package_review$;

ALTER FUNCTION billing.commerce_activate(uuid) RENAME TO commerce_activate_previous;
CREATE FUNCTION billing.commerce_activate(p_order uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $activate$
DECLARE o billing.commerce_orders%ROWTYPE; n integer; paid integer;
BEGIN
 SELECT * INTO o FROM billing.commerce_orders WHERE id=p_order FOR UPDATE;
 IF o.package_selection_id IS NULL THEN
   RETURN billing.commerce_activate_previous(p_order);
 END IF;
 IF o.review_status<>'confirmed' OR o.user_id IS NULL THEN RETURN NULL; END IF;
 PERFORM billing.commerce_assert_identity(o.user_id);
 PERFORM billing.commercial_lock(o.user_id);
 IF o.recipient_email='' OR o.confirmed_at IS NULL
    OR billing.commercial_account_allowed(o.user_id) IS NOT TRUE
    OR NOT EXISTS (SELECT FROM billing.package_confirmed_prices p
       JOIN billing.package_selections s ON s.id=p.selection_id
       WHERE s.id=o.package_selection_id AND s.buyer=o.user_id AND p.total_minor=o.final_minor)
    OR (SELECT coalesce(sum(amount_minor),0) FROM billing.commerce_allocations WHERE order_id=o.id)<>o.final_minor
    OR EXISTS (SELECT FROM billing.commerce_allocations a JOIN billing.commerce_payments f ON f.id=a.payment_id
       WHERE a.order_id=o.id AND (f.user_id IS DISTINCT FROM o.user_id OR f.group_id IS NOT NULL
       OR f.currency<>o.currency OR f.method<>o.method OR (o.method<>'stripe' AND f.confirmed_by IS NULL)
       OR a.amount_minor>f.amount_minor))
    OR (o.method='stripe' AND NOT EXISTS(
       SELECT FROM billing.commerce_provider_references proof
       JOIN billing.commerce_payments pay ON pay.id=proof.payment_id
       JOIN billing.commerce_allocations a ON a.order_id=proof.order_id AND a.payment_id=pay.id
       WHERE proof.provider='stripe' AND proof.order_id=o.id AND proof.state='paid'
         AND proof.event_id IS NOT NULL AND proof.verified_at IS NOT NULL
         AND pay.confirmed_by IS NULL AND pay.received_at>=date_trunc('second',o.created_at)
         AND pay.received_at<o.expires_at AND pay.amount_minor=o.final_minor AND a.amount_minor=o.final_minor
         AND NOT EXISTS (SELECT FROM billing.commerce_allocations x WHERE x.payment_id=pay.id AND x.order_id<>o.id)
    ))
    OR EXISTS (SELECT FROM billing.commerce_refunds WHERE order_id=o.id)
 THEN RAISE EXCEPTION 'PACKAGE_PAYMENT_MISMATCH'; END IF;

 -- Stable identifiers for reconciliation only. Evidence comes from verified funds above.
 SELECT count(*), count(a.evidence_id) INTO n,paid
 FROM billing.package_selection_lines l
 LEFT JOIN billing.package_activations a ON a.source_line=l.source_line
   AND a.selection_id=l.selection_id
   AND a.evidence_id=left(encode(sha256(uuid_send(o.id)||uuid_send(l.source_line)),'hex'),32)::uuid
 WHERE l.selection_id=o.package_selection_id;
 IF n=0 THEN RAISE EXCEPTION 'PACKAGE_EMPTY'; END IF;
 IF paid=n THEN RETURN o.id; END IF;
 IF paid<>0 OR EXISTS (SELECT FROM billing.package_activations WHERE selection_id=o.package_selection_id)
 THEN RAISE EXCEPTION 'PACKAGE_ACTIVATION_CONFLICT'; END IF;
 IF o.method<>'stripe' AND clock_timestamp()>=o.expires_at AND (
       NOT billing.package_timely_proof(o.id) OR
       (SELECT count(*) FROM billing.commerce_allocations s WHERE s.order_id=o.id)<>1 OR
       NOT EXISTS (SELECT FROM billing.commerce_allocations s JOIN billing.commerce_payments p ON p.id=s.payment_id
          WHERE s.order_id=o.id AND s.amount_minor=o.final_minor AND p.amount_minor=o.final_minor)) THEN RAISE EXCEPTION 'PACKAGE_ORDER_EXPIRED'; END IF;
 INSERT INTO billing.package_activations(selection_id,source_line,evidence_id)
 SELECT l.selection_id,l.source_line,
    left(encode(sha256(uuid_send(o.id)||uuid_send(l.source_line)),'hex'),32)::uuid
 FROM billing.package_selection_lines l WHERE l.selection_id=o.package_selection_id ORDER BY l.source_line;
 RETURN o.id;
END $activate$;
REVOKE ALL ON FUNCTION billing.commerce_activate(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Private entry point. Only the test service owner can call it, and only
-- while carrying the authenticated buyer's identity. The price is never input.
CREATE TABLE billing.package_order_control(
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),enabled boolean NOT NULL DEFAULT false
);
ALTER TABLE billing.package_order_control ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON billing.package_order_control FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO billing.package_order_control(singleton) VALUES(true);

-- Reuse exactly the same currency and configuration check on display and on purchase.
CREATE FUNCTION billing.package_accepts_method(channel billing.commerce_methods, denomination text)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path='' AS $accept$
 SELECT (channel).enabled AND (channel).code IN ('instapay','wallet','bank','stripe')
   AND denomination=ANY((channel).currencies)
   AND ((channel).code='stripe' OR
     (nullif(btrim((channel).destination),'') IS NOT NULL AND nullif(btrim((channel).instructions),'') IS NOT NULL));
$accept$;
REVOKE ALL ON FUNCTION billing.package_accepts_method(billing.commerce_methods,text)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION billing.prepare_package_month_order(choice uuid, rail text, request_id uuid, path_titles jsonb DEFAULT '[]'::jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $prepare$
DECLARE
 buyer_id uuid := auth.uid();
 email_address text;
 market_code text;
 permitted uuid[];
 key_text text;
 recovery_until timestamptz;
 prior billing.commerce_orders%ROWTYPE;
 channel billing.commerce_methods%ROWTYPE;
 denomination text;
 due bigint;
 gross bigint;
 order_id uuid;
 entry jsonb;
BEGIN
 IF buyer_id IS NULL OR choice IS NULL OR request_id IS NULL OR rail IS NULL
 THEN RAISE EXCEPTION 'PACKAGE_ORDER_UNAVAILABLE'; END IF;
 key_text:=buyer_id::text||':'||request_id::text;
 PERFORM pg_advisory_xact_lock(hashtextextended('commerce-key:'||key_text,0));
 PERFORM billing.commercial_lock(buyer_id);
 email_address:=billing.commerce_assert_identity(buyer_id);
 IF billing.commercial_account_allowed(buyer_id) IS NOT TRUE
 THEN RAISE EXCEPTION 'PACKAGE_ORDER_UNAVAILABLE'; END IF;
 PERFORM pg_advisory_xact_lock(213,hashtext(choice::text));
 SELECT * INTO prior FROM billing.commerce_orders WHERE request_key=key_text;
 IF FOUND THEN
   IF prior.user_id IS DISTINCT FROM buyer_id OR prior.package_selection_id IS DISTINCT FROM choice
      OR prior.method IS DISTINCT FROM rail OR prior.recipient_email=''
   THEN RAISE EXCEPTION 'COMMERCE_RETRY_CONFLICT'; END IF;
 ELSE
   SELECT * INTO prior FROM billing.commerce_orders WHERE package_selection_id=choice
      AND review_status<>'cancelled';
   IF FOUND THEN
     IF prior.user_id IS DISTINCT FROM buyer_id OR prior.recipient_email=''
     THEN RAISE EXCEPTION 'PACKAGE_ORDER_UNAVAILABLE'; END IF;
     IF prior.method IS DISTINCT FROM rail THEN RAISE EXCEPTION 'PACKAGE_ORDER_EXISTS'; END IF;
   END IF;
 END IF;
 IF prior.id IS NOT NULL THEN
   IF path_titles IS NULL AND prior.request_key IS DISTINCT FROM key_text
   THEN RAISE EXCEPTION 'COMMERCE_RETRY_CONFLICT'; END IF;
   -- An open card session can still report a timely payment after order expiry.
   -- Recovery may locate that order, but must never initiate a replacement.
   IF path_titles IS NULL AND prior.method='stripe' AND prior.review_status IN ('pending','expired','cancelled')
      AND EXISTS (SELECT FROM billing.commerce_provider_references r
        WHERE r.provider='stripe' AND r.order_id=prior.id AND r.state='open' AND r.payment_id IS NULL)
   THEN RETURN prior.id; END IF;
   -- Keep rejected transfers available for a replacement receipt. A stale
   -- empty attempt must not display a destination or extend the old quote.
   IF prior.review_status NOT IN ('cancelled','confirmed','refunded')
      AND (prior.review_status='expired' OR prior.expires_at<=clock_timestamp())
      AND (prior.review_status='rejected' OR
           NOT EXISTS (SELECT FROM billing.commerce_receipts related WHERE related.order_id=prior.id))
      AND NOT EXISTS (SELECT FROM billing.commerce_allocations related WHERE related.order_id=prior.id)
   THEN RAISE EXCEPTION 'PACKAGE_ORDER_EXPIRED'; END IF;
   RETURN prior.id;
 END IF;
 -- Explicit SQL NULL is lookup only. Omitted titles still default to [] on a new order.
 -- The original request and this lookup hold the same buyer, key and quote locks.
 IF path_titles IS NULL THEN
   SELECT expires_at INTO recovery_until FROM billing.package_quotes
     WHERE id=choice AND buyer=buyer_id AND shown_minor>0 FOR UPDATE;
   IF recovery_until>clock_timestamp() THEN
     RAISE EXCEPTION 'PACKAGE_ATTEMPT_PENDING'
       USING DETAIL=floor(extract(epoch FROM recovery_until)*1000)::bigint::text;
   END IF;
   RAISE EXCEPTION 'PACKAGE_ATTEMPT_CLOSED';
 END IF;
 -- Never revive an abandoned discounted selection with a different key.
 -- The earlier key still leads to its own history. A new quote rechecks the limit.
 IF EXISTS (SELECT FROM billing.commerce_orders old_order
   JOIN billing.package_confirmed_prices price ON price.selection_id=old_order.package_selection_id
   WHERE price.selection_id=choice AND price.coupon_id IS NOT NULL AND old_order.review_status='cancelled')
 THEN RAISE EXCEPTION 'PACKAGE_ORDER_UNAVAILABLE'; END IF;
 PERFORM 1 FROM billing.commerce_control a JOIN billing.package_order_control b USING(singleton)
   WHERE a.singleton AND a.enabled AND b.enabled FOR SHARE OF a,b;
 IF NOT FOUND THEN RAISE EXCEPTION 'PACKAGE_SALES_PAUSED'; END IF;
 -- Confirm the offer and create its order together. A refused order
 -- rolls back the selection and coupon. Waivers use the card flow only.
 IF NOT EXISTS (SELECT FROM billing.package_confirmed_prices WHERE selection_id=choice) THEN
   SELECT q.region INTO market_code FROM billing.package_quotes q
   WHERE q.id=choice AND q.buyer=buyer_id AND q.shown_minor>0 AND q.expires_at>clock_timestamp()
   FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'PACKAGE_ORDER_UNAVAILABLE'; END IF;
   permitted:=array_prepend(buyer_id,ARRAY(
     SELECT k.id FROM public.kids_profiles k WHERE k.parent_id=buyer_id
       AND curriculum_private.child_allowed(buyer_id,k.id) IS TRUE
   ));
   IF coalesce(billing.confirm_package_checkout(choice,buyer_id,market_code,permitted),0)<=0
   THEN RAISE EXCEPTION 'PACKAGE_ORDER_UNAVAILABLE'; END IF;
   -- Only the first confirmation may name an existing multi-course path.
   -- Do not put the label in provider metadata, order parameters or the quote.
   IF jsonb_typeof(path_titles) IS DISTINCT FROM 'array'
   THEN RAISE EXCEPTION 'PATH_UNAVAILABLE'; END IF;
   IF jsonb_array_length(path_titles)>(SELECT count(*) FROM billing.package_path_labels WHERE selection_id=choice)
      OR EXISTS (SELECT FROM jsonb_array_elements(path_titles) p
                 GROUP BY (p->>'beneficiaryId')::uuid HAVING count(*)>1)
   THEN RAISE EXCEPTION 'PATH_UNAVAILABLE'; END IF;
   FOR entry IN SELECT value FROM jsonb_array_elements(path_titles) LOOP
     IF jsonb_typeof(entry) IS DISTINCT FROM 'object'
        OR (entry-ARRAY['beneficiaryId','label'])<>'{}'::jsonb
        OR jsonb_typeof(entry->'beneficiaryId') IS DISTINCT FROM 'string'
        OR coalesce(jsonb_typeof(entry->'label'),'missing') NOT IN ('null','string')
        OR length(btrim(entry->>'label'))>48 OR entry->>'label' ~ '[[:cntrl:]]'
     THEN RAISE EXCEPTION 'PATH_UNAVAILABLE'; END IF;
     PERFORM billing.rename_package_path(choice,(entry->>'beneficiaryId')::uuid,entry->>'label');
   END LOOP;
 END IF;
 SELECT CASE s.region WHEN 'EG' THEN 'EGP' WHEN 'INTL' THEN 'USD' END,p.total_minor,
        (SELECT sum((x->>'original')::bigint) FROM jsonb_array_elements(p.terms) x)
 INTO denomination,due,gross FROM billing.package_selections s
 JOIN billing.package_confirmed_prices p ON p.selection_id=s.id
 JOIN billing.package_quotes q ON q.id=s.id AND q.buyer=s.buyer AND q.region=s.region
 WHERE s.buyer=buyer_id AND s.id=choice AND q.shown_minor=p.total_minor
   AND q.expires_at>clock_timestamp() FOR UPDATE OF s,q;
 IF NOT FOUND OR due<=0 OR EXISTS (SELECT FROM billing.package_activations WHERE selection_id=choice)
    OR EXISTS (SELECT FROM billing.package_chosen_terms t WHERE t.selection_id=choice
       AND (t.term NOT IN ('month','year','permanent') OR billing.package_recipient_ok(buyer_id,t.beneficiary,t.document) IS NOT TRUE
        OR (billing.package_is_family(t.document) AND billing.package_family_active(buyer_id))))
 THEN RAISE EXCEPTION 'PACKAGE_ORDER_UNAVAILABLE'; END IF;
 SELECT * INTO channel FROM billing.commerce_methods WHERE code=rail FOR SHARE;
 IF NOT FOUND OR billing.package_accepts_method(channel,denomination) IS NOT TRUE
 THEN RAISE EXCEPTION 'COMMERCE_METHOD_UNAVAILABLE'; END IF;
 INSERT INTO billing.commerce_orders(user_id,recipient_email,package,billing_interval,
    original_minor,final_minor,currency,method,instructions_snapshot,request_key,parameters,package_selection_id,review_status)
 VALUES(buyer_id,email_address,'catalogue',billing.package_order_interval(choice),gross,due,denomination,channel.code,
    CASE WHEN rail='stripe' THEN '{}'::jsonb ELSE to_jsonb(channel) END,
    key_text,jsonb_build_object('selection',choice,'method',channel.code),choice,
    CASE WHEN rail='stripe' THEN 'pending' ELSE 'awaiting_receipt' END)
 RETURNING id INTO order_id;
 RETURN order_id;
END $prepare$;
REVOKE ALL ON FUNCTION billing.prepare_package_month_order(uuid,text,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
