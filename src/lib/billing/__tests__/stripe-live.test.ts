/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import {
  createLiveCheckout,
  createLivePortal,
  handleLiveWebhookEvent,
  isMasaaratSubscription,
  type LiveDeps,
} from "@/lib/billing/live/stripe-live";
import { trustedLiveOrigin } from "@/lib/billing/live/origin";

const SECRET = "whsec_live_fixture";
const USER = { id: "11111111-1111-4111-8111-111111111111", email: "parent@example.com" };
const NOW = Math.floor(Date.now() / 1000);

type Call = { name: string; body: any };
type StripeCall = { path: string; method: string; params?: URLSearchParams };

function harness(opts: {
  env?: Record<string, string>;
  db?: boolean;
  rpc?: Record<string, (body: any) => any>;
  stripe?: Record<string, any | ((call: StripeCall) => any)>;
}) {
  const rpcCalls: Call[] = [];
  const stripeCalls: StripeCall[] = [];
  let dbChecks = 0;
  const deps: LiveDeps = {
    getEnv: (n) =>
      ({
        STRIPE_BILLING_MODE: "live",
        STRIPE_LIVE_SECRET_KEY: "rk_live_fixture",
        STRIPE_LIVE_WEBHOOK_SECRET: SECRET,
        ...opts.env,
      })[n],
    databaseLiveEnabled: async () => {
      dbChecks += 1;
      return opts.db ?? false;
    },
    rpc: async (name: string, body: any) => {
      rpcCalls.push({ name, body });
      if (name === "lc09_financial_expired") return false as any;
      if (name === "get_stripe_live_risk_hold") return false as any;
      const handler = opts.rpc?.[name];
      if (!handler) throw new Error(`UNEXPECTED_RPC_${name}`);
      return handler(body);
    },
    stripe: async (path: string, options: any = {}) => {
      const call = { path, method: options.method ?? "GET", params: options.params };
      stripeCalls.push(call);
      const key = Object.keys(opts.stripe ?? {}).find((k) =>
        `${call.method} ${path}`.startsWith(k),
      );
      if (!key) throw new Error(`UNEXPECTED_STRIPE_${call.method}_${path}`);
      const value = opts.stripe![key];
      return typeof value === "function" ? value(call) : value;
    },
  };
  return { deps, rpcCalls, stripeCalls, dbChecks: () => dbChecks };
}

function signedEvent(event: Record<string, unknown>, secret = SECRET) {
  const body = JSON.stringify(event);
  const sig = createHmac("sha256", secret).update(`${NOW}.${body}`).digest("hex");
  return { body, signature: `t=${NOW},v1=${sig}` };
}

const liveKidsSub = (overrides: Record<string, any> = {}) => ({
  id: "sub_live1",
  object: "subscription",
  livemode: true,
  status: "active",
  customer: "cus_live1",
  latest_invoice: "in_live2",
  metadata: { product_scope: "kids", user_id: USER.id, environment: "live" },
  items: {
    data: [
      {
        price: { id: "price_kids_live" },
        current_period_start: NOW,
        current_period_end: NOW + 2_592_000,
      },
    ],
  },
  ...overrides,
});

const paidInvoice = (id: string) => ({
  id,
  object: "invoice",
  livemode: true,
  status: "paid",
  amount_remaining: 0,
  amount_paid: 19900,
  currency: "egp",
  subscription: "sub_live1",
  lines: {
    has_more: false,
    data: [{ amount: 19900, price: { id: "price_kids_live" }, subscription: "sub_live1" }],
  },
});

describe("Live checkout gate (default OFF)", () => {
  it("refuses every product with 503 and touches neither the database nor Stripe", async () => {
    for (const body of [
      { product: "core", planKey: "pro", billingInterval: "month", marketCode: "EG" },
      { product: "kids", billingInterval: "year", marketCode: "INTL" },
      { product: "academic", academicAssistant: true, billingInterval: "month", marketCode: "EG" },
      { product: "technical", billingInterval: "month", marketCode: "EG" },
    ] as const) {
      const h = harness({ env: {}, db: true });
      const res = await createLiveCheckout(USER, body, "https://masaarat.ai", h.deps);
      expect(res).toEqual({ status: 503, body: { error: "STRIPE_LIVE_CHECKOUT_DISABLED" } });
      expect(h.rpcCalls).toHaveLength(0);
      expect(h.stripeCalls).toHaveLength(0);
      expect(h.dbChecks()).toBe(0);
    }
  });

  it("stays closed when only the env flag is on", async () => {
    const h = harness({ env: { STRIPE_LIVE_ENABLED: "true" }, db: false });
    const res = await createLiveCheckout(
      USER,
      { product: "kids", billingInterval: "month", marketCode: "EG" },
      "https://masaarat.ai",
      h.deps,
    );
    expect(res.status).toBe(503);
    expect(h.stripeCalls).toHaveLength(0);
  });
});

describe("Live checkout when both switches are ON", () => {
  const kidsCtx = (o: Record<string, any> = {}) => ({
    amount_minor: 17910,
    currency_code: "egp",
    market_code: "EG",
    billing_interval: "month",
    discounted: true,
    gateway_customer_id: "cus_live1",
    gateway_product_id: "prod_kids_live",
    gateway_price_id: "price_kids_bundle",
    email: USER.email,
    ...o,
  });
  const livePrice = (o: Record<string, any> = {}, p: Record<string, any> = {}) => ({
    id: "price_kids_bundle",
    object: "price",
    livemode: true,
    active: true,
    type: "recurring",
    currency: "egp",
    unit_amount: 17910,
    recurring: { interval: "month", interval_count: 1, usage_type: "licensed" },
    tax_behavior: "exclusive",
    metadata: { environment: "live" },
    product: {
      id: "prod_kids_live",
      object: "product",
      livemode: true,
      active: true,
      metadata: { environment: "live" },
      ...p,
    },
    ...o,
  });
  const liveCustomer = (o: Record<string, any> = {}) => ({
    id: "cus_live1",
    object: "customer",
    livemode: true,
    metadata: { user_id: USER.id, environment: "live" },
    ...o,
  });
  const kidsHarness = (
    ctx = kidsCtx(),
    price: any = livePrice(),
    customer: any = liveCustomer(),
  ) => {
    const generation = "55555555-5555-4555-8555-555555555501";
    let intent: any;
    let session: any;
    return harness({
      env: { STRIPE_LIVE_ENABLED: "true" },
      db: true,
      rpc: {
        get_kids_stripe_checkout_context: () => ctx,
        prepare_scoped_checkout_intent: (body: any) => {
          const parameters = new URLSearchParams(body.p_parameters);
          const expires = Math.floor(Date.now() / 1000) + 86400;
          parameters.set("expires_at", String(expires));
          parameters.set("metadata[checkout_generation]", generation);
          parameters.set("subscription_data[metadata][checkout_generation]", generation);
          intent ??= {
            checkout_generation: generation,
            checkout_session_id: null,
            selection_matches: true,
            idempotency_key: `scoped-kids-live-${generation}`,
            parameters: parameters.toString(),
            selection_parameters: body.p_parameters,
            session_expires_at: new Date(expires * 1000).toISOString(),
            create_started_at: new Date().toISOString(),
            legacy: false,
          };
          return [{ ...intent }];
        },
        lc09_record_kids_checkout: (body: any) => {
          intent.checkout_session_id = body.p_session;
          return true;
        },
        attach_scoped_checkout_intent: () => true,
        confirm_scoped_checkout_intent: () => true,
      },
      stripe: {
        "GET /prices/": price,
        "GET /customers/": customer,
        "GET /subscriptions": { object: "list", data: [], has_more: false },
        "POST /checkout/sessions": (call: StripeCall) => {
          const parameters = call.params!;
          session = {
            id: "cs_live",
            object: "checkout.session",
            livemode: true,
            status: "open",
            url: "https://checkout.stripe.com/c/x",
            customer: "cus_live1",
            client_reference_id: USER.id,
            expires_at: Number(parameters.get("expires_at")),
            metadata: {
              user_id: USER.id,
              product_scope: "kids",
              environment: "live",
              app: "masaarat",
              checkout_generation: generation,
            },
            line_items: {
              has_more: false,
              data: [{ price: parameters.get("line_items[0][price]"), quantity: 1 }],
            },
          };
          return session;
        },
        "GET /checkout/sessions/cs_live": () => session,
      },
    });
  };
  const kidsBody = { product: "kids", billingInterval: "month", marketCode: "EG" } as const;

  it("uses the verified registered price and never creates products or prices", async () => {
    const h = kidsHarness();
    const res = await withPaymentLog(() =>
      createLiveCheckout(USER, kidsBody, "https://masaarat.ai", h.deps),
    );
    expect(res.status).toBe(200);
    expect(
      h.stripeCalls.some(
        (c) => c.method === "POST" && (c.path === "/products" || c.path === "/prices"),
      ),
    ).toBe(false);
    const session = h.stripeCalls.find((c) => c.path === "/checkout/sessions")!;
    expect(session.params!.get("line_items[0][price]")).toBe("price_kids_bundle");
    expect(session.params!.get("automatic_tax[enabled]")).toBe("false");
    expect(session.params?.get("integration_identifier")).toBe("masaarat-live-v1");
    expect(session.params?.has("payment_method_types[0]")).toBe(false);
    expect(session.params!.get("subscription_data[metadata][environment]")).toBe("live");
    expect(session.params!.get("metadata[app]")).toBe("masaarat");
    expect(session.params!.get("subscription_data[metadata][app]")).toBe("masaarat");
  });

  it("fails closed when no Live price is registered (scoped and core)", async () => {
    const h = kidsHarness(kidsCtx({ gateway_price_id: null }));
    expect(await createLiveCheckout(USER, kidsBody, "https://masaarat.ai", h.deps)).toEqual({
      status: 503,
      body: { error: "LIVE_PRICE_NOT_REGISTERED" },
    });
    expect(h.stripeCalls).toHaveLength(0);
    const c = harness({
      env: { STRIPE_LIVE_ENABLED: "true" },
      db: true,
      rpc: {
        get_stripe_checkout_context: () => ({
          plan_version_id: "pv",
          market_price_id: "mp",
          plan_key: "pro",
          plan_name: "Pro",
          billing_interval: "month",
          market_code: "EG",
          currency_code: "egp",
          amount_minor: 16900,
          gateway_price_id: null,
          gateway_product_id: null,
          gateway_customer_id: null,
          access_state: null,
        }),
      },
    });
    expect(
      (
        await createLiveCheckout(
          USER,
          { product: "core", planKey: "pro", billingInterval: "month", marketCode: "EG" },
          "https://masaarat.ai",
          c.deps,
        )
      ).body.error,
    ).toBe("LIVE_PRICE_NOT_REGISTERED");
    expect(c.stripeCalls).toHaveLength(0);
  });

  const mismatches: [string, any][] = [
    ["inactive price", livePrice({ active: false })],
    ["test-mode price", livePrice({ livemode: false })],
    ["wrong currency", livePrice({ currency: "usd" })],
    ["wrong amount", livePrice({ unit_amount: 19900 })],
    ["wrong interval", livePrice({ recurring: { interval: "year", interval_count: 1 } })],
    ["interval count 3", livePrice({ recurring: { interval: "month", interval_count: 3 } })],
    ["inclusive tax", livePrice({ tax_behavior: "inclusive" })],
    ["unspecified tax", livePrice({ tax_behavior: "unspecified" })],
    ["price metadata test", livePrice({ metadata: { environment: "test" } })],
    ["other product", livePrice({}, { id: "prod_render" })],
    ["inactive product", livePrice({}, { active: false })],
    ["product metadata missing", livePrice({}, { metadata: {} })],
  ];
  for (const [label, price] of mismatches) {
    it(`rejects a registered price with ${label} before any session`, async () => {
      const h = kidsHarness(kidsCtx(), price);
      const res = await createLiveCheckout(USER, kidsBody, "https://masaarat.ai", h.deps);
      expect(res.status).toBe(503);
      // A test-mode object is caught earlier by the Live-only Stripe wrapper.
      if (label !== "test-mode price") expect(res.body.error).toBe("LIVE_PRICE_MISMATCH");
      expect(h.stripeCalls.some((c) => c.path === "/checkout/sessions")).toBe(false);
    });
  }

  for (const [label, customer] of [
    ["another user", liveCustomer({ metadata: { user_id: "other", environment: "live" } })],
    ["a test customer", liveCustomer({ livemode: false })],
    ["no live metadata", liveCustomer({ metadata: { user_id: USER.id } })],
    ["a deleted customer", liveCustomer({ deleted: true })],
  ] as [string, any][]) {
    it(`rejects a saved customer belonging to ${label}`, async () => {
      const h = kidsHarness(kidsCtx(), livePrice(), customer);
      const res = await createLiveCheckout(USER, kidsBody, "https://masaarat.ai", h.deps);
      expect(res.status).toBe(503);
      expect(h.stripeCalls.some((c) => c.path === "/checkout/sessions")).toBe(false);
    });
  }

  it("verifies the core price against the plan context", async () => {
    const h = harness({
      env: { STRIPE_LIVE_ENABLED: "true" },
      db: true,
      rpc: {
        get_stripe_checkout_context: () => ({
          plan_version_id: "pv",
          market_price_id: "mp",
          plan_key: "pro",
          plan_name: "Pro",
          billing_interval: "year",
          market_code: "INTL",
          currency_code: "usd",
          amount_minor: 6990,
          gateway_price_id: "price_pro",
          gateway_product_id: "prod_pro",
          gateway_customer_id: "cus_live1",
          access_state: null,
        }),
      },
      stripe: {
        "GET /prices/": livePrice(
          { id: "price_pro", currency: "usd", unit_amount: 6999, recurring: { interval: "year" } },
          { id: "prod_pro" },
        ),
      },
    });
    expect(
      (
        await createLiveCheckout(
          USER,
          { product: "core", planKey: "pro", billingInterval: "year", marketCode: "INTL" },
          "https://masaarat.ai",
          h.deps,
        )
      ).body.error,
    ).toBe("LIVE_PRICE_MISMATCH");
  });

  it("rejects a Test object returned during a Live checkout", async () => {
    const h = harness({
      env: { STRIPE_LIVE_ENABLED: "true" },
      db: true,
      rpc: {
        get_stripe_checkout_context: () => ({
          plan_version_id: "pv",
          market_price_id: "mp",
          plan_key: "pro",
          plan_name: "Pro",
          billing_interval: "month",
          market_code: "EG",
          currency_code: "egp",
          amount_minor: 16900,
          gateway_price_id: "price_live_pro",
          gateway_product_id: "prod_live_pro",
          gateway_customer_id: null,
          access_state: null,
        }),
      },
      stripe: {
        "GET /prices/": {
          id: "price_live_pro",
          object: "price",
          livemode: true,
          active: true,
          type: "recurring",
          currency: "egp",
          unit_amount: 16900,
          recurring: { interval: "month" },
          tax_behavior: "exclusive",
          metadata: { environment: "live" },
          product: {
            id: "prod_live_pro",
            livemode: true,
            active: true,
            metadata: { environment: "live" },
          },
        },
        "POST /customers": { id: "cus_test", object: "customer", livemode: false },
      },
    });
    const res = await createLiveCheckout(
      USER,
      { product: "core", planKey: "pro", billingInterval: "month", marketCode: "EG" },
      "https://masaarat.ai",
      h.deps,
    );
    expect(res.status).toBe(503);
    expect(h.stripeCalls.some((c) => c.path === "/checkout/sessions")).toBe(false);
  });
});

describe("Live webhook", () => {
  it("rejects bad signatures, test-secret signatures and test-mode events", async () => {
    const h = harness({});
    const live = signedEvent({
      id: "evt_1",
      type: "invoice.paid",
      created: NOW,
      livemode: true,
      data: { object: {} },
    });
    expect((await handleLiveWebhookEvent(live.body, "t=1,v1=bad", h.deps)).status).toBe(400);
    const wrong = signedEvent(
      { id: "evt_1", type: "invoice.paid", created: NOW, livemode: true, data: { object: {} } },
      "whsec_test_fixture",
    );
    expect((await handleLiveWebhookEvent(wrong.body, wrong.signature, h.deps)).status).toBe(400);
    const testMode = signedEvent({
      id: "evt_2",
      type: "invoice.paid",
      created: NOW,
      livemode: false,
      data: { object: {} },
    });
    const res = await handleLiveWebhookEvent(testMode.body, testMode.signature, h.deps);
    expect(res).toEqual({ status: 400, body: { error: "TEST_EVENT_REJECTED" } });
    expect(h.rpcCalls).toHaveLength(0);
  });

  it("returns 503 when the live webhook secret is not configured", async () => {
    const h = harness({ env: { STRIPE_LIVE_WEBHOOK_SECRET: "" } });
    const e = signedEvent({
      id: "evt_1",
      type: "invoice.paid",
      created: NOW,
      livemode: true,
      data: { object: {} },
    });
    expect((await handleLiveWebhookEvent(e.body, e.signature, h.deps)).status).toBe(503);
  });

  it("processes a renewal while new checkout is OFF and is idempotent on redelivery", async () => {
    const applied = new Set<string>();
    const h = harness({
      env: {},
      db: false,
      rpc: {
        apply_kids_stripe_event: (b) => {
          if (applied.has(b.p_event_id)) return false;
          applied.add(b.p_event_id);
          return true;
        },
      },
      stripe: {
        "GET /subscriptions/sub_live1": liveKidsSub({
          items: {
            data: [
              {
                price: { id: "price_kids_live", currency: "egp" },
                current_period_start: NOW,
                current_period_end: NOW + 2_592_000,
              },
            ],
          },
        }),
        "GET /invoices/in_live2": { ...paidInvoice("in_live2"), customer: "cus_live1" },
      },
    });
    const e = signedEvent({
      id: "evt_renew",
      type: "invoice.paid",
      created: NOW,
      livemode: true,
      data: { object: paidInvoice("in_live2") },
    });
    const first = await handleLiveWebhookEvent(e.body, e.signature, h.deps);
    const second = await handleLiveWebhookEvent(e.body, e.signature, h.deps);
    expect(first).toEqual({ status: 200, body: { received: true, result: true } });
    expect(second).toEqual({ status: 200, body: { received: true, result: false } });
    expect(applied.size).toBe(1);
    const call = h.rpcCalls.find((c) => c.name === "apply_kids_stripe_event")!;
    expect(call.body).toMatchObject({
      p_paid: true,
      p_paid_invoice_id: "in_live2",
      p_price_id: "price_kids_live",
    });
    expect(h.dbChecks()).toBe(0);
  });

  it("records a failed payment for a core plan", async () => {
    const h = harness({
      rpc: {
        resolve_stripe_subscription_plan: () => ({
          plan_version_id: "pv",
          market_price_id: "mp",
          plan_key: "pro",
          market_code: "EG",
          billing_interval: "month",
        }),
        apply_stripe_webhook_event: () => ({ applied: true }),
      },
      stripe: {
        "GET /subscriptions/sub_core": {
          id: "sub_core",
          object: "subscription",
          livemode: true,
          status: "past_due",
          customer: "cus_core",
          metadata: { environment: "live", user_id: USER.id, internal_subscription_id: "isub" },
          items: { data: [{ price: { id: "price_live_pro" } }] },
        },
      },
    });
    const e = signedEvent({
      id: "evt_fail",
      type: "invoice.payment_failed",
      created: NOW,
      livemode: true,
      data: { object: { id: "in_fail", object: "invoice", subscription: "sub_core" } },
    });
    const res = await handleLiveWebhookEvent(e.body, e.signature, h.deps);
    expect(res.status).toBe(200);
    expect(h.rpcCalls.find((c) => c.name === "apply_stripe_webhook_event")!.body).toMatchObject({
      p_transition: "payment_failed",
      p_gateway_status: "past_due",
      p_payload_minimized: { livemode: true },
    });
  });

  it("processes a cancellation of an existing subscription while checkout is OFF", async () => {
    const h = harness({ rpc: { apply_kids_stripe_event: () => true } });
    const e = signedEvent({
      id: "evt_cancel",
      type: "customer.subscription.deleted",
      created: NOW,
      livemode: true,
      data: { object: liveKidsSub({ status: "canceled" }) },
    });
    const res = await withPaymentLog(() => handleLiveWebhookEvent(e.body, e.signature, h.deps));
    expect(res.status).toBe(200);
    expect(h.rpcCalls.find((c) => c.name === "apply_kids_stripe_event")!.body).toMatchObject({
      p_status: "canceled",
      p_paid: false,
    });
  });

  it("fails closed for a full refund without durable risk-hold payment evidence", async () => {
    const h = harness({
      rpc: { apply_kids_stripe_refund: () => true },
      stripe: {
        "GET /refunds/re_live": {
          id: "re_live",
          object: "refund",
          status: "succeeded",
          amount: 19900,
          currency: "egp",
          payment_intent: "pi_live",
        },
        "GET /invoice_payments": {
          object: "list",
          has_more: false,
          data: [
            {
              livemode: true,
              status: "paid",
              currency: "egp",
              amount_paid: 19900,
              invoice: "in_live2",
              payment: { type: "payment_intent", payment_intent: "pi_live" },
            },
          ],
        },
        "GET /invoices/in_live2": { ...paidInvoice("in_live2"), customer: "cus_live1" },
        "GET /subscriptions/sub_live1": liveKidsSub(),
        "GET /payment_intents/pi_live": {
          id: "pi_live",
          object: "payment_intent",
          livemode: true,
          status: "succeeded",
          customer: "cus_live1",
          currency: "egp",
          amount_received: 19900,
        },
        "DELETE /subscriptions/sub_live1": {
          id: "sub_live1",
          object: "subscription",
          livemode: true,
          status: "canceled",
        },
      },
    });
    const e = signedEvent({
      id: "evt_refund",
      type: "refund.created",
      created: NOW,
      livemode: true,
      data: { object: { id: "re_live" } },
    });
    const res = await handleLiveWebhookEvent(e.body, e.signature, h.deps);
    expect(res.status).toBe(500);
    expect(h.stripeCalls.some((c) => c.method === "DELETE")).toBe(false);
  });

  it("rejects a Test refund object arriving on the Live endpoint", async () => {
    const h = harness({
      stripe: {
        "GET /refunds/re_x": {
          id: "re_x",
          object: "refund",
          livemode: false,
          status: "succeeded",
          amount: 1,
        },
      },
    });
    const e = signedEvent({
      id: "evt_r2",
      type: "refund.created",
      created: NOW,
      livemode: true,
      data: { object: { id: "re_x" } },
    });
    expect((await handleLiveWebhookEvent(e.body, e.signature, h.deps)).status).toBe(500);
  });

  it("rejects a live event whose subscription metadata says test", async () => {
    const h = harness({});
    const e = signedEvent({
      id: "evt_mix",
      type: "customer.subscription.updated",
      created: NOW,
      livemode: true,
      data: {
        object: liveKidsSub({
          metadata: { product_scope: "kids", user_id: USER.id, environment: "test" },
        }),
      },
    });
    const res = await handleLiveWebhookEvent(e.body, e.signature, h.deps);
    expect(res.status).toBe(500);
    expect(h.rpcCalls.some((c) => c.name.startsWith("apply_"))).toBe(false);
  });

  it("never answers 2xx when recording the event fails", async () => {
    const h = harness({
      rpc: {
        apply_kids_stripe_event: () => {
          throw new Error("db down");
        },
      },
    });
    const e = signedEvent({
      id: "evt_db",
      type: "customer.subscription.updated",
      created: NOW,
      livemode: true,
      data: { object: liveKidsSub() },
    });
    expect((await handleLiveWebhookEvent(e.body, e.signature, h.deps)).status).toBe(500);
  });
});

describe("Live portal", () => {
  const PORTAL_ENV = { STRIPE_LIVE_PORTAL_CONFIGURATION_ID: "bpc_live_masaarat" };
  const config = (o: Record<string, any> = {}) => ({
    id: "bpc_live_masaarat",
    object: "billing_portal.configuration",
    livemode: true,
    active: true,
    features: { subscription_cancel: { enabled: true, mode: "at_period_end" } },
    ...o,
  });
  const customer = {
    id: "cus_live1",
    object: "customer",
    livemode: true,
    metadata: { user_id: USER.id, environment: "live" },
  };
  const portalHarness = (env: Record<string, string>, cfg: any = config(), sessionLive = true) =>
    harness({
      env,
      rpc: {
        get_academic_stripe_portal_context: () => ({
          gateway_customer_id: "cus_live1",
          gateway_subscription_id: "sub_a",
        }),
      },
      stripe: {
        "GET /billing_portal/configurations/": cfg,
        "GET /customers/": customer,
        "POST /billing_portal/sessions": {
          object: "billing_portal.session",
          livemode: sessionLive,
          url: "https://billing.stripe.com/p/x",
        },
      },
    });

  it("opens with the dedicated Masaarat configuration while checkout is OFF", async () => {
    const h = portalHarness(PORTAL_ENV);
    const res = await withPaymentLog(() =>
      createLivePortal(USER, "academic", "https://masaarat.ai", h.deps),
    );
    expect(res).toEqual({ status: 200, body: { url: "https://billing.stripe.com/p/x" } });
    const call = h.stripeCalls.find((c) => c.path === "/billing_portal/sessions")!;
    expect(call.params!.get("configuration")).toBe("bpc_live_masaarat");
    expect(call.params!.get("return_url")).toBe("https://masaarat.ai/academic/pricing");
  });

  it("refuses to fall back to the default configuration when the id is missing", async () => {
    const h = portalHarness({});
    expect((await createLivePortal(USER, "academic", "https://masaarat.ai", h.deps)).status).toBe(
      503,
    );
    expect(h.stripeCalls).toHaveLength(0);
  });

  for (const [label, cfg] of [
    ["test-mode", config({ livemode: false })],
    ["inactive", config({ active: false })],
    [
      "immediate cancel",
      config({ features: { subscription_cancel: { enabled: true, mode: "immediately" } } }),
    ],
    [
      "cancel disabled",
      config({ features: { subscription_cancel: { enabled: false, mode: "at_period_end" } } }),
    ],
  ] as [string, any][]) {
    it(`refuses a ${label} portal configuration`, async () => {
      const h = portalHarness(PORTAL_ENV, cfg);
      expect((await createLivePortal(USER, "academic", "https://masaarat.ai", h.deps)).status).toBe(
        503,
      );
      expect(h.stripeCalls.some((c) => c.path === "/billing_portal/sessions")).toBe(false);
    });
  }

  it("refuses a test-mode portal session", async () => {
    const h = portalHarness(PORTAL_ENV, config(), false);
    expect((await createLivePortal(USER, "academic", "https://masaarat.ai", h.deps)).status).toBe(
      503,
    );
  });
});

describe("Live origin allow-list", () => {
  it("accepts only the published site with matching Host", () => {
    expect(trustedLiveOrigin("https://masaarat.ai", "masaarat.ai")).toBe("https://masaarat.ai");
    expect(trustedLiveOrigin("https://www.masaarat.ai", "www.masaarat.ai")).toBe(
      "https://www.masaarat.ai",
    );
  });
  for (const [origin, host] of [
    [null, "masaarat.ai"],
    ["https://masaarat.ai", null],
    ["null", "masaarat.ai"],
    [
      "https://id-preview--658adce0-747d-4c8e-90e3-d22225070b94.lovable.app",
      "id-preview--658adce0-747d-4c8e-90e3-d22225070b94.lovable.app",
    ],
    ["https://viva-ai-systems.lovable.app", "viva-ai-systems.lovable.app"],
    ["https://masaarat.ai", "viva-ai-systems.lovable.app"],
    ["http://masaarat.ai", "masaarat.ai"],
    ["https://masaarat.ai:8443", "masaarat.ai"],
    ["https://evil.masaarat.ai", "evil.masaarat.ai"],
    ["https://masaarat.ai.evil.com", "masaarat.ai.evil.com"],
    ["http://localhost:8080", "localhost:8080"],
  ] as [string | null, string | null][]) {
    it(`refuses origin=${origin} host=${host}`, () =>
      expect(trustedLiveOrigin(origin, host)).toBeNull());
  }

  it("refuses an untrusted origin before any database or Stripe call, even with both switches ON", async () => {
    const h = harness({ env: { STRIPE_LIVE_ENABLED: "true" }, db: true });
    const res = await createLiveCheckout(
      USER,
      { product: "kids", billingInterval: "month", marketCode: "EG" },
      "https://id-preview--658adce0-747d-4c8e-90e3-d22225070b94.lovable.app",
      h.deps,
    );
    expect(res).toEqual({ status: 403, body: { error: "UNTRUSTED_ORIGIN" } });
    expect(h.rpcCalls).toHaveLength(0);
    expect(h.stripeCalls).toHaveLength(0);
    expect(h.dbChecks()).toBe(0);
    const p = harness({ env: { STRIPE_LIVE_PORTAL_CONFIGURATION_ID: "bpc_x" } });
    expect(
      (await createLivePortal(USER, "core", "https://viva-ai-systems.lovable.app", p.deps)).status,
    ).toBe(403);
    expect(p.rpcCalls.length + p.stripeCalls.length).toBe(0);
  });
});

describe("Live webhook on a shared Stripe account", () => {
  const renderSub = {
    id: "sub_render",
    object: "subscription",
    livemode: true,
    status: "active",
    customer: "cus_render",
    metadata: {},
    items: { data: [{ price: { id: "price_render" } }] },
  };

  it("acknowledges an unrelated Render subscription event with 200 and writes nothing", async () => {
    const h = harness({});
    const e = signedEvent({
      id: "evt_render",
      type: "customer.subscription.updated",
      created: NOW,
      livemode: true,
      data: { object: renderSub },
    });
    expect(await handleLiveWebhookEvent(e.body, e.signature, h.deps)).toEqual({
      status: 200,
      body: { received: true, ignored: true, unrelated: true },
    });
    expect(h.rpcCalls).toHaveLength(0);
  });

  it("acknowledges an unrelated Render invoice.paid without database writes", async () => {
    const h = harness({ stripe: { "GET /subscriptions/sub_render": renderSub } });
    const e = signedEvent({
      id: "evt_render_inv",
      type: "invoice.paid",
      created: NOW,
      livemode: true,
      data: {
        object: { id: "in_render", object: "invoice", subscription: "sub_render", status: "paid" },
      },
    });
    expect((await handleLiveWebhookEvent(e.body, e.signature, h.deps)).status).toBe(200);
    expect(h.rpcCalls).toHaveLength(0);
  });

  for (const [label, metadata] of [
    ["missing environment", { app: "masaarat", product_scope: "kids", user_id: USER.id }],
    [
      "environment=test",
      { app: "masaarat", environment: "test", internal_subscription_id: "isub", user_id: USER.id },
    ],
    ["legacy keys without environment", { product_scope: "academic", user_id: USER.id }],
  ] as [string, Record<string, string>][]) {
    it(`fails non-2xx for a Masaarat subscription with ${label}`, async () => {
      const h = harness({});
      const e = signedEvent({
        id: `evt_${label}`,
        type: "customer.subscription.updated",
        created: NOW,
        livemode: true,
        data: { object: { ...renderSub, id: "sub_m", metadata } },
      });
      const res = await handleLiveWebhookEvent(e.body, e.signature, h.deps);
      expect(res.status).toBe(500);
      expect(h.rpcCalls.some((c) => c.name.startsWith("apply_"))).toBe(false);
    });
  }

  it("classifies metadata", () => {
    expect(isMasaaratSubscription({})).toBe(false);
    expect(isMasaaratSubscription(null)).toBe(false);
    expect(isMasaaratSubscription({ render_plan: "pro" })).toBe(false);
    expect(isMasaaratSubscription({ app: "masaarat" })).toBe(true);
  });
});

describe("Live refunds on a shared Stripe account", () => {
  const renderIntent = {
    id: "pi_render",
    object: "payment_intent",
    livemode: true,
    status: "succeeded",
    customer: "cus_render",
    currency: "usd",
    amount_received: 2000,
    metadata: {},
  };
  const renderRefund = {
    id: "re_render",
    object: "refund",
    status: "succeeded",
    amount: 2000,
    currency: "usd",
    payment_intent: "pi_render",
  };

  it("acknowledges a refund of an unrelated one-time Render payment with 200 and no database mutation", async () => {
    const h = harness({
      stripe: {
        "GET /refunds/re_render": renderRefund,
        "GET /payment_intents/pi_render": renderIntent,
        "GET /invoice_payments": { object: "list", has_more: false, data: [] },
        "GET /customers/cus_render": {
          id: "cus_render",
          object: "customer",
          livemode: true,
          metadata: {},
        },
      },
    });
    const e = signedEvent({
      id: "evt_render_refund",
      type: "refund.created",
      created: NOW,
      livemode: true,
      data: { object: { id: "re_render" } },
    });
    expect(await handleLiveWebhookEvent(e.body, e.signature, h.deps)).toEqual({
      status: 200,
      body: { received: true, ignored: true },
    });
    expect(h.rpcCalls).toHaveLength(0);
    expect(h.stripeCalls.some((c) => c.method !== "GET")).toBe(false);
  });

  it("acknowledges a refund of an unrelated Render subscription invoice without mutation", async () => {
    const h = harness({
      stripe: {
        "GET /refunds/re_render": renderRefund,
        "GET /payment_intents/pi_render": renderIntent,
        "GET /invoice_payments": {
          object: "list",
          has_more: false,
          data: [
            {
              livemode: true,
              status: "paid",
              currency: "usd",
              amount_paid: 2000,
              invoice: "in_render",
              payment: { type: "payment_intent", payment_intent: "pi_render" },
            },
          ],
        },
        "GET /invoices/in_render": {
          id: "in_render",
          object: "invoice",
          livemode: true,
          status: "paid",
          customer: "cus_render",
          currency: "usd",
          amount_paid: 2000,
          subscription: "sub_render",
        },
        "GET /subscriptions/sub_render": {
          id: "sub_render",
          object: "subscription",
          livemode: true,
          status: "active",
          customer: "cus_render",
          metadata: {},
        },
      },
    });
    const e = signedEvent({
      id: "evt_render_refund2",
      type: "refund.created",
      created: NOW,
      livemode: true,
      data: { object: { id: "re_render" } },
    });
    expect((await handleLiveWebhookEvent(e.body, e.signature, h.deps)).status).toBe(200);
    expect(h.rpcCalls).toHaveLength(0);
    expect(h.stripeCalls.some((c) => c.method !== "GET")).toBe(false);
  });

  const masaaratRefund = (sub: Record<string, any>, payments: any[] | null = null) =>
    harness({
      stripe: {
        "GET /refunds/re_m": {
          id: "re_m",
          object: "refund",
          status: "succeeded",
          amount: 19900,
          currency: "egp",
          payment_intent: "pi_m",
        },
        "GET /payment_intents/pi_m": {
          id: "pi_m",
          object: "payment_intent",
          livemode: true,
          status: "succeeded",
          customer: "cus_live1",
          currency: "egp",
          amount_received: 19900,
          metadata: {},
        },
        "GET /invoice_payments": {
          object: "list",
          has_more: false,
          data: payments ?? [
            {
              livemode: true,
              status: "paid",
              currency: "egp",
              amount_paid: 19900,
              invoice: "in_m",
              payment: { type: "payment_intent", payment_intent: "pi_m" },
            },
          ],
        },
        "GET /customers/cus_live1": {
          id: "cus_live1",
          object: "customer",
          livemode: true,
          metadata: { user_id: USER.id, environment: "live" },
        },
        "GET /invoices/in_m": {
          id: "in_m",
          object: "invoice",
          livemode: true,
          status: "paid",
          customer: "cus_live1",
          currency: "egp",
          amount_paid: 19900,
          subscription: "sub_m",
        },
        "GET /subscriptions/sub_m": {
          id: "sub_m",
          object: "subscription",
          livemode: true,
          status: "active",
          customer: "cus_live1",
          latest_invoice: "in_m",
          ...sub,
        },
        "DELETE /subscriptions/sub_m": {
          id: "sub_m",
          object: "subscription",
          livemode: true,
          status: "canceled",
        },
      },
    });
  const refundEvent = (n: string) =>
    signedEvent({
      id: `evt_${n}`,
      type: "refund.created",
      created: NOW,
      livemode: true,
      data: { object: { id: "re_m" } },
    });

  for (const [label, metadata] of [
    ["missing environment", { app: "masaarat", product_scope: "kids", user_id: USER.id }],
    [
      "environment=test",
      { app: "masaarat", product_scope: "academic", user_id: USER.id, environment: "test" },
    ],
    ["missing user_id", { app: "masaarat", product_scope: "technical", environment: "live" }],
  ] as [string, Record<string, string>][]) {
    it(`fails non-2xx for a Masaarat refund with ${label} and changes no access`, async () => {
      const h = masaaratRefund({ metadata });
      const res = await handleLiveWebhookEvent(
        refundEvent(label).body,
        refundEvent(label).signature,
        h.deps,
      );
      expect(res.status).toBe(500);
      expect(h.rpcCalls.some((c) => c.name.startsWith("apply_"))).toBe(false);
      expect(h.stripeCalls.some((c) => c.method === "DELETE")).toBe(false);
    });
  }

  it("fails non-2xx when a Masaarat customer's refund has no invoice evidence", async () => {
    const h = masaaratRefund(
      {
        metadata: { app: "masaarat", product_scope: "kids", user_id: USER.id, environment: "live" },
      },
      [],
    );
    const e = refundEvent("noevidence");
    expect((await handleLiveWebhookEvent(e.body, e.signature, h.deps)).status).toBe(500);
    expect(h.rpcCalls).toHaveLength(0);
    expect(h.stripeCalls.some((c) => c.method === "DELETE")).toBe(false);
  });

  it("fails non-2xx when Masaarat payment evidence does not match the refund", async () => {
    const h = masaaratRefund(
      {
        metadata: { app: "masaarat", product_scope: "kids", user_id: USER.id, environment: "live" },
      },
      [
        {
          livemode: true,
          status: "paid",
          currency: "egp",
          amount_paid: 9900,
          invoice: "in_m",
          payment: { type: "payment_intent", payment_intent: "pi_m" },
        },
      ],
    );
    const e = refundEvent("mismatch");
    expect((await handleLiveWebhookEvent(e.body, e.signature, h.deps)).status).toBe(500);
    expect(h.rpcCalls).toHaveLength(0);
    expect(h.stripeCalls.some((c) => c.method === "DELETE")).toBe(false);
  });

  it("does not acknowledge an Academic refund without charge evidence required for a durable hold", async () => {
    const h = masaaratRefund({
      metadata: {
        app: "masaarat",
        product_scope: "academic",
        user_id: USER.id,
        environment: "live",
      },
    });
    (h.deps as any).rpc = async (name: string, body: any) => {
      h.rpcCalls.push({ name, body });
      return name === "lc09_financial_expired" ? false : true;
    };
    const e = refundEvent("academic");
    expect((await handleLiveWebhookEvent(e.body, e.signature, h.deps)).status).toBe(500);
    expect(h.rpcCalls.find((c) => c.name === "apply_academic_stripe_refund")).toBeUndefined();
  });
});

const logFallback = "PAYMENT_DIAGNOSTIC_REDACTED";
const diagnostic = "customer@example.invalid synthetic order 0000";
function privateError(message: string) {
  const error = new Error(message, { cause: diagnostic });
  error.stack = diagnostic;
  return error;
}

async function withPaymentLog<T>(run: () => Promise<T>, expected: string[][] = []) {
  const recorder = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const result = await run();
    expect(recorder.mock.calls).toEqual(expected);
    return result;
  } finally {
    recorder.mockRestore();
  }
}

describe("Payment diagnostics", () => {
  const unreadable = Object.defineProperty(new Error(), "message", {
    get() {
      throw new Error(diagnostic);
    },
  });
  it("reads a checkout failure once and preserves the refusal", async () => {
    const getter = vi.fn(() => "CHECKOUT_IN_PROGRESS");
    const h = harness({
      db: true,
      env: { STRIPE_LIVE_ENABLED: "true" },
      rpc: {
        get_stripe_checkout_context: () => {
          throw Object.defineProperty(new Error(), "message", { get: getter });
        },
      },
    });
    const response = await withPaymentLog(
      () =>
        createLiveCheckout(
          USER,
          { product: "core", planKey: "pro", billingInterval: "month", marketCode: "EG" },
          "https://masaarat.ai",
          h.deps,
        ),
      [["stripe-live-checkout", "CHECKOUT_IN_PROGRESS"]],
    );
    expect(response).toEqual({ status: 409, body: { error: "CHECKOUT_IN_PROGRESS" } });
    expect(getter).toHaveBeenCalledTimes(1);
    expect(h.stripeCalls).toEqual([]);
  });
  const failures = [
    "CHECKOUT_INTENT_SUPERSEDED",
    "CHECKOUT_IN_PROGRESS",
    "SUBSCRIPTION_ALREADY_MANAGED",
    "COMMERCIAL_REQUEST_EXPIRED",
  ].map((code) => ({ code, status: 409 }));
  const refusals = [
    ...failures,
    ...["LIVE_PRICE_NOT_REGISTERED", "LIVE_PRICE_MISMATCH", "LIVE_CUSTOMER_MISMATCH"].map(
      (code) => ({ code, status: 503 }),
    ),
    { code: "PARENT_CONSENT_REQUIRED", status: 403 },
  ];
  const hidden = [
    unreadable,
    privateError(diagnostic),
    privateError("CHECKOUT_IN_PROGRESS " + diagnostic),
    privateError("RPC_get_stripe_checkout_context_FAILED\n" + diagnostic),
    privateError("RPC_synthetic_account_0000_FAILED"),
    { message: diagnostic },
  ];
  it.each([
    ...refusals.map(({ code, status }) => ({
      failure: privateError(code),
      status,
      body: code,
      log: code,
    })),
    ...hidden.map((failure) => ({
      failure,
      status: 503,
      body: "LIVE_CHECKOUT_UNAVAILABLE",
      log: logFallback,
    })),
  ])(
    "keeps checkout response $status/$body without exposing details %#",
    async ({ failure, status, body, log }) => {
      const h = harness({
        db: true,
        env: { STRIPE_LIVE_ENABLED: "true" },
        rpc: {
          get_stripe_checkout_context: () => {
            throw failure;
          },
        },
      });
      const result = await withPaymentLog(
        () =>
          createLiveCheckout(
            USER,
            { product: "core", planKey: "pro", billingInterval: "month", marketCode: "EG" },
            "https://masaarat.ai",
            h.deps,
          ),
        [["stripe-live-checkout", log]],
      );
      expect(result).toEqual({ status, body: { error: body } });
      expect(h.dbChecks()).toBe(1);
      expect(h.rpcCalls.map((c) => c.name)).toEqual(["get_stripe_checkout_context"]);
      expect(h.stripeCalls).toEqual([]);
    },
  );

  it.each([
    "STRIPE_PORTAL_CONTEXT_INCOMPLETE",
    "RPC_get_stripe_portal_context_FAILED",
    diagnostic,
    "STRIPE_PORTAL_CONTEXT_INCOMPLETE " + diagnostic,
  ])("keeps portal failure private %#", async (message) => {
    const h = harness({
      rpc: {
        get_stripe_portal_context: () => {
          throw privateError(message);
        },
      },
    });
    const expected = message.includes(diagnostic) ? logFallback : message;
    const result = await withPaymentLog(
      () => createLivePortal(USER, "core", "https://masaarat.ai", h.deps),
      [["stripe-live-portal", expected]],
    );
    expect(result).toEqual({ status: 503, body: { error: "LIVE_PORTAL_UNAVAILABLE" } });
    expect(h.rpcCalls.map((c) => c.name)).toEqual(["get_stripe_portal_context"]);
    expect(h.stripeCalls).toEqual([]);
  });
  it.each([
    "RPC_apply_kids_stripe_event_FAILED",
    diagnostic,
    "RPC_apply_kids_stripe_event_FAILED " + diagnostic,
  ])("keeps a failed event retryable %#", async (message) => {
    const h = harness({
      rpc: {
        apply_kids_stripe_event: () => {
          throw privateError(message);
        },
      },
    });
    const e = signedEvent({
      id: "evt_recording_failure",
      type: "customer.subscription.updated",
      created: NOW,
      livemode: true,
      data: { object: liveKidsSub() },
    });
    const result = await withPaymentLog(
      () => handleLiveWebhookEvent(e.body, e.signature, h.deps),
      [["stripe-live-webhook", message.includes(diagnostic) ? logFallback : message]],
    );
    expect(result).toEqual({ status: 500, body: { error: "WEBHOOK_PROCESSING_FAILED" } });
    expect(h.rpcCalls.map((c) => c.name)).toEqual([
      "lc09_financial_expired",
      "get_stripe_live_risk_hold",
      "apply_kids_stripe_event",
    ]);
    expect(h.stripeCalls).toEqual([]);
  });
});
