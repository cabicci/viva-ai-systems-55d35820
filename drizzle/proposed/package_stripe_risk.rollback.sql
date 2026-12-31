-- Disposable trial only. Do not orphan evidence or lift any existing hold.
LOCK TABLE billing.package_card_disputes, billing.commerce_audit IN ACCESS EXCLUSIVE MODE;
DO $guard$
BEGIN
 IF EXISTS(SELECT FROM billing.package_card_disputes) OR
    EXISTS(SELECT FROM billing.commerce_audit WHERE action='package_stripe_adjust') OR
    EXISTS(SELECT FROM billing.commerce_refunds WHERE request_key LIKE 'stripe:adjust:%')
 THEN RAISE EXCEPTION 'PACKAGE_ADJUSTMENTS_PRESENT'; END IF;
END $guard$;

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
    (1,'billing.package_usage_periods(uuid,uuid,text)',$a$WHERE (h.holder<>h.buyer OR billing.package_is_family(t.document)=h.shared)
   AND NOT billing.package_disputed(p.source_line);$a$,$b$WHERE h.holder<>h.buyer OR billing.package_is_family(t.document)=h.shared;$b$),
    (2,'billing.package_renewals(uuid,uuid)',$a$e.version,e.choice,e.offer AS accepted,billing.package_disputed(t.source_line) AS disputed$a$,$b$e.version,e.choice,e.offer AS accepted$b$),
    (4,'billing.package_renewals(uuid,uuid)',$a$WHEN j.disputed THEN 'disputed'
   WHEN j.choice='stop' THEN 'stopped'$a$,$b$WHEN j.choice='stop' THEN 'stopped'$b$),
    (5,'billing.package_renewals(uuid,uuid)',$a$CASE WHEN NOT j.disputed AND NOT j.overlaps AND j.due_at>statement_timestamp() THEN j.proposal END$a$,$b$CASE WHEN NOT j.overlaps AND j.due_at>statement_timestamp() THEN j.proposal END$b$)
 ) edits(n,sig,old_text,new_text) ORDER BY n DESC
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
DROP FUNCTION public.package_stripe_adjust(uuid,uuid,text,text,text,text,bigint,text,timestamptz,jsonb);
DROP FUNCTION billing.package_disputed(uuid);
DROP TABLE billing.package_card_disputes;
