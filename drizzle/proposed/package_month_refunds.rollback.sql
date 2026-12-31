-- Roll this back before the order, membership, renewal and balance proposals. Disposable fixture only. Never drop the evidence or re-open a refunded purchase.
LOCK TABLE billing.commerce_orders, billing.commerce_refunds, billing.package_returned_lines IN ACCESS EXCLUSIVE MODE;
DO $baseline$
BEGIN
 IF EXISTS(SELECT FROM billing.package_returned_lines) OR EXISTS(
   SELECT FROM billing.commerce_refunds r JOIN billing.commerce_orders o ON o.id=r.order_id
   WHERE o.package_selection_id IS NOT NULL) THEN RAISE EXCEPTION 'PACKAGE_REFUNDS_PRESENT'; END IF;
END $baseline$;
-- Preserve the installed 0030 reader, owner and grants. Apply within this disposable trial only.
DO $receipt_display$
DECLARE
 current_reader regprocedure:='billing.commercial_order_view(jsonb)'::regprocedure;
 owner_id oid;
 rights aclitem[];
BEGIN
 SELECT proowner,proacl INTO STRICT owner_id,rights FROM pg_catalog.pg_proc
  WHERE oid=current_reader AND prosecdef AND proowner=current_user::regrole
    AND encode(sha256(convert_to(replace(prosrc,chr(13)||chr(10),chr(10)),'UTF8')),'hex')='a571ac524a0b59c2c0ce49d96c7ceb8252a69a2ab67dae848b40008ec113e03b';
 EXECUTE $ddl$
CREATE OR REPLACE FUNCTION billing.commercial_order_view(p_order jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce((SELECT p_order||jsonb_build_object('commercial_purchase',jsonb_build_object(
  'state',cp.state,'kind',cp.kind,'area',cp.area,'course',cp.course,'child_id',cp.child_id,'wallet_scope',cp.wallet_scope))
  FROM billing.commerce_orders co JOIN billing.commercial_purchases cp ON cp.id=co.commercial_purchase_id
  WHERE co.id=(p_order->>'id')::uuid),p_order);
$$;
$ddl$;
 IF NOT EXISTS(SELECT FROM pg_catalog.pg_proc WHERE oid=current_reader AND prosecdef
     AND proowner=owner_id AND proacl IS NOT DISTINCT FROM rights
     AND encode(sha256(convert_to(replace(prosrc,chr(13)||chr(10),chr(10)),'UTF8')),'hex')='6ee87544fe7d6545e0bc674d81a2efc6332400537531beb9f1d9b51423afd0e9')
 THEN RAISE EXCEPTION 'PACKAGE_SUMMARY_MISMATCH'; END IF;
END $receipt_display$;
DROP FUNCTION billing.package_order_summary(uuid);
DROP TRIGGER package_refund_state ON billing.commerce_orders;
DROP FUNCTION billing.package_refund_state();
DROP TRIGGER package_apply_refund ON billing.commerce_refunds;
DROP FUNCTION billing.package_apply_refund();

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
   (1,'billing.package_renewal_choice(uuid,uuid,integer,uuid,text,jsonb)',
    $was$PERFORM pg_advisory_xact_lock(215,hashtext(recipient::text));
 IF EXISTS(SELECT FROM billing.package_returned_lines z WHERE z.source_line=target)
 THEN RAISE EXCEPTION 'RENEWAL_UNAVAILABLE'; END IF;$was$,
    $now$PERFORM pg_advisory_xact_lock(215,hashtext(recipient::text));$now$,
    'af686a33209068329bf4c1e3561f2b71799e653a72b45220411ca02d367ea33d',
    '9d4c938016994b77b3b142326f1b47c0e74c370b410082e5f114bc6045ba9a80'),
   (2,'billing.package_membership_change(uuid,text,text,text,uuid)',
    $was$PERFORM pg_advisory_xact_lock(215,hashtext(recipient::text));
 IF EXISTS(SELECT FROM billing.package_returned_lines z WHERE z.source_line=target)
 THEN RAISE EXCEPTION 'RENEWAL_UNAVAILABLE'; END IF;$was$,
    $now$PERFORM pg_advisory_xact_lock(215,hashtext(recipient::text));$now$,
    '9bf9dd7d5ec8b6fa1ada189c96ded4f2161de6ce4213882f2cf885c9043826f3',
    '976bd4ce22f96af631c52ccfa9b37703f090b862d9e97abb0ac5501093f01b3e'),
   (3,'billing.package_memberships(uuid,uuid)',
    $was$WHERE s.buyer=who AND t.beneficiary=recipient
     AND NOT EXISTS(SELECT FROM billing.package_returned_lines z WHERE z.source_line=t.source_line)$was$,
    $now$WHERE s.buyer=who AND t.beneficiary=recipient$now$,
    '8d5b1f311f92cd7a3356f4880c3cdcb1e90d0775856158098694d5fc042dd061',
    '2c023228ce674d5e069dd9e987b1e755b5c8e0a8dde379e3cfef272dcf491cf9'),
   (4,'billing.package_calendar(uuid,uuid,text,jsonb)',
    $was$last_end,anchor,count_months,p.duration,
        -- The floor belongs to an already-paid period. A new choice has no floor.
        greatest(p.activated_at,(SELECT max(f.earliest_start) FROM billing.package_return_starts f
         WHERE (f.source_line,f.scope_key,f.cycle)=(p.source_line,p.scope_key,p.cycle))),cover,p.promise$was$,
    $now$last_end,anchor,count_months,p.duration,p.activated_at,cover,p.promise$now$,
    '40d487c4c88012ad7dd6a0485ef94c70340701cb266458dbf2ad1551eb0a2bc9',
    'bc8b8e2ffa336370563395aaead6bea664da9d366983626a16cede85eae59f3b'),
   (5,'billing.package_calendar(uuid,uuid,text,jsonb)',
    $was$WHERE x.beneficiary=recipient AND x.buyer=who
       AND NOT EXISTS(SELECT FROM billing.package_returned_lines z WHERE z.source_line=x.source_line)$was$,
    $now$WHERE x.beneficiary=recipient AND x.buyer=who$now$,
    'bc8b8e2ffa336370563395aaead6bea664da9d366983626a16cede85eae59f3b',
    '8c29fd9ac758109e8686dca64093644c8eb389ad6cc54fd07ddda1ba510c41de')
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

DROP TABLE billing.package_return_starts;
DROP TABLE billing.package_returned_lines;
