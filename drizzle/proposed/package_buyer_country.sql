-- One atomic proposal. The service supplies the verified account and checks
-- the supported-country list. Registration metadata is never a price input.
DO $install_buyer_country$
BEGIN
  PERFORM pg_catalog.set_config('lock_timeout','2s',true);
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_namespace WHERE nspname='billing' AND nspowner=current_user::regrole)
    OR 2<>(SELECT count(*) FROM pg_catalog.pg_proc WHERE proowner=current_user::regrole AND oid IN (
      'billing.commercial_require_service()'::regprocedure,
      'billing.commercial_account_allowed(uuid)'::regprocedure))
    OR pg_catalog.to_regclass('billing.package_buyer_countries') IS NOT NULL
    OR pg_catalog.to_regprocedure('public.package_buyer_country(uuid,text)') IS NOT NULL
  THEN RAISE EXCEPTION 'PACKAGE_BUYER_COUNTRY_BASELINE'; END IF;

  CREATE TABLE billing.package_buyer_countries (
    buyer uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    country text COLLATE "C" NOT NULL CHECK (country ~ '^[A-Z]{2}$'),
    confirmed_at timestamptz NOT NULL DEFAULT clock_timestamp()
  );
  ALTER TABLE billing.package_buyer_countries ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON TABLE billing.package_buyer_countries FROM PUBLIC,anon,authenticated,service_role;

  CREATE FUNCTION public.package_buyer_country(principal uuid,selected_country text)
  RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $country$
  DECLARE
    saved text;
  BEGIN
    PERFORM billing.commercial_require_service();
    IF billing.commercial_account_allowed(principal) IS NOT TRUE
    THEN RAISE EXCEPTION 'PACKAGE_ACCOUNT_REQUIRED' USING ERRCODE='42501'; END IF;

    IF selected_country IS NOT NULL THEN
      IF selected_country COLLATE "C" !~ '^[A-Z]{2}$'
      THEN RAISE EXCEPTION 'INVALID_BUYER_COUNTRY' USING ERRCODE='22023'; END IF;
      INSERT INTO billing.package_buyer_countries(buyer,country)
        VALUES(principal,selected_country) ON CONFLICT (buyer) DO NOTHING;
    END IF;

    -- A separate statement gets a fresh READ COMMITTED snapshot after a
    -- conflicting insert commits. Never update the winner or its timestamp.
    SELECT c.country INTO saved FROM billing.package_buyer_countries c WHERE c.buyer=principal;
    IF selected_country IS NOT NULL AND saved IS NULL
    THEN RAISE EXCEPTION 'PACKAGE_BUYER_COUNTRY_UNAVAILABLE'; END IF;
    RETURN saved;
  END $country$;

  REVOKE ALL ON FUNCTION public.package_buyer_country(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
  GRANT EXECUTE ON FUNCTION public.package_buyer_country(uuid,text) TO service_role;

  IF NOT has_function_privilege('service_role','public.package_buyer_country(uuid,text)','EXECUTE')
    OR EXISTS (SELECT FROM unnest(ARRAY['anon','authenticated']) r
      WHERE has_function_privilege(r,'public.package_buyer_country(uuid,text)','EXECUTE'))
    OR EXISTS (SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r
      WHERE has_table_privilege(r,'billing.package_buyer_countries','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))
  THEN RAISE EXCEPTION 'PACKAGE_BUYER_COUNTRY_PRIVILEGES'; END IF;
END;
$install_buyer_country$;
