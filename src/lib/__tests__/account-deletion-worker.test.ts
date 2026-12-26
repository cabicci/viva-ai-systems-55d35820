// @vitest-environment node
import { describe, expect, it } from "vitest";
import { authorizedDeletionJob } from "../../../supabase/functions/account-deletion-job/handler";
import { finalizeLiveAccount } from "../../../supabase/functions/_shared/account-lifecycle-live";
import { required, harness, user, metadata, scoped, session } from "./account-lifecycle-fixture";

describe("LC-09 worker interruption and authorization", () => {
  it("requires a dedicated long secret and rejects a client JWT", async () => {
    expect(
      await authorizedDeletionJob(
        new Request("https://test.local", { headers: { Authorization: "Bearer jwt" } }),
        "s".repeat(32),
      ),
    ).toBe(false);
    expect(
      await authorizedDeletionJob(
        new Request("https://test.local", {
          headers: { Authorization: `Bearer ${"s".repeat(32)}` },
        }),
        "s".repeat(32),
      ),
    ).toBe(true);
    expect(await authorizedDeletionJob(new Request("https://test.local"), "short")).toBe(false);
  });
  it("orders checkpoints and verifies hard Auth deletion", async () => {
    const h = harness();
    expect(await finalizeLiveAccount(user, h.deps)).toEqual({ stage: "complete" });
    expect(
      h.events.filter((e) => e.name === "lc09_advance_deletion").map((e) => e.args?.p_next_stage),
    ).toEqual(["provider_reconciled", "learner_erased", "complete", "release"]);
    expect(h.control.identity).toBe(false);
  });
  it("keeps the data and releases the lease after a provider failure", async () => {
    const h = harness();
    h.control.failProviderOnce = true;
    await expect(finalizeLiveAccount(user, h.deps)).rejects.toThrow("TIMEOUT");
    expect(
      h.events.filter((e) => e.name === "lc09_advance_deletion").map((e) => e.args?.p_next_stage),
    ).toEqual(["release"]);
    h.noErasure();
  });
  it.each(["test", null])("never uses a %s customer in the Live worker", async (mode) => {
    const h = harness();
    h.claim.customers![0].mode = mode;
    await expect(finalizeLiveAccount(user, h.deps)).rejects.toThrow("MODE_REVIEW_REQUIRED");
    expect(h.events.some((e) => e.type === "stripe")).toBe(false);
    h.noErasure();
  });
  it("resumes after Auth removal without deleting the identity again", async () => {
    const h = harness();
    h.claim.stage = "learner_erased";
    h.control.identity = false;
    await finalizeLiveAccount(user, h.deps);
    expect(h.events.some((e) => e.type === "auth")).toBe(false);
  });
  it("refuses to mark completion when the identity remains", async () => {
    const h = harness();
    h.deps.deleteIdentity = async () => {};
    await expect(finalizeLiveAccount(user, h.deps)).rejects.toThrow("AUTH_REMOVAL_UNVERIFIED");
    expect(h.events.some((e) => e.args?.p_next_stage === "complete")).toBe(false);
  });
  it("returns completed requests idempotently without external calls", async () => {
    const h = harness();
    h.claim.stage = "complete";
    expect(await finalizeLiveAccount(user, h.deps)).toEqual({ stage: "complete" });
    expect(h.events.map((e) => e.name)).toEqual(["lc09_claim_live_deletion"]);
  });
});

describe("LC-09 Stripe reconciliation without network", () => {
  it("verifies customer ownership before any mutation", async () => {
    const h = harness();
    h.objects["/customers/cus_owned"].metadata = { ...metadata, user_id: "another" };
    await expect(finalizeLiveAccount(user, h.deps)).rejects.toThrow("LIVE_CUSTOMER_MISMATCH");
    expect(h.events.filter((e) => e.type === "stripe").map((e) => e.method)).toEqual(["GET"]);
    h.noErasure();
  });
  it("expires open Checkout and cancels renewal without prorating or charging", async () => {
    const h = harness();
    h.addSession(session({ status: "open" }));
    const subscription = {
      object: "subscription",
      id: "sub_active",
      livemode: true,
      customer: "cus_owned",
      metadata,
      status: "active",
    };
    h.objects["/subscriptions/sub_active"] = subscription;
    h.lists["/subscriptions"] = [subscription];
    await finalizeLiveAccount(user, h.deps);
    expect(h.events.filter((e) => e.type === "stripe" && e.method !== "GET")).toMatchObject([
      { path: "/checkout/sessions/cs_live_owned/expire", method: "POST" },
      {
        path: "/subscriptions/sub_active",
        method: "DELETE",
        params: "invoice_now=false&prorate=false",
      },
    ]);
  });
  it("holds erasure for an unsettled invoice on a later page", async () => {
    const h = harness();
    h.control.providerHook = (path) => {
      if (!path.startsWith("/invoices?")) return;
      const later = path.includes("starting_after=in_first");
      return {
        object: "list",
        has_more: !later,
        data: [
          {
            object: "invoice",
            id: later ? "in_second" : "in_first",
            livemode: true,
            customer: "cus_owned",
            status: later ? "open" : "paid",
          },
        ],
      };
    };
    await expect(finalizeLiveAccount(user, h.deps)).rejects.toThrow("LIVE_INVOICE_PENDING");
    h.noErasure();
  });
});

describe("Kids Checkout erasure coordination", () => {
  it("recovers a lost response with the original key and body, then expires the session", async () => {
    const h = harness();
    const attempt = scoped(h, "kids", false);
    required(h.control.replay).status = "open";
    await finalizeLiveAccount(user, h.deps);
    expect(h.events.filter((e) => e.type === "stripe" && e.method === "POST")).toMatchObject([
      { path: "/checkout/sessions", key: attempt.key, params: attempt.parameters },
      { path: "/checkout/sessions/cs_live_owned/expire" },
    ]);
    expect(
      h.events.find((e) => e.name === "close_scoped_checkout_intent")?.args?.p_disposition,
    ).toBe("expired");
  });
  it("preserves learner data when the original session cannot be verified", async () => {
    const h = harness();
    scoped(h, "kids", false);
    required(h.control.replay).livemode = false;
    await expect(finalizeLiveAccount(user, h.deps)).rejects.toThrow("LIVE_OBJECT_MISMATCH");
    h.noErasure();
    expect(h.events.some((e) => e.name === "attach_scoped_checkout_intent")).toBe(false);
  });
});
