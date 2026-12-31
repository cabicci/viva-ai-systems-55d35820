import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { PAID_PURCHASES_PAUSED, PACKAGE_PURCHASES_PAUSED } from "../purchase-policy";
import { requestedDiscount } from "./package-rates";
import { packageChoices } from "./package-selection";

const account = z.object({ expectedAccountId: z.string().uuid() }).strict();
const selection = account
  .extend({ choices: packageChoices, discount: requestedDiscount.optional() })
  .strict();

export const readPackageOffers = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => account.parse(input))
  .handler(async ({ context, data }) => {
    const { offersForAccount } = await import("./package-offers.server");
    const request = getRequest();
    const account = offersForAccount(request, context.userId, data.expectedAccountId);
    if (!account) return null;
    let cardReady = false;
    if (!PACKAGE_PURCHASES_PAUSED && !PAID_PURCHASES_PAUSED) {
      const { packageCardAvailable } = await import("./package-checkout.server");
      const { liveRuntime } = await import("../../billing/live/runtime.server");
      cardReady = await packageCardAvailable(request, liveRuntime());
    }
    return account.picker(cardReady);
  });

export const reviewPackageOffers = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => selection.parse(input))
  .handler(async ({ context, data }) => {
    const { offersForAccount } = await import("./package-offers.server");
    const account = offersForAccount(getRequest(), context.userId, data.expectedAccountId);
    if (!account) return { ok: false as const, reason: "offer_changed" as const };
    return account.reviewForPicker(data.choices, data.discount);
  });

export const preparePackageOffers = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => selection.parse(input))
  .handler(async ({ context, data }) => {
    if (PACKAGE_PURCHASES_PAUSED) throw new Error("PACKAGE_SALES_PAUSED");
    const { offersForAccount } = await import("./package-offers.server");
    const account = offersForAccount(getRequest(), context.userId, data.expectedAccountId);
    if (!account) throw new Error("PACKAGE_MARKET_UNAVAILABLE");
    return account.prepare(data.choices, data.discount);
  });
