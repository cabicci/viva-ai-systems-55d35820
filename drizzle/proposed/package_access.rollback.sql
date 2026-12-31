-- Only the new, private readers. Never touch entitlements or the published callers.
DROP FUNCTION billing.package_question_sources(uuid,uuid,text,text,text,text);
DROP FUNCTION billing.package_lesson_open(uuid,uuid,text,text,text,text);
DROP FUNCTION billing.package_target_active(uuid,uuid,text,text);
DROP FUNCTION billing.package_usage_periods(uuid,uuid,text);
DROP FUNCTION billing.package_lesson_target(uuid,uuid,text,text,text,text);
DROP FUNCTION billing.package_period_open(timestamptz,timestamptz,boolean,boolean);
