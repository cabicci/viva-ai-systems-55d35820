// Synthetic only. All provider, database, identity and storage calls stay in memory.
import { expect } from "vitest";
import type {
  LiveClaim,
  LiveLifecycleDependencies,
} from "../../../supabase/functions/_shared/account-lifecycle-live";

const user = "a1111111-1111-4111-8111-111111111111",
  lease = "b2222222-2222-4222-8222-222222222222";
const generation = "c3333333-3333-4333-8333-333333333333",
  rowId = "d4444444-4444-4444-8444-444444444444";
const now = Date.parse("2026-11-05T00:00:00Z");
const metadata = { environment: "live", user_id: user, app: "masaarat" };
const clone = <T>(v: T): T => structuredClone(v);
type Fields = Record<string, unknown>;
type ProviderObject = Fields & {
  id: string;
  status?: string;
  livemode?: boolean;
  metadata?: Fields;
  line_items?: { has_more?: boolean; data: { price: { id: string }; quantity?: number }[] };
};
type StripeOptions = NonNullable<Parameters<LiveLifecycleDependencies["stripe"]>[1]>;
type FixtureEvent = {
  path?: string;
  method?: StripeOptions["method"];
  params?: string;
  key?: string;
  financial?: boolean;
} & (
  | { type: "rpc"; name: string; args: Fields }
  | { type: "stripe"; name?: never; args?: never; path: string }
  | { type: "storage" | "auth"; name?: never; args?: never }
);

function required<T>(value: T | null | undefined): T {
  if (value == null) throw new Error("Missing required fixture value");
  return value;
}

function session(extra: Fields = {}): ProviderObject & { metadata: Fields } {
  return {
    object: "checkout.session",
    id: "cs_live_owned",
    livemode: true,
    customer: "cus_owned",
    mode: "subscription",
    client_reference_id: user,
    status: "expired",
    payment_status: "unpaid",
    subscription: null,
    payment_intent: null,
    metadata: { ...metadata },
    line_items: { has_more: false, data: [{ price: { id: "price_owned" }, quantity: 1 }] },
    ...extra,
  };
}
function harness(phase: "deletion" | "financial" = "deletion") {
  const claim: LiveClaim = {
    stage: phase === "deletion" ? "blocked" : "financial_due",
    user_id: user,
    lease_token: lease,
    lease_until: new Date(now + 300000).toISOString(),
    server_time: new Date(now).toISOString(),
    customers: [{ id: "cus_owned", gateway: "stripe_us_live", mode: "live" }],
    storage_objects: [],
    checkout_attempts: [],
    core_checkouts: [],
    commercial_checkouts: [],
    offer_reservations: [],
    holds: [],
  };
  const objects: Record<string, ProviderObject> = {
    "/customers/cus_owned": { object: "customer", id: "cus_owned", livemode: true, metadata },
  };
  const lists: Record<string, ProviderObject[]> = {};
  const events: FixtureEvent[] = [],
    proofs: Fields[] = [];
  const control = {
    identity: true,
    badLease: false,
    lateHold: false,
    nativeHold: false,
    failAuth: false,
    failStorage: false,
    failProviderOnce: false,
    settle: false,
    replay: null as ReturnType<typeof session> | null,
    providerHook: null as null | ((path: string, options: StripeOptions) => Fields | undefined),
    renewHook: null as null | (() => void),
  };
  const deps: LiveLifecycleDependencies = {
    now: () => now,
    rpc: async <T>(name: string, args: Fields): Promise<T> => {
      events.push({ type: "rpc", name, args: clone(args) });
      let result: unknown;
      if (name === "lc09_claim_live_deletion" || name === "lc09_claim_live_financial_purge")
        result = clone(claim);
      else if (name === "lc09_renew_live_lifecycle_lease") {
        control.renewHook?.();
        result = {
          ...claim,
          phase,
          lease_token: control.badLease ? rowId : lease,
          holds: control.lateHold ? [{ reason: "refund_pending" }] : claim.holds,
        };
      } else if (name === "lc09_record_live_checkout_proof") {
        proofs.push(clone(args));
        if (args.p_disposition !== "observed")
          claim.holds = claim.holds!.filter(
            (h) =>
              h.reason !== `${args.p_kind}_checkout_pending` &&
              !(args.p_kind === "commercial" && h.reason === "commercial_pending"),
          );
        if (control.settle && args.p_payment_id) claim.holds = [];
        result = true;
      } else if (name === "close_scoped_checkout_intent") {
        claim.holds = claim.holds!.filter((h) => h.reason !== "checkout_unresolved");
        result = true;
      } else if (name === "attach_scoped_checkout_intent")
        result = false; // Existing contract persists identity under deletion, refuses grant.
      else if (name === "lc09_advance_deletion") {
        if (args.p_next_stage !== "release" && (claim.holds!.length || control.nativeHold))
          throw Error("LC09_LIVE_RECONCILIATION_PENDING");
        result = { stage: args.p_next_stage };
      } else if (name === "lc09_complete_financial_purge") result = { stage: "financial_purged" };
      else throw Error(`UNEXPECTED_RPC:${name}`);
      return result as T;
    },
    stripe: async (path, options = {}) => {
      events.push({
        type: "stripe",
        path,
        method: options.method ?? "GET",
        params: options.params?.toString(),
        key: options.idempotency,
      });
      if (control.failProviderOnce) {
        control.failProviderOnce = false;
        throw Error("TIMEOUT");
      }
      const override = control.providerHook?.(path, options);
      if (override !== undefined) return clone(override);
      const url = new URL(path, "https://synthetic.invalid"),
        base = url.pathname;
      if (base === "/checkout/sessions" && options.method === "POST") {
        if (!control.replay) throw Error("UNEXPECTED_CREATE");
        objects[`/checkout/sessions/${control.replay.id}`] = clone(control.replay);
        return clone(control.replay);
      }
      if (base.endsWith("/expire")) {
        const s = objects[base.slice(0, -7)];
        if (!s) throw Error("NO_SESSION");
        s.status = "expired";
        return clone(s);
      }
      if (base.startsWith("/subscriptions/") && options.method === "DELETE") {
        objects[base].status = "canceled";
        return clone(objects[base]);
      }
      if (base.startsWith("/subscription_schedules/") && base.endsWith("/cancel")) {
        objects[base.slice(0, -7)].status = "canceled";
        return clone(objects[base.slice(0, -7)]);
      }
      if (base.startsWith("/customers/") && options.method === "DELETE") {
        objects[base] = { id: "cus_owned", deleted: true };
        return clone(objects[base]);
      }
      if (objects[base]) return clone(objects[base]);
      if (
        [
          "/checkout/sessions",
          "/subscriptions",
          "/subscription_schedules",
          "/invoices",
          "/payment_intents",
          "/charges",
          "/refunds",
        ].includes(base)
      ) {
        const rows = (lists[base] ?? []).map((v) => objects[`${base}/${v.id}`] ?? v);
        return { object: "list", data: clone(rows), has_more: false };
      }
      throw Error(`UNEXPECTED_PROVIDER:${path}`);
    },
    removeStorage: async (_objects, financial, check) => {
      await check!();
      events.push({ type: "storage", financial });
      if (control.failStorage) throw Error("STORAGE_FAILED");
    },
    identityExists: async () => control.identity,
    deleteIdentity: async () => {
      events.push({ type: "auth" });
      if (control.failAuth) throw Error("AUTH_FAILED");
      control.identity = false;
    },
  };
  return {
    claim,
    objects,
    lists,
    events,
    proofs,
    control,
    deps,
    addSession(s: ProviderObject) {
      objects[`/checkout/sessions/${s.id}`] = s;
      (lists["/checkout/sessions"] ??= []).push(s);
    },
    noErasure() {
      expect(
        events.filter(
          (e) =>
            e.type === "storage" ||
            e.type === "auth" ||
            (e.type === "stripe" && e.path.startsWith("/customers/") && e.method === "DELETE"),
        ),
      ).toEqual([]);
    },
  };
}
function scoped(h: ReturnType<typeof harness>, scope = "kids", known = true) {
  const p = new URLSearchParams({
    customer: "cus_owned",
    mode: "subscription",
    client_reference_id: user,
    "metadata[user_id]": user,
    "metadata[environment]": "live",
    "metadata[product_scope]": scope,
    "metadata[checkout_generation]": generation,
    "subscription_data[metadata][checkout_generation]": generation,
    "line_items[0][price]": "price_owned",
    expires_at: String((now + 3600000) / 1000),
  });
  const a = {
    id: generation,
    key: "original-key",
    parameters: p.toString(),
    scope,
    environment: "live",
    session_id: known ? "cs_live_owned" : null,
    create_started_at: new Date(now - 1000).toISOString(),
    session_expires_at: new Date(now + 3600000).toISOString(),
  };
  h.claim.checkout_attempts = [a];
  h.claim.holds = [{ reason: "checkout_unresolved", id: generation }];
  const s = session({
    metadata: { ...metadata, product_scope: scope, checkout_generation: generation },
  });
  if (known) h.addSession(s);
  else h.control.replay = s;
  return a;
}

export { required, user, lease, generation, rowId, now, metadata, clone, session, harness, scoped };
