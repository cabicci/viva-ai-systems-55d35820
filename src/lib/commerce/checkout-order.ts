import type { PackageKey, OneTimeSelection } from "./contracts";
import type { quoteDecision } from "./quote-decision";
import type { TransferCode } from "./payment-catalog";
import { isTransfer } from "./payment-catalog";

type Subscription = {
  packageKey: PackageKey;
  interval: "month" | "year";
  market: "EG" | "INTL";
  renewal: boolean;
  academicAssistant: boolean;
};
type Selection = { oneTime: OneTimeSelection } | Subscription;

// Re-use the same purchase and coupon for the quote and the order. Neither
// accepts an amount from the client. The caller owns the idempotency key.
export function quoteRequest(item: Selection, code: string) {
  if ("oneTime" in item)
    return { action: "one_time_quote", data: { ...item.oneTime, code } } as const;
  return {
    action: "quote",
    data: {
      package: item.packageKey,
      market: item.market,
      billing_interval: item.interval,
      code,
      renewal: item.renewal,
      ...(item.academicAssistant ? { academicAssistant: true } : {}),
    },
  } as const;
}

export function orderRequest(
  request: ReturnType<typeof quoteRequest>,
  method: TransferCode | "admin",
  key: string,
  phone?: string,
) {
  const payment = { method, key, ...(phone ? { phone } : {}) };
  if (request.action === "one_time_quote") {
    if (method === "admin") throw new Error("Invalid one-time grant");
    return { action: "create_one_time_order", data: { ...request.data, ...payment } } as const;
  }
  return { action: "create_order", data: { ...request.data, ...payment } } as const;
}

type PaymentRoute =
  | { kind: "blocked" }
  | { kind: "card" | "card_offer" }
  | { kind: "order"; method: TransferCode | "admin" };

// The server authorizes the price and the payment. This choice is shared by
// the confirmation button and its handler. A missing method cannot make a grant.
export function paymentRoute(input: {
  decision: ReturnType<typeof quoteDecision> | "unquoted";
  oneTime: boolean;
  method: string;
  available: boolean;
  hasCode: boolean;
  cardOffer: boolean;
  limited: boolean;
}): PaymentRoute {
  const { decision, oneTime, method, available, hasCode, cardOffer, limited } = input;
  if (decision === "activate" && hasCode && !oneTime) return { kind: "order", method: "admin" };
  if (!available || (limited && hasCode) || (decision !== "collect" && decision !== "unquoted"))
    return { kind: "blocked" };
  if (method === "stripe") {
    if (!hasCode) return { kind: "card" };
    return decision === "collect" && cardOffer ? { kind: "card_offer" } : { kind: "blocked" };
  }
  return decision === "collect" && isTransfer(method)
    ? { kind: "order", method }
    : { kind: "blocked" };
}
