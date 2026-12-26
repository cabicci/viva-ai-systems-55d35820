import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { decideBillingMode } from "../billing-mode";
import { createLiveCheckout, handleLiveWebhookEvent, type LiveDeps } from "../live/stripe-live";

const products = [
  { product: "core", planKey: "pro", marketCode: "EG", billingInterval: "month" },
  { product: "kids", marketCode: "EG", billingInterval: "month" },
  { product: "technical", marketCode: "INTL", billingInterval: "year" },
  { product: "academic", academicAssistant: true, marketCode: "EG", billingInterval: "year" },
] as const;

const signingSecret = "whsec_synthetic_only";

function harness(mode: string | undefined, key?: string) {
  const env: Record<string, string | undefined> = {
    STRIPE_BILLING_MODE: mode,
    STRIPE_LIVE_SECRET_KEY: key,
    STRIPE_LIVE_WEBHOOK_SECRET: signingSecret,
    STRIPE_LIVE_ENABLED: "true",
  };
  const deps: LiveDeps = {
    getEnv: (name) => env[name],
    databaseLiveEnabled: vi.fn(async () => true),
    rpc: vi.fn(async () => {
      throw new Error("UNEXPECTED_DATABASE_CALL");
    }),
    stripe: vi.fn(async () => {
      throw new Error("UNEXPECTED_PROVIDER_CALL");
    }),
  };
  return deps;
}

describe("new card attempts fail closed before any reservation", () => {
  for (const selection of products) {
    it.each([
      ["missing mode", undefined, "rk_live_fixture"],
      ["blank mode", "  ", "rk_live_fixture"],
      ["legacy mode", "test", "sk_test_fixture"],
      ["unrecognized", "production", "rk_live_fixture"],
      ["missing key", "live", undefined],
      ["wrong key", "live", "sk_test_fixture"],
    ] as const)(selection.product + " rejects %s", async (_label, mode, key) => {
      const deps = harness(mode, key);
      expect(await decideBillingMode("checkout", deps.getEnv, deps.databaseLiveEnabled)).toBe(
        "live_unavailable",
      );
      const result = await createLiveCheckout(
        { id: "synthetic", email: "synthetic@example.invalid" },
        { ...selection, offer: { code: "SYNTHETIC", key: "fixture", renewal: false } },
        "https://masaarat.ai",
        deps,
      );
      expect(result).toEqual({ status: 503, body: { error: "STRIPE_LIVE_CHECKOUT_DISABLED" } });
      expect(deps.databaseLiveEnabled).not.toHaveBeenCalled();
      expect(deps.rpc).not.toHaveBeenCalled();
      expect(deps.stripe).not.toHaveBeenCalled();
    });
  }
});

describe("signed events cannot cross environments", () => {
  it.each([
    "invoice.paid",
    "invoice.payment_failed",
    "checkout.session.completed",
    "customer.subscription.updated",
    "customer.subscription.deleted",
    "refund.created",
    "refund.failed",
  ])("rejects non-live %s without granting or revoking access", async (type) => {
    const deps = harness("live", "rk_live_fixture");
    const now = Math.floor(Date.now() / 1000);
    const body = JSON.stringify({
      id: "evt_fixture",
      type,
      livemode: false,
      created: now,
      data: { object: { id: "synthetic" } },
    });
    const signature = createHmac("sha256", signingSecret)
      .update(now + "." + body)
      .digest("hex");
    const result = await handleLiveWebhookEvent(body, "t=" + now + ",v1=" + signature, deps);
    expect(result).toEqual({ status: 400, body: { error: "TEST_EVENT_REJECTED" } });
    expect(deps.rpc).not.toHaveBeenCalled();
    expect(deps.stripe).not.toHaveBeenCalled();
  });
});
