-- Withdraw routing only. Never delete the ledger or captured answer.
DROP FUNCTION public.package_assistant_question_delivery(uuid,uuid,text),
 public.package_settle_assistant_question(uuid,uuid,text,text,jsonb),
 public.package_assistant_question_provider_attempt(uuid,uuid,text,text,uuid,text),
 public.package_reserve_assistant_question(uuid,text,text,text,text,uuid,uuid,text),
 public.package_assistant_question_balance(uuid,text,text,text,text,uuid);
DROP FUNCTION billing.package_saved_reply(uuid,uuid,text);
DROP FUNCTION billing.package_request_route(uuid,uuid);
