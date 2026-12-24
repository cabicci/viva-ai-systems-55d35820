// Browser-side entry for every purchase / manage-subscription button.
// The server picks Test or Live; a failed Live request is never retried on
// Test and a failed Test request is never retried on Live.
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

export class BillingUnavailableError extends Error {
  constructor(
    public code: string,
    public readonly status?: number,
  ) {
    super(code);
    this.name = "BillingUnavailableError";
  }
}

export type BillingClientDeps = {
  fetch: typeof fetch;
  accessToken: () => Promise<string | null>;
};

const defaultDeps: BillingClientDeps = {
  fetch: (...args) => fetch(...args),
  accessToken: async () => (await supabase.auth.getSession()).data.session?.access_token ?? null,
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

async function postLive(
  path: string,
  body: unknown,
  expectedOrigin: string,
  deps: BillingClientDeps,
): Promise<string> {
  const token = await deps.accessToken();
  if (!token) throw new BillingUnavailableError("UNAUTHORIZED");
  let res: Response;
  try {
    res = await deps.fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
  } catch {
    throw new BillingUnavailableError("LIVE_NETWORK_ERROR");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const code = typeof data?.error === "string" ? data.error : "LIVE_UNAVAILABLE";
    if (path === "/api/stripe-live/checkout") {
      // Preserve machine codes and HTTP status, never the server's free-form error text.
      const safeCode = /^[A-Z][A-Z0-9_]{0,79}$/.test(code) ? code : "UNKNOWN_CHECKOUT_ERROR";
      throw new BillingUnavailableError(safeCode, res.status);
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
  if (origin !== expectedOrigin) throw new BillingUnavailableError("LIVE_URL_INVALID");
  return url;
}

/** Returns the Stripe URL to open. `test` is the existing Test call, untouched. */
export async function resolveCheckoutUrl(
  live: LiveCheckoutRequest,
  test: () => Promise<string>,
  deps: BillingClientDeps = defaultDeps,
): Promise<string> {
  const mode = await serverMode("checkout", deps);
  if (live.offer && mode !== "live") throw new BillingUnavailableError("LIVE_OFFER_NOT_AVAILABLE");
  if (
    (live.product === "curriculum_lifetime" || live.product === "question_topup") &&
    mode !== "live"
  )
    throw new BillingUnavailableError("LIVE_PURCHASE_NOT_AVAILABLE");
  if (mode === "test") return test();
  return postLive("/api/stripe-live/checkout", live, "https://checkout.stripe.com", deps);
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
