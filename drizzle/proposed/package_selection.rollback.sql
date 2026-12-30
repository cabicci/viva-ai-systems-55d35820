-- Run in one transaction before rolling back the editor.
LOCK TABLE billing.package_selections,billing.package_selection_lines,billing.package_path_labels IN ACCESS EXCLUSIVE MODE;
DO $guard$
BEGIN
  IF EXISTS(SELECT FROM billing.package_selections) THEN RAISE EXCEPTION 'PRESERVE_SELECTIONS'; END IF;
END $guard$;
DROP FUNCTION billing.rename_package_path(uuid,uuid,text);
DROP FUNCTION billing.pin_package_selection(uuid,uuid,text,uuid[],jsonb);
DROP FUNCTION billing.package_selection_overlaps(uuid);
DROP VIEW billing.package_chosen_terms;
DROP TABLE billing.package_path_labels,billing.package_selection_lines;
DROP TABLE billing.package_selections;
DROP FUNCTION billing.package_catalog(text);
