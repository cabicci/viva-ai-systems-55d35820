import { describe, expect, it, vi } from "vitest";
import { handleLiveCheckout } from "../live/endpoints.server";
import { createLiveCheckout, handleLiveWebhookEvent, type LiveDeps } from "../live/stripe-live";

const runtime = vi.hoisted(() => ({
  authenticateBearer: vi.fn(async () => null),
  liveRuntime: vi.fn(() => {
    throw new Error("UNEXPECTED_RUNTIME");
  }),
  trustedLiveOriginFor: () => "https://masaarat.ai",
}));
vi.mock("../live/runtime.server", () => runtime);

function harness() {
  const settings: Record<string, string> = {
    STRIPE_BILLING_MODE: "live",
    STRIPE_LIVE_SECRET_KEY: "rk_live_fixture",
    STRIPE_LIVE_WEBHOOK_SECRET: "whsec_synthetic",
    STRIPE_LIVE_ENABLED: "true",
  };
  const deps: LiveDeps = {
    getEnv: (name) => settings[name],
    databaseLiveEnabled: async () => true,
    rpc: vi.fn(async (name: string) => {
      if (name !== "get_stripe_checkout_context") throw new Error("UNEXPECTED_RPC");
      return { access_state: "paid_active" };
    }) as LiveDeps["rpc"],
    stripe: vi.fn(async () => {
      throw new Error("UNEXPECTED_PROVIDER_CALL");
    }),
  };
  return deps;
}

describe("card handler boundaries", () => {
  it.each(["core", "kids"])("rejects anonymous %s before creating a runtime", async (product) => {
    const response = await handleLiveCheckout(
      new Request("https://masaarat.ai/api/stripe-live/checkout", {
        method: "POST",
        body: JSON.stringify({ product, marketCode: "EG", billingInterval: "month" }),
      }),
    );
    expect(response.status).toBe(401);
    expect(runtime.liveRuntime).not.toHaveBeenCalled();
  });

  it("blocks duplicate active subscriptions before contacting the provider", async () => {
    const deps = harness();
    const result = await createLiveCheckout(
      { id: "synthetic", email: "synthetic@example.invalid" },
      { product: "core", planKey: "pro", marketCode: "EG", billingInterval: "month" },
      "https://masaarat.ai",
      deps,
    );
    expect(result).toEqual({ status: 409, body: { error: "SUBSCRIPTION_ALREADY_MANAGED" } });
    expect(deps.rpc).toHaveBeenCalledTimes(1);
    expect(deps.stripe).not.toHaveBeenCalled();
  });

  it.each([null, "v1=invalid"])(
    "rejects untrusted kids invoice signature %s",
    async (signature) => {
      const deps = harness();
      const body = JSON.stringify({
        livemode: true,
        type: "invoice.paid",
        data: {
          object: {
            metadata: { product_scope: "kids" },
          },
        },
      });
      expect((await handleLiveWebhookEvent(body, signature, deps)).status).toBe(400);
      expect(deps.rpc).not.toHaveBeenCalled();
      expect(deps.stripe).not.toHaveBeenCalled();
    },
  );
});
