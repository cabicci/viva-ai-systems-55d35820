-- Extend the private transfer refund view for verified administrators only.
DO $package_refund_view$
DECLARE
  target constant regprocedure := 'billing.package_order_summary(uuid)'::regprocedure;
  prior constant text := $before$
 SELECT coalesce((
   SELECT jsonb_build_object('package_summary',jsonb_build_object(
     'items',lines.items,'paid_minor',paid.amount,'refunded_minor',refunds.amount,
     'net_minor',paid.amount-refunds.amount))
   FROM billing.commerce_orders co
   CROSS JOIN LATERAL (
     SELECT coalesce(jsonb_agg(jsonb_build_object(
       'name',t.document->>'name','term',t.term,
       'names',coalesce((
         SELECT jsonb_object_agg(l.lang,n.label#>>'{}') FROM
           (VALUES ('ar-EG'),('ar-MSA'),('ar-Gulf'),('en')) AS l(lang)
         CROSS JOIN LATERAL (SELECT CASE WHEN t.document->>'sourceLocale'=l.lang THEN t.document->'name'
           ELSE t.document->'translations'->l.lang->'name' END AS label) n
         WHERE jsonb_typeof(n.label)='string' AND n.label#>>'{}' ~ '[^[:space:]]'
       ),'{}'::jsonb),
       'cancelled',z.source_line IS NOT NULL) ORDER BY t.source_line),'[]'::jsonb) AS items
     FROM billing.package_chosen_terms t
     LEFT JOIN billing.package_returned_lines z ON z.source_line=t.source_line AND z.order_id=co.id
     WHERE t.selection_id=co.package_selection_id
   ) lines
   CROSS JOIN LATERAL (
     SELECT coalesce(sum(a.amount_minor),0) AS amount FROM billing.commerce_allocations a WHERE a.order_id=co.id
   ) paid
   CROSS JOIN LATERAL (
     SELECT coalesce(sum(r.amount_minor),0) AS amount FROM billing.commerce_refunds r WHERE r.order_id=co.id
   ) refunds
   WHERE co.id=target_order AND co.package_selection_id IS NOT NULL
     AND auth.uid() IS NOT NULL AND (co.user_id=auth.uid() OR billing.commerce_is_admin())
 ),'{}'::jsonb);
$before$;
  revised constant text := $after$
 SELECT coalesce((
   SELECT jsonb_build_object('package_summary',jsonb_build_object(
     'items',lines.items,'paid_minor',paid.amount,'refunded_minor',refunds.amount,
     'net_minor',paid.amount-refunds.amount))
   || CASE WHEN billing.commerce_is_admin() AND auth.jwt()->>'aal'='aal2'
      AND auth.jwt()->>'role'='authenticated' AND coalesce(auth.jwt()->>'is_anonymous','false')='false'
      AND co.review_status='confirmed' AND co.method IN ('instapay','bank','wallet')
      AND jsonb_array_length(lines.items)>1
    THEN jsonb_build_object('package_refund',jsonb_build_object(
      'mode',CASE
        WHEN EXISTS(SELECT FROM billing.commerce_refunds r WHERE r.order_id=co.id
                    AND r.parameters ? 'package_return_line') THEN 'line'
        WHEN refunds.amount>0 THEN 'general' ELSE 'choose' END,
      'lines',coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'id',t.source_line,'name',t.document->>'name','term',t.term,
          'price_minor',(item->>'final')::bigint,
          'returned_minor',coalesce((SELECT sum(r.amount_minor) FROM billing.commerce_refunds r
            WHERE r.order_id=co.id AND (r.parameters->>'package_return_line')::uuid=t.source_line),0)
        ) ORDER BY t.source_line)
        FROM billing.package_chosen_terms t
        JOIN billing.package_activations a USING(selection_id,source_line)
        JOIN billing.package_confirmed_prices cp USING(selection_id)
        CROSS JOIN LATERAL jsonb_array_elements(cp.terms) item
        WHERE t.selection_id=co.package_selection_id AND (item->>'packageId')::uuid=t.package_id
          AND (item->>'beneficiaryId')::uuid=t.beneficiary AND (item->>'final')::bigint>0
          AND NOT EXISTS(SELECT FROM billing.package_returned_lines z WHERE z.source_line=t.source_line)
      ),'[]'::jsonb)))
    ELSE '{}'::jsonb END
   FROM billing.commerce_orders co
   CROSS JOIN LATERAL (
     SELECT coalesce(jsonb_agg(jsonb_build_object(
       'name',t.document->>'name','term',t.term,
       'names',coalesce((
         SELECT jsonb_object_agg(l.lang,n.label#>>'{}') FROM
           (VALUES ('ar-EG'),('ar-MSA'),('ar-Gulf'),('en')) AS l(lang)
         CROSS JOIN LATERAL (SELECT CASE WHEN t.document->>'sourceLocale'=l.lang THEN t.document->'name'
           ELSE t.document->'translations'->l.lang->'name' END AS label) n
         WHERE jsonb_typeof(n.label)='string' AND n.label#>>'{}' ~ '[^[:space:]]'
       ),'{}'::jsonb),
       'cancelled',z.source_line IS NOT NULL) ORDER BY t.source_line),'[]'::jsonb) AS items
     FROM billing.package_chosen_terms t
     LEFT JOIN billing.package_returned_lines z ON z.source_line=t.source_line AND z.order_id=co.id
     WHERE t.selection_id=co.package_selection_id
   ) lines
   CROSS JOIN LATERAL (
     SELECT coalesce(sum(a.amount_minor),0) AS amount FROM billing.commerce_allocations a WHERE a.order_id=co.id
   ) paid
   CROSS JOIN LATERAL (
     SELECT coalesce(sum(r.amount_minor),0) AS amount FROM billing.commerce_refunds r WHERE r.order_id=co.id
   ) refunds
   WHERE co.id=target_order AND co.package_selection_id IS NOT NULL
     AND auth.uid() IS NOT NULL AND (co.user_id=auth.uid() OR billing.commerce_is_admin())
 ),'{}'::jsonb);
$after$;
  original text;
  acl aclitem[];
BEGIN
  PERFORM pg_catalog.set_config('lock_timeout','2s',true);
  SELECT pg_get_functiondef(oid),proacl INTO STRICT original,acl FROM pg_catalog.pg_proc
    WHERE oid=target AND proowner=current_user::regrole AND NOT prosecdef
      AND provolatile='s' AND prosrc=prior;
  IF strpos(original,prior)=0 THEN RAISE EXCEPTION 'PACKAGE_REFUND_VIEW_BASELINE'; END IF;
  EXECUTE replace(original,prior,revised);
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_proc WHERE oid=target AND prosrc=revised
    AND proowner=current_user::regrole AND NOT prosecdef AND proacl IS NOT DISTINCT FROM acl
    AND pg_get_functiondef(oid)=replace(original,prior,revised))
  THEN RAISE EXCEPTION 'PACKAGE_REFUND_VIEW_MISMATCH'; END IF;
END $package_refund_view$;
