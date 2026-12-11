DO $verify$
BEGIN
  IF to_regnamespace('mcp_private') IS NULL OR to_regclass('mcp_private.entries') IS NULL THEN
    RAISE EXCEPTION 'MCP private storage missing';
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='mcp_private.entries'::regclass) THEN
    RAISE EXCEPTION 'MCP storage row security disabled';
  END IF;
  IF has_table_privilege('anon','mcp_private.entries','SELECT,INSERT,UPDATE,DELETE')
     OR has_table_privilege('authenticated','mcp_private.entries','SELECT,INSERT,UPDATE,DELETE')
     OR has_schema_privilege('anon','mcp_private','USAGE')
     OR has_schema_privilege('authenticated','mcp_private','USAGE') THEN
    RAISE EXCEPTION 'Client access to MCP storage';
  END IF;
  IF has_function_privilege('anon','public.mcp_store(text,text,text,uuid,jsonb,timestamptz)','EXECUTE')
     OR has_function_privilege('authenticated','public.mcp_store(text,text,text,uuid,jsonb,timestamptz)','EXECUTE')
     OR NOT has_function_privilege('service_role','public.mcp_store(text,text,text,uuid,jsonb,timestamptz)','EXECUTE')
     OR has_function_privilege('anon','public.mcp_session_active(uuid,uuid)','EXECUTE')
     OR has_function_privilege('authenticated','public.mcp_session_active(uuid,uuid)','EXECUTE')
     OR NOT has_function_privilege('service_role','public.mcp_session_active(uuid,uuid)','EXECUTE')
     OR has_function_privilege('anon','public.mcp_prune_expired()','EXECUTE')
     OR has_function_privilege('authenticated','public.mcp_prune_expired()','EXECUTE')
     OR NOT has_function_privilege('service_role','public.mcp_prune_expired()','EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected MCP function privileges';
  END IF;
END $verify$;