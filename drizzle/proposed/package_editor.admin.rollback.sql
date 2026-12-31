-- Empty administration installation only. Run as a single transaction.
LOCK TABLE billing.package_editor_events IN ACCESS EXCLUSIVE MODE;
DO $editor$
BEGIN
  IF EXISTS (SELECT FROM billing.package_editor_events) THEN
    RAISE EXCEPTION 'PRESERVE_PACKAGE_HISTORY';
  END IF;
END $editor$;
DROP FUNCTION public.package_editor_command(jsonb);
DROP VIEW billing.package_editor_timeline;
DROP FUNCTION billing.package_audience(jsonb);
DROP FUNCTION billing.package_editor_validate(jsonb,boolean);
DROP TABLE billing.package_editor_events;
DROP FUNCTION billing.package_editor_immutable();
