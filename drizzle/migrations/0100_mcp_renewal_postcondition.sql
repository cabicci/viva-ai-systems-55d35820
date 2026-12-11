DO $verify$
DECLARE target regprocedure := to_regprocedure('public.mcp_change_connection(text,text,uuid,integer,jsonb)');
BEGIN
  IF target IS NULL THEN RAISE EXCEPTION 'Missing MCP renewal function'; END IF;
  IF NOT (SELECT prosecdef FROM pg_catalog.pg_proc WHERE oid = target)
     OR has_function_privilege('anon', target, 'EXECUTE')
     OR has_function_privilege('authenticated', target, 'EXECUTE')
     OR NOT has_function_privilege('service_role', target, 'EXECUTE')
     OR EXISTS (SELECT 1 FROM pg_catalog.pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl, acldefault('f',p.proowner))) a WHERE p.oid = target AND a.grantee = 0 AND a.privilege_type = 'EXECUTE')
  THEN RAISE EXCEPTION 'Unexpected MCP renewal privileges'; END IF;
END $verify$;