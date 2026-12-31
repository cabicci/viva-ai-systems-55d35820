-- Run inside a transaction after reversing selection. Preserve the installed 0101 editor.
LOCK TABLE billing.package_line_terms IN ACCESS EXCLUSIVE MODE;
DO $extension$
BEGIN
  IF EXISTS (SELECT FROM billing.package_line_terms) THEN
    RAISE EXCEPTION 'PRESERVE_PACKAGE_TERMS';
  END IF;
END $extension$;
DROP VIEW billing.package_original_terms;
DROP FUNCTION billing.pin_package_terms(uuid,uuid,uuid,integer,text,text);
DROP FUNCTION billing.pin_package_terms_at(uuid,uuid,uuid,integer,text,text,timestamptz);
DROP TABLE billing.package_line_terms;
