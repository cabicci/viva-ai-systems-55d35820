-- Isolated proposal after package_account. No client role receives an entry point.
-- One confirmation for a signed-in buyer. A positive balance still requires verified funds.
CREATE FUNCTION billing.confirm_package_checkout(qid uuid, principal uuid, market text, permitted uuid[])
RETURNS bigint LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $checkout$
DECLARE
  due bigint;
  line_count integer;
  granted integer;
  existing boolean;
BEGIN
  PERFORM pg_advisory_xact_lock(213,hashtext(qid::text));
  existing := EXISTS (SELECT FROM billing.package_confirmed_prices WHERE selection_id=qid);
  due := billing.accept_package_quote(qid,principal,market,permitted);
  IF due > 0 THEN RETURN due; END IF;
  IF due IS DISTINCT FROM 0 OR NOT EXISTS (
    SELECT FROM billing.package_confirmed_prices p
    JOIN billing.package_deals d ON (d.id,d.revision)=(p.coupon_id,p.coupon_revision)
    WHERE p.selection_id=qid AND p.total_minor=0 AND d.bps=10000 AND d.kind='coupon'
  ) THEN RAISE EXCEPTION 'DISCOUNT_NOT_CONFIRMED'; END IF;

  SELECT count(*), count(a.source_line) INTO line_count,granted
    FROM billing.package_selection_lines l
    LEFT JOIN billing.package_activations a ON a.selection_id=l.selection_id
      AND a.source_line=l.source_line AND a.evidence_id=l.source_line
    WHERE l.selection_id=qid;
  IF line_count=0 THEN RAISE EXCEPTION 'PACKAGE_EMPTY'; END IF;
  IF existing THEN
    IF granted=line_count THEN RETURN 0; END IF;
    RAISE EXCEPTION 'PACKAGE_ACTIVATION_CONFLICT';
  END IF;

  -- The unique immutable selection line is the evidence for a full waiver.
  -- Existing triggers check eligibility again and record duration and rights.
  INSERT INTO billing.package_activations(selection_id,source_line,evidence_id)
    SELECT qid,l.source_line,l.source_line
    FROM billing.package_selection_lines l WHERE l.selection_id=qid ORDER BY l.source_line;
  GET DIAGNOSTICS granted = ROW_COUNT;
  IF granted<>line_count THEN RAISE EXCEPTION 'PACKAGE_ACTIVATION_CONFLICT'; END IF;
  RETURN 0;
END $checkout$;
REVOKE ALL ON FUNCTION billing.confirm_package_checkout(uuid,uuid,text,uuid[])
  FROM PUBLIC,anon,authenticated,service_role;

-- Student confirmation is limited to a fully waived quote. No client grants here.
CREATE FUNCTION public.package_discount_confirm(quote_id uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $waive$
DECLARE
  actor uuid:=auth.uid();
  claims jsonb:=auth.jwt();
  proof jsonb;
  market text;
  shown bigint;
  permitted uuid[];
BEGIN
  IF actor IS NULL OR claims->>'role' IS DISTINCT FROM 'authenticated'
     OR coalesce(claims->>'is_anonymous','false')<>'false'
  THEN RAISE EXCEPTION 'PACKAGE_ACCOUNT_REQUIRED' USING ERRCODE='42501'; END IF;
  PERFORM billing.commerce_assert_identity(actor);
  IF billing.commercial_account_allowed(actor) IS NOT TRUE
  THEN RAISE EXCEPTION 'PACKAGE_ACCOUNT_REQUIRED' USING ERRCODE='42501'; END IF;

  PERFORM pg_advisory_xact_lock(213,hashtext(quote_id::text));
  SELECT q.region,q.shown_minor,q.allocation INTO market,shown,proof
    FROM billing.package_quotes q WHERE q.id=quote_id AND q.buyer=actor FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'QUOTE_UNAVAILABLE'; END IF;
  -- Fail before recording a use, and roll back if the recomputed amount differs.
  IF shown IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'PACKAGE_SALES_PAUSED'; END IF;
  -- A confirmed right survives a later price or content change. For a new
  -- claim the quote must match the issued edition. Checkout also pins it
  -- against the active catalogue after locking the chosen packages.
  IF NOT EXISTS (SELECT FROM billing.package_confirmed_prices WHERE selection_id=quote_id) THEN
    PERFORM billing.require_issued_package_card(proof);
    -- Identity validation holds the buyer lock through commit. A second
    -- quote for this card and beneficiary must not spend another use.
    IF jsonb_array_length(proof)=1 AND EXISTS (
      SELECT FROM billing.package_confirmed_prices p
      JOIN billing.package_selections prior ON prior.id=p.selection_id
      JOIN billing.package_activations a ON a.selection_id=prior.id AND a.evidence_id=a.source_line
      JOIN billing.package_chosen_terms taken ON taken.selection_id=a.selection_id AND taken.source_line=a.source_line
      WHERE p.coupon_id=(proof#>>'{0,coupon,id}')::uuid AND p.total_minor=0
        AND prior.buyer=actor AND prior.id<>quote_id AND taken.beneficiary=(proof#>>'{0,beneficiaryId}')::uuid
    ) THEN RAISE EXCEPTION 'COUPON_UNAVAILABLE'; END IF;
  END IF;
  permitted:=array_prepend(actor,ARRAY(
    SELECT k.id FROM public.kids_profiles k WHERE k.parent_id=actor
      AND curriculum_private.child_allowed(actor,k.id) IS TRUE
  ));
  IF billing.confirm_package_checkout(quote_id,actor,market,permitted) IS DISTINCT FROM 0
  THEN RAISE EXCEPTION 'PACKAGE_SALES_PAUSED'; END IF;
  RETURN quote_id;
END $waive$;
REVOKE ALL ON FUNCTION public.package_discount_confirm(uuid)
  FROM PUBLIC,anon,authenticated,service_role;

-- Prepare one fully waived selection. The client supplies a card code and optional recipient, never the
-- price, region, purchaser, or number of redemptions. Nothing is reserved here.
CREATE FUNCTION public.package_discount_prepare(
  card_code text, recipient_id uuid
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $prepare$
DECLARE
  actor uuid:=auth.uid();
  claims jsonb:=auth.jwt();
  card billing.package_deals%ROWTYPE;
  edition billing.package_editor_events%ROWTYPE;
  offer billing.package_quotes%ROWTYPE;
  price jsonb;
  input_code text;
  base bigint;
  proof jsonb;
  at_time timestamptz;
  activated boolean;
  selected_package uuid;
  selected_revision integer;
  audience text;
  children jsonb;
BEGIN
  IF actor IS NULL OR claims->>'role' IS DISTINCT FROM 'authenticated'
     OR coalesce(claims->>'is_anonymous','false')<>'false'
  THEN RAISE EXCEPTION 'PACKAGE_ACCOUNT_REQUIRED' USING ERRCODE='42501'; END IF;
  PERFORM billing.commerce_assert_identity(actor);
  IF billing.commercial_account_allowed(actor) IS NOT TRUE
  THEN RAISE EXCEPTION 'PACKAGE_ACCOUNT_REQUIRED' USING ERRCODE='42501'; END IF;
  IF card_code IS NULL OR octet_length(card_code)>80
  THEN RAISE EXCEPTION 'COUPON_UNAVAILABLE'; END IF;
  input_code:=upper(btrim(card_code));
  IF input_code !~ '^[A-F0-9]{32}$' THEN RAISE EXCEPTION 'COUPON_UNAVAILABLE'; END IF;

  -- Resolve the edition from the immutable issue event, never a client price or market.
  SELECT d.* INTO card FROM billing.package_deals d
    JOIN billing.package_discount_events e ON e.deal_id=d.id AND e.revision=d.revision
    WHERE d.code=input_code AND e.command->>'action'='issue' AND d.bps=10000 AND d.kind='coupon'
      AND d.package_ids=ARRAY[(e.command->>'packageId')::uuid]
      AND d.term=e.command->>'term' AND d.region=e.command->>'market'
      AND (d.recipient IS NULL OR (d.recipient=actor AND coalesce(recipient_id,actor)=actor));
  IF NOT FOUND THEN RAISE EXCEPTION 'COUPON_UNAVAILABLE'; END IF;
  selected_package:=card.package_ids[1];
  SELECT (e.command->>'revision')::integer INTO STRICT selected_revision
    FROM billing.package_discount_events e WHERE e.deal_id=card.id AND e.revision=card.revision;
  SELECT * INTO STRICT edition FROM billing.package_editor_events
    WHERE package_id=selected_package AND revision=selected_revision;

  IF recipient_id IS NULL THEN
    audience:=CASE WHEN billing.package_is_family(edition.document) OR card.recipient IS NOT NULL
      THEN 'self' ELSE billing.package_audience(edition.document) END;
    IF audience IN ('child','either') THEN
      -- A stopped card can still recover a completed activation for this account.
      IF NOT EXISTS (SELECT FROM billing.package_active_deals(clock_timestamp()) d
          WHERE d.id=card.id AND d.revision=card.revision
          AND (d.max_uses IS NULL OR d.max_uses>(SELECT count(*) FROM billing.package_confirmed_prices p WHERE p.coupon_id=d.id)))
         AND NOT EXISTS (SELECT FROM billing.package_confirmed_prices p
           JOIN billing.package_selections s ON s.id=p.selection_id
           JOIN billing.package_activations a ON a.selection_id=s.id AND a.evidence_id=a.source_line
           WHERE p.coupon_id=card.id AND s.buyer=actor AND p.total_minor=0)
      THEN RAISE EXCEPTION 'COUPON_UNAVAILABLE'; END IF;
      SELECT coalesce(jsonb_agg(jsonb_build_object('id',k.id,'name',k.display_name)
        ORDER BY k.display_name,k.id),'[]'::jsonb) INTO children
        FROM public.kids_profiles k WHERE k.parent_id=actor
          AND curriculum_private.child_allowed(actor,k.id) IS TRUE;
      IF audience='child' OR children<>'[]'::jsonb THEN
        RETURN jsonb_build_object('kind','choose','children',children,'allowSelf',audience='either');
      END IF;
    END IF;
    recipient_id:=actor;
  END IF;
  IF billing.package_recipient_ok(actor,recipient_id,edition.document) IS NOT TRUE
     OR (recipient_id<>actor AND NOT EXISTS(SELECT FROM public.kids_profiles
       WHERE id=recipient_id AND parent_id=actor))
  THEN RAISE EXCEPTION 'INVALID_BENEFICIARY'; END IF;

  PERFORM pg_advisory_xact_lock(218,hashtext(actor::text||':'||card.id::text||':'||recipient_id::text));
  at_time:=clock_timestamp();
  SELECT q.* INTO offer FROM billing.package_quotes q
    JOIN billing.package_confirmed_prices p ON p.selection_id=q.id
    JOIN billing.package_activations a ON a.selection_id=q.id AND a.evidence_id=a.source_line
    WHERE q.buyer=actor AND p.coupon_id=card.id AND p.coupon_revision=card.revision
      AND q.region=card.region AND p.total_minor=0 AND jsonb_array_length(q.allocation)=1
      AND q.allocation#>>'{0,beneficiaryId}'=recipient_id::text
      AND q.allocation#>>'{0,packageId}'=selected_package::text
      AND q.allocation#>>'{0,revision}'=selected_revision::text
    ORDER BY q.created_at DESC,q.id LIMIT 1;
  activated:=FOUND;
  IF activated THEN
    base:=(offer.allocation#>>'{0,original}')::bigint;
  ELSE
    IF NOT EXISTS(SELECT FROM billing.package_active_deals(at_time) d
      WHERE d.id=card.id AND d.revision=card.revision)
      OR (card.max_uses IS NOT NULL AND card.max_uses<=(SELECT count(*) FROM
        billing.package_confirmed_prices WHERE coupon_id=card.id))
    THEN RAISE EXCEPTION 'COUPON_UNAVAILABLE'; END IF;
    SELECT p INTO price FROM jsonb_array_elements(billing.package_catalog(card.region)) c
      CROSS JOIN LATERAL jsonb_array_elements(c#>'{draft,prices}') p
      WHERE c->>'packageId'=selected_package::text AND (c->>'revision')::integer=selected_revision
        AND p->>'term'=card.term AND p->>'market'=card.region
        AND p->>'currency'=CASE WHEN card.region='EG' THEN 'EGP' ELSE 'USD' END;
    IF NOT FOUND THEN RAISE EXCEPTION 'DISCOUNT_EDITION_CHANGED'; END IF;
    IF billing.package_is_family(edition.document) AND billing.package_family_active(actor)
      OR (card.term='permanent' AND EXISTS(SELECT FROM jsonb_array_elements_text(edition.document->'courses') course
        WHERE billing.package_owned(actor,recipient_id,course)))
    THEN RAISE EXCEPTION 'ALREADY_OWNED'; END IF;
    base:=(price->>'amountMinor')::bigint;
    IF base IS NULL OR base<=0 THEN RAISE EXCEPTION 'PRICE_UNAVAILABLE'; END IF;
    proof:=jsonb_build_array(jsonb_build_object('packageId',selected_package,'revision',selected_revision,
      'term',card.term,'beneficiaryId',recipient_id,'original',base,'bundle',NULL,'bundleOff',0,
      'coupon',jsonb_build_object('id',card.id,'revision',card.revision),
      'couponOff',base,'final',0,'renewal',NULL,'afterCoupon',NULL));
    PERFORM billing.require_issued_package_card(proof);
    SELECT q.* INTO offer FROM billing.package_quotes q WHERE q.buyer=actor
      AND q.region=card.region AND q.shown_minor=0 AND q.allocation=proof AND q.expires_at>at_time
      ORDER BY q.created_at DESC,q.id LIMIT 1;
    IF NOT FOUND THEN
      INSERT INTO billing.package_quotes(id,buyer,region,allocation,shown_minor,created_at,expires_at)
        VALUES(gen_random_uuid(),actor,card.region,proof,0,at_time,least(card.ends_at,at_time+interval '15 minutes'))
        RETURNING * INTO offer;
    END IF;
  END IF;
  RETURN jsonb_build_object('kind',CASE WHEN activated THEN 'activated' ELSE 'preview' END,'quoteId',offer.id,'activated',activated,
    'name',edition.document->>'name','beneficiaryId',recipient_id,'term',card.term,
    'family',billing.package_is_family(edition.document),
    'recipientName',CASE WHEN recipient_id<>actor THEN (
      SELECT k.display_name FROM public.kids_profiles k WHERE k.id=recipient_id AND k.parent_id=actor) END,
    'names',coalesce((SELECT jsonb_object_agg(t.key,t.value->>'name') FROM jsonb_each(
      coalesce(edition.document->'translations','{}'::jsonb)) t
      WHERE t.key IN ('ar-EG','ar-MSA','ar-Gulf','en') AND btrim(t.value->>'name')<>''),'{}'::jsonb),
    'originalMinor',base,'discountMinor',base,'totalMinor',0,
    'currency',CASE WHEN card.region='EG' THEN 'EGP' ELSE 'USD' END,
    'expiresAt',CASE WHEN NOT activated THEN offer.expires_at END);
END $prepare$;
REVOKE ALL ON FUNCTION public.package_discount_prepare(text,uuid)
  FROM PUBLIC,anon,authenticated,service_role;
