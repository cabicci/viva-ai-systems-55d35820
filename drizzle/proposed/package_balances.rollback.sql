-- Only remove the reader when there are no activation records.
LOCK TABLE billing.package_activations IN ACCESS EXCLUSIVE MODE;
DO $check$
BEGIN
 IF EXISTS(SELECT FROM billing.package_activations)
 THEN RAISE EXCEPTION 'PRESERVE_BALANCES'; END IF;
END $check$;
DROP FUNCTION billing.package_periods(uuid,uuid);
DROP VIEW billing.package_right_parts;
DROP FUNCTION billing.package_coverage(text[],boolean);
DROP VIEW billing.package_campaign_history;
DROP FUNCTION billing.package_term_span(timestamptz,timestamptz,integer,text,timestamptz,tstzmultirange);
DROP FUNCTION billing.package_month_end(timestamptz,integer);
