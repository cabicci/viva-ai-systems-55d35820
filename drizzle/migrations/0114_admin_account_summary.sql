-- Read a single account. Never change the learner's existing self-service readers.
CREATE FUNCTION public.admin_account_summary(p_email text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $summary$
DECLARE
  actor uuid := auth.uid();
  account record;
  existing jsonb;
  packages jsonb;
BEGIN
  IF actor IS NULL OR (auth.jwt()->>'aal') IS DISTINCT FROM 'aal2'
     OR public.has_role(actor,'admin'::public.app_role) IS NOT TRUE THEN
    RAISE EXCEPTION 'ADMIN_REQUIRED' USING ERRCODE='42501';
  END IF;
  IF p_email IS NULL OR length(btrim(p_email)) NOT BETWEEN 3 AND 320 THEN
    RAISE EXCEPTION 'EMAIL_REQUIRED';
  END IF;
  BEGIN
    SELECT u.id,u.email,u.email_confirmed_at,u.banned_until
    INTO STRICT account FROM auth.users u
    WHERE lower(u.email)=lower(btrim(p_email)) AND u.deleted_at IS NULL;
  EXCEPTION WHEN no_data_found THEN
    RETURN NULL;
  END;
  -- Return a positive empty result only when both projections succeed.
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'kind',s.item->>'kind','product',s.item->>'product','targets',s.item->'targets',
    'status',CASE
      WHEN s.item->>'sourceStatus' IN ('revoked','refunded') THEN 'revoked'
      WHEN s.item->>'sourceStatus'='held' THEN 'held'
      WHEN s.item->>'sourceStatus' IN ('pending_acceptance','pending') THEN 'pending'
      WHEN (s.item->>'accessUntil')::timestamptz<=now() THEN 'ended'
      WHEN (s.item->>'startsAt')::timestamptz>now() THEN 'scheduled'
      WHEN s.item->>'eligible'='true' THEN 'active' ELSE 'inactive' END,
    'startsAt',s.item->'startsAt','endsAt',s.item->'accessUntil',
    'permanent',s.item->'isLifetime','child',s.item->>'beneficiary' IS NOT NULL
  ) ORDER BY s.item->>'startsAt' DESC NULLS LAST, s.item->>'sourceKey'),'[]'::jsonb)
    INTO existing FROM billing.subscription_display_sources(account.id) s
    WHERE s.owner_id=account.id;

  WITH recipients AS (
    SELECT account.id AS id
    UNION ALL SELECT k.id FROM public.kids_profiles k WHERE k.parent_id=account.id
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'kind',CASE WHEN price.coupon_id IS NOT NULL AND price.total_minor=0
      THEN 'discount_card' ELSE 'package' END,
    'product',t.document->>'name',
    'targets',jsonb_build_array(CASE WHEN p.questions>0 THEN 'questions:assistant' ELSE p.scope_key END),
    'status',CASE WHEN p.paused THEN 'paused'
      WHEN p.starts_at>statement_timestamp() THEN 'scheduled'
      WHEN p.ends_at<=statement_timestamp() THEN 'ended'
      WHEN p.starts_at IS NOT NULL AND (p.permanent OR p.ends_at IS NOT NULL) THEN 'active'
      ELSE 'inactive' END,
    'startsAt',p.starts_at,'endsAt',p.ends_at,'permanent',p.permanent,
    'child',r.id<>account.id
  ) ORDER BY p.starts_at DESC NULLS LAST,p.source_line,p.scope_key,p.cycle),'[]'::jsonb)
    INTO packages FROM recipients r
    CROSS JOIN LATERAL billing.package_periods(account.id,r.id) p
    JOIN billing.package_chosen_terms t ON t.source_line=p.source_line AND t.beneficiary=r.id
    JOIN billing.package_confirmed_prices price ON price.selection_id=t.selection_id;
  RETURN jsonb_build_object('email',account.email,
    'status',CASE WHEN account.banned_until>now() THEN 'blocked'
      WHEN account.email_confirmed_at IS NULL THEN 'unconfirmed' ELSE 'registered' END,
    'packagesLimited',coalesce(account.banned_until>now(),false)
      OR billing.commercial_account_allowed(account.id) IS NOT TRUE
      OR EXISTS(SELECT FROM public.kids_profiles k WHERE k.parent_id=account.id
        AND curriculum_private.child_allowed(account.id,k.id) IS NOT TRUE),
    'sources',packages||existing);
END;
$summary$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.admin_account_summary(text) FROM PUBLIC,anon,authenticated,service_role;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.admin_account_summary(text) TO authenticated;
