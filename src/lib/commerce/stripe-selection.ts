import type { PackageKey } from "./contracts";
import type { LiveCheckoutRequest } from "@/lib/billing/checkout-client";

/** Keep the selected package, term and market through the offer handoff. */
export function stripeSelection(
  packageKey: PackageKey,
  market: "EG" | "INTL",
  interval: "month" | "year",
  locale: string,
  academicAssistant = false,
): LiveCheckoutRequest {
  const common = { marketCode: market, billingInterval: interval };
  return packageKey === "pro" || packageKey === "pro_plus"
    ? { ...common, product: "core", planKey: packageKey }
    : packageKey === "academic"
      ? { ...common, product: "academic", academicAssistant, locale }
      : { ...common, product: packageKey, locale };
}
