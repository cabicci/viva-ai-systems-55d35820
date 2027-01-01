-- Activation step only after verifying the live package product and webhook.
DO $package_card_gate$
DECLARE
  target constant regprocedure := 'billing.package_accepts_method(billing.commerce_methods,text)'::regprocedure;
  prior constant text := $before$
 SELECT (channel).enabled AND (channel).code IN ('instapay','wallet','bank') AND denomination='EGP'
   AND denomination=ANY((channel).currencies)
   AND ((channel).code='stripe' OR
     (nullif(btrim((channel).destination),'') IS NOT NULL AND nullif(btrim((channel).instructions),'') IS NOT NULL));
$before$;
  revised constant text := $after$
 SELECT (channel).enabled AND denomination=ANY((channel).currencies)
   AND (((channel).code='stripe' AND denomination IN ('EGP','USD'))
     OR ((channel).code IN ('instapay','wallet','bank') AND denomination='EGP'
       AND nullif(btrim((channel).destination),'') IS NOT NULL
       AND nullif(btrim((channel).instructions),'') IS NOT NULL));
$after$;
  original text;
  acl aclitem[];
BEGIN
  PERFORM pg_catalog.set_config('lock_timeout','2s',true);
  PERFORM 1 FROM billing.commerce_methods WHERE code='stripe' AND enabled
    AND 'EGP'=ANY(currencies) AND 'USD'=ANY(currencies) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PACKAGE_CARD_GATE_CHANNEL'; END IF;
  SELECT pg_get_functiondef(oid),proacl INTO STRICT original,acl FROM pg_catalog.pg_proc
    WHERE oid=target AND proowner=current_user::regrole AND NOT prosecdef
      AND provolatile='i' AND prosrc=prior;
  IF strpos(original,prior)=0 THEN RAISE EXCEPTION 'PACKAGE_CARD_GATE_BASELINE'; END IF;
  EXECUTE replace(original,prior,revised);
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_proc WHERE oid=target AND prosrc=revised
    AND proowner=current_user::regrole AND NOT prosecdef AND proacl IS NOT DISTINCT FROM acl
    AND pg_get_functiondef(oid)=replace(original,prior,revised))
  THEN RAISE EXCEPTION 'PACKAGE_CARD_GATE_MISMATCH'; END IF;
END $package_card_gate$;
