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
