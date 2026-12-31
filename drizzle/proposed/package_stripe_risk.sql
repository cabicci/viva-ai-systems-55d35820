-- Disposable trial, in one transaction after month_refunds, access and quote_route.
-- A hold never changes the student's calendar or erases a paid period.
CREATE TABLE billing.package_card_disputes (
 reference text PRIMARY KEY CHECK(reference ~ '^dp_[A-Za-z0-9]{1,180}$'),
 order_id uuid NOT NULL REFERENCES billing.commerce_orders(id),
 payment_id uuid NOT NULL REFERENCES billing.commerce_payments(id),
 amount_minor bigint NOT NULL CHECK(amount_minor>0),
 state text NOT NULL CHECK(state IN ('open','won','lost')),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 closed_at timestamptz,
 CHECK((state='open')=(closed_at IS NULL))
);
CREATE INDEX package_open_disputes ON billing.package_card_disputes(order_id) WHERE state='open';
ALTER TABLE billing.package_card_disputes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON billing.package_card_disputes FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION billing.package_disputed(line_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $held$
 SELECT EXISTS(
   SELECT FROM billing.package_chosen_terms t
   JOIN billing.commerce_orders o ON o.package_selection_id=t.selection_id
   JOIN billing.package_card_disputes d ON d.order_id=o.id
   WHERE t.source_line=$1 AND d.state='open'
 );
$held$;
REVOKE ALL ON FUNCTION billing.package_disputed(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Only the authenticated webhook processor supplies a fresh snapshot of successful
-- refunds and dispute outcomes. No charge, refund request or customer role here.
CREATE FUNCTION public.package_stripe_adjust(
 buyer uuid,target uuid,checkout text,notification text,intent text,charge text,
 amount bigint,denomination text,paid_at timestamptz,changes jsonb
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $adjust$
DECLARE
 settlement text;
 funds uuid;
 o billing.commerce_orders%ROWTYPE;
 d billing.package_card_disputes%ROWTYPE;
 r billing.commerce_refunds%ROWTYPE;
 item jsonb;
 ref text;
 outcome text;
 part bigint;
 total bigint;
 recipient uuid;
 reason_code text;
 conflicts jsonb:='[]'::jsonb;
BEGIN
 PERFORM billing.commercial_require_service();
 IF jsonb_typeof(changes) IS DISTINCT FROM 'array' OR jsonb_array_length(changes) NOT BETWEEN 1 AND 200
 THEN RAISE EXCEPTION 'PACKAGE_RISK_EVIDENCE'; END IF;
 -- Also handles a refund notification arriving before the paid notification.
 -- The settlement, its allocation and all adjustments commit or fail together.
 settlement:=public.package_stripe_paid(buyer,target,checkout,notification,intent,charge,amount,denomination,paid_at);
 IF settlement='review' THEN RETURN 'review'; END IF;
 SELECT * INTO STRICT o FROM billing.commerce_orders WHERE id=target FOR UPDATE;
 SELECT payment_id INTO STRICT funds FROM billing.commerce_provider_references
   WHERE provider='stripe' AND reference=checkout AND order_id=target AND payment_id IS NOT NULL;
 PERFORM 1 FROM billing.commerce_payments WHERE id=funds FOR UPDATE;
 PERFORM pg_advisory_xact_lock(215,hashtext(buyer::text));
 FOR recipient IN SELECT DISTINCT t.beneficiary FROM billing.package_chosen_terms t
   WHERE t.selection_id=o.package_selection_id ORDER BY t.beneficiary
 LOOP
   PERFORM pg_advisory_xact_lock(215,hashtext(recipient::text));
 END LOOP;

 SELECT coalesce(sum(amount_minor),0) INTO total FROM billing.commerce_refunds WHERE order_id=o.id;
 FOR item IN SELECT value FROM jsonb_array_elements(changes)
    ORDER BY (value->>'state'='refund') DESC,value->>'id'
 LOOP
   ref:=item->>'id'; outcome:=item->>'state'; part:=(item->>'amount')::bigint;
   IF num_nulls(ref,outcome,part)<>0 OR part<=0
      OR jsonb_typeof(item->'amount') IS DISTINCT FROM 'number' OR (item->>'amount')!~'^[1-9][0-9]*$'
      OR outcome NOT IN ('open','lost','won','refund')
      OR (outcome='refund' AND ref!~'^re_[A-Za-z0-9]{1,180}$')
      OR (outcome<>'refund' AND ref!~'^dp_[A-Za-z0-9]{1,180}$')
   THEN RAISE EXCEPTION 'PACKAGE_RISK_EVIDENCE'; END IF;
   PERFORM pg_advisory_xact_lock(221,hashtext(ref));
   IF outcome<>'refund' THEN
     SELECT * INTO d FROM billing.package_card_disputes WHERE reference=ref FOR UPDATE;
     IF FOUND THEN
       IF (d.order_id,d.payment_id,d.amount_minor) IS DISTINCT FROM (o.id,funds,part)
          OR (d.state<>'open' AND outcome NOT IN ('open',d.state))
       THEN reason_code:='dispute_mismatch'; conflicts:=conflicts||jsonb_build_object('id',ref,'reason',reason_code); CONTINUE; END IF;
       -- Delayed notifications can never reopen a closed dispute.
       IF d.state='won' OR outcome='open' THEN CONTINUE; END IF;
     END IF;
     -- A closed case is never a new hold, even if the amount needs manual reconciliation.
     IF outcome='open' AND part>o.final_minor THEN reason_code:='dispute_amount'; conflicts:=conflicts||jsonb_build_object('id',ref,'reason',reason_code); CONTINUE; END IF;
     INSERT INTO billing.package_card_disputes(reference,order_id,payment_id,amount_minor,state,closed_at)
      VALUES(ref,o.id,funds,part,outcome,CASE WHEN outcome<>'open' THEN clock_timestamp() END)
      ON CONFLICT (reference) DO UPDATE SET state=excluded.state,closed_at=excluded.closed_at
        WHERE billing.package_card_disputes.state='open';
   END IF;
   IF outcome IN ('lost','refund') THEN
     SELECT * INTO r FROM billing.commerce_refunds WHERE request_key='stripe:adjust:'||ref;
     IF FOUND THEN
       IF (r.payment_id,r.order_id) IS DISTINCT FROM (funds,o.id)
          OR (r.amount_minor<>part AND NOT (outcome='lost' AND total=o.final_minor
            AND r.amount_minor<part AND r.parameters->>'provider_amount'=part::text))
       THEN reason_code:='return_mismatch'; conflicts:=conflicts||jsonb_build_object('id',ref,'reason',reason_code); CONTINUE; END IF;
     ELSE
       -- A confirmed loss consumes only the remaining paid amount. Keep the
       -- original provider amount in the dispute and the audit, never debit twice.
       IF outcome='lost' AND part>o.final_minor-total THEN
         reason_code:='loss_exceeds_balance';
         conflicts:=conflicts||jsonb_build_object('id',ref,'reason',reason_code,'applied',o.final_minor-total);
         part:=o.final_minor-total;
         IF part=0 THEN CONTINUE; END IF;
       END IF;
       IF part>o.final_minor-total OR EXISTS(
           SELECT FROM billing.commerce_refunds prior WHERE prior.order_id=o.id AND
            (lower(btrim(prior.reference))=lower(ref) OR prior.parameters ? 'package_return_line'))
       THEN reason_code:='return_conflict'; conflicts:=conflicts||jsonb_build_object('id',ref,'reason',reason_code); CONTINUE; END IF;
       INSERT INTO billing.commerce_refunds(payment_id,order_id,amount_minor,reference,reason,
         revoke_access,request_key,parameters)
       VALUES(funds,o.id,part,ref,'stripe_'||outcome,part+total=o.final_minor,
         'stripe:adjust:'||ref,jsonb_build_object('event',notification,'charge',charge,'provider_amount',item->'amount'));
       total:=total+part;
       IF total=o.final_minor THEN
         UPDATE billing.commerce_orders SET review_status='refunded' WHERE id=o.id;
       END IF;
     END IF;
   END IF;
 END LOOP;
 INSERT INTO billing.commerce_audit(action,target_id,user_id,details)
 SELECT CASE WHEN reason_code IS NULL THEN 'package_stripe_adjust' ELSE 'package_stripe_review' END,
    o.id,o.user_id,jsonb_build_object('event',notification,'charge',charge,'changes',changes,'reason',reason_code,'conflicts',conflicts)
 WHERE NOT EXISTS(SELECT FROM billing.commerce_audit a WHERE a.target_id=o.id
   AND a.action IN ('package_stripe_adjust','package_stripe_review') AND a.details->>'event'=notification);
 RETURN CASE WHEN reason_code IS NULL THEN 'recorded' ELSE 'review' END;
END $adjust$;
REVOKE ALL ON FUNCTION public.package_stripe_adjust(uuid,uuid,text,text,text,text,bigint,text,timestamptz,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;

-- Change only the reviewed clauses. Preserve the installed readers and grants.
DO $readers$
DECLARE
 e record;
 fn regprocedure;
 original text;
 expected text;
 rights aclitem[];
BEGIN
 FOR e IN SELECT * FROM (VALUES
    (1,'billing.package_usage_periods(uuid,uuid,text)',$a$WHERE h.holder<>h.buyer OR billing.package_is_family(t.document)=h.shared;$a$,$b$WHERE (h.holder<>h.buyer OR billing.package_is_family(t.document)=h.shared)
   AND NOT billing.package_disputed(p.source_line);$b$),
    (2,'billing.package_renewals(uuid,uuid)',$a$e.version,e.choice,e.offer AS accepted$a$,$b$e.version,e.choice,e.offer AS accepted,billing.package_disputed(t.source_line) AS disputed$b$),
    (4,'billing.package_renewals(uuid,uuid)',$a$WHEN j.choice='stop' THEN 'stopped'$a$,$b$WHEN j.disputed THEN 'disputed'
   WHEN j.choice='stop' THEN 'stopped'$b$),
    (5,'billing.package_renewals(uuid,uuid)',$a$CASE WHEN NOT j.overlaps AND j.due_at>statement_timestamp() THEN j.proposal END$a$,$b$CASE WHEN NOT j.disputed AND NOT j.overlaps AND j.due_at>statement_timestamp() THEN j.proposal END$b$)
 ) edits(n,sig,old_text,new_text) ORDER BY n ASC
 LOOP
   fn:=e.sig::regprocedure;
   SELECT pg_catalog.pg_get_functiondef(oid),proacl INTO STRICT original,rights
    FROM pg_catalog.pg_proc WHERE oid=fn AND NOT prosecdef AND proowner=current_user::regrole;
   IF length(original)-length(replace(original,e.old_text,''))<>length(e.old_text)
   THEN RAISE EXCEPTION 'PACKAGE_DISPUTE_READER_BASELINE'; END IF;
   expected:=replace(original,e.old_text,e.new_text);
   EXECUTE expected;
   IF NOT EXISTS(SELECT FROM pg_catalog.pg_proc WHERE oid=fn AND NOT prosecdef
      AND proowner=current_user::regrole AND proacl IS NOT DISTINCT FROM rights
      AND pg_catalog.pg_get_functiondef(oid)=expected)
   THEN RAISE EXCEPTION 'PACKAGE_DISPUTE_READER_MISMATCH'; END IF;
 END LOOP;
END $readers$;
