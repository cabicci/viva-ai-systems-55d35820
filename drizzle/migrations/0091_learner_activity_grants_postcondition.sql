DO $verify$
DECLARE
  client_role text;
  target text;
BEGIN
  IF has_function_privilege('anon','public.increment_user_activity_time(integer)','EXECUTE')
     OR has_function_privilege('authenticated','public.increment_user_activity_time(integer)','EXECUTE')
     OR NOT has_function_privilege('service_role','public.increment_user_activity_time(integer)','EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected activity time writer privileges';
  END IF;
  FOREACH target IN ARRAY ARRAY['public.user_activity_time','public.user_streaks','public.user_mission_state'] LOOP
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid=target::regclass)
       OR has_table_privilege('anon',target,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES')
       OR NOT has_table_privilege('authenticated',target,'SELECT') THEN
      RAISE EXCEPTION 'Unexpected reader privileges or row security on %',target;
    END IF;
    FOREACH client_role IN ARRAY ARRAY['anon','authenticated'] LOOP
      IF has_table_privilege(client_role,target,'TRUNCATE,TRIGGER,REFERENCES') THEN
        RAISE EXCEPTION 'Unexpected administrative privileges on %',target;
      END IF;
    END LOOP;
    IF target='public.user_mission_state' THEN
      IF NOT (has_table_privilege('authenticated',target,'INSERT')
              AND has_table_privilege('authenticated',target,'UPDATE')
              AND has_table_privilege('authenticated',target,'DELETE')) THEN
        RAISE EXCEPTION 'Personal mission writing privileges missing';
      END IF;
    ELSIF has_any_column_privilege('authenticated',target,'INSERT,UPDATE')
          OR has_table_privilege('authenticated',target,'DELETE') THEN
      RAISE EXCEPTION 'Unexpected statistics writer privileges on %',target;
    END IF;
  END LOOP;
  IF (SELECT count(*) FROM pg_policies WHERE schemaname='public' AND
       ((tablename='user_mission_state' AND policyname IN ('ums_select_own','ums_insert_own','ums_update_own','ums_delete_own'))
        OR (tablename='user_streaks' AND policyname='ustk_select_own')
        OR (tablename='user_activity_time' AND policyname='uat_select_own'))) <> 6 THEN
    RAISE EXCEPTION 'Required owner policies missing';
  END IF;
END $verify$;