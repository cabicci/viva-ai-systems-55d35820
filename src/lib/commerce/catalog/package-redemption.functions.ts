import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  PACKAGE_REDEMPTION_ENABLED,
  redemptionRequest,
  redemptionConfirmation,
  cardPreview,
} from "./package-discounts";

export const previewPackageCard = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => redemptionRequest.parse(input))
  .handler(async ({ data, context }) => {
    if (!PACKAGE_REDEMPTION_ENABLED || data.expectedAccountId !== context.userId)
      throw new Error("CARD_UNAVAILABLE");
    const { data: raw, error } = await context.supabase.rpc(
      "package_discount_prepare" as never,
      { card_code: data.code, recipient_id: data.recipient } as never,
    );
    if (error) {
      if (
        [
          "COUPON_UNAVAILABLE",
          "DISCOUNT_EDITION_CHANGED",
          "ALREADY_OWNED",
          "INVALID_BENEFICIARY",
          "PRICE_UNAVAILABLE",
        ].includes(error.message)
      )
        return null;
      throw new Error("CARD_UNAVAILABLE");
    }
    const result = cardPreview.parse(raw);
    if (!("children" in result)) {
      if (
        result.beneficiaryId !== (data.recipient ?? context.userId) ||
        (result.recipientName === null) !== (result.beneficiaryId === context.userId) ||
        (result.family && result.beneficiaryId !== context.userId)
      )
        throw new Error("CARD_UNAVAILABLE");
    }
    return result;
  });

export const confirmPackageCard = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => redemptionConfirmation.parse(input))
  .handler(async ({ data, context }) => {
    if (!PACKAGE_REDEMPTION_ENABLED || data.expectedAccountId !== context.userId)
      throw new Error("CARD_UNAVAILABLE");
    const { data: confirmed, error } = await context.supabase.rpc(
      "package_discount_confirm" as never,
      { quote_id: data.quoteId } as never,
    );
    if (error || confirmed !== data.quoteId) throw new Error("CARD_UNCONFIRMED");
    return true;
  });
