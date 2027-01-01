-- Withdraw the caller first. Preserve all confirmations if any account used it.
DO $remove_buyer_country$
BEGIN
  PERFORM pg_catalog.set_config('lock_timeout','2s',true);
  LOCK TABLE billing.package_buyer_countries IN ACCESS EXCLUSIVE MODE;
  IF EXISTS (SELECT FROM billing.package_buyer_countries)
  THEN RAISE EXCEPTION 'PACKAGE_BUYER_COUNTRIES_NOT_EMPTY'; END IF;

  DROP FUNCTION public.package_buyer_country(uuid,text);
  DROP TABLE billing.package_buyer_countries;
END;
$remove_buyer_country$;
