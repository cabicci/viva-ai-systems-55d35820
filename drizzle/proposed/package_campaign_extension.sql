-- Release the compatible account-welcome-job worker first. No mail is sent by this file.
-- A real change to the active platform deadline has its own stable audit id.
-- Retain the old outbox key and every previous delivery and receipt.
ALTER TABLE billing.access_notice_outbox DROP CONSTRAINT access_notice_outbox_kind_check,
 ADD CONSTRAINT access_notice_outbox_kind_check CHECK
 (kind IN ('campaign_start','campaign_signup','campaign_end','campaign_extended','coupon','grant'));
--> statement-breakpoint
CREATE FUNCTION billing.platform_extension(w billing.free_access_windows)
RETURNS TABLE(event_id uuid, changed_at timestamptz)
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT a.id,a.created_at FROM (
   SELECT x.id,x.created_at,x.details->'before' AS prior,x.details->'after' AS revised
   FROM billing.free_access_window_audit x
   WHERE x.window_id=w.id AND x.action='update'
    AND (x.details#>>'{before,ends_at}')::timestamptz IS DISTINCT FROM
        (x.details#>>'{after,ends_at}')::timestamptz
   ORDER BY (x.details#>>'{after,version}')::integer DESC LIMIT 1
 ) a
 WHERE 'platform'=ANY(w.targets) AND a.prior->'targets' ? 'platform' AND a.revised->'targets' ? 'platform'
 AND (a.revised->>'ends_at')::timestamptz=w.ends_at
 AND (a.prior->>'ends_at')::timestamptz<w.ends_at
 AND a.created_at<(a.prior->>'ends_at')::timestamptz
 AND a.created_at>=(a.prior->>'starts_at')::timestamptz
 AND a.created_at>=(a.revised->>'starts_at')::timestamptz
 AND (a.prior->>'enabled')::boolean AND (a.revised->>'enabled')::boolean
 AND (a.revised->>'email_notices')::boolean
$$;
REVOKE ALL ON FUNCTION billing.platform_extension(billing.free_access_windows) FROM PUBLIC,anon,authenticated,service_role;
--> statement-breakpoint

-- Keep existing grants, providers, leases and unrelated commands intact.
-- Fail the transaction if any expected section has changed.
DO $upgrade$
DECLARE fn regprocedure; def text; prior text; revised text;
BEGIN
 fn:='billing.prepare_access_notices()'::regprocedure;
 def:=pg_get_functiondef(fn);
 prior:=$part$ INSERT INTO billing.access_notice_outbox(kind,source_id,recipient,account_id,locale)
 SELECT 'campaign_end',w.id,o.recipient,o.account_id,o.locale
 FROM billing.free_access_windows w JOIN billing.access_notice_outbox o ON o.source_id=w.id
 WHERE w.enabled AND w.email_notices AND w.starts_at<=now() AND now()<w.ends_at
 AND w.ends_at-interval '24 hours'<=now()
 AND o.kind IN ('campaign_start','campaign_signup') AND o.provider_id IS NOT NULL
 AND o.first_attempt_at<w.ends_at-interval '24 hours'
 AND NOT EXISTS(SELECT 1 FROM billing.access_notice_outbox e WHERE e.kind='campaign_end' AND e.source_id=w.id AND e.recipient=o.recipient)
 ORDER BY w.ends_at,o.id LIMIT 60 ON CONFLICT DO NOTHING;$part$;
 revised:=$part$ -- Require an active, already verified recipient with existing offer consent.
 -- No announcement for registrations or opt-ins after the extension.
 INSERT INTO billing.access_notice_outbox(kind,source_id,recipient,account_id,locale)
 SELECT 'campaign_extended',e.event_id,lower(btrim(u.email)),u.id,
   billing.access_notice_locale(u.raw_user_meta_data->>'preferred_locale')
 FROM billing.free_access_windows w
 CROSS JOIN LATERAL billing.platform_extension(w) e
 JOIN auth.users u ON u.email_confirmed_at<=e.changed_at AND u.created_at<=e.changed_at
 JOIN billing.commerce_mail_preferences pref ON pref.email=lower(btrim(u.email))
 WHERE w.enabled AND w.email_notices AND w.mail_approved_at IS NOT NULL
 AND w.starts_at<=now() AND now()<w.ends_at AND NOT coalesce(u.is_anonymous,false)
 AND now()<w.ends_at-interval '24 hours'
 AND pref.campaign_opted_in_at<=e.changed_at AND billing.access_notice_allowed(pref.email,true,true)
 AND NOT EXISTS(SELECT 1 FROM billing.access_notice_outbox n
   WHERE n.kind='campaign_extended' AND n.source_id=e.event_id
    AND (n.recipient=pref.email OR n.account_id=u.id))
 AND EXISTS(SELECT 1 FROM billing.access_notice_outbox s WHERE s.source_id=w.id
   AND s.kind IN ('campaign_signup','campaign_start') AND s.account_id=u.id AND s.recipient=pref.email
   AND s.provider_id IS NOT NULL AND s.first_attempt_at<=e.changed_at)
 ORDER BY e.changed_at,u.id LIMIT 60 ON CONFLICT DO NOTHING;

 INSERT INTO billing.access_notice_outbox(kind,source_id,recipient,account_id,locale)
 SELECT 'campaign_end',coalesce(ext.event_id,w.id),o.recipient,o.account_id,o.locale
 FROM billing.free_access_windows w JOIN billing.access_notice_outbox o ON o.source_id=w.id
 LEFT JOIN LATERAL billing.platform_extension(w) ext ON true
 WHERE w.enabled AND w.email_notices AND w.starts_at<=now() AND now()<w.ends_at
 AND w.ends_at-interval '24 hours'<=now()
 AND o.kind IN ('campaign_start','campaign_signup') AND o.provider_id IS NOT NULL
 AND o.first_attempt_at<w.ends_at-interval '24 hours'
 AND NOT EXISTS(SELECT 1 FROM billing.access_notice_outbox n
   WHERE n.kind='campaign_end' AND n.source_id=coalesce(ext.event_id,w.id) AND n.recipient=o.recipient)
 ORDER BY w.ends_at,o.id LIMIT 60 ON CONFLICT DO NOTHING;$part$;
 IF cardinality(string_to_array(def,prior))<>2 THEN RAISE EXCEPTION 'Changed notice function %',fn; END IF;
 EXECUTE replace(def,prior,revised);
 fn:='billing.access_notice_payload(billing.access_notice_outbox)'::regprocedure;
 def:=pg_get_functiondef(fn);
 prior:=$part$  SELECT * INTO w FROM billing.free_access_windows WHERE id=o.source_id;
  IF NOT FOUND OR NOT w.enabled OR NOT w.email_notices OR now()>=w.ends_at
   OR (o.kind='campaign_signup' AND now()<w.starts_at)
   OR (o.kind='campaign_end' AND now()<greatest(w.starts_at,w.ends_at-interval '24 hours'))
  THEN RETURN NULL; END IF;
  requires_opt_in:=o.kind='campaign_start' OR (o.kind='campaign_end' AND EXISTS(
   SELECT 1 FROM billing.access_notice_outbox s WHERE s.kind='campaign_start' AND s.source_id=o.source_id AND s.recipient=o.recipient));$part$;
 revised:=$part$  -- An old lease must not authorize a superseded deadline.
  IF o.kind IN ('campaign_extended','campaign_end') THEN
   SELECT x.* INTO w FROM billing.free_access_windows x
   LEFT JOIN LATERAL billing.platform_extension(x) ext ON true
   WHERE coalesce(ext.event_id,x.id)=o.source_id
     AND (o.kind='campaign_end' OR ext.event_id IS NOT NULL);
  ELSE
   SELECT * INTO w FROM billing.free_access_windows WHERE id=o.source_id;
  END IF;
  IF NOT FOUND OR NOT w.enabled OR NOT w.email_notices OR now()>=w.ends_at
   OR (o.kind IN ('campaign_signup','campaign_extended') AND now()<w.starts_at)
   OR (o.kind='campaign_end' AND now()<greatest(w.starts_at,w.ends_at-interval '24 hours'))
  THEN RETURN NULL; END IF;
  IF o.kind='campaign_extended' AND NOT EXISTS(
    SELECT 1 FROM billing.free_access_window_audit a
    JOIN auth.users u ON u.id=o.account_id AND u.email_confirmed_at<=a.created_at
    JOIN billing.commerce_mail_preferences p ON p.email=o.recipient AND p.campaign_opted_in_at<=a.created_at
    WHERE a.id=o.source_id AND a.window_id=w.id AND now()<w.ends_at-interval '24 hours' AND w.mail_approved_at IS NOT NULL
  ) THEN RETURN NULL; END IF;
  requires_opt_in:=o.kind IN ('campaign_start','campaign_extended') OR (o.kind='campaign_end' AND EXISTS(
   SELECT 1 FROM billing.access_notice_outbox s WHERE s.kind='campaign_start' AND s.source_id=w.id AND s.recipient=o.recipient));$part$;
 IF cardinality(string_to_array(def,prior))<>2 THEN RAISE EXCEPTION 'Changed notice function %',fn; END IF;
 EXECUTE replace(def,prior,revised);
 fn:='public.access_notice_control(text,jsonb)'::regprocedure;
 def:=pg_get_functiondef(fn);
 prior:=$part$SELECT n.kind,n.recipient,n.created_at,coalesce(n.receipt,n.stopped,$part$;
 revised:=$part$SELECT n.id,n.kind,n.recipient,n.created_at,coalesce(n.receipt,n.stopped,$part$;
 IF cardinality(string_to_array(def,prior))<>2 THEN RAISE EXCEPTION 'Changed notice function %',fn; END IF;
 EXECUTE replace(def,prior,revised);
 fn:='public.access_notice_control(text,jsonb)'::regprocedure;
 def:=pg_get_functiondef(fn);
 prior:=$part$FROM billing.access_notice_outbox n WHERE n.source_id=(p_data->>'source_id')::uuid$part$;
 revised:=$part$FROM billing.access_notice_outbox n WHERE n.source_id=(p_data->>'source_id')::uuid
    OR (n.kind IN ('campaign_extended','campaign_end') AND n.source_id IN
       (SELECT a.id FROM billing.free_access_window_audit a WHERE a.window_id=(p_data->>'source_id')::uuid))$part$;
 IF cardinality(string_to_array(def,prior))<>2 THEN RAISE EXCEPTION 'Changed notice function %',fn; END IF;
 EXECUTE replace(def,prior,revised);
 fn:='public.access_notice_mail(text,jsonb)'::regprocedure;
 def:=pg_get_functiondef(fn);
 prior:=$part$   AND billing.access_notice_payload(n) IS NOT NULL$part$;
 revised:=$part$   AND (n.kind<>'campaign_extended' OR p_data->>'campaign_extended'='true')
   AND billing.access_notice_payload(n) IS NOT NULL$part$;
 IF cardinality(string_to_array(def,prior))<>2 THEN RAISE EXCEPTION 'Changed notice function %',fn; END IF;
 EXECUTE replace(def,prior,revised);
END $upgrade$;
