DROP FUNCTION public.package_stripe_paid(uuid,uuid,text,text,text,text,bigint,text,timestamptz);
DROP FUNCTION public.package_bind_stripe(uuid,uuid,text,bigint,text);
DROP FUNCTION public.package_stripe_order(uuid,uuid,jsonb);
DROP FUNCTION public.package_transfer_order(uuid,text,uuid,jsonb);
DROP FUNCTION public.package_quote_save(uuid,text,uuid,jsonb,bigint);
DROP FUNCTION public.package_quote_dates(uuid,text,jsonb);
DROP FUNCTION public.package_quote_snapshot(uuid,text,jsonb,text);
DROP FUNCTION billing.package_quote_recipients(uuid,jsonb);
