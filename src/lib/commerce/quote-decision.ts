/**
 * Classify a server quote at review time. Only the server can issue an order
 * or grant access. A provider being unavailable never makes an order free.
 */
export function quoteDecision(
  value: unknown,
  purchase: "subscription" | "one_time",
  market: "EG" | "INTL" | undefined,
) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "invalid";
  const {
    original_minor: original,
    final_minor: due,
    currency,
    offer_kind: kind,
  } = value as Record<string, unknown>;
  const expected =
    purchase === "one_time" || market === "EG" ? "EGP" : market === "INTL" ? "USD" : null;
  if (
    !expected ||
    currency !== expected ||
    typeof original !== "number" ||
    !Number.isSafeInteger(original) ||
    original <= 0 ||
    typeof due !== "number" ||
    !Number.isSafeInteger(due) ||
    due < 0 ||
    due > original
  ) {
    return "invalid";
  }
  if (due === 0) {
    return purchase === "subscription" && kind === "complimentary" ? "activate" : "invalid";
  }
  return kind === "complimentary" ? "invalid" : "collect";
}
