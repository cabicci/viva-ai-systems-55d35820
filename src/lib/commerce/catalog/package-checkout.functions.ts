import { orderPathTitles } from "./package-selection";
import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const request = z
  .object({ quoteId: z.string().uuid(), titles: orderPathTitles, requestId: z.string().uuid() })
  .strict();
export const submitPackageCardPayment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => request.parse(input))
  .handler(async ({ data, context }) => {
    const { openPackageCheckout } = await import("./package-checkout.server");
    const { liveRuntime } = await import("../../billing/live/runtime.server");
    const prepare = async () => {
      const { data: order, error } = await context.supabase.rpc(
        "package_stripe_order" as never,
        { quote_id: data.quoteId, path_titles: data.titles, request_id: data.requestId } as never,
      );
      if (error) throw new Error("PACKAGE_ORDER_UNAVAILABLE");
      return order;
    };
    try {
      return await openPackageCheckout(getRequest(), context.userId, prepare, liveRuntime());
    } catch {
      throw new Error("PACKAGE_CHECKOUT_UNAVAILABLE");
    }
  });
