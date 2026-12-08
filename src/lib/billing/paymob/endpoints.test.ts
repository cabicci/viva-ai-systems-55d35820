// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { handlePaymob } from "./endpoints.server";
import type { PaymobRuntime } from "./runtime.server";
import { readPaymobConfiguration } from "./provider.server";
const userId = "11111111-1111-4111-8111-111111111111";
const orderId = "22222222-2222-4222-8222-222222222222";
const input = {
  selection: { package: "pro", market: "EG", billing_interval: "month", key: orderId },
  billing: { first_name: "Synthetic", last_name: "Fixture", phone_number: "+201000000000" },
};
const config = {
  environment: "live",
  integrationId: 4564356,
  merchantId: 495245,
  ownerId: 777,
  secretKey: "sk_live_fixture",
  publicKey: "pk_live_fixture",
  hmacSecret: "fixture",
  apiKey: "fixture",
} as const;
const request = (path = "checkout", body: unknown = input, origin = "https://masaarat.ai") =>
  new Request(`https://masaarat.ai/api/billing/paymob/${path}`, {
    method: "POST",
    headers: { Origin: origin },
    body: JSON.stringify(body),
  });
function runtime() {
  const command = vi
    .fn()
    .mockResolvedValue({ orderId, amountMinor: 16900, currency: "EGP", title: "pro" });
  return {
    command,
    authenticate: vi.fn().mockResolvedValue({ id: userId, email: "verified@example.test" }),
    checkoutEnabled: vi.fn().mockReturnValue(true),
    configuration: () => config,
    createIntention: vi
      .fn()
      .mockResolvedValue({ url: "https://eg.checkout.paymob.com/?clientSecret=synthetic" }),
    verifyProcessedCallback: vi.fn().mockResolvedValue({ order: { id: 999 } }),
    verifyPaymobEvidence: vi.fn().mockResolvedValue({ state: "paid" }),
    readTransaction: vi.fn(),
  };
}
describe("Paymob HTTP boundaries", () => {
  it("takes money from the canonical database quote and email from verified identity", async () => {
    const deps = runtime();
    const result = await handlePaymob(request(), deps as unknown as PaymobRuntime);
    expect(result.status).toBe(200);
    expect(deps.createIntention.mock.calls[0][0]).toMatchObject({
      amountMinor: 16900,
      userId,
      localOrderId: orderId,
    });
    expect(deps.createIntention.mock.calls[0][1]).toEqual({
      ...input.billing,
      email: "verified@example.test",
    });
    expect(deps.createIntention.mock.calls[0][2]).toEqual({
      notificationUrl: "https://masaarat.ai/api/public/paymob/notification",
      redirectionUrl: "https://masaarat.ai/payments/paymob-return",
    });
  });
  it.each([
    { ...input, amount: 1 },
    { ...input, billing: { ...input.billing, email: "attacker@example.test" } },
    { ...input, selection: { ...input.selection, userId } },
    { ...input, selection: { ...input.selection, market: "INTL" } },
  ])("rejects client price, identity and unsupported market", async (body) => {
    const deps = runtime();
    expect(
      (await handlePaymob(request("checkout", body), deps as unknown as PaymobRuntime)).status,
    ).toBe(400);
    expect(deps.command).not.toHaveBeenCalled();
  });
  it("rejects cross-origin checkout before identity or mutation", async () => {
    const deps = runtime();
    expect(
      (
        await handlePaymob(
          request("checkout", input, "https://other.test"),
          deps as unknown as PaymobRuntime,
        )
      ).status,
    ).toBe(403);
    expect(deps.authenticate).not.toHaveBeenCalled();
  });
  it("rejects anonymous checkout", async () => {
    const deps = runtime();
    deps.authenticate.mockResolvedValue(null);
    expect((await handlePaymob(request(), deps as unknown as PaymobRuntime)).status).toBe(401);
    expect(deps.command).not.toHaveBeenCalled();
  });
  it("fails closed on configuration errors without breaking method inventory", async () => {
    const deps = runtime();
    deps.command.mockRejectedValue(new Error("SECRET_NOT_FOR_CLIENT"));
    const response = await handlePaymob(
      new Request("https://masaarat.ai/api/billing/paymob/available"),
      deps as unknown as PaymobRuntime,
    );
    expect(await response.json()).toEqual({ available: false });
  });
  it("does not retry ambiguous provider creation or disclose provider errors", async () => {
    const deps = runtime();
    deps.createIntention.mockRejectedValue(new Error("SENSITIVE_PROVIDER_BODY"));
    const response = await handlePaymob(request(), deps as unknown as PaymobRuntime);
    expect(await response.json()).toEqual({ error: "PAYMOB_REVIEW_REQUIRED", orderId });
    expect(deps.createIntention).toHaveBeenCalledTimes(1);
  });
  it("scopes status to the verified user", async () => {
    const deps = runtime();
    deps.command.mockResolvedValue({
      orderId,
      reference: "MS123",
      state: "paid",
      amountMinor: 100,
      currency: "EGP",
    });
    expect(
      (await handlePaymob(request("status", { orderId }), deps as unknown as PaymobRuntime)).status,
    ).toBe(200);
    expect(deps.command).toHaveBeenCalledWith("status", userId, { orderId });
    expect(deps.createIntention).not.toHaveBeenCalled();
  });
  it("does not acknowledge a callback before signature, inquiry and ledger settlement", async () => {
    const deps = runtime();
    deps.checkoutEnabled.mockReturnValue(false);
    deps.command.mockResolvedValueOnce({ ...config, localOrderId: orderId, userId });
    deps.command.mockRejectedValueOnce(new Error("LEDGER_UNAVAILABLE"));
    const response = await handlePaymob(
      new Request("https://masaarat.ai/api/public/paymob/notification?hmac=fixture", {
        method: "POST",
        body: "{}",
      }),
      deps as unknown as PaymobRuntime,
    );
    expect(response.status).toBe(503);
    expect(deps.verifyPaymobEvidence).toHaveBeenCalledTimes(1);
    expect(deps.command.mock.calls[1]).toEqual([
      "record",
      userId,
      { orderId, evidence: { state: "paid" } },
    ]);
  });
  it("rejects invalid signatures without database lookup", async () => {
    const deps = runtime();
    deps.verifyProcessedCallback.mockRejectedValue(new Error("BAD_HMAC"));
    const response = await handlePaymob(
      new Request("https://masaarat.ai/api/public/paymob/notification", {
        method: "POST",
        body: "{}",
      }),
      deps as unknown as PaymobRuntime,
    );
    expect(response.status).toBe(400);
    expect(deps.command).not.toHaveBeenCalled();
  });
});
describe("Live configuration", () => {
  const env: Record<string, string> = {
    PAYMOB_MODE: "live",
    PAYMOB_LIVE_SECRET_KEY: "sk_live_fixture",
    PAYMOB_LIVE_PUBLIC_KEY: "egy_pk_live_fixture",
    PAYMOB_LIVE_HMAC_SECRET: "fixture",
    PAYMOB_LIVE_API_KEY: "fixture",
    PAYMOB_LIVE_OWNER_ID: "777",
    PAYMOB_LIVE_INTEGRATION_ID: "4564356",
  };
  it("supports online Live integration without assuming merchant equals owner", () => {
    expect(readPaymobConfiguration((name) => env[name])).toMatchObject({
      environment: "live",
      ownerId: 777,
      merchantId: 495245,
    });
  });
  it.each(["2766053", "4866444", "4564357", "4564358"])(
    "rejects non-online-Live integration %s",
    (id) => {
      expect(() =>
        readPaymobConfiguration((name) => (name === "PAYMOB_LIVE_INTEGRATION_ID" ? id : env[name])),
      ).toThrow();
    },
  );
  it("rejects Test keys in Live mode", () => {
    expect(() =>
      readPaymobConfiguration((name) =>
        name === "PAYMOB_LIVE_SECRET_KEY" ? "sk_test_fixture" : env[name],
      ),
    ).toThrow();
  });
});
