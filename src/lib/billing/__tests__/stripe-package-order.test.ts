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
  const adjusted = vi.fn(async (_args: Record<string, unknown>) => "recorded");
  const settled = vi.fn(async (_args: Record<string, unknown>) => result);
  const rpc = vi.fn(async (name: string, body: Record<string, unknown>) => {
    if (name === "lc09_financial_expired") return false;
    if (name === "package_stripe_adjust") return adjusted(body);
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
    stripe: async <T>(path: string) => (await stripe(path)) as T,
    rpc: async <T>(name: string, body: Record<string, unknown>) => (await rpc(name, body)) as T,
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
      data: {
        object:
          options.type && !options.type.startsWith("checkout.session.")
            ? options.data
            : { ...checkout, ...options.data },
      },
    });
    const mac = createHmac("sha256", secret)
      .update(t + "." + raw)
      .digest("hex");
    return handleLiveWebhookEvent(raw, "t=" + t + ",v1=" + (options.invalid ? "0" : mac), deps);
  };
  return { paidAt, checkout, intent, charge, settled, rpc, stripe, send, adjusted, objects };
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

function adjustment() {
  const f = fixture();
  const link = { amount: 2300, currency: "egp", payment_intent: f.intent.id, charge: f.charge.id };
  const refund = { ...link, object: "refund", id: "re_partial", status: "succeeded" };
  const dispute = {
    ...link,
    object: "dispute",
    livemode: true,
    id: "dp_example",
    status: "needs_response",
  };
  const list = (...data: unknown[]) => ({ object: "list", has_more: false, data });
  const refunds = list(refund),
    disputes = list(dispute);
  const sessions = list(f.checkout);
  const invoiceQuery = new URLSearchParams({
    "payment[type]": "payment_intent",
    "payment[payment_intent]": f.intent.id,
    status: "paid",
    limit: "100",
  });
  f.objects.set("/invoice_payments?" + invoiceQuery, list());
  f.objects.set("/checkout/sessions?payment_intent=pi_package&limit=100", sessions);
  f.objects.set("/refunds/re_partial", refund);
  f.objects.set("/refunds?charge=ch_package&limit=100", refunds);
  f.objects.set("/disputes?charge=ch_package&limit=100", disputes);
  f.charge.amount_refunded = refund.amount;
  return { ...f, refund, dispute, refunds, disputes, sessions };
}
describe("signed package adjustments", () => {
  it.each(["refund.created", "refund.updated", "charge.refunded", "checkout.session.completed"])(
    "reconciles the same refund before or after payment for %s",
    async (type) => {
      const f = adjustment();
      const data =
        type === "charge.refunded" ? f.charge : type.startsWith("refund.") ? f.refund : undefined;
      expect((await f.send({ type, data })).body.status).toBe("recorded");
      expect(f.adjusted).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          buyer,
          target,
          checkout: f.checkout.id,
          intent: f.intent.id,
          charge: f.charge.id,
          amount: 12345,
          denomination: "EGP",
          changes: [{ id: "re_partial", amount: 2300, state: "refund" }],
        }),
      );
      expect(f.settled).not.toHaveBeenCalled();
    },
  );
  it.each(["pending", "requires_action"])(
    "does not issue a credit for a %s refund",
    async (status) => {
      const f = adjustment();
      f.refund.status = status;
      expect((await f.send({ type: "refund.updated", data: f.refund })).body.ignored).toBe(true);
      expect(f.rpc).not.toHaveBeenCalled();
    },
  );
  it.each(["failed", "canceled"])("checks %s against existing refunds only", async (status) => {
    const f = adjustment();
    f.refund.status = status;
    f.charge.amount_refunded = 0;
    f.adjusted.mockResolvedValueOnce("ignored");
    expect((await f.send({ type: "refund.updated", data: f.refund })).body.ignored).toBe(true);
    expect(f.adjusted).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        changes: [{ id: f.refund.id, amount: f.refund.amount, state: "refund_" + status }],
      }),
    );
    expect(f.settled).not.toHaveBeenCalled();
  });
  it("uses the current failure on a delayed successful refund event", async () => {
    const f = adjustment();
    const stale = { ...f.refund };
    f.refund.status = "failed";
    f.charge.amount_refunded = 0;
    f.adjusted.mockResolvedValue("review");
    expect((await f.send({ type: "refund.updated", data: stale })).body.status).toBe("review");
    expect(
      (await f.send({ id: "evt_retry", type: "refund.failed", data: f.refund })).body.status,
    ).toBe("review");
    expect(f.adjusted).toHaveBeenCalledTimes(2);
    for (const [entry] of f.adjusted.mock.calls)
      expect(entry.changes).toEqual([
        { id: f.refund.id, amount: f.refund.amount, state: "refund_failed" },
      ]);
    expect(f.settled).not.toHaveBeenCalled();
    expect(f.stripe).not.toHaveBeenCalledWith("/refunds?charge=ch_package&limit=100");
  });
  it("rejects a different failed refund amount before review", async () => {
    const f = adjustment();
    f.refund.status = "failed";
    expect((await f.send({ type: "refund.failed", data: { ...f.refund, amount: 1 } })).status).toBe(
      500,
    );
    expect(f.adjusted).not.toHaveBeenCalled();
    expect(f.settled).not.toHaveBeenCalled();
  });
  it("keeps non-package failed refunds out of the package flow", async () => {
    const f = adjustment();
    f.refund.status = "failed";
    Object.assign(f.intent, { metadata: { product_scope: "question_topup" } });
    // A Masaarat payment without invoice proof must remain retryable.
    expect(await f.send({ type: "refund.failed", data: f.refund })).toMatchObject({
      status: 500,
      body: { error: "WEBHOOK_PROCESSING_FAILED" },
    });
    expect(f.stripe).toHaveBeenCalledWith(expect.stringMatching(/^\/invoice_payments\?/));
    expect(f.rpc).not.toHaveBeenCalled();

    // An unrelated payment on the same account has no such obligation.
    const other = adjustment();
    other.refund.status = "failed";
    Object.assign(other.intent, { metadata: {} });
    expect(await other.send({ type: "refund.failed", data: other.refund })).toMatchObject({
      status: 200,
      body: { received: true, ignored: true },
    });
    expect(other.stripe).toHaveBeenCalledWith(expect.stringMatching(/^\/invoice_payments\?/));
    expect(other.stripe.mock.calls).toEqual(f.stripe.mock.calls);
    expect(other.rpc).not.toHaveBeenCalled();
  });
  it.each([
    ["charge.dispute.created", "needs_response", "open"],
    ["charge.dispute.updated", "under_review", "open"],
    ["charge.dispute.closed", "lost", "lost"],
    ["charge.dispute.closed", "prevented", "won"],
    ["charge.dispute.created", "won", "won"],
  ])("uses the current verdict on %s (%s)", async (type, status, state) => {
    const f = adjustment();
    f.charge.disputed = true;
    f.dispute.status = status;
    const data = { ...f.dispute, status: type.endsWith(".created") ? "needs_response" : status };
    expect((await f.send({ type, data })).body.status).toEqual("recorded");
    expect(f.adjusted).toHaveBeenCalledWith(
      expect.objectContaining({
        changes: [
          { id: "re_partial", amount: 2300, state: "refund" },
          { id: "dp_example", amount: 2300, state },
        ],
      }),
    );
    expect(f.settled).not.toHaveBeenCalled();
  });
  it.each(["warning_needs_response", "warning_under_review", "warning_closed"])(
    "leaves access alone for %s and recognises a later dispute on the same reference",
    async (status) => {
      const f = adjustment();
      f.charge.disputed = true;
      f.charge.amount_refunded = 0;
      f.dispute.status = status;
      const type = status === "warning_closed" ? "charge.dispute.closed" : "charge.dispute.updated";
      const data = { ...f.dispute };
      expect((await f.send({ id: "evt_warning", type, data })).body.status).toBe("confirmed");
      expect(f.adjusted).not.toHaveBeenCalled();
      f.dispute.status = "needs_response";
      expect(
        (await f.send({ id: "evt_open", type: "charge.dispute.created", data: { ...f.dispute } }))
          .body.status,
      ).toBe("recorded");
      expect(f.adjusted).toHaveBeenLastCalledWith(
        expect.objectContaining({
          changes: [{ id: f.dispute.id, amount: f.dispute.amount, state: "open" }],
        }),
      );
      f.dispute.status = "lost";
      expect(
        (await f.send({ id: "evt_lost", type: "charge.dispute.closed", data: { ...f.dispute } }))
          .body.status,
      ).toBe("recorded");
      expect(f.adjusted).toHaveBeenLastCalledWith(
        expect.objectContaining({
          changes: [{ id: f.dispute.id, amount: f.dispute.amount, state: "lost" }],
        }),
      );
    },
  );
  it("keeps the actual dispute when an inquiry arrives for the same payment", async () => {
    const f = adjustment();
    f.charge.disputed = true;
    f.dispute.status = "warning_under_review";
    f.disputes.data.push({ ...f.dispute, id: "dp_second", status: "under_review" });
    expect(
      (await f.send({ type: "charge.dispute.updated", data: { ...f.dispute } })).body.status,
    ).toBe("recorded");
    expect(f.adjusted).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        changes: [
          { id: "re_partial", state: "refund", amount: 2300 },
          { id: "dp_second", state: "open", amount: 2300 },
        ],
      }),
    );
  });
  it.each([
    "truncated",
    "foreign",
    "wrongCurrency",
    "unknown",
    "duplicate",
    "total",
    "session",
    "missingBuyer",
    "test",
    "fake",
  ])("rejects %s evidence before adjustment", async (reason) => {
    const f = adjustment();
    f.charge.disputed = true;
    const data = { ...f.dispute };
    if (reason === "truncated") f.refunds.has_more = true;
    if (reason === "foreign") f.dispute.charge = "ch_other";
    if (reason === "wrongCurrency") f.refund.currency = "usd";
    if (reason === "unknown") f.dispute.status = "other";
    if (reason === "duplicate") f.disputes.data.push(f.dispute);
    if (reason === "total") f.charge.amount_refunded++;
    if (reason === "session") f.checkout.client_reference_id = buyer;
    if (reason === "missingBuyer")
      Reflect.deleteProperty(f.intent.metadata, "masaarat_package_buyer");
    if (reason === "test") f.dispute.livemode = false;
    if (reason === "fake") data.id = "dp_different";
    expect((await f.send({ type: "charge.dispute.created", data })).status).toBe(500);
    expect(f.rpc.mock.calls.every(([name]) => name === "lc09_financial_expired")).toBe(true);
  });
  it("does not feed an unmarked dispute closure into the old hold", async () => {
    const f = adjustment();
    Object.assign(f.intent, { metadata: { product_scope: "question_topup" } });
    expect(
      (await f.send({ type: "charge.dispute.closed", data: { ...f.dispute, status: "won" } }))
        .status,
    ).toBe(200);
    expect(f.rpc).not.toHaveBeenCalled();
  });
  it("won't acknowledge a failed adjustment", async () => {
    const f = adjustment();
    f.adjusted.mockRejectedValueOnce(new Error("write failed"));
    expect((await f.send({ type: "refund.updated", data: f.refund })).status).toBe(500);
    expect(f.settled).not.toHaveBeenCalled();
  });
});
