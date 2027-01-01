import { afterEach, describe, expect, it, vi } from "vitest";
import type { LiveDeps } from "../../billing/live/stripe-live";
import { buyerCountry, packageMarket, suggestedCountry } from "./package-market.server";
import {
  expiredWithoutPayment,
  recordExpiredPackage,
  openPackageCheckout,
  packageCardAvailable,
} from "./package-checkout.server";

const flags = vi.hoisted(() => ({ paused: false }));
vi.mock("../purchase-policy", () => ({
  PAID_PURCHASES_PAUSED: true,
  get PACKAGE_PURCHASES_PAUSED() {
    return flags.paused;
  },
}));
afterEach(() => {
  flags.paused = false;
  vi.useRealTimers();
});
const buyer = "11111111-1111-4111-8111-111111111111";
const target = "22222222-2222-4222-8222-222222222222";
const now = Date.parse("2026-10-22T09:00:00Z");
const expiry = now / 1000 + 23 * 3600;
const id = "cs_live_fixtureCheckout";
const link = "https://checkout.stripe.com/c/pay/" + id + "#sample";
function fixture() {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
  const config: Record<string, string> = {
    STRIPE_LIVE_ENABLED: "true",
    STRIPE_BILLING_MODE: "live",
    STRIPE_LIVE_SECRET_KEY: ["sk", "live", "synthetic"].join("_"),
    STRIPE_LIVE_PACKAGE_PRODUCT_ID: "prod_Fixture",
    STRIPE_LIVE_WEBHOOK_SECRET: ["whsec", "fixture"].join("_"),
  };
  const order = {
    order: target,
    amount: 12345,
    currency: "EGP",
    expires: new Date(expiry * 1000).toISOString(),
    session: null as string | null,
  };
  const session = {
    id,
    object: "checkout.session",
    livemode: true,
    mode: "payment",
    client_reference_id: target,
    metadata: { masaarat_package_order: target, masaarat_package_buyer: buyer },
    amount_total: 12345,
    amount_subtotal: 12345,
    currency: "egp",
    expires_at: expiry,
    payment_method_types: ["card"],
    status: "open",
    payment_status: "unpaid",
    url: link,
  };
  const prepare = vi.fn(async () => order);
  const create = vi.fn(async (options: Parameters<LiveDeps["stripe"]>[1]) => {
    if (options?.method !== "POST") throw new Error("method");
    return { id, livemode: true };
  });
  const bind = vi.fn(
    async (name: string, args: Record<string, unknown>) =>
      name === "package_bind_stripe" && args.checkout === id,
  );
  const deps: LiveDeps = {
    getEnv: (k) => config[k],
    databaseLiveEnabled: async () => true,
    stripe: async <T>(path: string, options?: Parameters<LiveDeps["stripe"]>[1]) => {
      if (path === "/checkout/sessions") return (await create(options)) as T;
      if (path !== "/checkout/sessions/" + id || options)
        throw new Error("unexpected checkout read");
      return session as T;
    },
    rpc: async <T>(name: string, args: Record<string, unknown>) => (await bind(name, args)) as T,
  };
  const run = (host = "masaarat.ai") =>
    openPackageCheckout(
      new Request("https://" + host + "/", { headers: { Origin: "https://" + host } }),
      buyer,
      prepare,
      deps,
    );
  return { config, order, session, prepare, bind, create, run, deps };
}
describe("package checkout, with a simulated provider only", () => {
  it("derives the market from the confirmed buyer alone, not request hints or signup data", async () => {
    const missing = vi.fn(async () => ({ data: null, error: null }));
    const browserHints = {
      "cf-ipcountry": "EG",
      "x-country-code": "EG",
      country: "EG",
      preferred_locale: "ar-EG",
    };
    expect(suggestedCountry(browserHints)).toBeNull();
    expect(suggestedCountry({ signup_country: "EG" })).toBe("EG");
    expect(await packageMarket(buyer, buyer, missing)).toBeNull();
    expect(missing).toHaveBeenCalledWith(buyer, null);
    for (const code of ["SA", "GB", "US", "AE", "EG"]) {
      const rpc = vi.fn(async () => ({ data: code, error: null }));
      expect(await packageMarket(buyer, buyer, rpc)).toEqual({
        country: code,
        market: code === "EG" ? "EG" : "INTL",
      });
    }
  });

  it("isolates simultaneous buyers and rejects a switched account before lookup or confirmation", async () => {
    const other = target;
    const rpc = vi.fn(async (id: string) => ({ data: id === buyer ? "EG" : "SA", error: null }));
    expect(
      await Promise.all([packageMarket(buyer, buyer, rpc), packageMarket(other, other, rpc)]),
    ).toEqual([
      { country: "EG", market: "EG" },
      { country: "SA", market: "INTL" },
    ]);
    rpc.mockClear();
    await expect(packageMarket(other, buyer, rpc)).rejects.toThrow("PACKAGE_ACCOUNT_CHANGED");
    await expect(buyerCountry(buyer, other, "SA", rpc)).rejects.toThrow("PACKAGE_ACCOUNT_CHANGED");
    await expect(buyerCountry("", "", "EG", rpc)).rejects.toThrow("PACKAGE_ACCOUNT_CHANGED");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("does not convert invalid or failed lookups into international prices or overwrite a country", async () => {
    const rpc = vi.fn(async () => ({ data: "EG", error: null }));
    for (const code of ["XX", "ZZ", "T1", "", "EG,SA", "EG1", "eg", " EG", "AA"]) {
      expect(suggestedCountry({ signup_country: code })).toBeNull();
      await expect(buyerCountry(buyer, buyer, code, rpc)).rejects.toThrow(
        "PACKAGE_INVALID_COUNTRY",
      );
      await expect(
        packageMarket(buyer, buyer, async () => ({ data: code, error: null })),
      ).rejects.toThrow("PACKAGE_COUNTRY_UNAVAILABLE");
    }
    expect(rpc).not.toHaveBeenCalled();
    await expect(
      packageMarket(buyer, buyer, async () => ({ data: null, error: {} })),
    ).rejects.toThrow("PACKAGE_COUNTRY_UNAVAILABLE");
    expect(await buyerCountry(buyer, buyer, "SA", rpc)).toBe("EG");
    expect(await buyerCountry(buyer, buyer, "EG", rpc)).toBe("EG");
    expect(rpc).toHaveBeenLastCalledWith(buyer, "EG");
  });
  it("only releases a verified expired unpaid card, including a declined or cancelled attempt", async () => {
    const f = fixture();
    const request = new Request("https://masaarat.ai/pricing", {
      headers: { Origin: "https://masaarat.ai" },
    });
    const evidence = { ...f.order, session: id, unresolved: true };
    const closed = { ...f.session, status: "expired", payment_intent: null, url: null };
    const status = async (session: unknown, intent?: unknown, req = request) => {
      const reads: string[] = [];
      const result = await expiredWithoutPayment(req, buyer, evidence, {
        stripe: async <T>(path: string, options?: Parameters<LiveDeps["stripe"]>[1]) => {
          reads.push((options?.method ?? "GET") + " " + path);
          if (path === "/checkout/sessions/" + id) return session as T;
          if (path === "/payment_intents/pi_fake") return intent as T;
          throw new Error("unexpected");
        },
      });
      return { result, reads };
    };
    flags.paused = true;
    expect(await status(closed)).toEqual({ result: false, reads: [] });
    vi.setSystemTime(expiry * 1000 + 1);
    expect(await status(closed, undefined, new Request("https://preview.invalid/"))).toEqual({
      result: false,
      reads: [],
    });
    const sessionRead = "GET /checkout/sessions/" + id;
    expect(await status(closed)).toEqual({ result: true, reads: [sessionRead] });
    for (const bad of [
      { status: "complete" },
      { status: "open" },
      { payment_status: "paid" },
      { payment_intent: undefined },
      { payment_intent: "bad" },
      { currency: "usd" },
      { amount_total: 1 },
      { id: "cs_live_other" },
      { livemode: false },
      { metadata: { ...closed.metadata, masaarat_package_buyer: target } },
      { client_reference_id: buyer },
      { expires_at: expiry + 1 },
    ]) {
      expect(await status({ ...closed, ...bad })).toEqual({ result: false, reads: [sessionRead] });
    }
    const bound = { ...closed, payment_intent: "pi_fake" };
    const rejected = {
      object: "payment_intent",
      id: "pi_fake",
      livemode: true,
      metadata: closed.metadata,
      amount: 12345,
      currency: "egp",
      amount_received: 0,
      amount_capturable: 0,
      status: "requires_payment_method",
    };
    const reads = [sessionRead, "GET /payment_intents/pi_fake"];
    for (const state of ["requires_payment_method", "canceled"])
      expect(await status(bound, { ...rejected, status: state })).toEqual({ result: true, reads });
    for (const bad of [
      { status: "succeeded" },
      { status: "processing" },
      { status: "requires_action" },
      { status: "requires_capture" },
      { amount_received: 1 },
      { amount_capturable: 1 },
      { metadata: {} },
      { id: "pi_wrong" },
      { amount: 1 },
    ]) {
      expect(await status(bound, { ...rejected, ...bad })).toEqual({ result: false, reads });
    }
    expect(
      await expiredWithoutPayment(request, buyer, evidence, {
        stripe: async () => {
          throw new Error("offline");
        },
      }),
    ).toBe(false);
    expect(f.create).not.toHaveBeenCalled();
    expect(f.bind).not.toHaveBeenCalled();
  });
  it("records only a verified expiry through the service, never a charge or a second session", async () => {
    const f = fixture();
    flags.paused = true;
    const request = new Request("https://masaarat.ai/pricing", {
      headers: { Origin: "https://masaarat.ai" },
    });
    const evidence = { ...f.order, session: id, unresolved: true };
    vi.setSystemTime(expiry * 1000 + 1);
    const expireWithProof = vi
      .fn<(...args: unknown[]) => Promise<boolean>>()
      .mockResolvedValue(false);
    const deps = {
      stripe: f.deps.stripe,
      rpc: async <T>(name: string, args: Record<string, unknown>) =>
        (await expireWithProof(name, args)) as T,
    };
    expect(await recordExpiredPackage(request, buyer, evidence, deps)).toBe(false);
    expect(expireWithProof).not.toHaveBeenCalled();
    Object.assign(f.session, { payment_intent: null, status: "expired", url: null });
    expect(await recordExpiredPackage(request, buyer, evidence, deps)).toBe(false);
    expect(expireWithProof).toHaveBeenCalledWith("package_stripe_unpaid", {
      buyer,
      target,
      checkout: id,
      amount: 12345,
      denomination: "EGP",
      cutoff: f.order.expires,
    });
    expireWithProof.mockResolvedValueOnce(true);
    expect(await recordExpiredPackage(request, buyer, evidence, deps)).toBe(true);
    expect(f.bind).not.toHaveBeenCalled();
    expect(f.create).not.toHaveBeenCalled();
  });
  it("checks card readiness without creating an order or contacting Stripe", async () => {
    const f = fixture();
    const request = new Request("https://masaarat.ai/", {
      headers: { Origin: "https://masaarat.ai" },
    });
    expect(await packageCardAvailable(request, f.deps)).toBe(true);
    expect(
      await packageCardAvailable(request, { ...f.deps, databaseLiveEnabled: async () => false }),
    ).toBe(false);
    flags.paused = true;
    expect(await packageCardAvailable(request, f.deps)).toBe(false);
    flags.paused = false;
    delete f.config.STRIPE_LIVE_PACKAGE_PRODUCT_ID;
    expect(await packageCardAvailable(request, f.deps)).toBe(false);
    expect(f.prepare).not.toHaveBeenCalled();
    expect(f.create).not.toHaveBeenCalled();
    expect(f.bind).not.toHaveBeenCalled();
  });
  it.each([
    "STRIPE_LIVE_PACKAGE_PRODUCT_ID",
    "STRIPE_LIVE_WEBHOOK_SECRET",
    "STRIPE_LIVE_SECRET_KEY",
    "STRIPE_LIVE_ENABLED",
    "STRIPE_BILLING_MODE",
  ])("does not advertise or reserve a card order without %s", async (key) => {
    const f = fixture();
    const request = new Request("https://masaarat.ai/", {
      headers: { Origin: "https://masaarat.ai" },
    });
    delete f.config[key];
    expect(await packageCardAvailable(request, f.deps)).toBe(false);
    await expect(f.run()).rejects.toThrow();
    expect(f.prepare).not.toHaveBeenCalled();
    expect(f.create).not.toHaveBeenCalled();
    expect(f.bind).not.toHaveBeenCalled();
  });
  it("keeps a malformed webhook configuration out of the picker and checkout", async () => {
    const f = fixture();
    f.config.STRIPE_LIVE_WEBHOOK_SECRET = "invalid";
    const request = new Request("https://masaarat.ai/", {
      headers: { Origin: "https://masaarat.ai" },
    });
    expect(await packageCardAvailable(request, f.deps)).toBe(false);
    await expect(f.run()).rejects.toThrow();
    expect(f.prepare).not.toHaveBeenCalled();
  });
  it("uses a fixed server product, exact total and order references and binds before release", async () => {
    const f = fixture();
    await expect(f.run()).resolves.toBe(link);
    const options = f.create.mock.calls[0][0]!;
    expect(options.idempotencyKey).toBe("package-live-" + target);
    const payload = Object.fromEntries(options.params!);
    expect(options.params!.size).toBe(Object.keys(payload).length);
    expect(payload).toStrictEqual({
      mode: "payment",
      "automatic_tax[enabled]": "false",
      "line_items[0][price_data][unit_amount]": "12345",
      "line_items[0][price_data][currency]": "egp",
      "line_items[0][price_data][product]": "prod_Fixture",
      "line_items[0][quantity]": "1",
      "payment_method_types[0]": "card",
      "adaptive_pricing[enabled]": "false",
      allow_promotion_codes: "false",
      "metadata[masaarat_package_order]": target,
      "metadata[masaarat_package_buyer]": buyer,
      "payment_intent_data[metadata][masaarat_package_order]": target,
      "payment_intent_data[metadata][masaarat_package_buyer]": buyer,
      expires_at: String(expiry),
      client_reference_id: target,
      success_url: "https://masaarat.ai/payments?order=" + target,
      cancel_url: "https://masaarat.ai/payments?order=" + target,
    });
    expect(f.bind).toHaveBeenCalledWith("package_bind_stripe", {
      buyer,
      target,
      checkout: id,
      amount: 12345,
      denomination: "EGP",
    });
  });
  it("keeps the key and all parameters stable after a failed bind, and reads an existing session", async () => {
    const f = fixture();
    f.bind.mockResolvedValueOnce(false);
    await expect(f.run()).rejects.toThrow();
    vi.setSystemTime(now + 45 * 60 * 1000);
    expect(await f.run("www.masaarat.ai")).toBe(link);
    expect(f.create.mock.calls[0][0]?.params?.toString()).toEqual(
      f.create.mock.calls[1][0]?.params?.toString(),
    );
    expect(f.create.mock.calls[0][0]?.idempotencyKey).toEqual(
      f.create.mock.calls[1][0]?.idempotencyKey,
    );
    f.order.session = id;
    vi.setSystemTime(expiry * 1000 - 60000);
    expect(await f.run()).toBe(link);
    expect(f.create).toHaveBeenCalledTimes(2);
  });
  it("stops before preparing a purchase when disabled or not on the approved site", async () => {
    const f = fixture();
    flags.paused = true;
    await expect(f.run()).rejects.toThrow("PACKAGE_SALES_PAUSED");
    flags.paused = false;
    await expect(f.run("preview.invalid")).rejects.toThrow();
    f.deps.databaseLiveEnabled = async () => false;
    await expect(f.run()).rejects.toThrow();
    f.deps.databaseLiveEnabled = async () => true;
    delete f.config.STRIPE_LIVE_PACKAGE_PRODUCT_ID;
    await expect(f.run()).rejects.toThrow();
    expect(f.prepare).not.toHaveBeenCalled();
    expect(f.create).not.toHaveBeenCalled();
  });
  it("does not start another session during the last half hour", async () => {
    const f = fixture();
    vi.setSystemTime(expiry * 1000 - 29 * 60000);
    await expect(f.run()).rejects.toThrow();
    expect(f.create).not.toHaveBeenCalled();
  });
  it.each([
    { id: "cs_live_other" },
    { livemode: false },
    { amount_total: 12000 },
    { currency: "usd" },
    { client_reference_id: buyer },
    { metadata: { masaarat_package_buyer: target, masaarat_package_order: target } },
    { expires_at: expiry + 1 },
    { payment_status: "paid" },
    { status: "expired" },
    { url: "https://checkout.stripe.com.invalid/c/pay/" + id },
  ])("rejects a changed session %j", async (change) => {
    const f = fixture();
    Object.assign(f.session, change);
    await expect(f.run()).rejects.toThrow();
    expect(f.bind).not.toHaveBeenCalled();
  });
});
