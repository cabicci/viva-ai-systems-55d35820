// @vitest-environment node
import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  buildIntentionBody,
  hmacProjection,
  mayCreateIntention,
  planPaymobTransition,
  validateBinding,
  verifyIntentionResponse,
  verifyPaymobEvidence,
  verifyProcessedCallback,
  type PaymobBinding,
  type PaymobCanonicalQuote,
  type PaymobEvidence,
} from "./protocol";
import { parseCommand } from "@/lib/commerce/contracts";
import { effectivePaymentMethod, manualMethodAvailable } from "@/lib/commerce/payment-methods";
import { PAYMOB_EG_CAPABILITIES } from "@/lib/billing/gateway/adapter";

// All identities, amounts, signatures and credentials in this file are synthetic.
const key = "synthetic-offline-hmac-only";
const now = Date.parse("2026-12-04T11:00:00Z");
const localOrderId = "11111111-1111-4111-8111-111111111111";
const userId = "22222222-2222-4222-8222-222222222222";
const binding: PaymobBinding = {
  provider: "paymob_eg",
  environment: "test",
  localOrderId,
  userId,
  reference: `masaarat-paymob-test-${localOrderId}`,
  amountMinor: 7500,
  currency: "EGP",
  integrationId: 900001,
  merchantId: 900002,
  ownerId: 900003,
  providerOrderId: 900004,
  intentionId: "pi_test_offline_fixture",
  createdAt: "2026-12-04T10:55:00Z",
};
const quote: PaymobCanonicalQuote = {
  provider: "paymob_eg",
  environment: "test",
  localOrderId,
  userId,
  amountMinor: 7500,
  currency: "EGP",
  integrationId: 900001,
  title: "Synthetic order",
};
function transaction() {
  return {
    amount_cents: 7500,
    created_at: "2026-12-04T10:56:00Z",
    currency: "EGP",
    error_occured: false,
    has_parent_transaction: false,
    id: 900005,
    integration_id: 900001,
    is_3d_secure: true,
    is_auth: false,
    is_capture: false,
    is_refunded: false,
    is_standalone_payment: true,
    is_voided: false,
    order: { id: 900004, merchant: { id: 900002 }, merchant_order_id: binding.reference },
    owner: 900003,
    pending: false,
    source_data: { pan: "1234", sub_type: "SyntheticCard", type: "card" },
    success: true,
  };
}
type Transaction = ReturnType<typeof transaction>;
// Deliberately independent explicit concatenation: not production's projection.
function signature(t: Transaction) {
  const text = `${t.amount_cents}${t.created_at}${t.currency}${t.error_occured}${t.has_parent_transaction}${t.id}${t.integration_id}${t.is_3d_secure}${t.is_auth}${t.is_capture}${t.is_refunded}${t.is_standalone_payment}${t.is_voided}${t.order.id}${t.owner}${t.pending}${t.source_data.pan}${t.source_data.sub_type}${t.source_data.type}${t.success}`;
  return createHmac("sha512", key).update(text).digest("hex");
}
const raw = (t = transaction()) => JSON.stringify({ type: "TRANSACTION", obj: t });
const verify = (t = transaction(), b: unknown = binding, actual: unknown = t) =>
  verifyPaymobEvidence(raw(t), signature(t), key, b, vi.fn().mockResolvedValue(actual), now);
function intentionResponse() {
  return {
    object: "paymentintention",
    id: binding.intentionId,
    intention_order_id: 900004,
    special_reference: binding.reference,
    intention_detail: { amount: 7500, currency: "EGP" },
    payment_methods: [
      { integration_id: 900001, method_type: "online", currency: "EGP", live: false },
    ],
    client_secret: "synthetic-not-returned",
    payment_keys: [{ key: "synthetic-not-returned" }],
  };
}
const callbacks = {
  notificationUrl: "https://masaarat.ai/api/public/paymob/notification",
  redirectionUrl: "https://masaarat.ai/payments/paymob-return",
};
const billing = {
  first_name: "Synthetic",
  last_name: "Fixture",
  email: "fixture@example.test",
  phone_number: "+201000000000",
};

describe("Paymob offline intention protocol", () => {
  it("sends the canonical minor amount and only one reviewed online integration with per-intention callbacks", () => {
    const body = buildIntentionBody(quote, billing, callbacks);
    expect(body.amount).toBe(7500);
    expect(body.items).toEqual([{ name: "Synthetic order", amount: 7500, quantity: 1 }]);
    expect(body.currency).toBe("EGP");
    expect(body.payment_methods).toEqual([900001]);
    expect(body.special_reference).toBe(binding.reference);
    expect(body.notification_url).toBe(callbacks.notificationUrl);
    expect(body.redirection_url).toBe(callbacks.redirectionUrl);
    expect(body).not.toHaveProperty("subscription_plan_id");
  });
  it.each([4564356, 2783594, 4866444])(
    "rejects owner-reported Live integration %s in a test intention",
    (integrationId) => {
      expect(() => buildIntentionBody({ ...quote, integrationId }, billing, callbacks)).toThrow(
        "PAYMOB_INTEGRATION_NOT_SUPPORTED",
      );
    },
  );
  it("never treats SUBSCRIPTION 4866444 as a supported standard payment integration", () => {
    expect(() =>
      buildIntentionBody(
        { ...quote, environment: "live", integrationId: 4866444 },
        billing,
        callbacks,
      ),
    ).toThrow("PAYMOB_INTEGRATION_NOT_SUPPORTED");
  });
  it("rejects currency switching and noninteger amounts", () => {
    expect(() =>
      buildIntentionBody(
        { ...quote, currency: "USD" } as unknown as PaymobCanonicalQuote,
        billing,
        callbacks,
      ),
    ).toThrow();
    expect(() =>
      buildIntentionBody({ ...quote, amountMinor: 74.99 }, billing, callbacks),
    ).toThrow();
  });
  it("does not invent required payer data", () => {
    expect(() => buildIntentionBody(quote, { email: billing.email }, callbacks)).toThrow();
  });
  it.each([
    { ...callbacks, notificationUrl: "http://masaarat.ai/api/public/paymob/notification" },
    { ...callbacks, notificationUrl: "https://other.example/api/public/paymob/notification" },
    { ...callbacks, redirectionUrl: "https://masaarat.ai/payments/paymob-return?success=true" },
    { ...callbacks, notificationUrl: "https://masaarat.ai/api/public/stripe-live-webhook" },
  ])("rejects callback confusion %j", (urls) => {
    expect(() => buildIntentionBody(quote, billing, urls)).toThrow("PAYMOB_CALLBACK_INVALID");
  });
  it("projects only verified identifiers, never checkout credentials, into the stored binding", () => {
    expect(verifyIntentionResponse(intentionResponse(), quote)).toEqual({
      intentionId: binding.intentionId,
      providerOrderId: 900004,
    });
  });
  it.each([
    { ...intentionResponse(), id: "pi_live_wrong_environment" },
    { ...intentionResponse(), special_reference: "foreign-site-order" },
    { ...intentionResponse(), intention_detail: { amount: 7499, currency: "EGP" } },
    {
      ...intentionResponse(),
      payment_methods: [
        { integration_id: 900001, method_type: "online", currency: "EGP", live: true },
      ],
    },
    {
      ...intentionResponse(),
      payment_methods: [
        { integration_id: 2783594, method_type: "online", currency: "EGP", live: false },
      ],
    },
  ])("rejects an intention readback that differs from the canonical order", (response) => {
    expect(() => verifyIntentionResponse(response, quote)).toThrow("PAYMOB_INTENTION_MISMATCH");
  });
  it("binds the environment and local order to the immutable reference", () => {
    expect(() =>
      validateBinding({ ...binding, reference: `masaarat-paymob-live-${localOrderId}` }),
    ).toThrow("PAYMOB_BINDING_INVALID");
  });
});

describe("Paymob callback authentication and evidence", () => {
  it("uses exactly the documented 20-field concatenation, including nested source data", async () => {
    expect(hmacProjection(transaction())).toBe(
      "75002026-12-04T10:56:00ZEGPfalsefalse900005900001truefalsefalsefalsetruefalse900004900003false1234SyntheticCardcardtrue",
    );
    expect((await verifyProcessedCallback(raw(), signature(transaction()), key)).id).toBe(900005);
  });
  const tampering: Array<[string, (t: Transaction) => void]> = [
    [
      "amount_cents",
      (t) => {
        t.amount_cents += 1;
      },
    ],
    [
      "created_at",
      (t) => {
        t.created_at = "2026-12-04T10:57:00Z";
      },
    ],
    [
      "currency",
      (t) => {
        t.currency = "USD";
      },
    ],
    [
      "error_occured",
      (t) => {
        t.error_occured = true;
      },
    ],
    [
      "has_parent_transaction",
      (t) => {
        t.has_parent_transaction = true;
      },
    ],
    [
      "id",
      (t) => {
        t.id += 1;
      },
    ],
    [
      "integration_id",
      (t) => {
        t.integration_id += 1;
      },
    ],
    [
      "is_3d_secure",
      (t) => {
        t.is_3d_secure = false;
      },
    ],
    [
      "is_auth",
      (t) => {
        t.is_auth = true;
      },
    ],
    [
      "is_capture",
      (t) => {
        t.is_capture = true;
      },
    ],
    [
      "is_refunded",
      (t) => {
        t.is_refunded = true;
      },
    ],
    [
      "is_standalone_payment",
      (t) => {
        t.is_standalone_payment = false;
      },
    ],
    [
      "is_voided",
      (t) => {
        t.is_voided = true;
      },
    ],
    [
      "order.id",
      (t) => {
        t.order.id += 1;
      },
    ],
    [
      "owner",
      (t) => {
        t.owner += 1;
      },
    ],
    [
      "pending",
      (t) => {
        t.pending = true;
      },
    ],
    [
      "source_data.pan",
      (t) => {
        t.source_data.pan = "5678";
      },
    ],
    [
      "source_data.sub_type",
      (t) => {
        t.source_data.sub_type = "Other";
      },
    ],
    [
      "source_data.type",
      (t) => {
        t.source_data.type = "wallet";
      },
    ],
    [
      "success",
      (t) => {
        t.success = false;
      },
    ],
  ];
  it.each(tampering)("rejects tampering with signed field %s", async (_field, mutate) => {
    const t = transaction();
    mutate(t);
    await expect(verifyProcessedCallback(raw(t), signature(transaction()), key)).rejects.toThrow(
      "PAYMOB_CALLBACK_REJECTED",
    );
  });
  it.each([null, "", "00", "f".repeat(128)])(
    "rejects missing/malformed/wrong signatures before provider lookup",
    async (sig) => {
      const lookup = vi.fn();
      await expect(verifyPaymobEvidence(raw(), sig, key, binding, lookup, now)).rejects.toThrow(
        "PAYMOB_CALLBACK_REJECTED",
      );
      expect(lookup).not.toHaveBeenCalled();
    },
  );
  it("rejects unsigned token callbacks instead of processing card tokens", async () => {
    await expect(
      verifyProcessedCallback(
        JSON.stringify({ type: "TOKEN", obj: transaction() }),
        signature(transaction()),
        key,
      ),
    ).rejects.toThrow("PAYMOB_CALLBACK_REJECTED");
  });
  it("rejects missing signed booleans rather than defaulting them to false", async () => {
    const { pending: _pending, ...partial } = transaction();
    await expect(
      verifyProcessedCallback(
        JSON.stringify({ type: "TRANSACTION", obj: partial }),
        signature(transaction()),
        key,
      ),
    ).rejects.toThrow("PAYMOB_CALLBACK_REJECTED");
  });
  it.each([
    { ...binding, amountMinor: 7499 },
    { ...binding, ownerId: 1 },
    { ...binding, providerOrderId: 1 },
    { ...binding, integrationId: 1 },
  ])("rejects signed but foreign payment bindings before readback", async (b) => {
    const lookup = vi.fn();
    await expect(
      verifyPaymobEvidence(raw(), signature(transaction()), key, b, lookup, now),
    ).rejects.toThrow("PAYMOB_PAYMENT_MISMATCH");
    expect(lookup).not.toHaveBeenCalled();
  });
  it("requires the authenticated readback merchant and reference, not unsigned callback fields", async () => {
    const actual = transaction();
    actual.order.merchant.id = 1;
    await expect(verify(transaction(), binding, actual)).rejects.toThrow(
      "PAYMOB_READBACK_MISMATCH",
    );
    const wrongReference = transaction();
    wrongReference.order.merchant_order_id = "other-site";
    await expect(verify(transaction(), binding, wrongReference)).rejects.toThrow(
      "PAYMOB_READBACK_MISMATCH",
    );
  });
  it("ignores spoofed unsigned environment, extras and merchant fields in a callback", async () => {
    const t = transaction();
    const payload = JSON.stringify({
      type: "TRANSACTION",
      obj: {
        ...t,
        is_live: true,
        extras: { user_id: "attacker" },
        order: { ...t.order, merchant: { id: 1 }, merchant_order_id: "spoof" },
      },
    });
    const e = await verifyPaymobEvidence(payload, signature(t), key, binding, async () => t, now);
    expect(e.environment).toBe("test");
    expect(e.userId).toBe(userId);
    expect(e.state).toBe("paid");
  });
  it("does not promote a stale successful callback over a newer refunded provider readback", async () => {
    const actual = transaction();
    actual.is_refunded = true;
    await expect(verify(transaction(), binding, actual)).rejects.toThrow(
      "PAYMOB_READBACK_MISMATCH",
    );
  });
  it("accepts documented naive timestamps only through exact authenticated inquiry and order binding, without guessing timezone", async () => {
    const t = transaction();
    t.created_at = "2026-12-04T10:56:00.628623";
    await expect(verify(t)).resolves.toMatchObject({ state: "paid", localOrderId });
    await expect(
      verify(t, binding, { ...t, created_at: "2026-12-04T10:56:01.628623" }),
    ).rejects.toThrow("PAYMOB_READBACK_MISMATCH");
  });
  it.each(["2026-12-04T10:40:00Z", "2026-12-04T11:20:00Z"])(
    "rejects transaction creation outside the bound order's time window",
    async (created_at) => {
      await expect(verify({ ...transaction(), created_at })).rejects.toThrow(
        "PAYMOB_PAYMENT_TIME_MISMATCH",
      );
    },
  );
  it.each(["is_auth", "is_capture", "has_parent_transaction"] as const)(
    "fails closed on unsupported operation %s",
    async (flag) => {
      await expect(verify({ ...transaction(), [flag]: true })).rejects.toThrow(
        "PAYMOB_OPERATION_NOT_SUPPORTED",
      );
    },
  );
  it("does not invent wallet support", async () => {
    const t = transaction();
    t.source_data.type = "wallet";
    await expect(verify(t)).rejects.toThrow("PAYMOB_OPERATION_NOT_SUPPORTED");
  });
  it.each([
    ["paid", {}],
    ["pending", { pending: true }],
    ["failed", { success: false }],
    ["failed", { error_occured: true }],
    ["held", { is_refunded: true }],
    ["held", { is_voided: true }],
  ] as const)(
    "normalizes verified evidence to %s without granting access",
    async (state, flags) => {
      expect((await verify({ ...transaction(), ...flags })).state).toBe(state);
    },
  );
});

describe("offline transition policy (not a database fulfillment test)", () => {
  const e: PaymobEvidence = {
    state: "paid",
    transactionId: 900005,
    providerOrderId: 900004,
    intentionId: binding.intentionId,
    localOrderId,
    userId,
    environment: "test",
    amountMinor: 7500,
  };
  it("duplicate success is not another grant", () => {
    expect(planPaymobTransition({ state: "paid", paymentId: 900005 }, e)).toEqual({
      state: "paid",
      grant: false,
      requiresReview: false,
    });
  });
  it("late failure does not undo paid access", () => {
    expect(
      planPaymobTransition({ state: "paid", paymentId: 900005 }, { ...e, state: "failed" }).state,
    ).toBe("paid");
  });
  it("a hold cannot be released by any ordinary success", () => {
    expect(planPaymobTransition({ state: "held", paymentId: 900005 }, e)).toEqual({
      state: "held",
      grant: false,
      requiresReview: true,
    });
  });
  it("a second successful transaction is reviewed, not silently granted", () => {
    expect(planPaymobTransition({ state: "paid", paymentId: 1 }, e)).toEqual({
      state: "held",
      grant: false,
      requiresReview: true,
    });
  });
  it("a local cancellation followed by payment requires review", () => {
    expect(planPaymobTransition({ state: "canceled", paymentId: null }, e)).toEqual({
      state: "held",
      grant: false,
      requiresReview: true,
    });
  });
  it("a late pending callback cannot restore a failed attempt", () => {
    expect(
      planPaymobTransition({ state: "failed", paymentId: null }, { ...e, state: "pending" }).state,
    ).toBe("failed");
  });
  it("a verified success may advance an unpaid attempt, subject to transactional fulfillment", () => {
    expect(planPaymobTransition({ state: "pending", paymentId: null }, e)).toEqual({
      state: "paid",
      grant: true,
      requiresReview: false,
    });
  });
  it.each(["creating", "bound", "ambiguous", "terminal"] as const)(
    "never recreates an intention in %s state",
    (state) => {
      expect(mayCreateIntention(state)).toBe(false);
    },
  );
  it("only a durably new attempt may create an intention", () => {
    expect(mayCreateIntention("new")).toBe(true);
  });
});

describe("existing methods remain authoritative", () => {
  it.each(["instapay", "wallet", "bank"])(
    "preserves configured %s selection and instructions",
    (code) => {
      const method = {
        code,
        enabled: true,
        destination: "synthetic",
        instructions: "fixture",
        currencies: ["EGP"],
      };
      expect(manualMethodAvailable(method, "EGP")).toBe(true);
      expect(effectivePaymentMethod(code, [method], "EGP")).toBe(code);
    },
  );
  it("preserves Stripe as its own checkout rail", () => {
    expect(effectivePaymentMethod("stripe", [], "EGP")).toBe("stripe");
  });
  it("does not activate Paymob capabilities by installing a protocol module", () => {
    expect(PAYMOB_EG_CAPABILITIES.createCheckoutSession).toBe(false);
    expect(PAYMOB_EG_CAPABILITIES.verifyWebhook).toBe(false);
    expect(PAYMOB_EG_CAPABILITIES.createSubscription).toBe(false);
  });
  it("does not route Paymob orders into manual confirmation", () => {
    expect(() =>
      parseCommand({
        action: "create_one_time_order",
        data: {
          kind: "question_topup",
          wallet_scope: "account",
          method: "paymob",
          key: localOrderId,
        },
      }),
    ).toThrow();
  });
});
