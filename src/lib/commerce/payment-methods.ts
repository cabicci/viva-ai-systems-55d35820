import type { PaymentMethod } from "./contracts";
import { egpOnly, isTransfer, transferCodes, type CheckoutMethod } from "./payment-catalog";

// The product only supplies the currency and release restrictions.
// A method row alone never authorizes collection.
export function paymentOptions(
  methods: PaymentMethod[],
  currency: "EGP" | "USD",
  allowed: readonly CheckoutMethod[],
) {
  const transfers = transferCodes
    .filter((code) => allowed.includes(code))
    .map((code) => {
      const row = methods.find((m) => m.code === code);
      const available =
        !!row &&
        row.enabled &&
        !!row.destination.trim() &&
        !!row.instructions.trim() &&
        row.currencies.includes(currency) &&
        (!egpOnly(code) || currency === "EGP");
      return { code, available };
    });
  const card = methods.find((m) => m.code === "stripe");
  const cardAvailable = allowed.includes("stripe") && card?.enabled !== false;
  function available(code: string): code is CheckoutMethod {
    if (code === "stripe") return cardAvailable;
    return isTransfer(code) && transfers.some((item) => item.code === code && item.available);
  }
  return { transfers, cardAvailable, available };
}
export type CheckoutFailure = { source: "card" | "general"; message: string };

/** A card handoff can also report a session, price or eligibility problem. */
export function cardFailureSource(cause: unknown): CheckoutFailure["source"] {
  const error = cause as { code?: unknown; status?: number; context?: { status?: number } } | null;
  const status = error?.context?.status ?? error?.status;
  if (status === 401 || status === 403) return "general";
  const code = error?.code;
  if (
    typeof code !== "string" ||
    !code ||
    code === "LIVE_UNAVAILABLE" ||
    code === "MODE_UNKNOWN" ||
    code === "UNKNOWN_CHECKOUT_ERROR"
  )
    return status !== undefined && status >= 400 && status < 500 ? "general" : "card";
  // A 409 can also identify an expired card attempt. Prefer a specific code.
  const cardOnly = [
    "LIVE_NETWORK_ERROR",
    "LIVE_URL_INVALID",
    "LIVE_CHECKOUT_UNAVAILABLE",
    "STRIPE_LIVE_CHECKOUT_DISABLED",
    "LIVE_PURCHASE_NOT_AVAILABLE",
    "LIVE_OFFER_NOT_AVAILABLE",
    "COMMERCIAL_REQUEST_EXPIRED",
  ].includes(code);
  return cardOnly ? "card" : "general";
}

export function cardHandoffFailure(cause: unknown, message: string): CheckoutFailure {
  return { source: cardFailureSource(cause), message };
}

export function clearCardFailure(error: CheckoutFailure | undefined) {
  return error?.source === "card" ? undefined : error;
}

/** Validate declared inventory metadata before displaying configured methods. */
export function isPaymentMethodList(value: unknown): value is PaymentMethod[] {
  return (
    Array.isArray(value) &&
    value.every((entry: unknown) => {
      if (!entry || typeof entry !== "object") return false;
      const item = entry as Record<string, unknown>;
      return (
        typeof item.code === "string" &&
        typeof item.enabled === "boolean" &&
        typeof item.instructions === "string" &&
        typeof item.destination === "string" &&
        Array.isArray(item.currencies) &&
        item.currencies.every((currency: unknown) => typeof currency === "string") &&
        (item.qr_url === undefined || item.qr_url === null || typeof item.qr_url === "string") &&
        (item.instructions_localized === undefined ||
          (!!item.instructions_localized &&
            typeof item.instructions_localized === "object" &&
            !Array.isArray(item.instructions_localized) &&
            Object.values(item.instructions_localized).every((text) => typeof text === "string")))
      );
    })
  );
}
