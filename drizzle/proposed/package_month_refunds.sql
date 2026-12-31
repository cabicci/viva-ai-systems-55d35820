-- Disposable PostgreSQL trial after package_month_order.sql, in one transaction.
-- The existing refund command owns authentication, verification, the allocation
-- cap, the order lock and the audit trail. No public entry point or money movement.
LOCK TABLE billing.commerce_orders, billing.commerce_refunds IN SHARE ROW EXCLUSIVE MODE;
DO $baseline$
BEGIN
 IF EXISTS(SELECT FROM billing.commerce_refunds r JOIN billing.commerce_orders o ON o.id=r.order_id
   WHERE o.package_selection_id IS NOT NULL) THEN RAISE EXCEPTION 'PACKAGE_REFUNDS_PRESENT'; END IF;
END $baseline$;

CREATE TABLE billing.package_returned_lines (
 source_line uuid PRIMARY KEY REFERENCES billing.package_activations(source_line),
 order_id uuid NOT NULL REFERENCES billing.commerce_orders(id),
 refund_id uuid NOT NULL REFERENCES billing.commerce_refunds(id),
 before_service boolean NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE billing.package_returned_lines ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON billing.package_returned_lines FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER immutable_package_returned_lines BEFORE UPDATE OR DELETE OR TRUNCATE ON billing.package_returned_lines
 FOR EACH STATEMENT EXECUTE FUNCTION billing.package_editor_immutable();

-- Hold the actual next start, including time earned under intervening campaigns.
-- Each row comes from the calendar immediately before the affected source closed.
CREATE TABLE billing.package_return_starts (
 source_line uuid NOT NULL,
 scope_key text NOT NULL,
 cycle integer NOT NULL,
 refund_id uuid NOT NULL REFERENCES billing.commerce_refunds(id),
 earliest_start timestamptz NOT NULL,
 PRIMARY KEY(source_line,scope_key,cycle,refund_id),
 FOREIGN KEY(source_line,scope_key,cycle) REFERENCES billing.package_term_promises(source_line,scope_key,cycle)
);
ALTER TABLE billing.package_return_starts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON billing.package_return_starts FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER immutable_package_return_starts BEFORE UPDATE OR DELETE OR TRUNCATE ON billing.package_return_starts
 FOR EACH STATEMENT EXECUTE FUNCTION billing.package_editor_immutable();

CREATE FUNCTION billing.package_apply_refund() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $apply$
DECLARE
 o billing.commerce_orders%ROWTYPE;
 refunded bigint;
 recipient uuid;
 requested uuid;
 line_price bigint;
 line_returned bigint;
BEGIN
 SELECT * INTO o FROM billing.commerce_orders
 WHERE id=NEW.order_id AND package_selection_id IS NOT NULL FOR UPDATE;
 IF NOT FOUND THEN
   IF NEW.parameters ? 'package_return_line' THEN RAISE EXCEPTION 'PACKAGE_RETURN_LINE'; END IF;
   RETURN NULL;
 END IF;

 -- A fresh request key cannot replay the same bank reference for this order, even across allocations.
 IF nullif(btrim(NEW.reference),'') IS NULL OR EXISTS(
    SELECT FROM billing.commerce_refunds r
    WHERE r.order_id=o.id AND r.id<>NEW.id
      AND lower(btrim(r.reference))=lower(btrim(NEW.reference)))
 THEN RAISE EXCEPTION 'PACKAGE_REFUND_REFERENCE'; END IF;
 SELECT sum(r.amount_minor) INTO STRICT refunded FROM billing.commerce_refunds r WHERE r.order_id=o.id;
 IF refunded>o.final_minor THEN RAISE EXCEPTION 'PACKAGE_REFUND_EXCESS'; END IF;
 -- An explicit cancellation belongs to one activated line in the order.
 -- Keep its allocation from the accepted price, including both discounts.
 IF NEW.parameters ? 'package_return_line' THEN
   requested:= (NEW.parameters->>'package_return_line')::uuid;
   SELECT (item->>'final')::bigint INTO line_price
   FROM billing.package_confirmed_prices cp
   JOIN billing.package_chosen_terms t ON t.selection_id=cp.selection_id
   JOIN billing.package_activations a ON a.source_line=t.source_line AND a.selection_id=t.selection_id
   CROSS JOIN LATERAL jsonb_array_elements(cp.terms) item
   WHERE cp.selection_id=o.package_selection_id AND t.source_line=requested
     AND (item->>'packageId')::uuid=t.package_id AND (item->>'beneficiaryId')::uuid=t.beneficiary
     AND NOT EXISTS (SELECT FROM billing.package_returned_lines z WHERE z.source_line=t.source_line);
   IF NOT FOUND OR line_price IS NULL OR line_price<=0 OR NEW.revoke_access IS NOT TRUE
   THEN RAISE EXCEPTION 'PACKAGE_RETURN_LINE'; END IF;
   IF EXISTS(SELECT FROM billing.commerce_refunds r WHERE r.order_id=o.id
     AND (r.parameters->>'package_return_line') IS NULL)
   THEN RAISE EXCEPTION 'PACKAGE_RETURN_CONFLICT'; END IF;
   SELECT sum(r.amount_minor) INTO line_returned FROM billing.commerce_refunds r
   WHERE r.order_id=o.id AND (r.parameters->>'package_return_line')::uuid=requested;
   IF line_returned>line_price THEN RAISE EXCEPTION 'PACKAGE_RETURN_AMOUNT'; END IF;
 ELSIF EXISTS(SELECT FROM billing.commerce_refunds r WHERE r.order_id=o.id
    AND r.parameters ? 'package_return_line')
 THEN RAISE EXCEPTION 'PACKAGE_RETURN_CONFLICT';
 END IF;
 -- General full return closes every remaining line. A split line return
 -- keeps it open until all of that line's discounted amount is returned.
 IF refunded<o.final_minor AND (requested IS NULL OR line_returned<line_price) THEN RETURN NULL; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(215,hashtext(o.user_id::text));
 FOR recipient IN SELECT DISTINCT t.beneficiary FROM billing.package_chosen_terms t
     WHERE t.selection_id=o.package_selection_id ORDER BY t.beneficiary
 LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(215,hashtext(recipient::text));
 END LOOP;
 INSERT INTO billing.package_return_starts(source_line,scope_key,cycle,refund_id,earliest_start)
 SELECT p.source_line,p.scope_key,p.cycle,NEW.id,p.starts_at
 FROM (SELECT DISTINCT t.beneficiary FROM billing.package_chosen_terms t
       WHERE t.selection_id=o.package_selection_id) person
 CROSS JOIN LATERAL billing.package_periods(o.user_id,person.beneficiary) p
 JOIN billing.package_activations next_a ON next_a.source_line=p.source_line
 WHERE p.starts_at IS NOT NULL AND NOT p.permanent
   AND next_a.selection_id<>o.package_selection_id
   AND EXISTS(SELECT FROM billing.package_right_parts prior
     WHERE prior.selection_id=o.package_selection_id
       AND (refunded=o.final_minor OR prior.source_line=requested)
       AND NOT EXISTS(SELECT FROM billing.package_returned_lines z WHERE z.source_line=prior.source_line)
       AND prior.beneficiary=person.beneficiary
       AND prior.scope_key=p.scope_key AND (prior.activated_at,prior.source_line)<(next_a.activated_at,next_a.source_line));
 INSERT INTO billing.package_returned_lines(source_line,order_id,refund_id,before_service)
   SELECT a.source_line,o.id,NEW.id,
      coalesce((SELECT bool_and(p.starts_at IS NOT NULL AND NOT p.permanent AND p.starts_at>clock_timestamp())
        FROM billing.package_periods(o.user_id,t.beneficiary) p WHERE p.source_line=t.source_line),false)
   FROM billing.package_activations a
   JOIN billing.package_chosen_terms t ON t.selection_id=a.selection_id AND t.source_line=a.source_line
   WHERE a.selection_id=o.package_selection_id
     AND (refunded=o.final_minor OR a.source_line=requested)
     AND NOT EXISTS(SELECT FROM billing.package_returned_lines z WHERE z.source_line=a.source_line);
 -- A refunded renewal can release the coupon only before *every* covered
 -- service has started. Capture this while the original calendar still exists.
 IF refunded=o.final_minor
   AND NOT EXISTS(SELECT FROM billing.commerce_refunds r WHERE r.order_id=o.id AND r.reason='stripe_lost')
   AND EXISTS(SELECT FROM billing.package_confirmed_prices cp
       JOIN billing.package_deals d ON d.id=cp.coupon_id AND d.revision=cp.coupon_revision
       WHERE cp.selection_id=o.package_selection_id AND cp.total_minor>0 AND d.kind='coupon' AND d.bps<10000)
   AND EXISTS(SELECT FROM billing.package_chosen_terms t WHERE t.selection_id=o.package_selection_id)
   AND NOT EXISTS (
     SELECT FROM billing.package_chosen_terms t
     LEFT JOIN billing.package_returned_lines z ON z.source_line=t.source_line AND z.order_id=o.id
     WHERE t.selection_id=o.package_selection_id AND z.before_service IS NOT TRUE
   )
 THEN
   INSERT INTO billing.package_coupon_releases(selection_id,order_id,refund_id)
   VALUES(o.package_selection_id,o.id,NEW.id);
 END IF;
 RETURN NULL;
END $apply$;
REVOKE ALL ON FUNCTION billing.package_apply_refund() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER package_apply_refund AFTER INSERT ON billing.commerce_refunds
 FOR EACH ROW EXECUTE FUNCTION billing.package_apply_refund();

-- Keep a settled order confirmed during a partial return. Only the amount ledger
-- determines the refunded balance. A return before activation still closes it.
CREATE FUNCTION billing.package_refund_state() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $state$
DECLARE refunded bigint;
BEGIN
 SELECT coalesce(sum(amount_minor),0) INTO refunded FROM billing.commerce_refunds WHERE order_id=OLD.id;
 IF refunded=0 THEN RAISE EXCEPTION 'PACKAGE_REFUND_REQUIRED'; END IF;
 IF refunded<OLD.final_minor THEN NEW.review_status:=OLD.review_status; END IF;
 RETURN NEW;
END $state$;
REVOKE ALL ON FUNCTION billing.package_refund_state() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER package_refund_state BEFORE UPDATE OF review_status ON billing.commerce_orders
 FOR EACH ROW WHEN (OLD.package_selection_id IS NOT NULL AND OLD.review_status='confirmed'
 AND NEW.review_status='refunded') EXECUTE FUNCTION billing.package_refund_state();

-- Change only these internal readers. Check the exact before and after bodies
-- (including each intermediate step), the execution mode, owner and grants.
DO $readers$
DECLARE
 edit record;
 target regprocedure;
 body text;
 original text;
 owner_id oid;
 rights aclitem[];
BEGIN
 FOR edit IN SELECT * FROM (VALUES
   (1,'billing.package_calendar(uuid,uuid,text,jsonb)',
    $was$WHERE x.beneficiary=recipient AND x.buyer=who$was$,
    $now$WHERE x.beneficiary=recipient AND x.buyer=who
       AND NOT EXISTS(SELECT FROM billing.package_returned_lines z WHERE z.source_line=x.source_line)$now$,
    '8c29fd9ac758109e8686dca64093644c8eb389ad6cc54fd07ddda1ba510c41de',
    'bc8b8e2ffa336370563395aaead6bea664da9d366983626a16cede85eae59f3b'),
   (2,'billing.package_calendar(uuid,uuid,text,jsonb)',
    $was$last_end,anchor,count_months,p.duration,p.activated_at,cover,p.promise$was$,
    $now$last_end,anchor,count_months,p.duration,
        -- The floor belongs to an already-paid period. A new choice has no floor.
        greatest(p.activated_at,(SELECT max(f.earliest_start) FROM billing.package_return_starts f
         WHERE (f.source_line,f.scope_key,f.cycle)=(p.source_line,p.scope_key,p.cycle))),cover,p.promise$now$,
    'bc8b8e2ffa336370563395aaead6bea664da9d366983626a16cede85eae59f3b',
    '40d487c4c88012ad7dd6a0485ef94c70340701cb266458dbf2ad1551eb0a2bc9'),
   (3,'billing.package_memberships(uuid,uuid)',
    $was$WHERE s.buyer=who AND t.beneficiary=recipient$was$,
    $now$WHERE s.buyer=who AND t.beneficiary=recipient
     AND NOT EXISTS(SELECT FROM billing.package_returned_lines z WHERE z.source_line=t.source_line)$now$,
    '2c023228ce674d5e069dd9e987b1e755b5c8e0a8dde379e3cfef272dcf491cf9',
    '8d5b1f311f92cd7a3356f4880c3cdcb1e90d0775856158098694d5fc042dd061'),
   (4,'billing.package_membership_change(uuid,text,text,text,uuid)',
    $was$PERFORM pg_advisory_xact_lock(215,hashtext(recipient::text));$was$,
    $now$PERFORM pg_advisory_xact_lock(215,hashtext(recipient::text));
 IF EXISTS(SELECT FROM billing.package_returned_lines z WHERE z.source_line=target)
 THEN RAISE EXCEPTION 'RENEWAL_UNAVAILABLE'; END IF;$now$,
    '976bd4ce22f96af631c52ccfa9b37703f090b862d9e97abb0ac5501093f01b3e',
    '9bf9dd7d5ec8b6fa1ada189c96ded4f2161de6ce4213882f2cf885c9043826f3'),
   (5,'billing.package_renewal_choice(uuid,uuid,integer,uuid,text,jsonb)',
    $was$PERFORM pg_advisory_xact_lock(215,hashtext(recipient::text));$was$,
    $now$PERFORM pg_advisory_xact_lock(215,hashtext(recipient::text));
 IF EXISTS(SELECT FROM billing.package_returned_lines z WHERE z.source_line=target)
 THEN RAISE EXCEPTION 'RENEWAL_UNAVAILABLE'; END IF;$now$,
    '9d4c938016994b77b3b142326f1b47c0e74c370b410082e5f114bc6045ba9a80',
    'af686a33209068329bf4c1e3561f2b71799e653a72b45220411ca02d367ea33d')
 ) AS edits(step_no,sig,was,becomes,old_hash,new_hash) ORDER BY step_no
 LOOP
   target:=edit.sig::regprocedure;
   SELECT prosrc,pg_get_functiondef(oid),proowner,proacl INTO STRICT body,original,owner_id,rights
   FROM pg_catalog.pg_proc WHERE oid=target AND NOT prosecdef AND proowner=current_user::regrole;
   IF encode(sha256(convert_to(replace(body,chr(13)||chr(10),chr(10)),'UTF8')),'hex')<>edit.old_hash
      OR length(original)-length(replace(original,edit.was,''))<>length(edit.was)
   THEN RAISE EXCEPTION 'PACKAGE_READER_BASELINE'; END IF;
   EXECUTE replace(original,edit.was,edit.becomes);
   IF NOT EXISTS(SELECT FROM pg_catalog.pg_proc WHERE oid=target AND NOT prosecdef
      AND proowner=owner_id AND proacl IS NOT DISTINCT FROM rights
      AND encode(sha256(convert_to(replace(prosrc,chr(13)||chr(10),chr(10)),'UTF8')),'hex')=edit.new_hash)
   THEN RAISE EXCEPTION 'PACKAGE_READER_MISMATCH'; END IF;
 END LOOP;
END $readers$;

-- Only the authenticated order reader calls this private projection.
-- Allocation and return totals are independent to avoid multiplying split payments.
CREATE FUNCTION billing.package_order_summary(target_order uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $summary$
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
$summary$;
REVOKE ALL ON FUNCTION billing.package_order_summary(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Preserve the installed 0030 reader, owner and grants. Apply within this disposable trial only.
DO $receipt_display$
DECLARE
 current_reader regprocedure:='billing.commercial_order_view(jsonb)'::regprocedure;
 owner_id oid;
 rights aclitem[];
BEGIN
 SELECT proowner,proacl INTO STRICT owner_id,rights FROM pg_catalog.pg_proc
  WHERE oid=current_reader AND prosecdef AND proowner=current_user::regrole
    AND encode(sha256(convert_to(replace(prosrc,chr(13)||chr(10),chr(10)),'UTF8')),'hex')='6ee87544fe7d6545e0bc674d81a2efc6332400537531beb9f1d9b51423afd0e9';
 EXECUTE $ddl$
CREATE OR REPLACE FUNCTION billing.commercial_order_view(p_order jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT CASE WHEN p_order->>'package_selection_id' IS NOT NULL THEN
   p_order||billing.package_order_summary((p_order->>'id')::uuid)
 ELSE coalesce((SELECT p_order||jsonb_build_object('commercial_purchase',jsonb_build_object(
  'state',cp.state,'kind',cp.kind,'area',cp.area,'course',cp.course,'child_id',cp.child_id,'wallet_scope',cp.wallet_scope))
  FROM billing.commerce_orders co JOIN billing.commercial_purchases cp ON cp.id=co.commercial_purchase_id
  WHERE co.id=(p_order->>'id')::uuid),p_order) END;
$$;
$ddl$;
 IF NOT EXISTS(SELECT FROM pg_catalog.pg_proc WHERE oid=current_reader AND prosecdef
     AND proowner=owner_id AND proacl IS NOT DISTINCT FROM rights
     AND encode(sha256(convert_to(replace(prosrc,chr(13)||chr(10),chr(10)),'UTF8')),'hex')='a571ac524a0b59c2c0ce49d96c7ceb8252a69a2ab67dae848b40008ec113e03b')
 THEN RAISE EXCEPTION 'PACKAGE_SUMMARY_MISMATCH'; END IF;
END $receipt_display$;
