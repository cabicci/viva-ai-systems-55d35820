// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { purgeLiveFinancialAccount } from "../../../supabase/functions/_shared/account-lifecycle-live";
import { required, harness, user, lease } from "./account-lifecycle-fixture";
import { financialDeliveryExpired } from "../../../supabase/functions/_shared/account-financial-gate";

describe("financial purge worker and late delivery boundary", () => {
  it("verifies deletion before completing local erasure, then releases the lease", async () => {
    const h = harness("financial");
    expect(await purgeLiveFinancialAccount(user, h.deps)).toEqual({ stage: "financial_purged" });
    const provider = h.events.filter((e) => e.type === "stripe");
    expect(provider.slice(-2)).toMatchObject([
      { path: "/customers/cus_owned", method: "DELETE" },
      { path: "/customers/cus_owned", method: "GET" },
    ]);
    const completions = h.events.filter((e) => e.name === "lc09_complete_financial_purge");
    expect(completions.map((e) => e.args)).toEqual([
      { p_user_id: user, p_lease_token: lease, p_release: false },
      { p_user_id: user, p_lease_token: lease, p_release: true },
    ]);
    expect(h.events.indexOf(required(provider.at(-1)))).toBeLessThan(
      h.events.indexOf(completions[0]),
    );
  });
  it("keeps a failed provider operation retryable without local completion", async () => {
    const h = harness("financial");
    h.control.failProviderOnce = true;
    await expect(purgeLiveFinancialAccount(user, h.deps)).rejects.toThrow("TIMEOUT");
    h.noErasure();
    expect(
      h.events
        .filter((e) => e.name === "lc09_complete_financial_purge")
        .map((e) => e.args?.p_release),
    ).toEqual([true]);
  });
  it("does no work on a completed account", async () => {
    const h = harness("financial");
    h.claim.stage = "financial_purged";
    await purgeLiveFinancialAccount(user, h.deps);
    expect(h.events.map((e) => e.name)).toEqual(["lc09_claim_live_financial_purge"]);
  });
  it.each([{ user_id: "other" }, { lease_token: "" }, { lease_until: "2000-01-01T00:00:00Z" }])(
    "rejects invalid claims before contacting the provider %o",
    async (override) => {
      const h = harness("financial");
      Object.assign(h.claim, override);
      await expect(purgeLiveFinancialAccount(user, h.deps)).rejects.toThrow("LIVE_CLAIM_INVALID");
      expect(h.events.some((e) => e.type === "stripe")).toBe(false);
      h.noErasure();
    },
  );
  it.each(["test", null])("does not promote historical %s claims", async (mode) => {
    const h = harness("financial");
    h.claim.customers![0].mode = mode;
    await expect(purgeLiveFinancialAccount(user, h.deps)).rejects.toThrow("MODE_REVIEW_REQUIRED");
    expect(h.events.some((e) => e.type === "stripe")).toBe(false);
    h.noErasure();
  });
  it.each([{ livemode: false }, { metadata: { environment: "live", user_id: "other" } }])(
    "does not erase a mismatched provider record %o",
    async (override) => {
      const h = harness("financial");
      Object.assign(h.objects["/customers/cus_owned"], override);
      await expect(purgeLiveFinancialAccount(user, h.deps)).rejects.toThrow(/MISMATCH/);
      h.noErasure();
    },
  );
  it("accepts an already deleted customer after a lost response", async () => {
    const h = harness("financial");
    h.objects["/customers/cus_owned"] = { id: "cus_owned", deleted: true };
    await purgeLiveFinancialAccount(user, h.deps);
    const calls = h.events.filter((e) => e.type === "stripe");
    expect(calls).toMatchObject([{ path: "/customers/cus_owned", method: "GET" }]);
  });
  it("rejects provider deletion without matching readback", async () => {
    const h = harness("financial");
    h.control.providerHook = (_, options) =>
      options.method === "DELETE" ? { id: "cus_owned", deleted: true } : undefined;
    await expect(purgeLiveFinancialAccount(user, h.deps)).rejects.toThrow("REMOVAL_UNVERIFIED");
    expect(
      h.events
        .filter((e) => e.name === "lc09_complete_financial_purge")
        .map((e) => e.args?.p_release),
    ).toEqual([true]);
  });
  it("uses only a valid resolved UUID and a boolean database decision for late deliveries", async () => {
    const rpc = vi.fn(async () => true) as unknown as Parameters<
      typeof financialDeliveryExpired
    >[1];
    expect(await financialDeliveryExpired("client-name", rpc)).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
    expect(await financialDeliveryExpired(user, rpc)).toBe(true);
    expect(rpc).toHaveBeenCalledWith("lc09_financial_expired", { p_user_id: user });
  });
  it("fails closed when the financial deadline decision is unavailable or malformed", async () => {
    const malformed = vi.fn(async () => "false") as unknown as Parameters<
      typeof financialDeliveryExpired
    >[1];
    await expect(financialDeliveryExpired(user, malformed)).rejects.toThrow(/GATE_INVALID/);
    const unavailable = vi.fn(async () => {
      throw new Error("database unavailable");
    });
    await expect(financialDeliveryExpired(user, unavailable)).rejects.toThrow(
      "database unavailable",
    );
  });
});
