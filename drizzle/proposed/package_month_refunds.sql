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
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE billing.package_returned_lines ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON billing.package_returned_lines FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER immutable_package_returned_lines BEFORE UPDATE OR DELETE OR TRUNCATE ON billing.package_returned_lines
 FOR EACH STATEMENT EXECUTE FUNCTION billing.package_editor_immutable();

CREATE FUNCTION billing.package_apply_refund() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $apply$
DECLARE
 o billing.commerce_orders%ROWTYPE;
 refunded bigint;
 recipient uuid;
BEGIN
 SELECT * INTO o FROM billing.commerce_orders
 WHERE id=NEW.order_id AND package_selection_id IS NOT NULL FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;

 -- A fresh request key cannot replay the same bank reference for this allocation.
 IF nullif(btrim(NEW.reference),'') IS NULL OR EXISTS(
    SELECT FROM billing.commerce_refunds r
    WHERE r.order_id=o.id AND r.payment_id=NEW.payment_id AND r.id<>NEW.id
      AND lower(btrim(r.reference))=lower(btrim(NEW.reference)))
 THEN RAISE EXCEPTION 'PACKAGE_REFUND_REFERENCE'; END IF;
 SELECT sum(r.amount_minor) INTO STRICT refunded FROM billing.commerce_refunds r WHERE r.order_id=o.id;
 IF refunded>o.final_minor THEN RAISE EXCEPTION 'PACKAGE_REFUND_EXCESS'; END IF;
 -- A verified partial money return never selects a line by guessing its price.
 IF refunded<o.final_minor THEN RETURN NULL; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(215,hashtext(o.user_id::text));
 FOR recipient IN SELECT DISTINCT t.beneficiary FROM billing.package_chosen_terms t
     WHERE t.selection_id=o.package_selection_id ORDER BY t.beneficiary
 LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(215,hashtext(recipient::text));
 END LOOP;
 INSERT INTO billing.package_returned_lines(source_line,order_id,refund_id)
   SELECT a.source_line,o.id,NEW.id FROM billing.package_activations a
   WHERE a.selection_id=o.package_selection_id;
 RETURN NULL;
END $apply$;
REVOKE ALL ON FUNCTION billing.package_apply_refund() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER package_apply_refund AFTER INSERT ON billing.commerce_refunds
 FOR EACH ROW WHEN (NEW.order_id IS NOT NULL) EXECUTE FUNCTION billing.package_apply_refund();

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
        -- Preserve the later paid month's promised start after a predecessor is returned.
        -- A brand new purchase has no promise yet and never waits behind cancelled credit.
        CASE WHEN p.promise IS NOT NULL AND EXISTS (
          SELECT FROM billing.package_returned_lines z JOIN billing.package_right_parts old_part USING(source_line)
          WHERE old_part.buyer=who AND old_part.beneficiary=recipient AND old_part.scope_key=p.scope_key
            AND (old_part.activated_at,old_part.source_line)<(p.activated_at,p.source_line)
            AND z.recorded_at>=p.activated_at)
          THEN greatest(p.activated_at,lower(p.promise)) ELSE p.activated_at END,cover,p.promise$now$,
    'bc8b8e2ffa336370563395aaead6bea664da9d366983626a16cede85eae59f3b',
    '267a3ef6e2b02a6ad9aad92fe2ade768bc25760455631c28b5fb7aad9a161496'),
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
