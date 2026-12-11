-- Durable Codex consent shares the owner-scoped listing and the existing
-- per-operation approval checks. Ordinary entries retain their 31-day bound.
CREATE FUNCTION public.mcp_change_connection(p_action text, p_key text, p_user uuid,
  p_generation integer, p_payload jsonb DEFAULT '{}'::jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, mcp_private AS $$
DECLARE current_grant mcp_private.entries%ROWTYPE;
BEGIN
  IF NOT billing.is_service_role_caller() THEN RAISE EXCEPTION 'MCP_SERVICE_REQUIRED'; END IF;
  IF p_user IS NULL OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9_-]{43}$' OR p_generation IS NULL
    OR p_generation < 0 THEN RETURN false; END IF;
  IF p_action = 'open' THEN
    IF p_generation <> 0 OR p_payload->>'clientId' IS DISTINCT FROM 'masaarat-codex'
      OR p_payload->>'generation' IS DISTINCT FROM '0'
      OR NOT (p_payload ?& ARRAY['secret','scopes','sessionId','resource']) THEN RETURN false; END IF;
    INSERT INTO mcp_private.entries(namespace,key,user_id,payload,expires_at)
      VALUES ('grant',p_key,p_user,p_payload,'infinity');
    RETURN true;
  END IF;
  SELECT * INTO current_grant FROM mcp_private.entries WHERE namespace='grant' AND key=p_key
    AND user_id=p_user AND consumed_at IS NULL AND expires_at='infinity' FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF p_action IN ('reserve','publish','release','reject') AND
    coalesce(p_payload->>'lease','') !~ '^[A-Za-z0-9_-]{43}$' THEN RETURN false; END IF;
  IF p_action IN ('publish','release','reject') AND
    (current_grant.payload->>'lease' IS DISTINCT FROM p_payload->>'lease'
    OR (current_grant.payload->>'generation')::int <> p_generation) THEN RETURN false; END IF;
  IF p_action='reserve' AND (current_grant.payload->>'generation')::int < p_generation THEN RETURN false; END IF;
  IF p_action IN ('close','reject') OR (p_action='reserve' AND
     (current_grant.payload->>'generation')::int > p_generation) THEN
    -- A second authentic use closes only this family. Erase the provider
    -- credential immediately and leave the expired record to normal pruning.
    UPDATE mcp_private.entries SET consumed_at=now(),expires_at=now(),payload=payload-'secret'
      WHERE namespace='grant' AND key=p_key;
    RETURN p_action IN ('close','reject');
  ELSIF p_action='reserve' THEN
    IF (current_grant.payload->>'leaseUntil')::timestamptz > now() THEN RETURN false; END IF;
    UPDATE mcp_private.entries SET payload=payload || jsonb_build_object(
      'lease',p_payload->>'lease','leaseUntil',now()+interval '60 seconds')
      WHERE namespace='grant' AND key=p_key;
    RETURN true;
  ELSIF p_action='release' THEN
    UPDATE mcp_private.entries SET payload=payload-'lease'-'leaseUntil' WHERE namespace='grant' AND key=p_key;
    RETURN true;
  ELSIF p_action='publish'
    AND (current_grant.payload->>'generation')::int = p_generation AND jsonb_typeof(p_payload->'secret')='string' THEN
    UPDATE mcp_private.entries SET payload=(payload-'lease'-'leaseUntil') ||
      jsonb_build_object('generation',p_generation+1,'secret',p_payload->'secret')
      WHERE namespace='grant' AND key=p_key;
    RETURN true;
  END IF;
  RETURN false;
END $$;
REVOKE ALL ON FUNCTION public.mcp_change_connection(text,text,uuid,integer,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.mcp_change_connection(text,text,uuid,integer,jsonb) TO service_role;
