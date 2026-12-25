// Browser-side entry for every purchase / manage-subscription button.
// The server picks Test or Live; a failed Live request is never retried on
// Test and a failed Test request is never retried on Live.
import type { Session } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import type { SupportedLocale as Locale } from "@/lib/locale/types";
import type {
  CommercialPurchaseOptions,
  CommercialPurchaseSelection,
} from "./commercial-purchase-contracts";
export type { CommercialPurchaseOptions } from "./commercial-purchase-contracts";

export type LiveCheckoutRequest = (
  | CommercialPurchaseSelection
  | {
      product: "core";
      planKey: "pro" | "pro_plus";
      billingInterval: "month" | "year";
      marketCode: "EG" | "INTL";
    }
  | {
      product: "kids" | "technical";
      billingInterval: "month" | "year";
      marketCode: "EG" | "INTL";
      locale?: string;
    }
  | {
      product: "academic";
      academicAssistant: boolean;
      billingInterval: "month" | "year";
      marketCode: "EG" | "INTL";
      locale?: string;
    }
) & { offer?: { code: string; phone?: string; key: string; renewal?: boolean } };
export type LivePortalScope = "core" | "kids" | "academic" | "technical";

/**
 * What is known about one purchase request. `refused` needs a code that the
 * server returns only before it opens a card session for that request.
 */
export type PurchaseOutcome = "not_sent" | "refused" | "unknown";

export class BillingUnavailableError extends Error {
  constructor(
    public code: string,
    public readonly status?: number,
    public readonly outcome: PurchaseOutcome = "not_sent",
  ) {
    super(code);
    this.name = "BillingUnavailableError";
  }
}

/**
 * Throws when the click that started a purchase no longer applies. It gets the
 * session whose token would be sent, and runs again with nothing before sending.
 */
export type CheckoutCheck = (session?: Session | null) => void;

export type BillingClientDeps = {
  fetch: typeof fetch;
  accessToken: (check?: CheckoutCheck) => Promise<string | null>;
};

const defaultDeps: BillingClientDeps = {
  fetch: (...args) => fetch(...args),
  accessToken: async (check) => {
    const { session } = (await supabase.auth.getSession()).data;
    check?.(session);
    return session?.access_token ?? null;
  },
};

async function serverMode(
  intent: "checkout" | "portal",
  deps: BillingClientDeps,
  scope?: LivePortalScope,
): Promise<"test" | "live"> {
  let mode: unknown;
  let status: number | undefined;
  try {
    const token = scope ? await deps.accessToken() : null;
    if (scope && !token) throw new BillingUnavailableError("UNAUTHORIZED");
    const res = await deps.fetch(
      `/api/billing/mode?intent=${intent}${scope ? `&scope=${scope}` : ""}`,
      {
        cache: "no-store",
        ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}),
      },
    );
    if (!res.ok && intent === "checkout") status = res.status;
    mode = res.ok ? (await res.json())?.mode : null;
  } catch {
    mode = null;
  }
  if (mode === "test" || mode === "live") return mode;
  throw new BillingUnavailableError(
    mode === "live_unavailable" ? "LIVE_UNAVAILABLE" : "MODE_UNKNOWN",
    status,
  );
}

type Product = LiveCheckoutRequest["product"];

/** Refusals made before any card session, each with the only status it comes with. */
const REFUSED = new Map([
  ["INVALID_CHECKOUT_SELECTION", 400],
  ["UNAUTHORIZED", 401],
  ["UNTRUSTED_ORIGIN", 403],
  ["STRIPE_LIVE_CHECKOUT_DISABLED", 503],
]);
/** Subscriptions check these before the session. One-time purchases can repeat them after it. */
const SUBSCRIPTION_REFUSED = new Map([
  ["LIVE_PRICE_NOT_REGISTERED", 503],
  ["LIVE_PRICE_MISMATCH", 503],
  ["LIVE_CUSTOMER_MISMATCH", 503],
]);

/** An HTTP status alone never settles a request. Every other reply leaves it unknown. */
function refusalOutcome(code: string, status: number, product: Product): PurchaseOutcome {
  const oneTime = product === "curriculum_lifetime" || product === "question_topup";
  const refused =
    REFUSED.get(code) === status || (!oneTime && SUBSCRIPTION_REFUSED.get(code) === status);
  return refused ? "refused" : "unknown";
}

async function postLive(
  path: string,
  body: unknown,
  expectedOrigin: string,
  deps: BillingClientDeps,
  product?: Product,
  check?: CheckoutCheck,
): Promise<string> {
  const token = await deps.accessToken(check);
  // Nothing waits between this check and the request.
  check?.();
  if (!token) throw new BillingUnavailableError("UNAUTHORIZED");
  // Once a purchase request starts, only a proven refusal settles it.
  const unsettled: PurchaseOutcome = product === undefined ? "not_sent" : "unknown";
  let res: Response;
  try {
    res = await deps.fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
  } catch {
    throw new BillingUnavailableError("LIVE_NETWORK_ERROR", undefined, unsettled);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const code = typeof data?.error === "string" ? data.error : "LIVE_UNAVAILABLE";
    if (product !== undefined) {
      // Preserve machine codes and HTTP status, never the server's free-form error text.
      const safeCode = /^[A-Z][A-Z0-9_]{0,79}$/.test(code) ? code : "UNKNOWN_CHECKOUT_ERROR";
      throw new BillingUnavailableError(
        safeCode,
        res.status,
        refusalOutcome(safeCode, res.status, product),
      );
    }
    throw new BillingUnavailableError(code);
  }
  const url = typeof data?.url === "string" ? data.url : "";
  let origin = "";
  try {
    origin = new URL(url).origin;
  } catch {
    /* invalid */
  }
  if (origin !== expectedOrigin)
    throw new BillingUnavailableError("LIVE_URL_INVALID", undefined, unsettled);
  return url;
}

/** The checked sign-in for one Test call. The library keeps a header that is already set. */
export type TestCheckoutHeaders = { Authorization: string };

/**
 * Returns the Stripe URL to open. `test` is the existing Test call.
 * `check` stops either path before anything is sent.
 */
export async function resolveCheckoutUrl(
  live: LiveCheckoutRequest,
  test: (headers?: TestCheckoutHeaders) => Promise<string>,
  deps: BillingClientDeps = defaultDeps,
  check?: CheckoutCheck,
): Promise<string> {
  const mode = await serverMode("checkout", deps);
  if (live.offer && mode !== "live") throw new BillingUnavailableError("LIVE_OFFER_NOT_AVAILABLE");
  if (
    (live.product === "curriculum_lifetime" || live.product === "question_topup") &&
    mode !== "live"
  )
    throw new BillingUnavailableError("LIVE_PURCHASE_NOT_AVAILABLE");
  if (mode === "test") {
    if (!check) return test();
    const token = await deps.accessToken(check);
    check();
    if (!token) throw new BillingUnavailableError("UNAUTHORIZED");
    return test({ Authorization: `Bearer ${token}` });
  }
  return postLive(
    "/api/stripe-live/checkout",
    live,
    "https://checkout.stripe.com",
    deps,
    live.product,
    check,
  );
}

export async function loadCommercialPurchaseOptions(
  locale = "ar-EG",
  deps: BillingClientDeps = defaultDeps,
): Promise<CommercialPurchaseOptions> {
  const token = await deps.accessToken();
  if (!token) throw new BillingUnavailableError("UNAUTHORIZED");
  const response = await deps.fetch(
    `/api/stripe-live/checkout?options=1&locale=${encodeURIComponent(locale)}`,
    {
      cache: "no-store",
      headers: { Authorization: `Bearer ${token}` },
    },
  );
  if (!response.ok) throw new BillingUnavailableError("PURCHASE_OPTIONS_UNAVAILABLE");
  const result = await response.json();
  if (!Array.isArray(result.curricula) || !Array.isArray(result.children))
    throw new BillingUnavailableError("PURCHASE_OPTIONS_INVALID");
  return result;
}

export async function resolvePortalUrl(
  scope: LivePortalScope,
  test: () => Promise<string>,
  deps: BillingClientDeps = defaultDeps,
): Promise<string> {
  const mode = await serverMode("portal", deps, scope);
  if (mode === "test") return test();
  return postLive("/api/stripe-live/portal", { scope }, "https://billing.stripe.com", deps);
}

export async function campaignRenewalStatus(
  sourceKey: string,
  cancel = false,
  deps: BillingClientDeps = defaultDeps,
): Promise<{ available: boolean; canceled: boolean }> {
  const token = await deps.accessToken();
  if (!token) throw new BillingUnavailableError("UNAUTHORIZED");
  const response = await deps.fetch("/api/stripe-live/portal", {
    method: "POST",
    cache: "no-store",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ action: cancel ? "campaign_cancel" : "campaign_status", sourceKey }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || typeof data?.available !== "boolean" || typeof data?.canceled !== "boolean")
    throw new BillingUnavailableError("CAMPAIGN_RENEWAL_UNAVAILABLE");
  return { available: data.available, canceled: data.canceled };
}

const UNAVAILABLE: Record<Locale, string> = {
  "ar-EG": "الدفع غير متاح حاليًا. لم يتم خصم أي مبلغ، جرّب لاحقًا.",
  "ar-MSA": "الدفع غير متاح حاليًا. لم يُخصم أي مبلغ، حاول لاحقًا.",
  "ar-Gulf": "الدفع غير متاح حاليًا. ما انخصم أي مبلغ، حاول لاحقًا.",
  en: "Payment is unavailable right now. You were not charged. Please try again later.",
};
export function billingUnavailableMessage(locale: Locale): string {
  return UNAVAILABLE[locale] ?? UNAVAILABLE.en;
}
