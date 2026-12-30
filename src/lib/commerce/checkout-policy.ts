import type { PackageKey } from "./contracts";
import type { CheckoutMethod } from "./payment-catalog";
import { checkoutMethods } from "./payment-catalog";
import { PAID_PURCHASES_PAUSED, PRO_MONTH_INSTAPAY_OPEN } from "./purchase-policy";

// Only the first release is restricted to a particular selection. The ordinary
// method inventory does not depend on a plan ID, price, or subscription period.
export function checkoutPolicy(
  corePricing: boolean,
  plan: PackageKey | undefined,
  market: "EG" | "INTL",
  period: "month" | "year" | undefined,
): { methods: readonly CheckoutMethod[]; limited: boolean } {
  if (!PAID_PURCHASES_PAUSED) return { methods: checkoutMethods, limited: false };
  if (
    corePricing &&
    PRO_MONTH_INSTAPAY_OPEN &&
    plan === "pro" &&
    market === "EG" &&
    period === "month"
  ) {
    return { methods: ["instapay"], limited: true };
  }
  return { methods: [], limited: false };
}
