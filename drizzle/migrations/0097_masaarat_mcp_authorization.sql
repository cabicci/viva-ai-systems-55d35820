-- Additive, disabled until MCP_ENABLED is explicitly configured. No existing
-- user, learning, billing, permission or provider tables are modified.
CREATE SCHEMA IF NOT EXISTS mcp_private;
REVOKE ALL ON SCHEMA mcp_private FROM PUBLIC, anon, authenticated;
CREATE TABLE mcp_private.entries (
 namespace text NOT NULL CHECK(namespace IN ('request','code','grant','approval','audit','rate')),
 key text NOT NULL CHECK(length(key) BETWEEN 32 AND 128),
 user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
 payload jsonb NOT NULL CHECK(octet_length(payload::text) <= 9000000),
 expires_at timestamptz NOT NULL,
 consumed_at timestamptz,
 PRIMARY KEY(namespace,key)
);
ALTER TABLE mcp_private.entries ENABLE ROW LEVEL SECURITY;
CREATE INDEX mcp_owner_expiry ON mcp_private.entries(user_id,expires_at);
CREATE INDEX mcp_expiry ON mcp_private.entries(expires_at);
REVOKE ALL ON mcp_private.entries FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.mcp_store(p_action text,p_namespace text,p_key text,
 p_user uuid DEFAULT NULL,p_payload jsonb DEFAULT '{}'::jsonb,p_expires timestamptz DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,mcp_private AS $$
DECLARE result jsonb; n integer;
BEGIN
 IF NOT billing.is_service_role_caller() THEN RAISE EXCEPTION 'MCP_SERVICE_REQUIRED'; END IF;
 -- Bounded opportunistic cleanup; the release runbook also schedules the
 -- service-only prune function for expiry during periods without requests.
 IF p_action='rate' THEN
  DELETE FROM mcp_private.entries WHERE (namespace,key) IN
   (SELECT namespace,key FROM mcp_private.entries WHERE expires_at<now() LIMIT 100);
 END IF;
 IF p_namespace NOT IN ('request','code','grant','approval','audit','rate') OR
    p_key IS NULL OR length(p_key) NOT BETWEEN 32 AND 128 THEN RAISE EXCEPTION 'MCP_INVALID_STORE'; END IF;
 IF p_action='create' THEN
  IF p_expires IS NULL OR p_expires<=now() OR p_expires>now()+interval '31 days' THEN RAISE EXCEPTION 'MCP_INVALID_EXPIRY'; END IF;
  INSERT INTO mcp_private.entries VALUES(p_namespace,p_key,p_user,p_payload,p_expires,NULL);
  RETURN 'true'::jsonb;
 ELSIF p_action='read' THEN
  SELECT jsonb_build_object('owner',user_id,'payload',payload,'expiresAt',expires_at,'consumed',consumed_at IS NOT NULL)
   INTO result FROM mcp_private.entries WHERE namespace=p_namespace AND key=p_key AND expires_at>now();
  RETURN result;
 ELSIF p_action='consume' THEN
  -- One atomic winner across workers; never reset a failed/ambiguous operation.
  UPDATE mcp_private.entries SET consumed_at=now() WHERE namespace=p_namespace AND key=p_key
   AND expires_at>now() AND consumed_at IS NULL AND user_id IS NOT DISTINCT FROM p_user
   RETURNING payload INTO result;
  RETURN result;
 ELSIF p_action='approve' AND p_namespace='approval' THEN
  UPDATE mcp_private.entries SET payload=jsonb_set(payload,'{approved}','true'::jsonb)
   WHERE namespace=p_namespace AND key=p_key AND user_id=p_user AND expires_at>now() AND consumed_at IS NULL;
  GET DIAGNOSTICS n=ROW_COUNT; RETURN to_jsonb(n=1);
 ELSIF p_action='revoke' AND p_namespace IN ('grant','approval') THEN
  UPDATE mcp_private.entries SET consumed_at=now() WHERE namespace=p_namespace AND key=p_key AND user_id=p_user;
  GET DIAGNOSTICS n=ROW_COUNT; RETURN to_jsonb(n=1);
 ELSIF p_action='list' AND p_namespace='grant' AND p_user IS NOT NULL THEN
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',key,'client',payload->>'clientId',
   'scopes',payload->'scopes','expiresAt',expires_at)), '[]'::jsonb) INTO result
   FROM (SELECT * FROM mcp_private.entries WHERE namespace='grant' AND user_id=p_user
    AND expires_at>now() AND consumed_at IS NULL ORDER BY expires_at DESC LIMIT 100) e;
  RETURN result;
 ELSIF p_action='rate' AND p_namespace='rate' THEN
  INSERT INTO mcp_private.entries VALUES('rate',p_key,p_user,'{"count":1}',now()+interval '1 minute',NULL)
   ON CONFLICT(namespace,key) DO UPDATE SET
    payload=CASE WHEN entries.expires_at<=now() THEN '{"count":1}'::jsonb
     ELSE jsonb_build_object('count',(entries.payload->>'count')::int+1) END,
    expires_at=CASE WHEN entries.expires_at<=now() THEN now()+interval '1 minute' ELSE entries.expires_at END
   RETURNING payload INTO result;
  RETURN to_jsonb((result->>'count')::int <= 60);
 ELSE RAISE EXCEPTION 'MCP_INVALID_STORE_ACTION'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.mcp_store(text,text,text,uuid,jsonb,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.mcp_store(text,text,text,uuid,jsonb,timestamptz) TO service_role;

CREATE FUNCTION public.mcp_session_active(p_user uuid,p_session uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NOT billing.is_service_role_caller() THEN RAISE EXCEPTION 'MCP_SERVICE_REQUIRED'; END IF;
 RETURN EXISTS(SELECT 1 FROM auth.sessions WHERE id=p_session AND user_id=p_user
  AND (not_after IS NULL OR not_after>now())) AND billing.commercial_account_allowed(p_user);
END $$;
REVOKE ALL ON FUNCTION public.mcp_session_active(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.mcp_session_active(uuid,uuid) TO service_role;

CREATE FUNCTION public.mcp_prune_expired() RETURNS integer LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,mcp_private AS $$
DECLARE n integer;
BEGIN
 IF NOT billing.is_service_role_caller() THEN RAISE EXCEPTION 'MCP_SERVICE_REQUIRED'; END IF;
 DELETE FROM mcp_private.entries WHERE (namespace,key) IN
  (SELECT namespace,key FROM mcp_private.entries WHERE expires_at<now() LIMIT 10000);
 GET DIAGNOSTICS n=ROW_COUNT; RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.mcp_prune_expired() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.mcp_prune_expired() TO service_role;
