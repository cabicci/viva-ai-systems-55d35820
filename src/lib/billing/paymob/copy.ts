import type { SupportedLocale } from "@/lib/locale/types";

/** Prepared copy only; Paymob remains unavailable in the existing payment UI. */
const en = {
  method: "Card payment via Paymob",
  pending: "Payment is pending confirmation.",
  failed: "Payment was not confirmed.",
  canceled: "Checkout canceled.",
  paid: "Payment confirmed.",
  held: "Payment requires review.",
  unavailable: "Paymob is unavailable.",
  oneTime: "One-time payment; no automatic renewal.",
};
const ar = {
  method: "الدفع بالبطاقة عبر Paymob",
  pending: "الدفع في انتظار التأكيد.",
  failed: "لم يتم تأكيد الدفع.",
  canceled: "تم إلغاء عملية الدفع.",
  paid: "تم تأكيد الدفع.",
  held: "الدفع يحتاج إلى مراجعة.",
  unavailable: "Paymob غير متاح.",
  oneTime: "دفع لمرة واحدة؛ دون تجديد تلقائي.",
};
export function paymobCopy(locale: SupportedLocale): typeof en {
  return locale === "en" ? en : ar;
}
