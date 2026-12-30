-- Run within one transaction in the disposable editor database. Refuse to touch saved work.
LOCK TABLE billing.package_editor_events, billing.package_line_terms IN ACCESS EXCLUSIVE MODE;
DO $editor$
BEGIN
  IF EXISTS (SELECT FROM billing.package_editor_events) THEN
    RAISE EXCEPTION 'PRESERVE_PACKAGE_HISTORY';
  END IF;
END $editor$;
DROP VIEW billing.package_original_terms;
DROP FUNCTION billing.pin_package_terms(uuid,uuid,uuid,integer,text,text);
DROP FUNCTION billing.pin_package_terms_at(uuid,uuid,uuid,integer,text,text,timestamptz);
DROP TABLE billing.package_line_terms;
DROP FUNCTION public.package_editor_command(jsonb);
DROP VIEW billing.package_editor_timeline;
DROP FUNCTION billing.package_audience(jsonb);
DROP FUNCTION billing.package_editor_validate(jsonb,boolean);
DROP TABLE billing.package_editor_events;
DROP FUNCTION billing.package_editor_immutable();
