import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { handleLiveWebhookEvent, type LiveDeps } from "../live/stripe-live";

const buyer = "11111111-1111-4111-8111-111111111111";
const target = "22222222-2222-4222-8222-222222222222";
const secret = "whsec_synthetic_package_only";

function fixture(currency = "egp", result = "confirmed") {
  const paidAt = Math.floor(Date.now() / 1000) - 900;
  const metadata = { masaarat_package_order: target, masaarat_package_buyer: buyer };
  const total = 12345;
  const shared = { currency, customer: null, livemode: true };
  const checkout = {
    ...shared,
    object: "checkout.session",
    mode: "payment",
    subscription: null,
    id: "cs_live_synthetic123",
    client_reference_id: target,
    status: "complete",
    metadata: { ...metadata },
    amount_total: total,
    amount_subtotal: total,
    payment_status: "paid",
    payment_intent: "pi_package",
  };
  const intent = {
    ...shared,
    object: "payment_intent",
    id: "pi_package",
    status: "succeeded",
    metadata: { ...metadata },
    amount: total,
    amount_received: total,
    latest_charge: "ch_package",
  };
  const charge = {
    ...shared,
    object: "charge",
    id: "ch_package",
    payment_intent: "pi_package",
    status: "succeeded",
    paid: true,
    captured: true,
    amount: total,
    amount_captured: total,
    created: paidAt,
    refunded: false,
    amount_refunded: 0,
    disputed: false,
    payment_method_details: { type: "card" },
  };
  const objects = new Map<string, unknown>([
    ["/checkout/sessions/" + checkout.id, checkout],
    ["/payment_intents/" + intent.id, intent],
    ["/charges/" + charge.id, charge],
  ]);
  const settled = vi.fn(async (_args: Record<string, unknown>) => result);
  const rpc = vi.fn(async (name: string, body: Record<string, unknown>) => {
    if (name === "lc09_financial_expired") return false;
    if (name === "package_stripe_paid") return settled(body);
    throw new Error("Unexpected legacy call");
  });
  const stripe = vi.fn(async (path: string) => {
    if (!objects.has(path)) throw new Error("Unexpected provider path");
    return objects.get(path);
  });
  const deps: LiveDeps = {
    getEnv: (n) => (n === "STRIPE_LIVE_WEBHOOK_SECRET" ? secret : undefined),
    databaseLiveEnabled: async () => false,
    stripe: async <T,>(path: string) => (await stripe(path)) as T,
    rpc: async <T,>(name: string, body: Record<string, unknown>) => (await rpc(name, body)) as T,
  };
  const send = async (
    options: {
      id?: string;
      live?: boolean;
      invalid?: boolean;
      type?: string;
      data?: Record<string, unknown>;
    } = {},
  ) => {
    const t = Math.floor(Date.now() / 1000);
    const raw = JSON.stringify({
      id: options.id ?? "evt_package",
      type: options.type ?? "checkout.session.completed",
      created: t,
      livemode: options.live ?? true,
      data: { object: { ...checkout, ...options.data } },
    });
    const mac = createHmac("sha256", secret)
      .update(t + "." + raw)
      .digest("hex");
    return handleLiveWebhookEvent(raw, "t=" + t + ",v1=" + (options.invalid ? "0" : mac), deps);
  };
  return { paidAt, checkout, intent, charge, settled, rpc, stripe, send };
}

describe("signed package checkout settlement", () => {
  it.each(["egp", "usd"])(
    "uses the same immutable charge time on retries (%s)",
    async (currency) => {
      const f = fixture(currency);
      expect((await f.send()).body.status).toBe("confirmed");
      f.settled.mockResolvedValueOnce("duplicate");
      expect(
        (await f.send({ id: "evt_second", type: "checkout.session.async_payment_succeeded" })).body
          .status,
      ).toBe("duplicate");
      const expected = {
        buyer,
        target,
        checkout: f.checkout.id,
        notification: "evt_package",
        intent: f.intent.id,
        charge: f.charge.id,
        amount: 12345,
        denomination: currency.toUpperCase(),
        paid_at: new Date(f.paidAt * 1000).toISOString(),
      };
      expect(f.settled.mock.calls).toEqual([
        [expected],
        [{ ...expected, notification: "evt_second" }],
      ]);
      expect(f.rpc.mock.calls.map(([name]) => name)).toEqual([
        "lc09_financial_expired",
        "package_stripe_paid",
        "lc09_financial_expired",
        "package_stripe_paid",
      ]);
    },
  );
  it("rejects unsigned or non-live events before reading a checkout", async () => {
    const f = fixture();
    expect((await f.send({ invalid: true })).status).toBe(400);
    expect((await f.send({ live: false })).status).toBe(400);
    expect(f.rpc).not.toHaveBeenCalled();
    expect(f.stripe).not.toHaveBeenCalled();
  });
  it("never treats an unpaid session as proof", async () => {
    const f = fixture();
    f.checkout.payment_status = "unpaid";
    expect((await f.send()).body.pending).toBe(true);
    expect(f.settled).not.toHaveBeenCalled();
    expect(f.stripe).toHaveBeenCalledTimes(1);
  });
  it("acknowledges a recorded exception but retries a failed settlement", async () => {
    const f = fixture("egp", "review");
    expect((await f.send()).body.status).toBe("review");
    f.settled.mockRejectedValueOnce(new Error("Storage unavailable"));
    expect((await f.send()).status).toBe(500);
    expect(f.settled).toHaveBeenCalledTimes(2);
  });
  it.each([
    "order",
    "session",
    "buyer",
    "amount",
    "charge",
    "currency",
    "test",
    "refund",
    "dispute",
    "capture",
    "method",
  ])("will not settle an inconsistent or risky %s", async (field) => {
    const f = fixture();
    const data: Record<string, unknown> = {};
    if (field === "order") data.client_reference_id = buyer;
    if (field === "session") data.id = "cs_live_unbound";
    if (field === "buyer") f.intent.metadata.masaarat_package_buyer = target;
    if (field === "amount") f.intent.amount_received--;
    if (field === "charge") f.charge.payment_intent = "pi_other";
    if (field === "currency") f.charge.currency = "usd";
    if (field === "test") f.charge.livemode = false;
    if (field === "refund") f.charge.amount_refunded = 1;
    if (field === "dispute") f.charge.disputed = true;
    if (field === "capture") f.charge.amount_captured = 0;
    if (field === "method") f.charge.payment_method_details.type = "bank_transfer";
    expect((await f.send({ data })).status).toBe(500);
    expect(f.settled).not.toHaveBeenCalled();
    expect(f.rpc.mock.calls.every(([name]) => name === "lc09_financial_expired")).toBe(true);
  });
});
