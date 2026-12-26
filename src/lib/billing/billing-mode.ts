// Server-owned. A closed sales gate must not strand existing subscribers.
import {
  hasLiveCheckoutConfig,
  isLiveEnabled,
} from "../../../supabase/functions/_shared/stripe-environment";

export type BillingIntent = "checkout" | "portal";
export type BillingModeAnswer = "live" | "live_unavailable";

export async function decideBillingMode(
  intent: BillingIntent,
  getEnv: (name: string) => string | undefined,
  databaseLiveEnabled: () => Promise<boolean>,
): Promise<BillingModeAnswer> {
  if (intent === "portal") {
    return getEnv("STRIPE_BILLING_MODE")?.trim().toLowerCase() === "live"
      ? "live"
      : "live_unavailable";
  }
  if (!hasLiveCheckoutConfig(getEnv)) return "live_unavailable";
  return (await isLiveEnabled({ getEnv, databaseLiveEnabled })) ? "live" : "live_unavailable";
}
