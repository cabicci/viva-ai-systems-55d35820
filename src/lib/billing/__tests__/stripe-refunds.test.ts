// @vitest-environment node
import { describe, expect, it } from "vitest";
import { handleLiveWebhookEvent, type LiveDeps } from "../live/stripe-live";
import { createHmac } from "node:crypto";
import { resolveStripeRefund } from "../../../../supabase/functions/_shared/stripe-refunds";

const owner = "11111111-1111-4111-8111-111111111111";

function fixture() {
  // Test fixtures intentionally allow mutations across several Stripe object shapes.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const objects: Record<string, any> = {
    "/refunds/re_synthetic": {
      id: "re_synthetic",
      object: "refund",
      charge: "ch_synthetic",
      payment_intent: "pi_synthetic",
      status: "succeeded",
      amount: 5000,
      currency: "egp",
    },
    "/charges/ch_synthetic": {
      id: "ch_synthetic",
      livemode: true,
      paid: true,
      customer: "cus_synthetic",
      payment_intent: "pi_synthetic",
      status: "succeeded",
      amount: 16900,
      currency: "egp",
    },
    "/customers/cus_synthetic": {
      id: "cus_synthetic",
      livemode: true,
      metadata: { environment: "live", user_id: owner },
    },
    "/invoices/in_synthetic": {
      id: "in_synthetic",
      livemode: true,
      customer: "cus_synthetic",
      status: "paid",
      amount_paid: 16900,
      currency: "egp",
      parent: { subscription_details: { subscription: "sub_synthetic" } },
    },
    "/subscriptions/sub_synthetic": {
      id: "sub_synthetic",
      status: "active",
      items: { data: [{ price: { id: "price_synthetic" } }] },
      livemode: true,
      customer: "cus_synthetic",
      latest_invoice: "in_synthetic",
      metadata: {
        internal_subscription_id: "internal",
        user_id: owner,
        environment: "live",
        checkout_generation: "generation",
      },
    },
    "/payment_intents/pi_synthetic": {
      id: "pi_synthetic",
      latest_charge: "ch_synthetic",
      livemode: true,
      customer: "cus_synthetic",
      status: "succeeded",
      amount_received: 16900,
      currency: "egp",
    },
    payments: {
      has_more: false,
      data: [
        {
          livemode: true,
          status: "paid",
          invoice: "in_synthetic",
          currency: "egp",
          amount_paid: 16900,
          payment: { type: "payment_intent", payment_intent: "pi_synthetic" },
        },
      ],
    },
  };
  const paths: string[] = [];
  const get = async (path: string) => {
    paths.push(path);
    if (path.startsWith("/invoice_payments?")) {
      const query = new URLSearchParams(path.split("?")[1]);
      expect(query.get("payment[type]")).toBe("payment_intent");
      expect(query.get("payment[payment_intent]")).toBe("pi_synthetic");
      return objects.payments;
    }
    if (!objects[path]) throw new Error("UNEXPECTED_PATH:" + path);
    return objects[path];
  };
  return { objects, get, paths };
}
describe("Stripe refund authoritative invoice correlation", () => {
  it("uses provider relations and current refund status, not supplied metadata", async () => {
    const { objects, get } = fixture();
    objects["/refunds/re_synthetic"].metadata = { invoice_id: "in_wrong", user_id: "wrong" };
    expect((await resolveStripeRefund("re_synthetic", get, "live"))?.rpc).toMatchObject({
      p_gateway_invoice_id: "in_synthetic",
      p_amount_minor: 5000,
      p_is_latest_invoice: true,
      p_status: "succeeded",
    });
  });
  it("accepts the actual Refund shape without livemode while checking payment objects", async () => {
    const { objects, get } = fixture();
    delete objects["/refunds/re_synthetic"].livemode;
    expect((await resolveStripeRefund("re_synthetic", get, "live"))?.rpc.p_gateway_invoice_id).toBe(
      "in_synthetic",
    );
    objects["/payment_intents/pi_synthetic"].livemode = false;
    await expect(resolveStripeRefund("re_synthetic", get, "live")).rejects.toThrow(
      "REFUND_LIVE_REQUIRED",
    );
  });
  it.each([undefined, null, "", "test"])(
    "requires explicit Live mode before any provider query (%s)",
    async (mode) => {
      const { get, paths } = fixture();
      await expect(
        resolveStripeRefund("re_synthetic", get, mode as unknown as "live"),
      ).rejects.toThrow("REFUND_LIVE_REQUIRED");
      expect(paths).toEqual([]);
    },
  );
  it.each([null, "true", 1, false])(
    "rejects a Live refund whose livemode is present but not strictly true: %s",
    async (value) => {
      const { objects, get } = fixture();
      objects["/refunds/re_synthetic"].livemode = value;
      await expect(resolveStripeRefund("re_synthetic", get, "live")).rejects.toThrow(
        "REFUND_LIVE_REQUIRED",
      );
    },
  );
  it("requires the PaymentIntent to attest the environment when the Refund omits livemode", async () => {
    const { objects, get } = fixture();
    objects["/payment_intents/pi_synthetic"].livemode = "true";
    await expect(resolveStripeRefund("re_synthetic", get, "live")).rejects.toThrow(
      "REFUND_LIVE_REQUIRED",
    );
    delete objects["/payment_intents/pi_synthetic"].livemode;
    await expect(resolveStripeRefund("re_synthetic", get, "live")).rejects.toThrow(
      "REFUND_LIVE_REQUIRED",
    );
  });
  it("supports charge-linked refunds and flags old invoices", async () => {
    const { objects, get } = fixture();
    objects["/refunds/re_synthetic"].payment_intent = null;
    objects["/refunds/re_synthetic"].charge = "ch_synthetic";
    objects["/subscriptions/sub_synthetic"].latest_invoice = "in_newer";
    expect((await resolveStripeRefund("re_synthetic", get, "live"))?.rpc.p_is_latest_invoice).toBe(
      false,
    );
  });
  it.each(["refund", "invoice", "subscription", "intent"])(
    "rejects non-live %s data",
    async (kind) => {
      const { objects, get } = fixture();
      const paths = {
        refund: "/refunds/re_synthetic",
        invoice: "/invoices/in_synthetic",
        subscription: "/subscriptions/sub_synthetic",
        intent: "/payment_intents/pi_synthetic",
      };
      objects[paths[kind as keyof typeof paths]].livemode = false;
      await expect(resolveStripeRefund("re_synthetic", get, "live")).rejects.toThrow();
    },
  );
  it("rejects incomplete and ambiguous invoice allocation", async () => {
    const { objects, get } = fixture();
    objects.payments.has_more = true;
    await expect(resolveStripeRefund("re_synthetic", get, "live")).rejects.toThrow("INCOMPLETE");
    objects.payments.has_more = false;
    objects.payments.data.push({ ...objects.payments.data[0], invoice: "in_other" });
    await expect(resolveStripeRefund("re_synthetic", get, "live")).rejects.toThrow("AMBIGUOUS");
  });
  it.each(["currency", "customer", "amount"])("rejects mismatched %s evidence", async (kind) => {
    const { objects, get } = fixture();
    if (kind === "currency") objects["/invoices/in_synthetic"].currency = "usd";
    if (kind === "customer") objects["/payment_intents/pi_synthetic"].customer = "cus_other";
    if (kind === "amount") objects["/payment_intents/pi_synthetic"].amount_received = 17000;
    await expect(resolveStripeRefund("re_synthetic", get, "live")).rejects.toThrow("MISMATCH");
  });
  it("ignores unrelated non-invoice payments", async () => {
    const { objects, get } = fixture();
    objects.payments.data = [];
    objects["/customers/cus_synthetic"].metadata = {};
    expect(await resolveStripeRefund("re_synthetic", get, "live")).toBeNull();
  });
  it("requires invoice evidence for a Masaarat customer", async () => {
    const { objects, get } = fixture();
    objects.payments.data = [];
    await expect(resolveStripeRefund("re_synthetic", get, "live")).rejects.toThrow(
      "EVIDENCE_MISSING",
    );
  });
  it("does not resolve through a non-live charge", async () => {
    const { objects, get } = fixture();
    objects["/refunds/re_synthetic"].payment_intent = null;
    objects["/charges/ch_synthetic"].livemode = false;
    await expect(resolveStripeRefund("re_synthetic", get, "live")).rejects.toThrow(
      "REFUND_LIVE_REQUIRED",
    );
  });
});

// The handler verifies the real signature and reads the payment graph in memory.
// Its database and provider dependencies have no network/fallback implementations.
function webhook(cancel: boolean, held = true) {
  const { get, objects } = fixture();
  const deleted: string[] = [];
  const calls: string[] = [];
  const secret = "whsec_live_synthetic";
  const deps: LiveDeps = {
    getEnv: (name) => (name === "STRIPE_LIVE_WEBHOOK_SECRET" ? secret : undefined),
    databaseLiveEnabled: async () => false,
    rpc: async <T>(name: string, args: Record<string, unknown>): Promise<T> => {
      calls.push(name);
      if (name === "lc09_financial_expired") return false as T;
      if (name === "apply_stripe_live_risk_hold") {
        expect(args).toMatchObject({
          p_event_id: "evt_signed_risk",
          p_charge_id: "ch_synthetic",
          p_invoice_id: "in_synthetic",
          p_subscription_id: "sub_synthetic",
          p_reason: "refund.succeeded",
          p_user_id: owner,
        });
        return { processed: true, held } as T;
      }
      if (name !== "apply_stripe_refund_event") throw new Error("Unexpected RPC " + name);
      expect(args).toMatchObject({
        p_gateway_invoice_id: "in_synthetic",
        p_gateway_event_id: "evt_signed",
        p_gateway_refund_id: "re_synthetic",
        p_status: objects["/refunds/re_synthetic"].status,
        p_amount_minor: objects["/refunds/re_synthetic"].amount,
      });
      return { processed: true, cancel_subscription: cancel } as T;
    },
    stripe: async <T>(path: string, options?: Parameters<LiveDeps["stripe"]>[1]): Promise<T> => {
      if (options?.method === "DELETE") {
        deleted.push(path);
        return { status: "canceled" } as T;
      }
      if (options?.method && options.method !== "GET") throw new Error("Unexpected provider write");
      return get(path);
    },
  };
  const deliver = (type = "refund.created") => {
    const now = Math.floor(Date.now() / 1000);
    const body = JSON.stringify({
      id: "evt_signed",
      type,
      created: now,
      livemode: true,
      data: { object: { id: "re_synthetic" } },
    });
    const signature = createHmac("sha256", secret)
      .update(now + "." + body)
      .digest("hex");
    return handleLiveWebhookEvent(body, "t=" + now + ",v1=" + signature, deps);
  };
  return { deliver, objects, deleted, calls };
}

describe("signed Live refund deliveries", () => {
  it.each([false, true])("cancels only on confirmed full-refund decision (%s)", async (cancel) => {
    const h = webhook(cancel);
    if (cancel) h.objects["/refunds/re_synthetic"].amount = 16900;
    expect((await h.deliver()).status).toBe(200);
    expect(h.calls).toEqual([
      "lc09_financial_expired",
      "apply_stripe_live_risk_hold",
      "apply_stripe_refund_event",
    ]);
    expect(h.deleted).toEqual(
      cancel ? ["/subscriptions/sub_synthetic?invoice_now=false&prorate=false"] : [],
    );
  });
  it.each(["canceled", "pending", "failed", "requires_action"])(
    "records %s without cancellation or a successful-refund hold",
    async (status) => {
      const h = webhook(false);
      h.objects["/refunds/re_synthetic"].status = status;
      expect(
        (await h.deliver(status === "failed" ? "refund.failed" : "refund.updated")).status,
      ).toBe(200);
      expect(h.calls).toEqual(["lc09_financial_expired", "apply_stripe_refund_event"]);
      expect(h.deleted).toEqual([]);
    },
  );
  it("never deletes an already canceled subscription twice", async () => {
    const h = webhook(true);
    h.objects["/refunds/re_synthetic"].amount = 16900;
    h.objects["/subscriptions/sub_synthetic"].status = "canceled";
    expect((await h.deliver()).status).toBe(200);
    expect(h.calls).toContain("apply_stripe_refund_event");
    expect(h.deleted).toEqual([]);
  });
  it("does not cancel or acknowledge a successful refund without a durable hold", async () => {
    const h = webhook(true, false);
    expect((await h.deliver()).status).toBe(500);
    expect(h.calls).toEqual(["lc09_financial_expired", "apply_stripe_live_risk_hold"]);
    expect(h.deleted).toEqual([]);
  });
  it("blocks mismatched charges before any hold or cancellation", async () => {
    const h = webhook(true);
    h.objects["/charges/ch_synthetic"].amount = 1;
    expect((await h.deliver()).status).toBe(500);
    expect(h.calls).toEqual(["lc09_financial_expired"]);
    expect(h.deleted).toEqual([]);
  });
});
