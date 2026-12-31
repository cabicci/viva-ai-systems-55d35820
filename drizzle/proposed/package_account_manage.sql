-- One atomic statement for the managed migration following 0104.
DO $install_account_manage$
BEGIN
  PERFORM pg_catalog.set_config('lock_timeout','2s',true);
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_namespace WHERE nspname='billing' AND nspowner=current_user::regrole)
    OR 7<>(SELECT count(*) FROM pg_catalog.pg_proc WHERE proowner=current_user::regrole AND oid IN (
      'public.package_account_read()'::regprocedure,
      'billing.package_account_snapshot(uuid)'::regprocedure,
      'billing.package_memberships(uuid,uuid)'::regprocedure,
      'billing.package_previous_approvals(uuid)'::regprocedure,
      'billing.package_membership_change(uuid,text,text,text,uuid)'::regprocedure,
      'billing.package_disputed(uuid)'::regprocedure,
      'billing.rename_package_path(uuid,uuid,text)'::regprocedure))
    OR NOT EXISTS(SELECT FROM billing.package_order_control WHERE singleton AND enabled=false)
    OR pg_catalog.to_regprocedure('public.package_account_manage(jsonb)') IS NOT NULL
  THEN RAISE EXCEPTION 'ACCOUNT_MANAGE_BASELINE'; END IF;

CREATE FUNCTION public.package_account_manage(cmd jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $manage$
DECLARE
  actor uuid := auth.uid();
  claims jsonb := auth.jwt();
  verb text := cmd->>'action';
  line_ref text := cmd->>'ref';
  target_line uuid;
  v_selection uuid;
  v_recipient uuid;
  -- Match String.trim() in the account, including non-breaking spaces.
  trim_chars constant text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  new_title text;
  old_title text;
  result jsonb;
BEGIN
  IF actor IS NULL OR claims->>'role' IS DISTINCT FROM 'authenticated'
     OR coalesce(claims->>'is_anonymous','false')<>'false'
  THEN RAISE EXCEPTION 'PACKAGE_ACCOUNT_REQUIRED' USING ERRCODE='42501'; END IF;
  PERFORM billing.commerce_assert_identity(actor);
  IF billing.commercial_account_allowed(actor) IS NOT TRUE
  THEN RAISE EXCEPTION 'PACKAGE_ACCOUNT_REQUIRED' USING ERRCODE='42501'; END IF;

  IF jsonb_typeof(cmd) IS DISTINCT FROM 'object'
     OR (verb IN ('read','rename','accept','stop')) IS NOT TRUE
  THEN RAISE EXCEPTION 'PACKAGE_ACCOUNT_COMMAND'; END IF;

  IF verb='read' THEN
    IF cmd-'action'<>'{}'::jsonb THEN RAISE EXCEPTION 'PACKAGE_ACCOUNT_COMMAND'; END IF;

    -- The existing projection is the visibility boundary, including empty accounts.
    -- A permanent card can contain several courses in one activated line.
    WITH snapshot AS MATERIALIZED (
      SELECT billing.package_account_snapshot(actor) AS payload
    ), visible AS MATERIALIZED (
      SELECT i.item->>'ref' AS ref, g.pos AS group_pos, i.pos AS item_pos,
             i.item->'renewal' AS renewal
      FROM snapshot s
      CROSS JOIN LATERAL jsonb_array_elements(s.payload->'groups') WITH ORDINALITY g(grp,pos)
      CROSS JOIN LATERAL jsonb_array_elements(g.grp->'items') WITH ORDINALITY i(item,pos)
    ), owned AS MATERIALIZED (
      SELECT v.*,t.beneficiary,t.selection_id,
             t.term='permanent' AND l.selection_id IS NOT NULL
               AND NOT billing.package_disputed(t.source_line) AS can_name,
             jsonb_array_length(t.document->'courses') AS course_count
      FROM billing.package_selections s
      JOIN billing.package_chosen_terms t ON t.selection_id=s.id
      JOIN billing.package_activations a ON (a.selection_id,a.source_line)=(s.id,t.source_line)
      JOIN visible v ON v.ref=billing.package_membership_key(actor,t.source_line,0,'line',NULL)
      LEFT JOIN billing.package_path_labels l ON (l.selection_id,l.beneficiary)=(s.id,t.beneficiary)
      WHERE s.buyer=actor AND billing.package_recipient_ok(actor,t.beneficiary,t.document) IS TRUE
        AND NOT EXISTS (SELECT FROM billing.package_returned_lines z WHERE z.source_line=t.source_line)
    ), eligible AS (
      SELECT o.ref,o.group_pos,o.item_pos,o.renewal,
             o.can_name AND coalesce(sum(o.course_count) FILTER (WHERE o.can_name)
               OVER (PARTITION BY o.selection_id,o.beneficiary),0)>1 AS can_rename
      FROM owned o
    ), decisions AS MATERIALIZED (
      -- Reuse both action keys exactly as calculated by 0102/0104. Call once per
      -- recipient with renewal data, never once per line or for permanent-only accounts.
      SELECT m.item->>'ref' AS ref,m.item->>'accept' AS accept_key,m.item->>'stop' AS stop_key
      FROM (SELECT DISTINCT beneficiary FROM owned WHERE jsonb_typeof(renewal)='object') people
      CROSS JOIN LATERAL billing.package_memberships(actor,people.beneficiary) m(item)
      WHERE m.item->'activated'='true'::jsonb
    ), former AS (
      -- A former recipient stays anonymous. Refunds also invalidate withdrawal keys.
      SELECT p.item,p.pos
      FROM billing.package_previous_approvals(actor) WITH ORDINALITY p(item,pos)
      WHERE NOT EXISTS (
        SELECT FROM billing.package_returned_lines z
        JOIN billing.package_activations a ON a.source_line=z.source_line
        JOIN billing.package_selections s ON s.id=a.selection_id
        WHERE s.buyer=actor AND billing.package_membership_key(actor,z.source_line,0,'line',NULL)=p.item->>'ref'
      )
    )
    SELECT jsonb_build_object(
      'account',s.payload,
      'actions',coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'ref',e.ref,'rename',e.can_rename,'accept',d.accept_key,'stop',d.stop_key
        ) ORDER BY e.group_pos,e.item_pos)
        FROM eligible e LEFT JOIN decisions d ON d.ref=e.ref AND jsonb_typeof(e.renewal)='object'
      ),'[]'::jsonb),
      'previous',coalesce((SELECT jsonb_agg(jsonb_build_object(
        'ref',f.item->>'ref','stop',f.item->>'stop','approvedAt',f.item->>'approvedAt'
      ) ORDER BY f.pos) FROM former f),'[]'::jsonb)
    ) INTO result FROM snapshot s;
    RETURN result;
  END IF;

  IF jsonb_typeof(cmd->'ref') IS DISTINCT FROM 'string' OR line_ref !~ '^[0-9a-f]{64}$'
  THEN RAISE EXCEPTION 'PACKAGE_ACCOUNT_COMMAND'; END IF;
  IF verb='rename' THEN
    new_title:=btrim(cmd->>'title',trim_chars);
    IF (cmd-ARRAY['action','ref','title','expectedPath'])<>'{}'::jsonb
       OR jsonb_typeof(cmd->'title') IS DISTINCT FROM 'string'
       OR coalesce(jsonb_typeof(cmd->'expectedPath'),'missing') NOT IN ('string','null')
       OR length(new_title)>48 OR new_title ~ '[[:cntrl:]]'
    THEN RAISE EXCEPTION 'PATH_UNAVAILABLE'; END IF;
  ELSIF (cmd-ARRAY['action','ref','actionKey','requestId'])<>'{}'::jsonb
     OR jsonb_typeof(cmd->'actionKey') IS DISTINCT FROM 'string'
     OR cmd->>'actionKey' !~ '^[0-9a-f]{64}$'
     OR jsonb_typeof(cmd->'requestId') IS DISTINCT FROM 'string'
     OR cmd->>'requestId' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  THEN RAISE EXCEPTION 'PACKAGE_ACCOUNT_COMMAND'; END IF;

  -- Resolve only immutable facts before locking. A waiver and a paid purchase
  -- share this activation proof. Do not require a payment order for a waiver.
  SELECT t.source_line,t.selection_id,t.beneficiary INTO target_line,v_selection,v_recipient
  FROM billing.package_selections s
  JOIN billing.package_chosen_terms t ON t.selection_id=s.id
  JOIN billing.package_activations a ON (a.selection_id,a.source_line)=(s.id,t.source_line)
  WHERE s.buyer=actor AND (t.term='permanent')=(verb='rename')
    AND billing.package_membership_key(actor,t.source_line,0,'line',NULL)=line_ref;
  IF NOT FOUND THEN
    IF verb='rename' THEN RAISE EXCEPTION 'PATH_UNAVAILABLE'; END IF;
    RAISE EXCEPTION 'RENEWAL_UNAVAILABLE';
  END IF;

  -- Same order as activation, refunds and card disputes.
  PERFORM pg_advisory_xact_lock(215,hashtext(actor::text));
  IF actor<>v_recipient THEN PERFORM pg_advisory_xact_lock(215,hashtext(v_recipient::text)); END IF;
  IF EXISTS (SELECT FROM billing.package_returned_lines z WHERE z.source_line=target_line)
     OR (verb<>'stop' AND (
       billing.package_disputed(target_line)
       OR NOT EXISTS (
         SELECT FROM billing.package_chosen_terms t WHERE t.source_line=target_line
           AND billing.package_recipient_ok(actor,v_recipient,t.document) IS TRUE
           AND (v_recipient=actor OR EXISTS (
             SELECT FROM public.kids_profiles k WHERE k.id=v_recipient AND k.parent_id=actor
           ))
       )
     ))
  THEN
    IF verb='rename' THEN RAISE EXCEPTION 'PATH_UNAVAILABLE'; END IF;
    RAISE EXCEPTION 'RENEWAL_UNAVAILABLE';
  END IF;

  IF verb='rename' THEN
    SELECT l.label INTO old_title FROM billing.package_path_labels l
      WHERE l.selection_id=v_selection AND l.beneficiary=v_recipient FOR UPDATE;
    IF NOT FOUND OR NOT EXISTS (
      SELECT FROM billing.package_chosen_terms t
      JOIN billing.package_activations a ON (a.selection_id,a.source_line)=(t.selection_id,t.source_line)
      WHERE t.selection_id=v_selection AND t.beneficiary=v_recipient AND t.term='permanent'
        AND billing.package_recipient_ok(actor,v_recipient,t.document) IS TRUE
        AND NOT billing.package_disputed(t.source_line)
        AND NOT EXISTS (SELECT FROM billing.package_returned_lines z WHERE z.source_line=t.source_line)
      HAVING sum(jsonb_array_length(t.document->'courses'))>1
    ) THEN RAISE EXCEPTION 'PATH_UNAVAILABLE'; END IF;
    IF nullif(btrim(old_title,trim_chars),'') IS DISTINCT FROM (cmd->>'expectedPath') THEN RAISE EXCEPTION 'PATH_CHANGED'; END IF;
    PERFORM billing.rename_package_path(v_selection,v_recipient,new_title);
  ELSE
    -- The existing command verifies the exact offer/version and request replay.
    -- Stop remains available to the buyer after a child leaves the household.
    PERFORM billing.package_membership_change(actor,line_ref,cmd->>'actionKey',verb,(cmd->>'requestId')::uuid);
  END IF;
  RETURN 'true'::jsonb;
END $manage$;
REVOKE ALL ON FUNCTION public.package_account_manage(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.package_account_manage(jsonb) TO authenticated;

  IF NOT has_function_privilege('authenticated','public.package_account_manage(jsonb)','EXECUTE')
    OR EXISTS (SELECT FROM unnest(ARRAY['anon','service_role']) r
       WHERE has_function_privilege(r,'public.package_account_manage(jsonb)','EXECUTE'))
    OR EXISTS (SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r
       WHERE has_function_privilege(r,'billing.rename_package_path(uuid,uuid,text)','EXECUTE')
         OR has_function_privilege(r,'billing.package_membership_change(uuid,text,text,text,uuid)','EXECUTE')
         OR has_table_privilege(r,'billing.package_path_labels','SELECT,INSERT,UPDATE,DELETE'))
  THEN RAISE EXCEPTION 'ACCOUNT_MANAGE_PRIVILEGES'; END IF;
END;
$install_account_manage$;
