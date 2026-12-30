-- Disposable monthly candidate only. Apply after monthly_paid_start and monthly_payment_methods.
-- A late review changes neither the upload deadline nor the payment timestamp.
-- Operate on exactly the tested private command, never on the allocation writer.
DO $monthly_receipt_review$
DECLARE
  target regprocedure := 'billing.commerce_previous_simple_command(text,jsonb)'::regprocedure;
  baseline text := '8672a38ff13d8a590a41a3f552b3f088e3220ef8ff0cfaadb6e683485569cfe4';
  original text := $old$OR o.expires_at<=now() THEN RAISE EXCEPTION 'COMMERCE_ORDER_NOT_CONFIRMABLE';$old$;
  candidate text := $new$OR (o.expires_at<=now() AND NOT coalesce((
         o.package IN ('pro','pro_plus') AND o.billing_interval='month'
         AND o.method IN ('bank','wallet','instapay') AND o.final_minor>0 AND o.user_id IS NOT NULL
         AND o.review_status IN ('pending','more_info') AND o.duration_days IS NULL
         AND o.start_rule IN ('confirmation','after_expiry') AND o.requested_start IS NULL
         AND o.group_id IS NULL AND o.commercial_purchase_id IS NULL AND o.offer_id IS NULL
         AND p_data->>'group_id' IS NULL AND jsonb_array_length(p_data->'allocations')=1
         AND (p_data->>'amount_minor')::bigint=(r.value->>'amount_minor')::bigint
         AND (p_data->>'amount_minor')::bigint BETWEEN 1 AND o.final_minor
         AND NOT EXISTS (SELECT FROM billing.commerce_allocations applied WHERE applied.order_id=o.id)
         AND EXISTS (
           SELECT FROM billing.commerce_receipts proof
           JOIN storage.objects stored ON stored.bucket_id='commerce-receipts' AND stored.name=proof.storage_path
           WHERE proof.order_id=o.id AND proof.user_id=o.user_id AND proof.attached_by=o.user_id
             AND proof.storage_path=o.id::text||'/'||proof.id::text
             AND proof.created_at>=o.created_at AND proof.created_at<o.expires_at
         )
       ),false)) THEN RAISE EXCEPTION 'COMMERCE_ORDER_NOT_CONFIRMABLE';$new$;
  current_def text := pg_catalog.pg_get_functiondef(target);
  base_def text := current_def;
  next_def text := pg_catalog.replace(base_def,original,candidate);
  prior_owner oid;
  prior_acl aclitem[];
BEGIN
  SELECT proowner,proacl INTO STRICT prior_owner,prior_acl FROM pg_catalog.pg_proc
  WHERE oid=target AND prosecdef;
  IF pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
      pg_catalog.replace(base_def,chr(13)||chr(10),chr(10)),'UTF8')),'hex') <> baseline
     OR length(base_def)-length(replace(base_def,original,'')) <> length(original)
     OR current_def=next_def
     OR NOT EXISTS (SELECT FROM pg_catalog.pg_trigger WHERE tgrelid='billing.commerce_orders'::regclass
         AND tgname='guard_month_transfer' AND tgenabled='O')
     OR NOT EXISTS (SELECT FROM pg_catalog.pg_trigger WHERE tgrelid='billing.subscriptions'::regclass
         AND tgname='guard_month_card' AND tgenabled='O')
     OR pg_catalog.to_regprocedure('billing.monthly_book_due_freeze(uuid,text,uuid)') IS NULL
     OR NOT pg_catalog.has_table_privilege(prior_owner,'storage.objects','SELECT')
  THEN RAISE EXCEPTION 'Unexpected monthly review baseline or prerequisites'; END IF;

  EXECUTE next_def;
  IF NOT EXISTS (
    SELECT FROM pg_catalog.pg_proc p WHERE p.oid=target AND p.prosecdef
    AND p.proowner=prior_owner AND p.proacl IS NOT DISTINCT FROM prior_acl
    AND pg_catalog.pg_get_functiondef(p.oid)=next_def
  ) THEN RAISE EXCEPTION 'Unexpected monthly review definition or access change'; END IF;
END;
$monthly_receipt_review$;
