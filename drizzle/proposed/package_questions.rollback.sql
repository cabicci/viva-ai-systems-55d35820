DO $check$
BEGIN
 IF EXISTS(SELECT FROM billing.assistant_allowance_periods WHERE source_key LIKE 'package:%:questions:%')
 THEN RAISE EXCEPTION 'PRESERVE_QUESTION_HISTORY'; END IF;
END $check$;
DROP FUNCTION billing.package_question_delivery(uuid,uuid,text);
DROP FUNCTION billing.package_settle_question(uuid,uuid,text,text,jsonb);
DROP FUNCTION billing.package_question_attempt(uuid,uuid,text,text,uuid,text);
DROP FUNCTION billing.package_check_question(billing.assistant_requests,jsonb);
DROP FUNCTION billing.package_reserve_question(uuid,uuid,text,text,text,text,uuid,text);
DROP FUNCTION billing.package_hold_cycle(uuid,uuid,text,text,text,text);
DROP FUNCTION billing.package_question_fingerprint(text);