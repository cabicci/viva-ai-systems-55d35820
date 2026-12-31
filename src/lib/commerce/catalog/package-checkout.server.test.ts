import { afterEach, describe, expect, it, vi } from "vitest";
import type { LiveDeps } from "../../billing/live/stripe-live";
import { packageMarket } from "./package-market.server";
import { openPackageCheckout, packageCardAvailable } from "./package-checkout.server";

const flags = vi.hoisted(() => ({ paused: false }));
vi.mock("../purchase-policy", () => ({
  get PAID_PURCHASES_PAUSED() {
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
  it("prices by the worker country independently of a chosen language and browser country headers", () => {
    const request = new Request("https://masaarat.ai/pricing?locale=ar-EG", {
      headers: { "cf-ipcountry": "EG", "x-country-code": "EG", cookie: "masaarat_locale=ar-EG" },
    });
    expect(packageMarket(request)).toBeNull();
    const withCountry = (country: string | null) =>
      Object.assign(new Request(request), { cf: { country } });
    for (const country of ["SA", "AE", "GB", "US"])
      expect(packageMarket(withCountry(country))).toBe("INTL");
    for (const country of ["XX", "ZZ", "T1", "", null, "EG,SA", "XX1"])
      expect(packageMarket(withCountry(country))).toBeNull();
    expect(
      packageMarket(
        Object.assign(new Request("https://masaarat.ai/pricing?locale=en"), {
          cf: { country: "EG" },
        }),
      ),
    ).toBe("EG");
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
  it("uses a fixed server product, exact total and order references and binds before release", async () => {
    const f = fixture();
    await expect(f.run()).resolves.toBe(link);
    const options = f.create.mock.calls[0][0]!;
    expect(options.idempotencyKey).toBe("package-live-" + target);
    const payload = Object.fromEntries(options.params!);
    expect(payload).toMatchObject({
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
