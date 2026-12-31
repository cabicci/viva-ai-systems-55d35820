import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { accountView } from "./package-account";

// Not wired to a route until the read-only database command is approved.
export const readPackageAccount = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.enum(["ar-EG", "ar-MSA", "ar-Gulf", "en"]).parse(input))
  .handler(async ({ data: locale, context }) => {
    const result = await context.supabase.rpc("package_account_read" as never, {} as never);
    if (result.error) throw new Error("SUBSCRIPTIONS_UNAVAILABLE");
    return accountView(result.data, context.userId, locale);
  });
