import { isRedirect, redirect } from "@tanstack/react-router";

import { isSupportedLocale } from "../locale/resolve-locale";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function parsePaymentSearch(raw: Record<string, unknown>): {
  order?: string;
  locale?: string;
} {
  return {
    order: typeof raw.order === "string" && uuid.test(raw.order) ? raw.order : undefined,
    ...(isSupportedLocale(raw.locale) ? { locale: raw.locale } : {}),
  };
}
export function parsePaymentLoginSearch(raw: Record<string, unknown>): {
  order?: string;
  paymentView?: "customer" | "admin";
} {
  const { order } = parsePaymentSearch(raw);
  return order && (raw.paymentView === "customer" || raw.paymentView === "admin")
    ? { order, paymentView: raw.paymentView }
    : {};
}
/** Preserve a specific payment destination without accepting arbitrary redirect URLs. */
export async function guardPaymentLink(
  guard: () => Promise<void>,
  order: string | undefined,
  paymentView: "customer" | "admin",
  locale?: string,
) {
  try {
    await guard();
  } catch (error) {
    if (isRedirect(error) && error.options.to === "/login") {
      // Router search can include original values merged back after validation.
      const safe = parsePaymentSearch({ order, locale });
      throw redirect({
        to: "/login",
        search: {
          ...(safe.locale ? { locale: safe.locale } : {}),
          ...(safe.order ? { order: safe.order, paymentView } : {}),
        },
        replace: true,
      });
    }
    throw error;
  }
}
