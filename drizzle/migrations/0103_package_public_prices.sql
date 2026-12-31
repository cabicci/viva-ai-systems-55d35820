DO $install_package_public_prices_0103$
BEGIN
-- Proposed read after package_selection.sql. Install and revoke together.
-- No role is enabled here. The catalogue is not an order or a quote.
DO $owner$
BEGIN
 IF NOT EXISTS (
   SELECT FROM pg_catalog.pg_namespace WHERE nspname='billing'
     AND pg_catalog.pg_get_userbyid(nspowner)=current_user
 ) OR 3<>(
   SELECT count(*) FROM pg_catalog.pg_proc
    WHERE oid IN (
      pg_catalog.to_regprocedure('billing.package_catalog(text)'),
      pg_catalog.to_regprocedure('billing.package_audience(jsonb)'),
      pg_catalog.to_regprocedure('billing.free_access_targets()')
    ) AND pg_catalog.pg_get_userbyid(proowner)=current_user
 ) THEN RAISE EXCEPTION 'PACKAGE_OWNER_REQUIRED'; END IF;
END $owner$;

CREATE FUNCTION public.package_public_prices() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $prices$
 WITH locales(lang) AS (VALUES ('ar-EG'),('ar-MSA'),('ar-Gulf'),('en')),
 published AS MATERIALIZED (
   SELECT t->>'id' AS code,
     CASE WHEN jsonb_typeof(t->'title')='string' AND t->>'title' ~ '[^[:space:]]'
          THEN t->>'title' END AS title,
     (SELECT jsonb_object_agg(lang,t->'titles'->>lang) FROM locales
       WHERE jsonb_typeof(t->'titles'->lang)='string' AND t->'titles'->>lang ~ '[^[:space:]]') AS titles
   FROM jsonb_array_elements(billing.free_access_targets()) t WHERE t->'published'='true'::jsonb
 ), markets AS MATERIALIZED (
   SELECT item->>'packageId' AS id,item->>'revision' AS rev,item->'draft' AS doc
     FROM (VALUES ('EG'),('INTL')) m(region)
     CROSS JOIN LATERAL jsonb_array_elements(billing.package_catalog(m.region)) item
 ), combined AS (
   SELECT id,rev,doc-'prices' AS d,
     jsonb_agg(jsonb_build_object(
       'market',p->>'market','currency',p->>'currency',
       'term',p->>'term','amountMinor',(p->>'amountMinor')::numeric
     ) ORDER BY p->>'market',p->>'term') AS prices
   FROM markets CROSS JOIN LATERAL jsonb_array_elements(doc->'prices') p
   GROUP BY id,rev,doc-'prices'
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object(
   'name',d->>'name','description',d->>'description',
   'lines',ARRAY(SELECT jsonb_array_elements_text(d->'lines')),
   'courses',coalesce((
     SELECT jsonb_agg(jsonb_build_object('title',pub.title,'titles',coalesce(pub.titles,'{}'::jsonb)) ORDER BY c.pos)
       FROM jsonb_array_elements_text(d->'courses') WITH ORDINALITY c(code,pos)
       LEFT JOIN published pub ON pub.code=c.code
   ),'[]'::jsonb),
   'prices',prices,
   'rights',jsonb_build_object(
      'videos',(d#>>'{rights,videos}')::boolean,'reviews',(d#>>'{rights,reviews}')::boolean,
      'monthlyQuestions',(d#>>'{rights,monthlyQuestions}')::integer
   )
 ) || CASE WHEN d ? 'sourceLocale' THEN jsonb_build_object(
   'sourceLocale',d->>'sourceLocale','translations',(
     SELECT jsonb_object_agg(lang,jsonb_build_object(
        'name',d->'translations'->lang->>'name','description',d->'translations'->lang->>'description'
     )) FROM locales WHERE lang<>d->>'sourceLocale'
   )
 ) ELSE '{}'::jsonb END ORDER BY id),'[]'::jsonb)
 FROM combined WHERE billing.package_audience(d)<>'mixed';
$prices$;
REVOKE ALL ON FUNCTION public.package_public_prices() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.package_public_prices() TO anon;
END;
$install_package_public_prices_0103$;
