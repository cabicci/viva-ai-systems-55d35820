-- OFFLINE CANDIDATE ONLY. Not a Drizzle migration; never applied by the app.
-- Canonical reservations/coupon participation/entitlement fulfillment are NOT
-- supplied here. Only a separately reviewed canonical reserver may insert rows.
-- Tests insert synthetic rows into disposable PostgreSQL, never production.
CREATE TABLE billing.paymob_test_reservations (
 id uuid PRIMARY KEY,
 user_id uuid NOT NULL,
 amount_minor integer NOT NULL CHECK (amount_minor > 0),
 currency text NOT NULL CHECK (currency = 'EGP'),
 integration_id integer NOT NULL CHECK (integration_id IN (2766053,2765991)),
 merchant_id integer NOT NULL CHECK (merchant_id = 495245),
 owner_id bigint NOT NULL CHECK (owner_id > 0 AND owner_id <= 9007199254740991),
 reference text NOT NULL UNIQUE,
 created_at timestamptz NOT NULL DEFAULT now(),
 stage text NOT NULL DEFAULT 'new' CHECK (stage IN ('new','creating','ambiguous','bound','terminal')),
 body_digest text CHECK (body_digest ~ '^[a-f0-9]{64}$'),
 intention_id text UNIQUE CHECK (intention_id ~ '^pi_test_'),
 provider_order_id bigint UNIQUE CHECK (provider_order_id > 0 AND provider_order_id <= 9007199254740991),
 payment_state text NOT NULL DEFAULT 'pending' CHECK (payment_state IN ('pending','failed','canceled','paid','held')),
 transaction_id bigint UNIQUE CHECK (transaction_id > 0 AND transaction_id <= 9007199254740991),
 CHECK (reference = 'masaarat-paymob-test-' || id),
 CHECK ((intention_id IS NULL) = (provider_order_id IS NULL)),
 CHECK (stage <> 'bound' OR intention_id IS NOT NULL)
);
REVOKE ALL ON billing.paymob_test_reservations FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE billing.paymob_test_reservations ENABLE ROW LEVEL SECURITY;

CREATE TABLE billing.paymob_test_evidence (
 fingerprint text PRIMARY KEY CHECK (fingerprint ~ '^[a-f0-9]{64}$'),
 reservation_id uuid NOT NULL REFERENCES billing.paymob_test_reservations(id),
 evidence jsonb NOT NULL,
 received_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON billing.paymob_test_evidence FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE billing.paymob_test_evidence ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION billing.paymob_test_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF (NEW.id,NEW.user_id,NEW.amount_minor,NEW.currency,NEW.integration_id,NEW.merchant_id,
     NEW.owner_id,NEW.reference,NEW.created_at) IS DISTINCT FROM
    (OLD.id,OLD.user_id,OLD.amount_minor,OLD.currency,OLD.integration_id,OLD.merchant_id,
     OLD.owner_id,OLD.reference,OLD.created_at)
 OR (OLD.body_digest IS NOT NULL AND NEW.body_digest IS DISTINCT FROM OLD.body_digest)
 OR (OLD.intention_id IS NOT NULL AND (NEW.intention_id,NEW.provider_order_id) IS DISTINCT FROM (OLD.intention_id,OLD.provider_order_id))
 OR (OLD.transaction_id IS NOT NULL AND NEW.transaction_id IS DISTINCT FROM OLD.transaction_id)
 THEN RAISE EXCEPTION 'PAYMOB_IMMUTABLE_BINDING'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER paymob_test_binding_immutable BEFORE UPDATE ON billing.paymob_test_reservations
FOR EACH ROW EXECUTE FUNCTION billing.paymob_test_immutable();

-- This is a SERVICE-only store boundary, not an authenticated checkout endpoint.
-- Its caller must verify raw HMAC AND provider readback before recording evidence.
CREATE FUNCTION public.paymob_test_ledger_command(p_action text,p_user uuid,p_order uuid,p_data jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r billing.paymob_test_reservations%ROWTYPE; prior billing.paymob_test_evidence%ROWTYPE;
 next_state text; e jsonb; fp text; tx bigint;
BEGIN
 PERFORM billing.commercial_require_service();
 IF p_action='lookup' THEN
  IF p_user IS NOT NULL OR p_order IS NOT NULL THEN RAISE EXCEPTION 'PAYMOB_LOOKUP_INVALID'; END IF;
  SELECT * INTO r FROM billing.paymob_test_reservations WHERE provider_order_id=(p_data->>'providerOrderId')::bigint;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('provider','paymob_eg','environment','test','localOrderId',r.id,'userId',r.user_id,
   'amountMinor',r.amount_minor,'currency',r.currency,'integrationId',r.integration_id,'merchantId',r.merchant_id,
   'ownerId',r.owner_id,'reference',r.reference,'intentionId',r.intention_id,'providerOrderId',r.provider_order_id,'createdAt',r.created_at);
 END IF;
 IF p_user IS NULL OR p_order IS NULL THEN RAISE EXCEPTION 'PAYMOB_OWNER_REQUIRED'; END IF;
 -- Match existing commerce lifecycle lock order before the reservation row lock.
 PERFORM billing.commercial_lock(p_user);
 SELECT * INTO r FROM billing.paymob_test_reservations WHERE id=p_order AND user_id=p_user FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'PAYMOB_RESERVATION_NOT_FOUND'; END IF;
 IF NOT billing.commercial_account_allowed(p_user) THEN RAISE EXCEPTION 'PAYMOB_ACCOUNT_DENIED'; END IF;
 IF p_action='claim' THEN
  IF (p_data->>'amountMinor')::integer IS DISTINCT FROM r.amount_minor
   OR p_data->>'currency' IS DISTINCT FROM r.currency
   OR (p_data->>'integrationId')::integer IS DISTINCT FROM r.integration_id
   OR p_data->>'reference' IS DISTINCT FROM r.reference
   OR p_data->>'bodyDigest' IS NULL OR p_data->>'bodyDigest' !~ '^[a-f0-9]{64}$'
   THEN RAISE EXCEPTION 'PAYMOB_CLAIM_MISMATCH'; END IF;
  IF r.body_digest IS NOT NULL AND r.body_digest<>p_data->>'bodyDigest' THEN RAISE EXCEPTION 'PAYMOB_REQUEST_CONFLICT'; END IF;
  IF r.stage<>'new' OR r.payment_state<>'pending' THEN RETURN 'false'::jsonb; END IF;
  UPDATE billing.paymob_test_reservations SET stage='creating',body_digest=p_data->>'bodyDigest' WHERE id=r.id;
  RETURN 'true'::jsonb;
 ELSIF p_action='bind' THEN
  IF p_data->>'intentionId' IS NULL OR p_data->>'intentionId' !~ '^pi_test_[A-Za-z0-9_-]+$'
   OR (p_data->>'providerOrderId')::bigint IS NULL OR (p_data->>'providerOrderId')::bigint<=0
   THEN RAISE EXCEPTION 'PAYMOB_BINDING_INVALID'; END IF;
  IF r.stage='bound' AND (r.intention_id,r.provider_order_id) IS NOT DISTINCT FROM
    (p_data->>'intentionId',(p_data->>'providerOrderId')::bigint) THEN RETURN '{}'::jsonb; END IF;
  IF r.stage NOT IN ('creating','ambiguous') OR r.intention_id IS NOT NULL THEN RAISE EXCEPTION 'PAYMOB_BINDING_CONFLICT'; END IF;
  UPDATE billing.paymob_test_reservations SET stage='bound',intention_id=p_data->>'intentionId',provider_order_id=(p_data->>'providerOrderId')::bigint WHERE id=r.id;
  RETURN '{}'::jsonb;
 ELSIF p_action='ambiguous' THEN
  IF r.stage='creating' THEN UPDATE billing.paymob_test_reservations SET stage='ambiguous' WHERE id=r.id; END IF;
  RETURN '{}'::jsonb;
 ELSIF p_action='record' THEN
  e:=p_data->'evidence'; fp:=p_data->>'fingerprint'; tx:=(e->>'transactionId')::bigint;
  IF r.stage<>'bound' OR e IS NULL OR fp IS NULL OR fp !~ '^[a-f0-9]{64}$'
   OR e->>'environment' IS DISTINCT FROM 'test' OR e->>'localOrderId' IS DISTINCT FROM r.id::text
   OR e->>'userId' IS DISTINCT FROM r.user_id::text OR (e->>'amountMinor')::integer IS DISTINCT FROM r.amount_minor
   OR e->>'intentionId' IS DISTINCT FROM r.intention_id OR (e->>'providerOrderId')::bigint IS DISTINCT FROM r.provider_order_id
   OR e->>'state' IS NULL OR e->>'state' NOT IN ('pending','failed','paid','held') OR tx IS NULL OR tx<=0
   OR (e - ARRAY['state','transactionId','providerOrderId','intentionId','localOrderId','userId','environment','amountMinor']) <> '{}'::jsonb
   THEN RAISE EXCEPTION 'PAYMOB_EVIDENCE_MISMATCH'; END IF;
  SELECT * INTO prior FROM billing.paymob_test_evidence WHERE fingerprint=fp;
  IF FOUND THEN
   IF prior.reservation_id<>r.id OR prior.evidence<>e THEN RAISE EXCEPTION 'PAYMOB_REPLAY_CONFLICT'; END IF;
   RETURN jsonb_build_object('state',r.payment_state,'replay',true,'fulfilled',false);
  END IF;
  next_state:=r.payment_state;
  IF r.payment_state='held' OR e->>'state'='held' OR (e->>'state'='paid' AND
     (r.payment_state='canceled' OR (r.transaction_id IS NOT NULL AND r.transaction_id<>tx))) THEN next_state:='held';
  ELSIF r.payment_state NOT IN ('paid','canceled') THEN
   IF e->>'state'='paid' THEN next_state:='paid';
   ELSIF r.payment_state<>'failed' THEN next_state:=e->>'state'; END IF;
  END IF;
  INSERT INTO billing.paymob_test_evidence(fingerprint,reservation_id,evidence) VALUES(fp,r.id,e);
  UPDATE billing.paymob_test_reservations SET payment_state=next_state,
   transaction_id=CASE WHEN transaction_id IS NULL AND e->>'state'='paid' THEN tx ELSE transaction_id END WHERE id=r.id;
  -- Paid means VERIFIED EVIDENCE only. No grant, wallet, subscription, access or coupon write exists here.
  RETURN jsonb_build_object('state',next_state,'replay',false,'fulfilled',false);
 END IF;
 RAISE EXCEPTION 'PAYMOB_ACTION_UNSUPPORTED';
END $$;
REVOKE ALL ON FUNCTION billing.paymob_test_immutable() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.paymob_test_ledger_command(text,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.paymob_test_ledger_command(text,uuid,uuid,jsonb) TO service_role;