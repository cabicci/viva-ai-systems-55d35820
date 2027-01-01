-- Reverse the child question purchase guards only. Existing orders and grants survive.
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
    (1,'billing.prepare_package_month_order(uuid,text,uuid,jsonb)'::regprocedure,false,
       '17871bae9234ffc8ae14cdd8e88def79ed0567f59e0cf6413154d25460cf751c',
       '9a460744114cf9a4a290ea539795b4e664b3e58c28b7a1589b855d16d7952a2c',
       $old$ -- A price may already be pinned. Recheck only before a NEW payment order.
 IF EXISTS (SELECT FROM billing.package_chosen_terms t WHERE t.selection_id=choice
   AND CASE WHEN t.beneficiary<>buyer_id AND billing.package_audience(t.document)='either'
     THEN (billing.kids_ai_consent_state(buyer_id,t.beneficiary)->>'allowed') IS DISTINCT FROM 'true'
     ELSE false END)
 THEN RAISE EXCEPTION 'PACKAGE_ORDER_UNAVAILABLE'; END IF;
 SELECT * INTO channel FROM billing.commerce_methods WHERE code=rail FOR SHARE;$old$,
       $new$ SELECT * INTO channel FROM billing.commerce_methods WHERE code=rail FOR SHARE;$new$),
    (2,'billing.confirm_package_price(uuid,uuid,text,uuid[],jsonb)'::regprocedure,false,
       '7ebb4e6ebaff631ae1cd530fe6af3feafe033a4c8ff3cda2ccedbb41009fccdd',
       '33f5f7d295576a0305b0b11db2bd4c711fa83346cb41b3c0b560286d691aa187',
       $old$   -- First confirmation only. A replay was resolved before this loop.
   IF terms.beneficiary<>principal AND billing.package_audience(terms.document)='either'
      AND (billing.kids_ai_consent_state(principal,terms.beneficiary)->>'allowed') IS DISTINCT FROM 'true'
   THEN RAISE EXCEPTION 'INVALID_BENEFICIARY'; END IF;
   IF billing.package_recipient_ok(principal,terms.beneficiary,terms.document) IS NOT TRUE$old$,
       $new$   IF billing.package_recipient_ok(principal,terms.beneficiary,terms.document) IS NOT TRUE$new$),
    (3,'public.package_discount_prepare(text,uuid)'::regprocedure,true,
       '15ce828130c058c9b419afe2730f44bbc4ade6aa9b04069f22fddc1a29268153',
       '42200bc411e06b7be47a71c4a4cb5ab0a81de83123264a81d20d484ee5a85b9f',
       $old$    IF recipient_id<>actor AND billing.package_audience(edition.document)='either'
       AND (billing.kids_ai_consent_state(actor,recipient_id)->>'allowed') IS DISTINCT FROM 'true'
    THEN RAISE EXCEPTION 'INVALID_BENEFICIARY'; END IF;
    IF NOT EXISTS(SELECT FROM billing.package_active_deals(at_time) d$old$,
       $new$    IF NOT EXISTS(SELECT FROM billing.package_active_deals(at_time) d$new$),
    (4,'public.package_discount_prepare(text,uuid)'::regprocedure,true,
       '42200bc411e06b7be47a71c4a4cb5ab0a81de83123264a81d20d484ee5a85b9f',
       'b46a7fed9ca2a24965d56dfaf52f2b7da6b305fea6897805873c7c26cc0c6b60',
       $old$        -- Even if no child qualifies, require an explicit choice for the adult.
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
        RETURN jsonb_build_object('kind','choose','children',children,'allowSelf',audience='either');$old$,
       $new$        RETURN jsonb_build_object('kind','choose','children',children,'allowSelf',audience='either');$new$),
    (5,'public.package_quote_snapshot(uuid,text,jsonb,text)'::regprocedure,true,
       '87d4aa90aafea6956daff0b46ccb9ebe9e36aa4072e8606fe03b551f55fd8263',
       '1ca782e515ce9c2b2803f41885d9eb2bf037b8693c425c5da3dacd2fe45571b1',
       $old$jsonb_build_object('id',k.id,'name',k.display_name,
        'assistantAllowed',coalesce((billing.kids_ai_consent_state(principal,k.id)->>'allowed')='true',false))$old$,
       $new$jsonb_build_object('id',k.id,'name',k.display_name)$new$),
    (6,'public.package_quote_snapshot(uuid,text,jsonb,text)'::regprocedure,true,
       '1ca782e515ce9c2b2803f41885d9eb2bf037b8693c425c5da3dacd2fe45571b1',
       '2903914222f48fb615df5297a87ca49bd2f6bee7784f2e8eb7531bd99746a969',
       $old$  -- Validate only a child's new questions-only choice, never a lesson or family path.
  IF EXISTS (
    SELECT FROM jsonb_array_elements(choices) c
    JOIN jsonb_array_elements(offers) o ON o->>'packageId'=c->>'packageId'
    WHERE CASE WHEN c->>'beneficiaryId'<>principal::text
                     AND billing.package_audience(o->'draft')='either'
      THEN (billing.kids_ai_consent_state(principal,(c->>'beneficiaryId')::uuid)->>'allowed') IS DISTINCT FROM 'true'
      ELSE false END
  ) THEN RAISE EXCEPTION 'INVALID_BENEFICIARY'; END IF;
  result:=jsonb_build_object($old$,
       $new$  result:=jsonb_build_object($new$)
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
