import { describe, expect, it } from "vitest";
import { liveCheckoutSchema } from "@/lib/billing/live/schemas";
import { stripeSelection } from "./stripe-selection";

describe("offer-page Stripe selection continuity", () => {
  for (const pack of ["pro", "pro_plus", "kids", "academic", "technical"] as const)
    for (const market of ["EG", "INTL"] as const)
      for (const interval of ["month", "year"] as const)
        it(`retains ${pack}/${market}/${interval} for the live request`, () => {
          const selected = stripeSelection(pack, market, interval, "en");
          expect(liveCheckoutSchema.safeParse(selected).success).toBe(true);
          expect(selected).toEqual({
            product: pack === "pro" || pack === "pro_plus" ? "core" : pack,
            marketCode: market,
            billingInterval: interval,
            ...(pack === "pro" || pack === "pro_plus" ? { planKey: pack } : { locale: "en" }),
            ...(pack === "academic" ? { academicAssistant: false } : {}),
          });
        });
});