// Single source of truth for the server-owned Stripe mode.
//
// STRIPE_BILLING_MODE is a project secret. Lovable project secrets are read
// at request time both by backend functions (Deno.env) and by the site server
// (process.env), so every runtime sees the same value. No request field,
// header or query parameter is ever consulted.
//
// Unset keeps legacy Test lifecycle handling only. Starting a checkout
// requires an explicit, matching mode and key in the executing runtime.
import {
  assertKeyMatchesEnvironment,
  STRIPE_SECRET_NAMES,
  type StripeEnvironment,
} from "./stripe-environment.ts";

export type GetEnv = (name: string) => string | undefined;

export function billingModeSelector(getEnv: GetEnv): string {
  return (getEnv("STRIPE_BILLING_MODE") ?? "").trim().toLowerCase();
}

// Run before reserving offers, preparing orders or contacting the provider.
// Keep transport-level key validation as well.
export function checkoutEnvironmentMatches(getEnv: GetEnv, expected: StripeEnvironment): boolean {
  if (billingModeSelector(getEnv) !== expected) return false;
  try {
    assertKeyMatchesEnvironment(getEnv(STRIPE_SECRET_NAMES[expected].key) ?? "", expected);
    return true;
  } catch {
    return false;
  }
}

export function isTestStripeLocked(getEnv: GetEnv): boolean {
  const value = billingModeSelector(getEnv);
  return !(value === "" || value === "test");
}

// While Test is locked, signed Test events may only REMOVE access.
// Everything that could grant, extend or restore access is acknowledged and
// dropped: checkout.session.completed, invoice.paid, invoice.payment_failed
// (renewal attempts advance the period) and customer.subscription.updated
// (reactivation / period change).
const REVOKE_ONLY_EVENTS = new Set([
  "refund.created",
  "refund.updated",
  "refund.failed",
  "customer.subscription.deleted",
]);

export function testEventAllowedWhileLocked(eventType: string): boolean {
  return REVOKE_ONLY_EVENTS.has(eventType);
}

export const TEST_STRIPE_LOCKED = "TEST_STRIPE_LOCKED";
