-- Proposed inverse of monthly_paid_start.sql. Do not run during confirmation.
-- Keep new sales paused before and after restoration: the earlier direct-sale
-- writer does not queue a new purchase behind an already reserved month.
-- No order, payment, entitlement or campaign award is rolled back here.
DO $return_month$
DECLARE
  writer_id oid := 'billing.commerce_subscription_activate(uuid)'::regprocedure;
  helper_id oid := pg_catalog.to_regprocedure('billing.monthly_book_due_freeze(uuid,text)');
  w pg_catalog.pg_proc%ROWTYPE;
  h pg_catalog.pg_proc%ROWTYPE;
  body text;
  restored text;
  before_hash text;
  -- SHA-256 of LF-normalized prosrc: foundation (renamed by 0030), patched writer, helper.
  original_hash constant text := 'd3d67bae0b87779f224143af512004c22ab78ec5c6404a36d1ada88febc00492';
  patched_hash constant text := 'd4138423053d2cf927d97396e77d322c08cf7ed68400d150d1f23a2e067899ff';
  helper_hash constant text := 'fc39f03f52cea92428f4f66e16350ec1974db2d53ff1d7d30060c072e3b5bacb';
  left_start integer;
  left_end integer;
  right_start integer;
  right_end integer;
BEGIN
  SELECT * INTO STRICT w FROM pg_catalog.pg_proc WHERE oid=writer_id;
  -- Run only as the original function owner, with no client execute grants.
  IF w.proowner<>current_user::regrole::oid OR NOT w.prosecdef
     OR w.prorettype<>'uuid'::regtype OR w.prokind<>'f' OR w.proretset
     OR w.prolang<>(SELECT oid FROM pg_catalog.pg_language WHERE lanname='plpgsql')
     OR w.proconfig IS DISTINCT FROM ARRAY['search_path=billing, public, pg_temp']
     OR w.proargnames IS DISTINCT FROM ARRAY['p_order']
     OR w.provolatile<>'v' OR w.proisstrict OR w.pronargdefaults<>0
     OR w.proparallel<>'u' OR w.proleakproof OR w.prosupport<>0
     OR EXISTS (SELECT FROM pg_catalog.aclexplode(coalesce(w.proacl,
          pg_catalog.acldefault('f',w.proowner))) a WHERE a.grantee<>w.proowner)
  THEN RAISE EXCEPTION 'MONTH_RETURN_WRITER_ATTRIBUTES'; END IF;

  body:=pg_catalog.replace(w.prosrc,E'\r\n',E'\n');
  before_hash:=pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(body,'UTF8')),'hex');
  IF helper_id IS NULL AND before_hash=original_hash THEN RETURN; END IF;
  IF helper_id IS NULL OR before_hash=original_hash THEN
    RAISE EXCEPTION 'MONTH_RETURN_INCOMPLETE';
  END IF;
  IF before_hash<>patched_hash THEN RAISE EXCEPTION 'MONTH_RETURN_WRITER_BODY'; END IF;

  SELECT * INTO STRICT h FROM pg_catalog.pg_proc WHERE oid=helper_id;
  IF h.proowner<>w.proowner OR h.prosecdef OR h.prokind<>'f' OR h.proretset
     OR h.prorettype<>'void'::regtype OR h.prolang<>w.prolang
     OR h.proargnames IS DISTINCT FROM ARRAY['p_user','p_package']
     OR (h.proconfig IS DISTINCT FROM ARRAY['search_path=""']
         AND h.proconfig IS DISTINCT FROM ARRAY['search_path='])
     OR h.provolatile<>'v' OR h.proisstrict OR h.pronargdefaults<>0
     OR h.proparallel<>'u' OR h.proleakproof OR h.prosupport<>0
     OR EXISTS (SELECT FROM pg_catalog.aclexplode(coalesce(h.proacl,
          pg_catalog.acldefault('f',h.proowner))) a WHERE a.grantee<>h.proowner)
  THEN RAISE EXCEPTION 'MONTH_RETURN_HELPER_ATTRIBUTES'; END IF;
  IF pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
       pg_catalog.replace(h.prosrc,E'\r\n',E'\n'),'UTF8')),'hex')<>helper_hash
  THEN RAISE EXCEPTION 'MONTH_RETURN_HELPER_BODY'; END IF;

  -- The exact input and output digests pin both edits and the untouched middle.
  left_start:=pg_catalog.strpos(body,E'\n -- Direct and renewal orders read the same package''s unrevoked terms.');
  left_end:=pg_catalog.strpos(body,' v_start:=CASE o.start_rule WHEN ''date'' THEN greatest(o.requested_start,now()) ELSE now() END;');
  right_start:=pg_catalog.strpos(body,E'\n -- Preserve the renewal branch''s existing lower bounds, including card terms.');
  right_end:=pg_catalog.strpos(body,' v_end:=v_start+CASE WHEN o.duration_days IS NOT NULL THEN make_interval(days=>o.duration_days)');
  IF NOT (0<left_start AND left_start<left_end AND left_end<right_start AND right_start<right_end)
  THEN RAISE EXCEPTION 'MONTH_RETURN_BOUNDARIES'; END IF;
  restored:=pg_catalog.substr(body,1,left_start-1)
    ||pg_catalog.substr(body,left_end,right_start-left_end)||pg_catalog.substr(body,right_end);
  IF pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(restored,'UTF8')),'hex')<>original_hash
  THEN RAISE EXCEPTION 'MONTH_RETURN_ORIGINAL'; END IF;

  EXECUTE pg_catalog.replace(pg_catalog.pg_get_functiondef(writer_id),w.prosrc,restored);
  IF NOT EXISTS (
    SELECT FROM pg_catalog.pg_proc r WHERE r.oid=writer_id AND r.proowner=w.proowner
      AND r.proacl IS NOT DISTINCT FROM w.proacl AND r.prosecdef=w.prosecdef
      AND r.proconfig IS NOT DISTINCT FROM w.proconfig AND r.prosrc=restored
      AND r.oid='billing.commerce_subscription_activate(uuid)'::regprocedure
  ) THEN RAISE EXCEPTION 'MONTH_RETURN_VERIFY'; END IF;
  DROP FUNCTION billing.monthly_book_due_freeze(uuid,text) RESTRICT;
  IF pg_catalog.to_regprocedure('billing.monthly_book_due_freeze(uuid,text)') IS NOT NULL
  THEN RAISE EXCEPTION 'MONTH_RETURN_HELPER_REMAINS'; END IF;
END;
$return_month$;
