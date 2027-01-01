-- Retain grants and recorded reviews in both directions.
DO $late_return$
DECLARE
  fn constant regprocedure := 'public.package_stripe_adjust(uuid,uuid,text,text,text,text,bigint,text,timestamptz,jsonb)'::regprocedure;
  source text;
  permissions aclitem[];
  edited text;
BEGIN
  PERFORM pg_catalog.set_config('lock_timeout','2s',true);
  SELECT pg_get_functiondef(oid),proacl INTO STRICT source,permissions FROM pg_catalog.pg_proc
    WHERE oid=fn AND proowner=current_user::regrole AND prosecdef
      AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='8d8d03e98193b9f3f74f3b3f3fbd9f6107fcd4a42d4e55adc6b361d93ec89d62';
  edited:=replace(source,$old$ -- Also handles a refund notification arriving before the paid notification.$old$,$new$ -- Failed returns can flag an existing refund, never settle a payment.
 IF EXISTS (SELECT FROM jsonb_array_elements(changes) e
            WHERE e->>'state' IN ('refund_failed','refund_canceled')) THEN
   item:=changes->0; ref:=item->>'id';
   IF jsonb_array_length(changes)<>1 OR num_nulls(buyer,target,checkout,notification,
      intent,charge,amount,denomination,paid_at,ref)<>0
      OR notification!~'^evt_[A-Za-z0-9]{1,180}$' OR ref!~'^re_[A-Za-z0-9]{1,180}$'
      OR jsonb_typeof(item->'amount') IS DISTINCT FROM 'number'
      OR (item->>'amount')!~'^[1-9][0-9]*$' OR (item->>'amount')::bigint>amount
   THEN RAISE EXCEPTION 'PACKAGE_RISK_EVIDENCE'; END IF;
   part:=(item->>'amount')::bigint;
   PERFORM billing.commercial_lock(buyer);
   PERFORM pg_advisory_xact_lock(219,hashtext(notification));
   PERFORM pg_advisory_xact_lock(220,hashtext(intent));
   SELECT * INTO STRICT o FROM billing.commerce_orders WHERE id=target AND method='stripe'
     AND package_selection_id IS NOT NULL AND user_id=buyer
     AND final_minor=amount AND currency=denomination FOR UPDATE;
   SELECT payment_id INTO STRICT funds FROM billing.commerce_provider_references
     WHERE provider='stripe' AND order_id=o.id AND reference=checkout FOR UPDATE;
   IF funds IS NOT NULL THEN
     PERFORM 1 FROM billing.commerce_payments p WHERE p.id=funds AND p.method='stripe'
       AND p.user_id=buyer AND p.currency=denomination AND p.amount_minor=amount
       AND p.transaction_reference=intent AND p.received_at=paid_at
       AND p.parameters->>'charge'=charge AND p.parameters->>'session'=checkout FOR UPDATE;
     IF NOT FOUND THEN RAISE EXCEPTION 'PACKAGE_RISK_EVIDENCE'; END IF;
   END IF;
   PERFORM pg_advisory_xact_lock(221,hashtext(ref));
   SELECT * INTO r FROM billing.commerce_refunds WHERE request_key='stripe:adjust:'||ref;
   IF NOT FOUND THEN RETURN 'ignored'; END IF;
   IF funds IS NULL OR (r.payment_id,r.order_id,r.reason::text,r.reference::text,r.amount_minor,
        r.parameters->>'charge',r.parameters->>'provider_amount')
        IS DISTINCT FROM (funds,o.id,'stripe_refund'::text,ref,part,charge,part::text)
   THEN RAISE EXCEPTION 'PACKAGE_RISK_EVIDENCE'; END IF;
   INSERT INTO billing.commerce_audit(action,target_id,user_id,details)
   SELECT 'package_stripe_review',o.id,buyer,jsonb_build_object('event',notification,
     'reason','refund_failed_after_success','refund',ref,'state',item->>'state',
     'charge',charge,'amount',part,'currency',denomination)
   WHERE NOT EXISTS(SELECT FROM billing.commerce_audit a WHERE a.target_id=o.id
     AND a.action='package_stripe_review' AND a.details->>'reason'='refund_failed_after_success'
     AND a.details->>'refund'=ref);
   RETURN 'review';
 END IF;
 -- Also handles a refund notification arriving before the paid notification.$new$);
  IF edited=source THEN RAISE EXCEPTION 'PACKAGE_RETURN_BASELINE'; END IF;
  EXECUTE edited;
  IF NOT EXISTS(SELECT FROM pg_catalog.pg_proc WHERE oid=fn AND proowner=current_user::regrole
    AND prosecdef AND proacl IS NOT DISTINCT FROM permissions AND pg_get_functiondef(oid)=edited
    AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='b31c6385d2cdd5ae20ef4909ddd0d3caa8945217d3b3feb4b7fc53cbf2da8779')
  THEN RAISE EXCEPTION 'PACKAGE_RETURN_MISMATCH'; END IF;
END $late_return$;
--> statement-breakpoint
-- Keep every activation for history. Only change the permanent ownership check.
DO $change_ownership$
DECLARE
  fn constant regprocedure := 'billing.package_owned(uuid,uuid,text)'::regprocedure;
  prior constant text := $before$
DECLARE
 k text:=regexp_replace(target,'^curriculum:','');
 area_id text:=split_part(k,':',1);
 course_id text:=substr(k,length(area_id)+2);
 child uuid;
BEGIN
 IF principal IS NULL OR recipient IS NULL OR target IS NULL OR NOT billing.commercial_account_allowed(principal)
 THEN RAISE EXCEPTION 'INVALID_BENEFICIARY'; END IF;
 IF area_id='kids' THEN
   child:=recipient;
   IF curriculum_private.child_allowed(principal,child) IS NOT TRUE THEN RAISE EXCEPTION 'INVALID_BENEFICIARY'; END IF;
 ELSIF principal<>recipient THEN RAISE EXCEPTION 'INVALID_BENEFICIARY';
 END IF;
 -- Legacy AI paths are published by free_access_targets from the lesson
 -- catalogue. Full legacy ownership covers a path, never the reverse.
 IF EXISTS (
   SELECT FROM billing.package_activations a JOIN billing.package_chosen_terms t USING(selection_id,source_line)
    WHERE t.beneficiary=recipient AND t.term='permanent' AND t.document->'courses' ? target
 ) THEN RETURN true; END IF;
 IF target LIKE 'ai:%' THEN
   IF NOT EXISTS (SELECT FROM billing.commerce_lesson_catalog l WHERE l.path_id=course_id)
   THEN RAISE EXCEPTION 'COURSE_UNAVAILABLE'; END IF;
   RETURN billing.commercial_course_owned(principal,'ai','ai',NULL)
       OR billing.commercial_course_owned(principal,'ai',course_id,NULL);
 END IF;
 IF billing.commercial_selection_valid(principal,area_id,course_id,child) IS NOT TRUE
 THEN RAISE EXCEPTION 'COURSE_UNAVAILABLE'; END IF;
 RETURN billing.commercial_course_owned(principal,area_id,course_id,child);
END $before$;
  revised constant text := $after$
DECLARE
 k text:=regexp_replace(target,'^curriculum:','');
 area_id text:=split_part(k,':',1);
 course_id text:=substr(k,length(area_id)+2);
 child uuid;
BEGIN
 IF principal IS NULL OR recipient IS NULL OR target IS NULL OR NOT billing.commercial_account_allowed(principal)
 THEN RAISE EXCEPTION 'INVALID_BENEFICIARY'; END IF;
 IF area_id='kids' THEN
   child:=recipient;
   IF curriculum_private.child_allowed(principal,child) IS NOT TRUE THEN RAISE EXCEPTION 'INVALID_BENEFICIARY'; END IF;
 ELSIF principal<>recipient THEN RAISE EXCEPTION 'INVALID_BENEFICIARY';
 END IF;
 -- Legacy AI paths are published by free_access_targets from the lesson
 -- catalogue. Full legacy ownership covers a path, never the reverse.
 IF EXISTS (
   SELECT FROM billing.package_activations a JOIN billing.package_chosen_terms t USING(selection_id,source_line)
    WHERE t.beneficiary=recipient AND t.term='permanent' AND t.document->'courses' ? target
      AND NOT EXISTS (SELECT FROM billing.package_returned_lines z WHERE z.source_line=t.source_line)
 ) THEN RETURN true; END IF;
 IF target LIKE 'ai:%' THEN
   IF NOT EXISTS (SELECT FROM billing.commerce_lesson_catalog l WHERE l.path_id=course_id)
   THEN RAISE EXCEPTION 'COURSE_UNAVAILABLE'; END IF;
   RETURN billing.commercial_course_owned(principal,'ai','ai',NULL)
       OR billing.commercial_course_owned(principal,'ai',course_id,NULL);
 END IF;
 IF billing.commercial_selection_valid(principal,area_id,course_id,child) IS NOT TRUE
 THEN RAISE EXCEPTION 'COURSE_UNAVAILABLE'; END IF;
 RETURN billing.commercial_course_owned(principal,area_id,course_id,child);
END $after$;
  original text;
  permissions aclitem[];
BEGIN
  PERFORM pg_catalog.set_config('lock_timeout','2s',true);
  PERFORM 'billing.package_returned_lines'::regclass;
  SELECT pg_get_functiondef(p.oid),p.proacl INTO STRICT original,permissions
    FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_language l ON l.oid=p.prolang
    WHERE p.oid=fn AND p.proowner=current_user::regrole AND NOT p.prosecdef
      AND p.proconfig=ARRAY['search_path=""']::text[] AND p.provolatile='v'
      AND l.lanname='plpgsql' AND p.prosrc=prior;
  IF strpos(original,prior)=0 THEN RAISE EXCEPTION 'PACKAGE_OWNERSHIP_BASELINE'; END IF;
  EXECUTE replace(original,prior,revised);
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_proc p WHERE p.oid=fn AND p.prosrc=revised
     AND p.proowner=current_user::regrole AND NOT p.prosecdef AND p.proacl IS NOT DISTINCT FROM permissions
     AND pg_get_functiondef(p.oid)=replace(original,prior,revised))
  THEN RAISE EXCEPTION 'PACKAGE_OWNERSHIP_MISMATCH'; END IF;
END $change_ownership$;
--> statement-breakpoint
-- Apply the child question purchase guards only. Existing orders and grants survive.
-- No consent is created. The adult, lessons and family subscriptions keep their current rules.
DO $child_questions$
DECLARE
  change record;
  original text;
  updated text;
  permissions aclitem[];
BEGIN
  PERFORM pg_catalog.set_config('lock_timeout','2s',true);
  FOR change IN SELECT * FROM (VALUES
    (1,'public.package_quote_snapshot(uuid,text,jsonb,text)'::regprocedure,true,
       '2903914222f48fb615df5297a87ca49bd2f6bee7784f2e8eb7531bd99746a969',
       '1ca782e515ce9c2b2803f41885d9eb2bf037b8693c425c5da3dacd2fe45571b1',
       $old$  result:=jsonb_build_object($old$,
       $new$  -- Validate only a child's new questions-only choice, never a lesson or family path.
  IF EXISTS (
    SELECT FROM jsonb_array_elements(choices) c
    JOIN jsonb_array_elements(offers) o ON o->>'packageId'=c->>'packageId'
    WHERE CASE WHEN c->>'beneficiaryId'<>principal::text
                     AND billing.package_audience(o->'draft')='either'
      THEN (billing.kids_ai_consent_state(principal,(c->>'beneficiaryId')::uuid)->>'allowed') IS DISTINCT FROM 'true'
      ELSE false END
  ) THEN RAISE EXCEPTION 'INVALID_BENEFICIARY'; END IF;
  result:=jsonb_build_object($new$),
    (2,'public.package_quote_snapshot(uuid,text,jsonb,text)'::regprocedure,true,
       '1ca782e515ce9c2b2803f41885d9eb2bf037b8693c425c5da3dacd2fe45571b1',
       '87d4aa90aafea6956daff0b46ccb9ebe9e36aa4072e8606fe03b551f55fd8263',
       $old$jsonb_build_object('id',k.id,'name',k.display_name)$old$,
       $new$jsonb_build_object('id',k.id,'name',k.display_name,
        'assistantAllowed',coalesce((billing.kids_ai_consent_state(principal,k.id)->>'allowed')='true',false))$new$),
    (3,'public.package_discount_prepare(text,uuid)'::regprocedure,true,
       'b46a7fed9ca2a24965d56dfaf52f2b7da6b305fea6897805873c7c26cc0c6b60',
       '42200bc411e06b7be47a71c4a4cb5ab0a81de83123264a81d20d484ee5a85b9f',
       $old$        RETURN jsonb_build_object('kind','choose','children',children,'allowSelf',audience='either');$old$,
       $new$        -- Even if no child qualifies, require an explicit choice for the adult.
        IF audience='either' THEN
          SELECT coalesce(jsonb_agg(c ORDER BY pos),'[]'::jsonb) INTO children
          FROM jsonb_array_elements(children) WITH ORDINALITY a(c,pos)
          WHERE (billing.kids_ai_consent_state(actor,(c->>'id')::uuid)->>'allowed')='true'
             OR EXISTS (SELECT FROM billing.package_confirmed_prices p
               JOIN billing.package_selections s ON s.id=p.selection_id
               JOIN billing.package_activations a ON a.selection_id=p.selection_id AND a.evidence_id=a.source_line
               JOIN billing.package_chosen_terms t ON t.source_line=a.source_line AND t.selection_id=s.id
               WHERE p.coupon_id=card.id AND p.total_minor=0 AND s.buyer=actor
                 AND t.beneficiary=(c->>'id')::uuid);
        END IF;
        RETURN jsonb_build_object('kind','choose','children',children,'allowSelf',audience='either');$new$),
    (4,'public.package_discount_prepare(text,uuid)'::regprocedure,true,
       '42200bc411e06b7be47a71c4a4cb5ab0a81de83123264a81d20d484ee5a85b9f',
       '15ce828130c058c9b419afe2730f44bbc4ade6aa9b04069f22fddc1a29268153',
       $old$    IF NOT EXISTS(SELECT FROM billing.package_active_deals(at_time) d$old$,
       $new$    IF recipient_id<>actor AND billing.package_audience(edition.document)='either'
       AND (billing.kids_ai_consent_state(actor,recipient_id)->>'allowed') IS DISTINCT FROM 'true'
    THEN RAISE EXCEPTION 'INVALID_BENEFICIARY'; END IF;
    IF NOT EXISTS(SELECT FROM billing.package_active_deals(at_time) d$new$),
    (5,'billing.confirm_package_price(uuid,uuid,text,uuid[],jsonb)'::regprocedure,false,
       '33f5f7d295576a0305b0b11db2bd4c711fa83346cb41b3c0b560286d691aa187',
       '7ebb4e6ebaff631ae1cd530fe6af3feafe033a4c8ff3cda2ccedbb41009fccdd',
       $old$   IF billing.package_recipient_ok(principal,terms.beneficiary,terms.document) IS NOT TRUE$old$,
       $new$   -- First confirmation only. A replay was resolved before this loop.
   IF terms.beneficiary<>principal AND billing.package_audience(terms.document)='either'
      AND (billing.kids_ai_consent_state(principal,terms.beneficiary)->>'allowed') IS DISTINCT FROM 'true'
   THEN RAISE EXCEPTION 'INVALID_BENEFICIARY'; END IF;
   IF billing.package_recipient_ok(principal,terms.beneficiary,terms.document) IS NOT TRUE$new$),
    (6,'billing.prepare_package_month_order(uuid,text,uuid,jsonb)'::regprocedure,false,
       '9a460744114cf9a4a290ea539795b4e664b3e58c28b7a1589b855d16d7952a2c',
       '17871bae9234ffc8ae14cdd8e88def79ed0567f59e0cf6413154d25460cf751c',
       $old$ SELECT * INTO channel FROM billing.commerce_methods WHERE code=rail FOR SHARE;$old$,
       $new$ -- A price may already be pinned. Recheck only before a NEW payment order.
 IF EXISTS (SELECT FROM billing.package_chosen_terms t WHERE t.selection_id=choice
   AND CASE WHEN t.beneficiary<>buyer_id AND billing.package_audience(t.document)='either'
     THEN (billing.kids_ai_consent_state(buyer_id,t.beneficiary)->>'allowed') IS DISTINCT FROM 'true'
     ELSE false END)
 THEN RAISE EXCEPTION 'PACKAGE_ORDER_UNAVAILABLE'; END IF;
 SELECT * INTO channel FROM billing.commerce_methods WHERE code=rail FOR SHARE;$new$)
  ) AS changes(step,fn,definer,prior_hash,next_hash,needle,replacement) ORDER BY step LOOP
    SELECT pg_get_functiondef(p.oid),p.proacl INTO STRICT original,permissions
      FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_language l ON l.oid=p.prolang
      WHERE p.oid=change.fn AND p.proowner=current_user::regrole AND p.prosecdef=change.definer
        AND 'search_path=""'=ANY(p.proconfig) AND p.provolatile='v' AND l.lanname='plpgsql'
        AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=change.prior_hash;
    IF length(original)-length(replace(original,change.needle,''))<>length(change.needle)
    THEN RAISE EXCEPTION 'CHILD_QUESTIONS_BASELINE %',change.fn; END IF;
    updated:=replace(original,change.needle,change.replacement);
    EXECUTE updated;
    IF NOT EXISTS (SELECT FROM pg_catalog.pg_proc p WHERE p.oid=change.fn
      AND p.proowner=current_user::regrole AND p.prosecdef=change.definer
      AND p.proacl IS NOT DISTINCT FROM permissions AND pg_get_functiondef(p.oid)=updated
      AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=change.next_hash)
    THEN RAISE EXCEPTION 'CHILD_QUESTIONS_MISMATCH %',change.fn; END IF;
  END LOOP;
END $child_questions$;
