CREATE TABLE billing.technical_stripe_subscriptions(
 user_id uuid NOT NULL, subscription_id text PRIMARY KEY, customer_id text NOT NULL, price_id text NOT NULL,
 status text NOT NULL, last_event_at timestamptz NOT NULL, paid_invoice_id text,
 starts_at timestamptz, ends_at timestamptz, refunded boolean NOT NULL DEFAULT false);
CREATE TABLE billing.technical_stripe_events(event_id text PRIMARY KEY,user_id uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),details jsonb NOT NULL DEFAULT '{}');
CREATE TABLE billing.academic_stripe_subscriptions(
 user_id uuid NOT NULL, subscription_id text PRIMARY KEY, customer_id text NOT NULL, price_id text NOT NULL,
 status text NOT NULL, last_event_at timestamptz NOT NULL, paid_invoice_id text,
 starts_at timestamptz, ends_at timestamptz, refunded boolean NOT NULL DEFAULT false);
CREATE TABLE billing.academic_stripe_events(event_id text PRIMARY KEY,user_id uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),details jsonb NOT NULL DEFAULT '{}');
CREATE TABLE billing.email_access_grants (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 recipient_email text NOT NULL CHECK(recipient_email=lower(btrim(recipient_email)) AND length(recipient_email)<=254 AND recipient_email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'),
 scope_mode text NOT NULL CHECK(scope_mode IN ('all_published','selected')),
 catalogues text[] NOT NULL DEFAULT '{}',
 duration_days integer CHECK(duration_days BETWEEN 1 AND 36500),
 user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
 activated_at timestamptz, ends_at timestamptz, revoked_at timestamptz,
 created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
 request_key uuid NOT NULL UNIQUE, parameters jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((scope_mode='all_published' AND cardinality(catalogues)=0) OR (scope_mode='selected' AND cardinality(catalogues)>0)),
 CHECK((user_id IS NULL AND activated_at IS NULL AND ends_at IS NULL) OR
  (user_id IS NOT NULL AND activated_at IS NOT NULL AND ((duration_days IS NULL AND ends_at IS NULL) OR (duration_days IS NOT NULL AND ends_at IS NOT NULL AND ends_at>activated_at))))
);
CREATE TABLE billing.commercial_legacy_terms (
 source_key text PRIMARY KEY, user_id uuid NOT NULL,
 first_new_period_at timestamptz NOT NULL, monthly_units integer NOT NULL,
 per_lesson_units integer, price_reference jsonb NOT NULL DEFAULT '{}'
);
CREATE TABLE billing.commercial_purchases (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('lifetime_course','question_topup')),
 area text, course text, child_id uuid, wallet_scope text NOT NULL CHECK(wallet_scope IN ('account','family')),
 amount_minor integer NOT NULL CHECK(amount_minor>=0), currency text NOT NULL CHECK(currency='EGP'),
 quantity integer NOT NULL DEFAULT 100 CHECK(quantity=100),
 request_id uuid NOT NULL, parameters jsonb NOT NULL,
 session_id text UNIQUE, customer_id text, price_id text, product_id text,
 payment_id text UNIQUE, provider_event_id text UNIQUE,
 created_at timestamptz NOT NULL DEFAULT now(), paid_at timestamptz,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','fulfilled','held','expired')),
 held_at timestamptz, hold_reason text,
 UNIQUE(user_id,request_id),
 CHECK(state='held' OR (kind='lifetime_course' AND area IN ('ai','academic','technical','kids') AND course IS NOT NULL
   AND ((area='kids' AND child_id IS NOT NULL AND wallet_scope='family') OR (area<>'kids' AND child_id IS NULL AND wallet_scope='account')))
 OR (kind='question_topup' AND area IS NULL AND course IS NULL AND child_id IS NULL))
);
CREATE TABLE billing.commercial_payment_holds (
 event_id text PRIMARY KEY, session_id text, payment_id text, reason text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), CHECK(session_id IS NOT NULL OR payment_id IS NOT NULL)
);
CREATE TABLE billing.assistant_allowance_periods (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL,
 source_key text NOT NULL, starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL,
 unit_limit integer NOT NULL CHECK(unit_limit>=0), used integer NOT NULL DEFAULT 0 CHECK(used>=0),
 reserved integer NOT NULL DEFAULT 0 CHECK(reserved>=0),
 UNIQUE(user_id,source_key,starts_at), CHECK(ends_at>starts_at)
);
CREATE TABLE billing.assistant_requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid NOT NULL,request_id uuid NOT NULL,
 fingerprint text NOT NULL CHECK(fingerprint ~ '^[a-f0-9]{64}$'),
 area text NOT NULL,course text NOT NULL,lesson text NOT NULL,locale text NOT NULL,child_id uuid,
 wallet_scope text NOT NULL, allowance_id uuid REFERENCES billing.assistant_allowance_periods(id),
 funding text NOT NULL CHECK(funding IN ('monthly','purchased','review','unfunded')),
 state text NOT NULL DEFAULT 'reserved' CHECK(state IN ('reserved','settled')),
 outcome text CHECK(outcome IN ('answered','insufficient','out_of_scope','system_failure')),
 charged_units integer CHECK(charged_units IN (0,1)), response jsonb,
 created_at timestamptz NOT NULL DEFAULT now(),settled_at timestamptz,
 lease_until timestamptz NOT NULL DEFAULT now()+interval '5 minutes',
 UNIQUE(user_id,request_id)
);
CREATE TABLE billing.assistant_outside_days (
 user_id uuid NOT NULL,day date NOT NULL,attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0),PRIMARY KEY(user_id,day)
);
CREATE TABLE billing.assistant_legacy_usage (
 user_id uuid PRIMARY KEY, units integer NOT NULL, source_key text,
 expires_at timestamptz NOT NULL
);
CREATE TABLE billing.free_access_windows (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), title text NOT NULL CHECK(length(btrim(title)) BETWEEN 1 AND 160),
 targets text[] NOT NULL CHECK(cardinality(targets) BETWEEN 1 AND 100 AND array_position(targets,NULL) IS NULL),
 starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL CHECK(ends_at>starts_at),
 enabled boolean NOT NULL DEFAULT true, version integer NOT NULL DEFAULT 1 CHECK(version>0),
 created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.stripe_live_offer_mappings (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 offer_id uuid NOT NULL REFERENCES billing.commerce_offers(id),
 version integer NOT NULL CHECK(version>0),
 package text NOT NULL CHECK(package IN ('pro','pro_plus','kids','academic','technical')),
 market_code text NOT NULL CHECK(market_code IN ('EG','INTL')),
 currency text NOT NULL CHECK(currency IN ('EGP','USD')),
 billing_interval text NOT NULL CHECK(billing_interval IN ('month','year')),
 price_id text NOT NULL CHECK(price_id LIKE 'price_%'),
 product_id text NOT NULL CHECK(product_id LIKE 'prod_%'),
 coupon_id text NOT NULL CHECK(length(coupon_id) BETWEEN 1 AND 255),
 promotion_code_id text NOT NULL CHECK(promotion_code_id LIKE 'promo_%'),
 kind text NOT NULL CHECK(kind IN ('percent','fixed')),
 value_minor bigint NOT NULL CHECK(value_minor>0),
 duration text NOT NULL CHECK(duration IN ('once','repeating','forever')),
 duration_in_months integer,
 reviewed_at timestamptz,
 enabled boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(offer_id,market_code,billing_interval,version),
 CHECK((market_code='EG' AND currency='EGP') OR (market_code='INTL' AND currency='USD')),
 CHECK(kind<>'percent' OR value_minor<100),
 CHECK((duration='repeating' AND duration_in_months>0) OR (duration<>'repeating' AND duration_in_months IS NULL)),
 CHECK(NOT enabled OR reviewed_at IS NOT NULL)
);
CREATE TABLE public.stripe_live_offer_reservations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), mapping_id uuid NOT NULL REFERENCES public.stripe_live_offer_mappings(id),
 offer_id uuid NOT NULL REFERENCES billing.commerce_offers(id), user_id uuid NOT NULL,
 recipient_email text NOT NULL, phone text, request_key uuid NOT NULL,
 expires_at timestamptz NOT NULL, original_minor bigint NOT NULL CHECK(original_minor>0), final_minor bigint NOT NULL CHECK(final_minor>0 AND final_minor<original_minor),
 customer_id text, session_id text UNIQUE, subscription_id text UNIQUE, consumed_invoice_id text UNIQUE, consumed_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(user_id,request_key)
);
ALTER TABLE billing.commercial_purchases
 ADD COLUMN payment_rail text NOT NULL DEFAULT 'stripe'
 CHECK(payment_rail IN ('stripe','instapay','wallet','bank')),
 ADD CONSTRAINT commercial_manual_no_stripe_identity CHECK(payment_rail='stripe' OR
  (session_id IS NULL AND customer_id IS NULL AND price_id IS NULL AND product_id IS NULL
   AND payment_id IS NULL AND provider_event_id IS NULL));
ALTER TABLE billing.account_checkout_attempts
  ADD COLUMN checkout_scope text,
  ADD COLUMN checkout_environment text,
  ADD COLUMN selection_parameters text,
  ADD COLUMN session_expires_at timestamptz,
  ADD COLUMN create_started_at timestamptz,
  ADD COLUMN scoped_resolution text,
  ADD COLUMN resolved_at timestamptz,
  ADD CONSTRAINT scoped_checkout_shape CHECK (
    (checkout_scope IS NULL AND checkout_environment IS NULL) OR
    (checkout_scope IS NOT NULL AND checkout_environment IS NOT NULL
      AND checkout_scope IN ('kids','technical','academic') AND checkout_environment='live'
      AND selection_parameters IS NOT NULL AND session_expires_at IS NOT NULL
      AND create_started_at IS NOT NULL)),
  ADD CONSTRAINT scoped_checkout_resolution CHECK (
    (scoped_resolution IS NULL AND resolved_at IS NULL) OR
    (scoped_resolution IS NOT NULL AND scoped_resolution IN ('expired','completed_terminal') AND resolved_at IS NOT NULL));
CREATE FUNCTION billing.scoped_checkout_scope(p_user uuid,p_key text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT s FROM unnest(ARRAY['kids','technical','academic']) s
 WHERE starts_with(p_key,s||'-live-checkout-'||p_user::text||'-') LIMIT 1
$$;
CREATE FUNCTION billing.commercial_lock(p_user uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 -- Same lifecycle/checkout lock as established Live writers, then one account
 -- lock for all wallets, children, daily limits and fulfillment transactions.
 PERFORM pg_advisory_xact_lock(hashtextextended('account-lifecycle:'||p_user::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('stripe-checkout:'||p_user::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('live-risk-user:'||p_user::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('commercial-account:'||p_user::text,0));
END $$;
CREATE FUNCTION billing.commercial_require_service() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN IF NOT billing.is_service_role_caller() THEN RAISE EXCEPTION 'COMMERCIAL_SERVICE_ONLY' USING ERRCODE='42501'; END IF; END $$;
CREATE TABLE billing.campaign_manual_time_awards (
 window_id uuid NOT NULL REFERENCES billing.free_access_windows(id),
 entitlement_id uuid NOT NULL REFERENCES billing.commerce_entitlements(id) ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 package text NOT NULL,
 old_end timestamptz NOT NULL,
 new_end timestamptz NOT NULL CHECK(new_end>old_end),
 awarded_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (window_id,user_id,package)
);
ALTER TABLE billing.campaign_manual_time_awards ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON billing.campaign_manual_time_awards FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX campaign_manual_time_entitlement ON billing.campaign_manual_time_awards(entitlement_id,old_end);
CREATE TABLE billing.campaign_stripe_renewals (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 window_id uuid NOT NULL REFERENCES billing.free_access_windows(id),
 user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 scope text NOT NULL CHECK(scope IN ('core','academic','technical','kids')),
 internal_id uuid REFERENCES billing.subscriptions(id) ON DELETE CASCADE,
 subscription_id text NOT NULL,
 customer_id text NOT NULL,
 invoice_id text NOT NULL,
 campaign_end timestamptz NOT NULL,
 price_id text,
 paid_start timestamptz,
 paid_end timestamptz NOT NULL,
 gift_end timestamptz NOT NULL CHECK(gift_end>paid_end),
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','scheduled','blocked')),
 schedule_id text UNIQUE,
 create_started_at timestamptz,
 activated_at timestamptz,
 lease_id uuid,
 lease_until timestamptz,
 next_attempt_at timestamptz NOT NULL DEFAULT now(),
 failure_code text,
 UNIQUE(window_id,subscription_id),
 CHECK((scope='core')=(internal_id IS NOT NULL)),
 CHECK(state<>'scheduled' OR (schedule_id IS NOT NULL AND price_id IS NOT NULL AND paid_start IS NOT NULL))
);
ALTER TABLE billing.campaign_stripe_renewals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON billing.campaign_stripe_renewals FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX campaign_stripe_renewals_due ON billing.campaign_stripe_renewals(next_attempt_at)
 WHERE state IN ('pending','scheduled') AND activated_at IS NULL;
CREATE INDEX campaign_stripe_renewals_subscription ON billing.campaign_stripe_renewals(subscription_id,gift_end);
CREATE INDEX campaign_stripe_renewals_account ON billing.campaign_stripe_renewals(user_id,gift_end);
CREATE INDEX campaign_stripe_renewals_core ON billing.campaign_stripe_renewals(internal_id,gift_end) WHERE activated_at IS NOT NULL;
ALTER TABLE billing.campaign_manual_time_awards
 ADD COLUMN freeze_from timestamptz,
 ADD COLUMN freeze_until timestamptz,
 ADD COLUMN frozen_end timestamptz,
 ADD COLUMN frozen_entitlement_id uuid REFERENCES billing.commerce_entitlements(id) ON DELETE CASCADE;
ALTER TABLE billing.campaign_stripe_renewals ADD COLUMN freeze_from timestamptz;
CREATE INDEX campaign_manual_frozen_term ON billing.campaign_manual_time_awards(user_id,frozen_entitlement_id);
ALTER TABLE billing.gateway_customers ADD COLUMN stripe_environment text NOT NULL DEFAULT 'test';
ALTER TABLE billing.webhook_events ADD COLUMN stripe_environment text NOT NULL DEFAULT 'test';
ALTER TABLE billing.gateway_customers DROP CONSTRAINT gateway_customers_gateway_check;
ALTER TABLE billing.gateway_customers ADD CONSTRAINT gateway_customers_gateway_check CHECK (gateway_code IN ('stripe_us','paymob_eg','future','stripe_us_live'));
ALTER TABLE billing.webhook_events ADD COLUMN live_risk_hold boolean NOT NULL DEFAULT false;
ALTER TABLE billing.academic_stripe_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.academic_stripe_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.account_checkout_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.account_deletion_lifecycle ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.account_deletion_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.admin_access_coupons ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.admin_access_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.admin_user_grant_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.ai_credit_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.ai_topup_purchases ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.ai_usage_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.assistant_allowance_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.assistant_legacy_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.assistant_outside_days ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.assistant_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.campaign_manual_time_awards ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.campaign_stripe_renewals ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.commerce_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.commerce_discount_terms ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.commerce_entitlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.commerce_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.commerce_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.commerce_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.commerce_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.commercial_legacy_terms ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.commercial_purchases ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.coupon_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.email_access_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.entitlement_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.gateway_customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.legacy_subscription_import_audit DISABLE ROW LEVEL SECURITY;
ALTER TABLE billing.monetary_credit_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.monetary_credit_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.payment_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.purchase_coupon_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.technical_stripe_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.technical_stripe_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.user_entitlement_snapshots ENABLE ROW LEVEL SECURITY;
DO $setup$ DECLARE d text; BEGIN
 d:=pg_get_functiondef('public.commerce_previous_lc09_complete_financial_purge(uuid,uuid,boolean)'::regprocedure);
 EXECUTE replace(d,$old$ARRAY['account_deletion_requests','account_deletion_lifecycle','commerce_orders','commerce_payments','commerce_receipts','commerce_grants','commerce_entitlements','commerce_audit']$old$,$new$ARRAY['account_deletion_requests','account_deletion_lifecycle','commerce_discount_terms','commercial_purchases','commercial_legacy_terms','assistant_allowance_periods','assistant_requests','assistant_outside_days','assistant_legacy_usage','email_access_grants','technical_stripe_subscriptions','technical_stripe_events','academic_stripe_subscriptions','academic_stripe_events','commerce_orders','commerce_payments','commerce_receipts','commerce_grants','commerce_entitlements','commerce_audit']$new$); END $setup$;
ALTER FUNCTION public.lc09_complete_financial_purge(uuid,uuid,boolean) RENAME TO technical_previous_financial_purge; ALTER FUNCTION public.technical_previous_financial_purge(uuid,uuid,boolean) SET SCHEMA billing;
CREATE OR REPLACE FUNCTION billing.academic_previous_financial_purge(p_user_id uuid,p_lease_token uuid,p_release boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE r jsonb; BEGIN
 r:=billing.technical_previous_financial_purge(p_user_id,p_lease_token,p_release);
 IF NOT p_release THEN DELETE FROM billing.technical_stripe_subscriptions WHERE user_id=p_user_id; DELETE FROM billing.technical_stripe_events WHERE user_id=p_user_id; END IF;
 RETURN r;
END $$;
CREATE OR REPLACE FUNCTION billing.commercial_previous_financial_purge(p_user_id uuid,p_lease_token uuid,p_release boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE r jsonb; BEGIN
 r:=billing.academic_previous_financial_purge(p_user_id,p_lease_token,p_release);
 IF NOT p_release THEN
 DELETE FROM billing.academic_stripe_subscriptions WHERE user_id=p_user_id;
 DELETE FROM billing.academic_stripe_events WHERE user_id=p_user_id;
 END IF; RETURN r;
END $$;
CREATE OR REPLACE FUNCTION public.m17_previous_complete_financial_purge(p_user_id uuid,p_lease_token uuid,p_release boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
 PERFORM billing.commercial_require_service(); PERFORM billing.commercial_lock(p_user_id);
 result:=billing.commercial_previous_financial_purge(p_user_id,p_lease_token,p_release);
 IF NOT p_release THEN
  DELETE FROM billing.commercial_payment_holds h USING billing.commercial_purchases p WHERE p.user_id=p_user_id AND (h.session_id=p.session_id OR h.payment_id=p.payment_id);
  DELETE FROM billing.commercial_purchases WHERE user_id=p_user_id;
  DELETE FROM billing.commercial_legacy_terms WHERE user_id=p_user_id;
 END IF;
 RETURN result;
END $$;
ALTER FUNCTION public.lc09_claim_financial_purge(uuid) RENAME TO m17_previous_claim_financial_purge;
CREATE FUNCTION billing.lc09_requires_live_reconciliation(p_user_id uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM billing.gateway_customers WHERE user_id=p_user_id AND metadata->>'mode'='live')
 OR EXISTS(SELECT 1 FROM billing.account_checkout_attempts a WHERE a.user_id=p_user_id
   AND (a.checkout_environment='live' OR billing.scoped_checkout_scope(a.user_id,a.idempotency_key) IS NOT NULL))
 OR EXISTS(SELECT 1 FROM billing.commercial_purchases WHERE user_id=p_user_id AND payment_rail='stripe')
 OR EXISTS(SELECT 1 FROM public.stripe_live_offer_reservations WHERE user_id=p_user_id)
$$;
CREATE FUNCTION billing.lc09_live_financial_holds(p_user_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
 IF NOT billing.is_service_role_caller() OR p_user_id IS NULL THEN RAISE EXCEPTION 'LC09_SERVICE_ONLY' USING ERRCODE='42501'; END IF;
 PERFORM billing.commercial_lock(p_user_id);
 SELECT coalesce(jsonb_agg(jsonb_build_object('reason',reason,'id',id)),'[]') INTO result FROM (
  SELECT 'customer_mode'::text reason,gateway_customer_id id FROM billing.gateway_customers
   WHERE user_id=p_user_id AND (gateway_code<>'stripe_us_live' OR (metadata->>'mode') IS DISTINCT FROM 'live' OR stripe_environment IS DISTINCT FROM 'live')
  UNION ALL SELECT 'checkout_unresolved',id::text FROM billing.account_checkout_attempts a WHERE user_id=p_user_id
   AND (a.resolved_at IS NULL OR a.scoped_resolution IS NULL)
  UNION ALL SELECT 'core_checkout_pending',id::text FROM billing.subscriptions WHERE user_id=p_user_id AND billing_state='checkout_pending'
  UNION ALL SELECT 'commercial_pending',id::text FROM billing.commercial_purchases WHERE user_id=p_user_id AND payment_rail='stripe'
   AND (state='pending' OR (state='expired' AND payment_id IS NOT NULL) OR (state='held' AND hold_reason IS DISTINCT FROM 'account_deletion'))
  UNION ALL SELECT 'commercial_risk',h.event_id FROM billing.commercial_payment_holds h
   WHERE EXISTS(SELECT 1 FROM billing.commercial_purchases p WHERE p.user_id=p_user_id
    AND (p.session_id=h.session_id OR p.payment_id=h.payment_id))
  UNION ALL SELECT 'subscription_risk',gateway_event_id FROM billing.webhook_events
   WHERE retention_user_id=p_user_id AND live_risk_hold AND gateway_code='stripe_us_live' AND stripe_environment='live'
  UNION ALL SELECT 'refund_pending',f.id::text FROM billing.refunds f JOIN billing.payment_transactions t ON t.id=f.payment_transaction_id
   WHERE t.user_id=p_user_id AND f.status IN ('pending','approved','processing')
  UNION ALL SELECT 'payment_pending',id::text FROM billing.payment_transactions WHERE user_id=p_user_id AND status IN ('pending','processing')
  UNION ALL SELECT 'kids_refund_pending',refund_id FROM public.kids_stripe_refunds WHERE parent_id=p_user_id AND status IN ('pending','requires_action')
  UNION ALL SELECT 'offer_unknown',id::text FROM public.stripe_live_offer_reservations WHERE user_id=p_user_id AND session_id IS NULL
 ) holds;
 RETURN result;
END $$;
CREATE FUNCTION public.lc09_claim_live_deletion(p_user_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb; lease billing.account_deletion_lifecycle%ROWTYPE;
BEGIN
 IF NOT billing.is_service_role_caller() OR p_user_id IS NULL THEN RAISE EXCEPTION 'LC09_SERVICE_ONLY' USING ERRCODE='42501'; END IF;
 PERFORM billing.commercial_lock(p_user_id);
 result:=public.lc09_claim_deletion(p_user_id);
 IF result->>'stage'='complete' THEN RETURN result; END IF;
 SELECT * INTO lease FROM billing.account_deletion_lifecycle WHERE user_id=p_user_id FOR UPDATE;
 IF lease.lease_token IS NULL OR lease.lease_until IS NULL OR lease.lease_until<=clock_timestamp()
  OR lease.lease_token::text IS DISTINCT FROM result->>'lease_token' THEN RAISE EXCEPTION 'LC09_LEASE_LOST'; END IF;
 RETURN result||jsonb_build_object('lease_until',lease.lease_until,'server_time',clock_timestamp(),
  'holds',billing.lc09_live_financial_holds(p_user_id),
  'checkout_attempts',coalesce((SELECT jsonb_agg(jsonb_build_object(
   'id',id,'key',idempotency_key,'parameters',parameters,'session_id',session_id,'created_at',created_at,'state',state,
   'scope',coalesce(checkout_scope,billing.scoped_checkout_scope(user_id,idempotency_key)),
   'environment',checkout_environment,'selection_parameters',selection_parameters,'session_expires_at',session_expires_at,
   'create_started_at',create_started_at,'scoped_resolution',scoped_resolution,'resolved_at',resolved_at) ORDER BY id)
   FROM billing.account_checkout_attempts WHERE user_id=p_user_id),'[]'),
  'core_checkouts',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'generation',checkout_generation,
   'session_id',checkout_session_id,'started_at',checkout_started_at,'state',billing_state) ORDER BY id)
   FROM billing.subscriptions WHERE user_id=p_user_id AND checkout_generation IS NOT NULL),'[]'),
  'commercial_checkouts',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM billing.commercial_purchases p
   WHERE user_id=p_user_id AND payment_rail='stripe'),'[]'),
  'offer_reservations',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'session_id',session_id,'customer_id',customer_id,
   'subscription_id',subscription_id,'consumed_invoice_id',consumed_invoice_id,'expires_at',expires_at) ORDER BY id)
   FROM public.stripe_live_offer_reservations WHERE user_id=p_user_id),'[]'));
END $$;
CREATE FUNCTION public.lc09_renew_live_lifecycle_lease(p_user_id uuid,p_lease_token uuid,p_phase text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r billing.account_deletion_lifecycle%ROWTYPE; at_time timestamptz; expiry timestamptz;
BEGIN
 IF NOT billing.is_service_role_caller() OR p_user_id IS NULL THEN RAISE EXCEPTION 'LC09_SERVICE_ONLY' USING ERRCODE='42501'; END IF;
 IF p_lease_token IS NULL OR p_phase IS NULL OR p_phase NOT IN ('deletion','financial') THEN RAISE EXCEPTION 'LC09_LEASE_LOST'; END IF;
 PERFORM billing.commercial_lock(p_user_id);
 SELECT * INTO r FROM billing.account_deletion_lifecycle WHERE user_id=p_user_id FOR UPDATE;
 at_time:=clock_timestamp(); expiry:=at_time+interval '5 minutes';
 IF NOT FOUND THEN RAISE EXCEPTION 'LC09_LEASE_LOST'; END IF;
 IF p_phase='deletion' THEN
  IF NOT EXISTS(SELECT 1 FROM billing.account_deletion_control WHERE enabled) THEN RAISE EXCEPTION 'LC09_DISABLED'; END IF;
  IF r.stage NOT IN ('blocked','provider_reconciled','learner_erased') OR r.lease_token IS NULL OR r.lease_until IS NULL
   OR r.lease_token IS DISTINCT FROM p_lease_token OR r.lease_until<=at_time THEN RAISE EXCEPTION 'LC09_LEASE_LOST'; END IF;
  UPDATE billing.account_deletion_lifecycle SET lease_until=expiry WHERE user_id=p_user_id;
 ELSE
  IF NOT EXISTS(SELECT 1 FROM billing.account_deletion_control WHERE financial_purge_enabled) THEN RAISE EXCEPTION 'LC09_FINANCIAL_PURGE_DISABLED'; END IF;
  IF r.stage<>'complete' OR r.financial_purged_at IS NOT NULL OR r.financial_due_at IS NULL OR r.financial_due_at>at_time
   OR EXISTS(SELECT 1 FROM auth.users WHERE id=p_user_id) OR r.financial_lease_token IS NULL OR r.financial_lease_until IS NULL
   OR r.financial_lease_token IS DISTINCT FROM p_lease_token OR r.financial_lease_until<=at_time THEN RAISE EXCEPTION 'LC09_FINANCIAL_LEASE_LOST'; END IF;
  UPDATE billing.account_deletion_lifecycle SET financial_lease_until=expiry WHERE user_id=p_user_id;
 END IF;
 RETURN jsonb_build_object('user_id',p_user_id,'lease_token',p_lease_token,'lease_until',expiry,'phase',p_phase,'stage',r.stage,'server_time',at_time,
  'holds',billing.lc09_live_financial_holds(p_user_id));
END $$;
CREATE FUNCTION public.lc09_complete_financial_purge(p_user_id uuid,p_lease_token uuid,p_release boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT billing.is_service_role_caller() OR p_user_id IS NULL THEN RAISE EXCEPTION 'LC09_SERVICE_ONLY' USING ERRCODE='42501'; END IF;
 IF p_release IS NULL THEN RAISE EXCEPTION 'LC09_FINANCIAL_LEASE_LOST'; END IF;
 PERFORM billing.commercial_lock(p_user_id);
 IF NOT p_release AND billing.lc09_requires_live_reconciliation(p_user_id)
  AND jsonb_array_length(billing.lc09_live_financial_holds(p_user_id))>0 THEN RAISE EXCEPTION 'LC09_LIVE_RECONCILIATION_PENDING'; END IF;
 RETURN public.m17_previous_complete_financial_purge(p_user_id,p_lease_token,p_release);
END $$;
CREATE FUNCTION public.lc09_claim_financial_purge(p_user_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT billing.is_service_role_caller() OR p_user_id IS NULL THEN RAISE EXCEPTION 'LC09_SERVICE_ONLY' USING ERRCODE='42501'; END IF;
 PERFORM billing.commercial_lock(p_user_id);
 IF billing.lc09_requires_live_reconciliation(p_user_id)
  AND jsonb_array_length(billing.lc09_live_financial_holds(p_user_id))>0 THEN RAISE EXCEPTION 'LC09_LIVE_RECONCILIATION_PENDING'; END IF;
 RETURN public.m17_previous_claim_financial_purge(p_user_id);
END $$;
CREATE FUNCTION public.lc09_claim_live_financial_purge(p_user_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb; r billing.account_deletion_lifecycle%ROWTYPE;
BEGIN
 IF NOT billing.is_service_role_caller() OR p_user_id IS NULL THEN RAISE EXCEPTION 'LC09_SERVICE_ONLY' USING ERRCODE='42501'; END IF;
 PERFORM billing.commercial_lock(p_user_id);
 result:=public.lc09_claim_financial_purge(p_user_id);
 IF result->>'stage'='financial_purged' THEN RETURN result; END IF;
 SELECT * INTO r FROM billing.account_deletion_lifecycle WHERE user_id=p_user_id FOR UPDATE;
 RETURN result||jsonb_build_object('lease_until',r.financial_lease_until,'server_time',clock_timestamp(),
  'holds',billing.lc09_live_financial_holds(p_user_id));
END $$;
REVOKE ALL ON FUNCTION billing.academic_previous_financial_purge(uuid, uuid, boolean) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION billing.commercial_previous_financial_purge(uuid, uuid, boolean) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION billing.technical_previous_financial_purge(uuid, uuid, boolean) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.commerce_previous_lc09_claim_financial_purge(uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.commerce_previous_lc09_complete_financial_purge(uuid, uuid, boolean) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.lc09_claim_financial_purge(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.lc09_claim_financial_purge(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.lc09_claim_live_deletion(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.lc09_claim_live_deletion(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.lc09_claim_live_financial_purge(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.lc09_claim_live_financial_purge(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.lc09_complete_financial_purge(uuid, uuid, boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.lc09_complete_financial_purge(uuid, uuid, boolean) TO service_role;
REVOKE ALL ON FUNCTION public.lc09_financial_purge_candidates(integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.lc09_financial_purge_candidates(integer) TO service_role;
REVOKE ALL ON FUNCTION public.lc09_renew_live_lifecycle_lease(uuid, uuid, text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.lc09_renew_live_lifecycle_lease(uuid, uuid, text) TO service_role;
REVOKE ALL ON FUNCTION public.m17_previous_claim_financial_purge(uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.m17_previous_complete_financial_purge(uuid, uuid, boolean) FROM PUBLIC,anon,authenticated,service_role;
