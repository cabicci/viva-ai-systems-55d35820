// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import {
  createTestIntention,
  readPaymobTestConfiguration,
  readTestTransaction,
  type IntentionPreparationStore,
} from "./test-provider.server";
import type { PaymobCanonicalQuote } from "./protocol";

// Synthetic fixtures only; no environment credentials or provider calls are used.
const env: Record<string, string> = {
  PAYMOB_TEST_QA_ENABLED: "true",
  PAYMOB_TEST_SECRET_KEY: "sk_test_synthetic",
  PAYMOB_TEST_PUBLIC_KEY: "egy_pk_test_synthetic",
  PAYMOB_TEST_HMAC_SECRET: "synthetic",
  PAYMOB_TEST_API_KEY: "synthetic",
  PAYMOB_TEST_INTEGRATION_ID: "2766053",
  PAYMOB_TEST_OWNER_ID: "900003",
};
const getEnv = (name: string) => env[name];
const quote: PaymobCanonicalQuote = {
  provider: "paymob_eg",
  environment: "test",
  localOrderId: "11111111-1111-4111-8111-111111111111",
  userId: "22222222-2222-4222-8222-222222222222",
  amountMinor: 7500,
  currency: "EGP",
  integrationId: 2766053,
  title: "Synthetic",
};
const billing = {
  first_name: "Synthetic",
  last_name: "Fixture",
  email: "fixture@example.test",
  phone_number: "+201000000000",
};
const callbacks = {
  notificationUrl: "https://masaarat.ai/api/public/paymob/notification",
  redirectionUrl: "https://masaarat.ai/payments/paymob-return",
};
function response() {
  return Response.json(
    {
      object: "paymentintention",
      id: "pi_test_synthetic",
      intention_order_id: 900004,
      special_reference: `masaarat-paymob-test-${quote.localOrderId}`,
      intention_detail: { amount: 7500, currency: "EGP" },
      payment_methods: [
        { integration_id: 2766053, method_type: "online", currency: "EGP", live: false },
      ],
      client_secret: "egy_csk_test_synthetic",
    },
    { status: 201 },
  );
}
function store(): IntentionPreparationStore {
  return {
    claimNew: vi.fn().mockResolvedValue(true),
    bind: vi.fn().mockResolvedValue(undefined),
    ambiguous: vi.fn().mockResolvedValue(undefined),
  };
}
describe("test-only provider adapter with mocked store and transport", () => {
  it.each([2766053, 2765991])(
    "accepts verified Test EGP integration %s without assuming merchant is owner",
    (id) => {
      expect(
        readPaymobTestConfiguration((name) =>
          name === "PAYMOB_TEST_INTEGRATION_ID" ? String(id) : getEnv(name),
        ),
      ).toMatchObject({ integrationId: id, merchantId: 495245, ownerId: 900003 });
    },
  );
  it.each(["900001", "0", "NaN", "2766053.5"])("rejects unverified Test integration %s", (id) => {
    expect(() =>
      readPaymobTestConfiguration((name) =>
        name === "PAYMOB_TEST_INTEGRATION_ID" ? id : getEnv(name),
      ),
    ).toThrow("PAYMOB_TEST_CONFIGURATION_REQUIRED");
  });
  it("defaults QA off", () => {
    expect(() => readPaymobTestConfiguration(() => undefined)).toThrow("PAYMOB_TEST_QA_DISABLED");
  });
  it.each([
    "PAYMOB_TEST_SECRET_KEY",
    "PAYMOB_TEST_PUBLIC_KEY",
    "PAYMOB_TEST_HMAC_SECRET",
    "PAYMOB_TEST_API_KEY",
    "PAYMOB_TEST_INTEGRATION_ID",
    "PAYMOB_TEST_OWNER_ID",
  ])("requires %s before any network call", async (missing) => {
    const transport = vi.fn();
    await expect(
      createTestIntention(quote, billing, callbacks, store(), {
        getEnv: (name) => (name === missing ? undefined : getEnv(name)),
        fetch: transport,
      }),
    ).rejects.toThrow("PAYMOB_TEST_CONFIGURATION_REQUIRED");
    expect(transport).not.toHaveBeenCalled();
  });
  it("rejects Live credentials in test configuration", () => {
    expect(() =>
      readPaymobTestConfiguration((name) =>
        name === "PAYMOB_TEST_SECRET_KEY" ? "sk_live_synthetic" : getEnv(name),
      ),
    ).toThrow("PAYMOB_TEST_CONFIGURATION_INVALID");
  });
  it.each([4564356, 2783594, 4866444])(
    "rejects Live integration %s before a provider request",
    (id) => {
      expect(() =>
        readPaymobTestConfiguration((name) =>
          name === "PAYMOB_TEST_INTEGRATION_ID" ? String(id) : getEnv(name),
        ),
      ).toThrow("PAYMOB_TEST_CONFIGURATION_REQUIRED");
    },
  );
  it("cannot create a Live intention", async () => {
    const transport = vi.fn();
    await expect(
      createTestIntention({ ...quote, environment: "live" }, billing, callbacks, store(), {
        getEnv,
        fetch: transport,
      }),
    ).rejects.toThrow("PAYMOB_TEST_SELECTION_INVALID");
    expect(transport).not.toHaveBeenCalled();
  });
  it("calls the official Egypt intention API once and binds only identifiers", async () => {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(response());
    const ledger = store();
    const result = await createTestIntention(quote, billing, callbacks, ledger, {
      getEnv,
      fetch: transport,
    });
    expect(transport).toHaveBeenCalledTimes(1);
    expect(transport.mock.calls[0]?.[0]).toBe("https://accept.paymob.com/v1/intention/");
    expect(ledger.bind).toHaveBeenCalledWith(quote.userId, quote.localOrderId, {
      intentionId: "pi_test_synthetic",
      providerOrderId: 900004,
    });
    expect(new URL(result.url).origin).toBe("https://eg.checkout.paymob.com");
    expect(ledger.ambiguous).not.toHaveBeenCalled();
  });
  it("a repeated/ambiguous durable claim never recreates an intention", async () => {
    const ledger = store();
    ledger.claimNew = vi.fn().mockResolvedValue(false);
    const transport = vi.fn();
    await expect(
      createTestIntention(quote, billing, callbacks, ledger, { getEnv, fetch: transport }),
    ).rejects.toThrow("PAYMOB_INTENTION_ALREADY_STARTED");
    expect(transport).not.toHaveBeenCalled();
  });
  it("an uncertain provider result is retained and not automatically retried", async () => {
    const transport = vi.fn<typeof fetch>().mockRejectedValue(new Error("synthetic timeout"));
    const ledger = store();
    await expect(
      createTestIntention(quote, billing, callbacks, ledger, { getEnv, fetch: transport }),
    ).rejects.toThrow("PAYMOB_INTENTION_RECONCILIATION_REQUIRED");
    expect(transport).toHaveBeenCalledTimes(1);
    expect(ledger.ambiguous).toHaveBeenCalledWith(quote.userId, quote.localOrderId);
    expect(ledger.bind).not.toHaveBeenCalled();
  });
  it("a failed database bind after provider creation cannot release the attempt", async () => {
    const ledger = store();
    ledger.bind = vi.fn().mockRejectedValue(new Error("synthetic db timeout"));
    const transport = vi.fn<typeof fetch>().mockResolvedValue(response());
    await expect(
      createTestIntention(quote, billing, callbacks, ledger, { getEnv, fetch: transport }),
    ).rejects.toThrow("PAYMOB_INTENTION_RECONCILIATION_REQUIRED");
    expect(ledger.ambiguous).toHaveBeenCalledTimes(1);
    expect(transport).toHaveBeenCalledTimes(1);
  });
  it("does not follow provider redirects or leak response bodies in errors", async () => {
    const transport = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response("synthetic private response", { status: 302 }));
    await expect(
      createTestIntention(quote, billing, callbacks, store(), { getEnv, fetch: transport }),
    ).rejects.toThrow(/^PAYMOB_INTENTION_RECONCILIATION_REQUIRED$/);
    expect(transport.mock.calls[0]?.[1]?.redirect).toBe("manual");
  });
  it("uses documented token authentication then transaction inquiry without mutating payments", async () => {
    const transport = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ token: "synthetic" }))
      .mockResolvedValueOnce(Response.json({ id: 900005 }));
    expect(await readTestTransaction(900005, { getEnv, fetch: transport })).toEqual({ id: 900005 });
    expect(transport.mock.calls.map(([url]) => url)).toEqual([
      "https://accept.paymob.com/api/auth/tokens",
      "https://accept.paymob.com/api/acceptance/transactions/900005",
    ]);
    expect(transport.mock.calls[1]?.[1]?.method).toBe("GET");
  });
  it("stops if transaction readback authorization fails", async () => {
    const transport = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response("synthetic", { status: 401 }));
    await expect(readTestTransaction(900005, { getEnv, fetch: transport })).rejects.toThrow(
      "PAYMOB_READBACK_AUTH_UNAVAILABLE",
    );
    expect(transport).toHaveBeenCalledTimes(1);
  });
});
