import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  accountCommand,
  accountRequest,
  managedAccountView,
  accountView,
  PACKAGE_ACCOUNT_ENABLED,
} from "./package-account";

export const readPackageAccount = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.enum(["ar-EG", "ar-MSA", "ar-Gulf", "en"]).parse(input))
  .handler(async ({ data: locale, context }) => {
    if (!PACKAGE_ACCOUNT_ENABLED) throw new Error("SUBSCRIPTIONS_UNAVAILABLE");
    const result = await context.supabase.rpc(
      "package_account_manage" as never,
      { cmd: { action: "read" } } as never,
    );
    // Keep the approved read-only account available during schema cache refresh
    // and rollback. Never retry writes or fall back on an authorization failure.
    if (result.error?.code === "PGRST202") {
      const prior = await context.supabase.rpc("package_account_read", {});
      if (prior.error) throw new Error("SUBSCRIPTIONS_UNAVAILABLE");
      return accountView(prior.data, context.userId, locale);
    }
    if (result.error) throw new Error("SUBSCRIPTIONS_UNAVAILABLE");
    return managedAccountView(result.data, context.userId, locale);
  });

export const changePackageAccount = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => accountCommand.parse(input))
  .handler(async ({ data, context }) => {
    if (!PACKAGE_ACCOUNT_ENABLED) throw new Error("SUBSCRIPTIONS_UNAVAILABLE");
    const result = await context.supabase.rpc(
      "package_account_manage" as never,
      {
        cmd: accountRequest(data),
      } as never,
    );
    if (result.error || result.data !== true) throw new Error("SUBSCRIPTION_UNCHANGED");
    return true;
  });
