import type { SupportedLocale } from "@/lib/locale/types";

const en = {
  method: "Card payment via Paymob",
  pending: "Payment is pending confirmation.",
  failed: "Payment was not confirmed.",
  canceled: "Checkout canceled.",
  paid: "Payment confirmed.",
  held: "Payment requires review.",
  unavailable: "Paymob is unavailable.",
  oneTime: "One-time payment; no automatic renewal.",
  firstName: "First name",
  lastName: "Last name",
  phone: "Phone with country code (e.g. +201…)",
  review: "This payment needs review. Check your payments before starting another checkout.",
  title: "Payment status",
  orders: "My payments",
  refresh: "Refresh status",
  noOrder: "Sign in with the purchasing account and open My payments to check this order.",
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
  firstName: "الاسم الأول",
  lastName: "اسم العائلة",
  phone: "رقم الهاتف بكود الدولة (مثال: ‎+201…)",
  review: "تحتاج هذه العملية إلى مراجعة. راجع مدفوعاتك قبل بدء عملية دفع أخرى.",
  title: "حالة الدفع",
  orders: "مدفوعاتي",
  refresh: "تحديث الحالة",
  noOrder: "سجّل الدخول بالحساب الذي اشترى، وافتح مدفوعاتي لمراجعة الطلب.",
};
export function paymobCopy(locale: SupportedLocale): typeof en {
  if (locale === "en") return en;
  if (locale === "ar-EG")
    return {
      ...ar,
      pending: "مستنيين تأكيد الدفع.",
      failed: "الدفع لسه ما اتأكدش.",
      review: "العملية دي محتاجة مراجعة. راجع مدفوعاتك قبل ما تبدأ دفع جديد.",
      noOrder: "ادخل بنفس الحساب اللي اشترى وافتح مدفوعاتي عشان تراجع الطلب.",
    };
  if (locale === "ar-Gulf")
    return {
      ...ar,
      pending: "بانتظار تأكيد الدفع.",
      review: "العملية تحتاج مراجعة. راجع مدفوعاتك قبل ما تبدأ عملية دفع ثانية.",
    };
  return ar;
}

export function paymobStateMessage(locale: SupportedLocale, state?: string) {
  const w = paymobCopy(locale);
  return state === "paid"
    ? w.paid
    : state === "held" || state === "ambiguous"
      ? w.review
      : state === "failed"
        ? w.failed
        : w.pending;
}
