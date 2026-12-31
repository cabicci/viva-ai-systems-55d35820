import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { PAID_PURCHASES_PAUSED } from "../purchase-policy";
import { packageAttempt } from "./package-attempt";

const lookup = z.object({ attempt: packageAttempt, continueCard: z.boolean() }).strict();

export const recoverPackageOrder = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((value: unknown) => lookup.parse(value))
  .handler(async ({ data, context }) => {
    const { recoverAttempt } = await import("./package-recovery.server");
    const request = getRequest();
    return recoverAttempt(
      context.userId,
      data.attempt,
      async (name, args) => {
        const { data: row, error } = await context.supabase.rpc(name as never, args as never);
        return { data: row, error };
      },
      !PAID_PURCHASES_PAUSED,
      data.continueCard
        ? async (order) => {
            const { openPackageCheckout } = await import("./package-checkout.server");
            const { liveRuntime } = await import("../../billing/live/runtime.server");
            return openPackageCheckout(request, context.userId, async () => order, liveRuntime());
          }
        : undefined,
      async (order) => {
        const { recordExpiredPackage } = await import("./package-checkout.server");
        const { liveRuntime } = await import("../../billing/live/runtime.server");
        return recordExpiredPackage(request, context.userId, order, liveRuntime());
      },
    );
  });
