// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createScopedCheckout, type ScopedDeps } from "@/lib/billing/live/scoped-checkout-intent";

const userId = "11111111-1111-4111-8111-111111111111";
const generation = "55555555-5555-4555-8555-555555555505";
const idempotencyKey = "scoped-kids-live-" + generation;
const prepare = "prepare_scoped_checkout_intent";
const create = "/checkout/sessions";
const record = "lc09_record_kids_checkout";
const retrieve = "/checkout/sessions/cs_kids?expand[]=line_items";
const expire = "/checkout/sessions/cs_kids/expire";

function fixture(failure?: "blocked" | "denied" | "lost") {
  const events: string[] = [];
  const expires = Math.floor(Date.now() / 1000) + 3600;
  let expired = false;
  const parameters = new URLSearchParams({
    mode: "subscription",
    customer: "cus_existing",
    client_reference_id: userId,
    "metadata[user_id]": userId,
    "metadata[product_scope]": "kids",
    "metadata[environment]": "live",
    "metadata[app]": "masaarat",
    "line_items[0][price]": "price_kids",
  });
  const deps: ScopedDeps = {
    async rpc<T>(name: string, body: Record<string, unknown>): Promise<T> {
      events.push(name);
      if (name === prepare) {
        if (failure === "blocked") throw new Error("blocked");
        expect(body).toMatchObject({ p_user_id: userId, p_scope: "kids" });
        const sealed = new URLSearchParams(String(body.p_parameters));
        sealed.set("expires_at", String(expires));
        sealed.set("metadata[checkout_generation]", generation);
        return [
          {
            checkout_generation: generation,
            checkout_session_id: null,
            idempotency_key: idempotencyKey,
            parameters: sealed.toString(),
            selection_parameters: body.p_parameters,
            session_expires_at: new Date(expires * 1000).toISOString(),
            create_started_at: new Date().toISOString(),
            legacy: false,
          },
        ] as T;
      }
      if (name === record) {
        expect(body).toEqual({
          p_user_id: userId,
          p_attempt: generation,
          p_session: "cs_kids",
          p_expired: false,
        });
        return (failure !== "denied") as T;
      }
      if (name === "attach_scoped_checkout_intent" || name === "confirm_scoped_checkout_intent")
        return true as T;
      throw new Error(name);
    },
    async stripe<T>(path: string, options?: Parameters<ScopedDeps["stripe"]>[1]): Promise<T> {
      events.push(path);
      if (path === create) {
        expect(options?.idempotencyKey).toBe(idempotencyKey);
        if (failure === "lost") throw new Error("connection lost");
        return { id: "cs_kids" } as T;
      }
      if (path === expire) {
        expect(options?.method).toBe("POST");
        expired = true;
        return { id: "cs_kids", livemode: true, status: "expired" } as T;
      }
      if (path !== retrieve) throw new Error(path);
      return {
        id: "cs_kids",
        object: "checkout.session",
        livemode: true,
        customer: "cus_existing",
        client_reference_id: userId,
        status: expired ? "expired" : "open",
        url: expired ? null : "https://checkout.stripe.com/c/kids",
        metadata: {
          user_id: userId,
          product_scope: "kids",
          environment: "live",
          app: "masaarat",
          checkout_generation: generation,
        },
        expires_at: expires,
        line_items: { has_more: false, data: [{ price: "price_kids", quantity: 1 }] },
      } as T;
    },
  };
  const checkout = () =>
    createScopedCheckout({
      userId,
      scope: "kids",
      parameters,
      offer: false,
      deps,
      async afterSession() {
        events.push("ready");
      },
    });
  return { events, checkout };
}

describe("Kids checkout racing account deletion", () => {
  it("records provider creation before returning a usable URL", async () => {
    const { events, checkout } = fixture();
    await expect(checkout()).resolves.toMatchObject({
      id: "cs_kids",
      url: "https://checkout.stripe.com/c/kids",
    });
    expect(events).toEqual([
      prepare,
      create,
      record,
      retrieve,
      "attach_scoped_checkout_intent",
      "ready",
      retrieve,
      "confirm_scoped_checkout_intent",
    ]);
  });

  it("expires a session created after the deletion gate and verifies its expiration", async () => {
    const { events, checkout } = fixture("denied");
    await expect(checkout()).rejects.toThrow("CHECKOUT_INTENT_SUPERSEDED");
    expect(events).toEqual([prepare, create, record, retrieve, expire, retrieve]);
  });

  it("does not call Stripe after a denied start", async () => {
    const { events, checkout } = fixture("blocked");
    await expect(checkout()).rejects.toThrow("blocked");
    expect(events).toEqual([prepare]);
  });

  it("does not mark an unknown provider response resolved", async () => {
    const { events, checkout } = fixture("lost");
    await expect(checkout()).rejects.toThrow("connection lost");
    expect(events).toEqual([prepare, create]);
  });
});
