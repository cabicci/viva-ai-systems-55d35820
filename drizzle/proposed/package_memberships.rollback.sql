-- Reverse these private adapters only. Choices, balances and usage remain intact.
DROP FUNCTION billing.package_previous_approvals(uuid);
DROP FUNCTION billing.package_membership_change(uuid,text,text,text,uuid);
DROP FUNCTION billing.package_memberships(uuid,uuid);
DROP FUNCTION billing.package_membership_key(uuid,uuid,integer,text,jsonb);
