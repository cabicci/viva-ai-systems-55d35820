-- Allow configured EGP transfer methods for catalogue orders. No method is enabled here.
DO $package_transfers$
DECLARE
  target constant regprocedure := 'billing.package_accepts_method(billing.commerce_methods,text)'::regprocedure;
  prior constant text := $before$
 SELECT (channel).enabled AND (channel).code='instapay' AND denomination='EGP'
   AND denomination=ANY((channel).currencies)
   AND ((channel).code='stripe' OR
     (nullif(btrim((channel).destination),'') IS NOT NULL AND nullif(btrim((channel).instructions),'') IS NOT NULL));
$before$;
  revised constant text := $after$
 SELECT (channel).enabled AND (channel).code IN ('instapay','wallet','bank') AND denomination='EGP'
   AND denomination=ANY((channel).currencies)
   AND ((channel).code='stripe' OR
     (nullif(btrim((channel).destination),'') IS NOT NULL AND nullif(btrim((channel).instructions),'') IS NOT NULL));
$after$;
  original text;
  acl aclitem[];
BEGIN
  PERFORM pg_catalog.set_config('lock_timeout','2s',true);
  -- Reject a change that would expose a saved method on installation.
  PERFORM 1 FROM billing.commerce_methods WHERE code IN ('bank','wallet') ORDER BY code FOR UPDATE;
  IF (SELECT count(*) FROM billing.commerce_methods WHERE code IN ('bank','wallet') AND NOT enabled)<>2
  THEN RAISE EXCEPTION 'PACKAGE_PAUSE_SECONDARY_TRANSFERS'; END IF;
  SELECT pg_get_functiondef(oid),proacl INTO STRICT original,acl FROM pg_catalog.pg_proc
    WHERE oid=target AND proowner=current_user::regrole AND NOT prosecdef
      AND provolatile='i' AND prosrc=prior;
  IF strpos(original,prior)=0 THEN RAISE EXCEPTION 'PACKAGE_TRANSFER_BASELINE'; END IF;
  EXECUTE replace(original,prior,revised);
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_proc WHERE oid=target AND prosrc=revised
    AND proowner=current_user::regrole AND NOT prosecdef AND proacl IS NOT DISTINCT FROM acl
    AND pg_get_functiondef(oid)=replace(original,prior,revised))
  THEN RAISE EXCEPTION 'PACKAGE_TRANSFER_MISMATCH'; END IF;
END $package_transfers$;
