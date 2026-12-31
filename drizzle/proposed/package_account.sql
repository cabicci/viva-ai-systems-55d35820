-- Isolated proposal after package_memberships.sql. Return display fields only.
-- The caller must own the private readers. Both new functions share this owner.
DO $owner$
BEGIN
 IF NOT EXISTS (
   SELECT FROM pg_catalog.pg_namespace WHERE nspname='billing'
     AND pg_catalog.pg_get_userbyid(nspowner)=current_user
 ) OR 5<>(
   SELECT count(*) FROM pg_catalog.pg_proc
   WHERE oid IN (
     pg_catalog.to_regprocedure('billing.commerce_assert_identity(uuid)'),
     pg_catalog.to_regprocedure('billing.commercial_account_allowed(uuid)'),
     pg_catalog.to_regprocedure('curriculum_private.child_allowed(uuid,uuid)'),
     pg_catalog.to_regprocedure('billing.package_memberships(uuid,uuid)'),
     pg_catalog.to_regprocedure('billing.free_access_targets()')
   ) AND pg_catalog.pg_get_userbyid(proowner)=current_user
 ) THEN RAISE EXCEPTION 'PACKAGE_OWNER_REQUIRED'; END IF;
END $owner$;

-- Build the roster and its balances in one statement. A family term appears
-- only in the parent's group. The membership reader rechecks each child.
CREATE FUNCTION billing.package_account_snapshot(who uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' SET timezone='UTC' AS $snapshot$
 WITH account AS MATERIALIZED (
   SELECT $1 AS buyer WHERE $1=auth.uid() AND billing.commercial_account_allowed($1) IS TRUE
 ), people AS MATERIALIZED (
   SELECT buyer,buyer AS recipient,NULL::text AS name FROM account
   UNION ALL
   SELECT a.buyer,k.id,k.display_name FROM account a JOIN public.kids_profiles k ON k.parent_id=a.buyer
    WHERE curriculum_private.child_allowed(a.buyer,k.id) IS TRUE
 ), locales(lang) AS (
   VALUES ('ar-EG'),('ar-MSA'),('ar-Gulf'),('en')
 ), published AS MATERIALIZED (
   SELECT t->>'id' AS code,
     CASE WHEN jsonb_typeof(t->'title')='string' AND t->>'title' ~ '[^[:space:]]'
          THEN t->>'title' END AS title,
     (SELECT jsonb_object_agg(lang,t->'titles'->>lang) FROM locales
       WHERE jsonb_typeof(t->'titles'->lang)='string' AND t->'titles'->>lang ~ '[^[:space:]]') AS titles
   FROM jsonb_array_elements(billing.free_access_targets()) t
   WHERE t->'published'='true'::jsonb
 ), active AS MATERIALIZED (
   SELECT p.recipient,p.name,r.pos,r.item,r.item->'document' AS doc,
     billing.package_is_family(r.item->'document') AS family,
     ARRAY(SELECT jsonb_array_elements_text((r.item#>'{document,lines}')||
                                            (r.item#>'{document,courses}'))) AS scopes
   FROM people p
   CROSS JOIN LATERAL billing.package_memberships(p.buyer,p.recipient) WITH ORDINALITY r(item,pos)
   WHERE r.item->'activated'='true'::jsonb AND r.item->>'buyer'=p.buyer::text
     AND r.item->>'beneficiaryId'=p.recipient::text
 ), items AS (
   SELECT a.recipient,a.name,a.pos,jsonb_build_object(
     'ref',a.item->>'ref','term',a.item->>'term','currency',a.item->>'currency',
     'name',a.doc->>'name',
     'names',coalesce((
       SELECT jsonb_object_agg(l.lang,n.label#>>'{}') FROM locales l
       CROSS JOIN LATERAL (SELECT CASE WHEN a.doc->>'sourceLocale'=l.lang THEN a.doc->'name'
         ELSE a.doc->'translations'->l.lang->'name' END AS label) n
       WHERE jsonb_typeof(n.label)='string' AND n.label#>>'{}' ~ '[^[:space:]]'
     ),'{}'::jsonb),
     'path',a.item->>'path',
     'components',coalesce((
       SELECT jsonb_agg(jsonb_build_object(
          'line',CASE WHEN c.idx<=jsonb_array_length(a.doc->'lines') THEN c.code END,
          'title',p.title,'titles',coalesce(p.titles,'{}'::jsonb)
       ) ORDER BY c.idx)
       FROM unnest(a.scopes) WITH ORDINALITY c(code,idx)
       LEFT JOIN published p ON c.idx>jsonb_array_length(a.doc->'lines') AND p.code=c.code
     ),'[]'::jsonb),
     'videos',(a.doc#>>'{rights,videos}')::boolean,'reviews',(a.doc#>>'{rights,reviews}')::boolean,
     'monthlyQuestions',(a.doc#>>'{rights,monthlyQuestions}')::integer,
     'balance',CASE WHEN NOT a.family THEN usage.personal END,
     'children',CASE WHEN a.family THEN coalesce(usage.children,'[]'::jsonb) END,
     'dates',coalesce((
       SELECT jsonb_agg(jsonb_build_object(
         'component',CASE WHEN (d->>'questions')::integer=0 THEN array_position(a.scopes,d->>'scope_key')-1 END,
         'cycle',(d->>'cycle')::integer,'starts_at',d->>'starts_at','ends_at',d->>'ends_at',
         'after_credit',(d->>'after_credit')::boolean,'free_delay',(d->>'free_delay')::boolean,
         'paused',(d->>'paused')::boolean,'permanent',(d->>'permanent')::boolean,
         'questions',(d->>'questions')::integer
       ) ORDER BY array_position(a.scopes,d->>'scope_key') NULLS LAST,(d->>'cycle')::integer)
       FROM jsonb_array_elements(a.item->'dates') d
     ),'[]'::jsonb),
     'renewal',CASE WHEN jsonb_typeof(a.item->'renewal')='object' THEN jsonb_build_object(
       'state',a.item#>>'{renewal,state}',
       'offer',CASE WHEN jsonb_typeof(a.item#>'{renewal,offer}')='object' THEN jsonb_build_object(
          'dueAt',a.item#>>'{renewal,offer,dueAt}',
          'amountMinor',(a.item#>>'{renewal,offer,amountMinor}')::bigint,
          'currency',a.item#>>'{renewal,offer,currency}'
       ) END
     ) END
   ) AS item
   FROM active a
   CROSS JOIN LATERAL (
     SELECT (jsonb_agg(b.value) FILTER (WHERE q.idx=0))->0 AS personal,
       jsonb_agg(jsonb_build_object('name',q.name,'balance',b.value) ORDER BY q.idx)
         FILTER (WHERE q.idx>0) AS children
     FROM (
       SELECT 0 AS idx,NULL::text AS name,a.item->'balance' AS raw WHERE NOT a.family
       UNION ALL
       SELECT c.idx,c.child->>'name',c.child->'balance'
       FROM jsonb_array_elements(a.item->'children') WITH ORDINALITY c(child,idx) WHERE a.family
     ) q
     CROSS JOIN LATERAL (
       SELECT CASE WHEN jsonb_typeof(q.raw)='object' THEN jsonb_build_object(
         'limit',(q.raw->>'limit')::integer,'used',(q.raw->>'used')::integer,
         'reserved',(q.raw->>'reserved')::integer,'remaining',(q.raw->>'remaining')::integer,
         'status',q.raw->>'status'
       ) END AS value
     ) b
   ) usage
 ), grouped AS (
   SELECT recipient,name,jsonb_agg(item ORDER BY pos) AS items FROM items GROUP BY recipient,name
 )
 SELECT jsonb_build_object('at',statement_timestamp(),'groups',coalesce(
   jsonb_agg(jsonb_build_object('name',g.name,'items',g.items) ORDER BY g.recipient<>$1,g.recipient),
   '[]'::jsonb))
 FROM grouped g;
$snapshot$;
REVOKE ALL ON FUNCTION billing.package_account_snapshot(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- This endpoint has no buyer, profile, test-mode or command input.
CREATE FUNCTION public.package_account_read() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $read$
DECLARE
 actor uuid:=auth.uid();
 claims jsonb:=auth.jwt();
BEGIN
 IF actor IS NULL OR claims->>'role' IS DISTINCT FROM 'authenticated'
    OR coalesce(claims->>'is_anonymous','false')<>'false'
 THEN RAISE EXCEPTION 'PACKAGE_ACCOUNT_REQUIRED' USING ERRCODE='42501'; END IF;
 PERFORM billing.commerce_assert_identity(actor);
 IF billing.commercial_account_allowed(actor) IS NOT TRUE
 THEN RAISE EXCEPTION 'PACKAGE_ACCOUNT_REQUIRED' USING ERRCODE='42501'; END IF;
 RETURN billing.package_account_snapshot(actor);
END $read$;
REVOKE ALL ON FUNCTION public.package_account_read() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.package_account_read() TO authenticated;
