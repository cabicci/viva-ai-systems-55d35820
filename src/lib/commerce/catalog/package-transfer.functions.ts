import { orderPathTitles } from "./package-selection";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { transferCodes } from "../payment-catalog";
import { PACKAGE_PURCHASES_PAUSED } from "../purchase-policy";

const transfer = z
  .object({
    quoteId: z.string().uuid(),
    method: z.enum(transferCodes),
    titles: orderPathTitles,
    requestId: z.string().uuid(),
  })
  .strict();

export const submitPackageTransfer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => transfer.parse(input))
  .handler(async ({ data, context }) => {
    if (PACKAGE_PURCHASES_PAUSED || data.method !== "instapay")
      throw new Error("PACKAGE_SALES_PAUSED");
    const { data: order, error } = await context.supabase.rpc(
      "package_transfer_order" as never,
      {
        quote_id: data.quoteId,
        rail: data.method,
        path_titles: data.titles,
        request_id: data.requestId,
      } as never,
    );
    const result = z.string().uuid().safeParse(order);
    if (error || !result.success) throw new Error("PACKAGE_ORDER_UNAVAILABLE");
    return result.data;
  });
