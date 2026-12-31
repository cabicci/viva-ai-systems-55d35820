-- Isolated proposal. No application role has execution permission in this version.
CREATE TABLE billing.package_discount_events (
  request_id uuid PRIMARY KEY,
  author_id uuid NOT NULL,
  command jsonb NOT NULL,
  deal_id uuid NOT NULL,
  revision integer NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(deal_id,revision),
  FOREIGN KEY(deal_id,revision) REFERENCES billing.package_deals(id,revision)
);
ALTER TABLE billing.package_discount_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON billing.package_discount_events FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER immutable_discount_events BEFORE UPDATE OR DELETE OR TRUNCATE
  ON billing.package_discount_events FOR EACH STATEMENT EXECUTE FUNCTION billing.package_editor_immutable();

-- Reused at the student quote and confirmation boundaries. The issue event
-- holds the original package edition. No edits to the installed pricing reader.
CREATE FUNCTION billing.require_issued_package_card(allocation jsonb) RETURNS void
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $edition$
BEGIN
  IF EXISTS (
    SELECT FROM jsonb_array_elements(allocation) line
    WHERE line#>>'{coupon,id}' IS NOT NULL AND NOT EXISTS (
      SELECT FROM billing.package_discount_events e
      WHERE e.deal_id=(line#>>'{coupon,id}')::uuid
        AND e.revision=(line#>>'{coupon,revision}')::integer
        AND e.command->>'action'='issue'
        AND e.command->>'packageId'=line->>'packageId'
        AND e.command->>'revision'=line->>'revision'
    )
  ) THEN RAISE EXCEPTION 'DISCOUNT_EDITION_CHANGED'; END IF;
END $edition$;
REVOKE ALL ON FUNCTION billing.require_issued_package_card(jsonb)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.package_discount_command(cmd jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $card$
DECLARE
  actor uuid := auth.uid();
  op text := cmd->>'action';
  req uuid;
  previous billing.package_discount_events%ROWTYPE;
  deal billing.package_deals%ROWTYPE;
  pid uuid;
  published billing.package_editor_events%ROWTYPE;
  at_time timestamptz;
  total integer;
BEGIN
  PERFORM billing.commerce_assert_identity(actor);
  IF auth.jwt()->>'role' IS DISTINCT FROM 'authenticated' OR
     coalesce(auth.jwt()->>'is_anonymous','false')<>'false' OR
     public.has_role(actor,'admin'::public.app_role) IS NOT TRUE OR
     (auth.jwt()->>'aal') IS DISTINCT FROM 'aal2' THEN
    RAISE EXCEPTION 'ADMIN_REQUIRED' USING ERRCODE='42501';
  END IF;
  IF jsonb_typeof(cmd) IS DISTINCT FROM 'object' OR octet_length(cmd::text)>2048
     OR op IS NULL OR op NOT IN ('list','issue','stop')
  THEN RAISE EXCEPTION 'INVALID_COMMAND'; END IF;

  IF op='list' THEN
    IF cmd-'action'<>'{}'::jsonb THEN RAISE EXCEPTION 'INVALID_COMMAND'; END IF;
    RETURN coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id',d.id,'revision',d.revision,'packageId',d.package_ids[1],
        'name',p.document->>'name','market',d.region,'term',d.term,
        'bps',d.bps,'code',d.code,'maxUses',d.max_uses,'endsAt',d.ends_at,
        'editionChanged',p.revision IS DISTINCT FROM (
          SELECT current_plan.revision FROM billing.package_editor_timeline current_plan
           WHERE current_plan.package_id=p.package_id AND current_plan.effective_at<=statement_timestamp()
           ORDER BY current_plan.revision DESC LIMIT 1),
        'enabled',d.enabled,'expired',d.ends_at<=statement_timestamp(),
        'used',(SELECT count(*) FROM billing.package_confirmed_prices q WHERE q.coupon_id=d.id)
      ) ORDER BY issuance.recorded_at DESC,d.id)
      FROM billing.package_discount_events issuance
      JOIN billing.package_editor_events p
        ON p.package_id=(issuance.command->>'packageId')::uuid
        AND p.revision=(issuance.command->>'revision')::integer
      CROSS JOIN LATERAL (SELECT * FROM billing.package_deals z
        WHERE z.id=issuance.deal_id ORDER BY z.revision DESC LIMIT 1) d
      WHERE issuance.command->>'action'='issue'
    ),'[]'::jsonb);
  END IF;

  req:=(cmd->>'requestId')::uuid;
  IF req IS NULL THEN RAISE EXCEPTION 'INVALID_COMMAND'; END IF;
  PERFORM pg_advisory_xact_lock(217,hashtext(req::text));
  SELECT * INTO previous FROM billing.package_discount_events WHERE request_id=req;
  IF FOUND THEN
    IF previous.author_id<>actor OR previous.command<>cmd THEN
      RAISE EXCEPTION 'DISCOUNT_REQUEST_CONFLICT';
    END IF;
    RETURN jsonb_build_object('id',previous.deal_id,'revision',previous.revision);
  END IF;
  IF jsonb_typeof(cmd->'revision') IS DISTINCT FROM 'number'
    OR cmd->>'revision' !~ '^[1-9][0-9]*$'
  THEN RAISE EXCEPTION 'INVALID_COMMAND'; END IF;

  IF op='issue' THEN
    IF cmd-ARRAY['action','packageId','revision','market','term','bps','maxUses','endsAt','requestId']<>'{}'::jsonb
      OR jsonb_typeof(cmd->'maxUses') IS DISTINCT FROM 'number'
      OR jsonb_typeof(cmd->'bps') IS DISTINCT FROM 'number'
      OR cmd->>'maxUses' !~ '^[1-9][0-9]*$' OR cmd->>'bps' !~ '^[1-9][0-9]*$'
      OR cmd->>'bps'<>'10000'
      OR (cmd->>'market' IN ('EG','INTL')) IS NOT TRUE
      OR (cmd->>'term' IN ('month','year','permanent')) IS NOT TRUE
      OR (cmd->>'endsAt' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]+)?Z$') IS NOT TRUE
    THEN RAISE EXCEPTION 'INVALID_COMMAND'; END IF;
    pid:=(cmd->>'packageId')::uuid;
    IF pid IS NULL THEN RAISE EXCEPTION 'INVALID_COMMAND'; END IF;
    deal.id:=gen_random_uuid();
    deal.revision:=1;
    deal.kind:='coupon';
    deal.code:=upper(replace(gen_random_uuid()::text,'-',''));
    deal.package_ids:=ARRAY[pid];
    deal.term:=cmd->>'term';
    deal.region:=cmd->>'market';
    deal.bps:=(cmd->>'bps')::integer;
    deal.periods:=1;
    deal.enabled:=true;
    deal.max_uses:=(cmd->>'maxUses')::integer;
    deal.ends_at:=(cmd->>'endsAt')::timestamptz;
    PERFORM pg_advisory_xact_lock(216,hashtext(deal.code));
    IF EXISTS (SELECT FROM billing.package_deals z WHERE z.code=deal.code)
    THEN RAISE EXCEPTION 'DISCOUNT_CONFLICT'; END IF;
    PERFORM pg_advisory_xact_lock(211,hashtext(pid::text));
    at_time:=clock_timestamp();
    IF deal.ends_at<=at_time THEN RAISE EXCEPTION 'DISCOUNT_EXPIRED'; END IF;
    deal.starts_at:=at_time;
    SELECT * INTO published FROM billing.package_editor_timeline
      WHERE package_id=pid AND effective_at<=at_time ORDER BY revision DESC LIMIT 1;
    IF published.action IS DISTINCT FROM 'schedule' OR published.revision<>(cmd->>'revision')::integer
      OR billing.package_audience(published.document)='mixed'
    THEN RAISE EXCEPTION 'OFFER_CHANGED'; END IF;
    SELECT count(*) INTO total
    FROM jsonb_array_elements(billing.package_catalog(deal.region)) c
    CROSS JOIN LATERAL jsonb_array_elements(c#>'{draft,prices}') price
    WHERE c->>'packageId'=pid::text AND (c->>'revision')::integer=published.revision
      AND price->>'term'=deal.term AND price->>'market'=deal.region
      AND price->>'currency'=CASE WHEN deal.region='EG' THEN 'EGP' ELSE 'USD' END
      AND (price->>'amountMinor')::integer>0;
    IF total<>1 THEN RAISE EXCEPTION 'PRICE_UNAVAILABLE'; END IF;
  ELSE
    IF cmd-ARRAY['action','id','revision','requestId']<>'{}'::jsonb OR cmd->>'id' IS NULL
    THEN RAISE EXCEPTION 'INVALID_COMMAND'; END IF;
    PERFORM pg_advisory_xact_lock(214,hashtext(((cmd->>'id')::uuid)::text));
    SELECT * INTO deal FROM billing.package_deals z WHERE z.id=(cmd->>'id')::uuid
      ORDER BY z.revision DESC LIMIT 1;
    IF NOT FOUND OR NOT deal.enabled OR deal.kind<>'coupon'
      OR deal.revision<>(cmd->>'revision')::integer
      OR NOT EXISTS(SELECT FROM billing.package_discount_events e WHERE e.deal_id=deal.id AND e.revision=deal.revision)
    THEN RAISE EXCEPTION 'DISCOUNT_CHANGED'; END IF;
    deal.revision:=deal.revision+1;
    deal.enabled:=false;
  END IF;

  INSERT INTO billing.package_deals(id,revision,kind,package_ids,term,region,bps,code,recipient,starts_at,ends_at,periods,enabled,max_uses)
    VALUES(deal.id,deal.revision,deal.kind,deal.package_ids,deal.term,deal.region,deal.bps,deal.code,deal.recipient,deal.starts_at,deal.ends_at,deal.periods,deal.enabled,deal.max_uses);
  INSERT INTO billing.package_discount_events(request_id,author_id,command,deal_id,revision)
    VALUES(req,actor,cmd,deal.id,deal.revision);
  RETURN jsonb_build_object('id',deal.id,'revision',deal.revision);
END $card$;
REVOKE ALL ON FUNCTION public.package_discount_command(jsonb) FROM PUBLIC,anon,authenticated,service_role;
