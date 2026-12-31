import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { accountView, PACKAGE_ACCOUNT_ENABLED } from "./package-account";

export const readPackageAccount = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.enum(["ar-EG", "ar-MSA", "ar-Gulf", "en"]).parse(input))
  .handler(async ({ data: locale, context }) => {
    if (!PACKAGE_ACCOUNT_ENABLED) throw new Error("SUBSCRIPTIONS_UNAVAILABLE");
    const result = await context.supabase.rpc("package_account_read" as never, {} as never);
    if (result.error) throw new Error("SUBSCRIPTIONS_UNAVAILABLE");
    return accountView(result.data, context.userId, locale);
  });
