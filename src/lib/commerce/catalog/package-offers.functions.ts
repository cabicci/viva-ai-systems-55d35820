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

export const confirmPackageCountry = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    account.extend({ country: z.string().regex(/^[A-Z]{2}$/) }).parse(input),
  )
  .handler(async ({ context, data }) => {
    const { buyerCountry } = await import("./package-market.server");
    const confirmed = await buyerCountry(context.userId, data.expectedAccountId, data.country);
    if (!confirmed) throw new Error("PACKAGE_COUNTRY_UNAVAILABLE");
    return { principal: context.userId, country: confirmed };
  });

export const readPackageOffers = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => account.parse(input))
  .handler(async ({ context, data }) => {
    const { offersForAccount } = await import("./package-offers.server");
    const account = await offersForAccount(context.userId, data.expectedAccountId);
    if (!account) {
      const { suggestedCountry } = await import("./package-market.server");
      return {
        kind: "country_required" as const,
        principal: context.userId,
        suggestedCountry: suggestedCountry(context.claims.user_metadata),
      };
    }
    let cardReady = false;
    if (!PACKAGE_PURCHASES_PAUSED && !PAID_PURCHASES_PAUSED) {
      const { packageCardAvailable } = await import("./package-checkout.server");
      const { liveRuntime } = await import("../../billing/live/runtime.server");
      cardReady = await packageCardAvailable(getRequest(), liveRuntime());
    }
    return { ...(await account.picker(cardReady)), buyerCountry: account.buyerCountry };
  });

export const reviewPackageOffers = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => selection.parse(input))
  .handler(async ({ context, data }) => {
    const { offersForAccount } = await import("./package-offers.server");
    const account = await offersForAccount(context.userId, data.expectedAccountId);
    if (!account) return { ok: false as const, reason: "offer_changed" as const };
    return account.reviewForPicker(data.choices, data.discount);
  });

export const preparePackageOffers = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => selection.parse(input))
  .handler(async ({ context, data }) => {
    if (PACKAGE_PURCHASES_PAUSED) throw new Error("PACKAGE_SALES_PAUSED");
    const { offersForAccount } = await import("./package-offers.server");
    const account = await offersForAccount(context.userId, data.expectedAccountId);
    if (!account) throw new Error("PACKAGE_MARKET_UNAVAILABLE");
    return account.prepare(data.choices, data.discount);
  });
