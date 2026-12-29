// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { handleLiveCheckout } from "@/lib/billing/live/endpoints.server";
import type { LiveDeps } from "@/lib/billing/live/stripe-live";

const runtime = vi.hoisted(() => ({
  authenticateBearer: vi.fn(),
  trustedLiveOriginFor: () => "https://masaarat.ai",
  liveRuntime: vi.fn(),
}));
const scoped = vi.hoisted(() => vi.fn());
vi.mock("@/lib/commerce/purchase-policy", () => ({ PAID_PURCHASES_PAUSED: false }));
vi.mock("@/lib/billing/live/runtime.server", () => runtime);
vi.mock("@/lib/billing/live/scoped-checkout-intent", () => ({ createScopedCheckout: scoped }));

const actor = { id: "fixture-user", email: "member@example.test" };
const context = "get_academic_stripe_checkout_context";
let calls: string[];
let released: boolean;
let stripeKey: string;
let providerAmount: number;

beforeEach(() => {
  calls = [];
  released = true;
  stripeKey = "sk_live_fixture_only";
  providerAmount = 35900;
  const deps: LiveDeps = {
    getEnv(name) {
      const settings: Record<string, string> = {
        STRIPE_BILLING_MODE: "live",
        STRIPE_LIVE_ENABLED: "true",
        STRIPE_LIVE_SECRET_KEY: stripeKey,
      };
      return settings[name];
    },
    databaseLiveEnabled: async () => true,
    async rpc<T>(name: string, body: Record<string, unknown>): Promise<T> {
      calls.push(name);
      if (name !== context || !released) throw new Error("ACADEMIC_UNAVAILABLE");
      expect(body).toEqual({
        p_user_id: actor.id,
        p_market_code: "EG",
        p_billing_interval: "month",
      });
      return {
        email: actor.email,
        amount_minor: 35900,
        includes_assistant: true,
        currency_code: "egp",
        market_code: "EG",
        billing_interval: "month",
        discounted: false,
        gateway_customer_id: "cus_existing",
        gateway_product_id: "prod_academic",
        gateway_price_id: "price_academic",
      } as T;
    },
    async stripe<T>(path: string): Promise<T> {
      calls.push(path);
      if (path.startsWith("/prices/price_academic?")) {
        return {
          id: "price_academic",
          object: "price",
          livemode: true,
          active: true,
          type: "recurring",
          currency: "egp",
          unit_amount: providerAmount,
          recurring: { interval: "month" },
          tax_behavior: "exclusive",
          metadata: { environment: "live" },
          product: {
            id: "prod_academic",
            livemode: true,
            active: true,
            metadata: { environment: "live" },
          },
        } as T;
      }
      if (path === "/customers/cus_existing") {
        return {
          object: "customer",
          id: "cus_existing",
          livemode: true,
          metadata: { user_id: actor.id, environment: "live" },
        } as T;
      }
      if (path.startsWith("/subscriptions?"))
        return { object: "list", data: [], has_more: false } as T;
      throw new Error("Unexpected provider request");
    },
  };
  runtime.liveRuntime.mockReset().mockReturnValue(deps);
  runtime.authenticateBearer
    .mockReset()
    .mockImplementation(async (request: Request) =>
      request.headers.get("authorization") === "Bearer fixture" ? actor : null,
    );
  scoped.mockReset().mockResolvedValue({
    id: "cs_academic",
    url: "https://checkout.stripe.com/c/pay/cs_academic",
    status: "open",
  });
});

const checkout = (auth = true, academicAssistant = false) =>
  handleLiveCheckout(
    new Request("https://masaarat.ai/api/stripe-live/checkout", {
      method: "POST",
      headers: {
        ...(auth ? { Authorization: "Bearer fixture" } : {}),
        Origin: "https://masaarat.ai",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        product: "academic",
        marketCode: "EG",
        billingInterval: "month",
        locale: "ar-Gulf",
        academicAssistant,
      }),
    }),
  );

it("rejects anonymous callers before database/provider calls", async () => {
  expect((await checkout(false)).status).toBe(401);
  expect(runtime.liveRuntime).not.toHaveBeenCalled();
  expect(calls).toEqual([]);
  expect(scoped).not.toHaveBeenCalled();
});

it("does not create a Stripe product or checkout when written release is closed", async () => {
  released = false;
  expect((await checkout()).status).toBe(503);
  expect(calls).toEqual([context]);
  expect(scoped).not.toHaveBeenCalled();
});

it("rejects test credentials in the live Academic checkout", async () => {
  stripeKey = "sk_test_fixture_only";
  const result = await checkout();
  expect(result.status).toBe(503);
  expect(await result.json()).toEqual({ error: "STRIPE_LIVE_CHECKOUT_DISABLED" });
  expect(calls).toEqual([]);
  expect(scoped).not.toHaveBeenCalled();
});

it("uses the existing account/customer and independent Academic scope with locale preservation", async () => {
  const result = await checkout();
  expect(result.status).toBe(200);
  expect(await result.json()).toMatchObject({ sessionId: "cs_academic" });
  expect(scoped).toHaveBeenCalledTimes(1);
  const input = scoped.mock.calls[0][0];
  expect(input).toMatchObject({ userId: actor.id, scope: "academic", offer: false });
  const params: URLSearchParams = input.parameters;
  expect(params.get("customer")).toBe("cus_existing");
  expect(params.get("subscription_data[metadata][product_scope]")).toBe("academic");
  expect(params.get("subscription_data[metadata][environment]")).toBe("live");
  expect(params.get("success_url")).toBe(
    "https://masaarat.ai/academic?payment=success&locale=ar-Gulf",
  );
  expect(params.get("line_items[0][price]")).toBe("price_academic");
});

it("uses the server-priced assistant bundle in the same Academic checkout", async () => {
  expect((await checkout(true, true)).status).toBe(200);
  expect(calls[0]).toBe(context);
  expect(calls[1]).toMatch(/^\/prices\/price_academic\?/);
  const params: URLSearchParams = scoped.mock.calls[0][0].parameters;
  expect(params.get("subscription_data[metadata][academic_assistant]")).toBe("true");
  expect(params.get("subscription_data[metadata][course_id]")).toBe("AC-BUS");
  expect(params.get("line_items[0][price]")).toBe("price_academic");
});

it("rejects mismatched bundle pricing before creating a checkout session", async () => {
  providerAmount = 30900;
  const result = await checkout(true, true);
  expect(result.status).toBe(503);
  expect(await result.json()).toEqual({ error: "LIVE_PRICE_MISMATCH" });
  expect(scoped).not.toHaveBeenCalled();
});
