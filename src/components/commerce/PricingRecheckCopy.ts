import type { SupportedLocale } from "@/lib/locale/types";

/**
 * Short messages for a phone when a price has to be looked at again before an offer is saved.
 * They speak only to the buyer about the buyer's own choice, code and earlier order, and never
 * say that anything was paid, reserved or decided.
 */
export type PricingRecheckMessages = {
  /** The price must be looked at again, whatever the cause: time ran out, price or learner changed. */
  changed: string;
  /** The buyer's own code, already used on any activated order of theirs, a permanent course included. */
  used: string;
  /** The buyer's own code, on an earlier order of theirs; only checking that order is suggested. */
  held: string;
};

export const pricingRecheckCopy: Readonly<Record<SupportedLocale, PricingRecheckMessages>> = {
  "ar-EG": {
    changed: "محتاجين نراجع السعر تاني قبل تأكيد الطلب. راجع السعر الحالي.",
    used: "كود الخصم ده استخدمته قبل كده في طلب اتفعّل. كمّل من غيره أو جرّب كود تاني.",
    held: "كود الخصم ده على طلب سابق ليك. اتأكد من حالة الطلب ده الأول.",
  },
  "ar-MSA": {
    changed: "نحتاج إلى مراجعة السعر مرة أخرى قبل تأكيد الطلب. راجع السعر الحالي.",
    used: "سبق أن استخدمت رمز الخصم هذا في طلب تم تفعيله. أكمل بدونه أو جرّب رمزًا آخر.",
    held: "رمز الخصم هذا على طلب سابق لك. تأكد من حالة ذلك الطلب أولًا.",
  },
  "ar-Gulf": {
    changed: "نحتاج نراجع السعر مرة ثانية قبل تأكيد الطلب. راجع السعر الحالي.",
    used: "كود الخصم هذا استخدمته من قبل في طلب تفعّل. كمّل بدونه أو جرّب كود ثاني.",
    held: "كود الخصم هذا على طلب سابق لك. تأكد من حالة ذاك الطلب أول.",
  },
  en: {
    changed:
      "We need to check the price again before the order is confirmed. Review the current price.",
    used: "You already used this discount code on an order that was activated. Continue without it or try another code.",
    held: "This discount code is on an earlier order of yours. Check that order's status first.",
  },
};
