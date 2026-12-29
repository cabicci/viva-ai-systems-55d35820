import type { SupportedLocale } from "@/lib/locale/types";

/**
 * Short messages for a phone when a price has to be looked at again before an offer is saved.
 * They speak only to the buyer about the buyer's own choice, code and earlier order, and never
 * say that anything was paid, reserved or decided.
 */
export type PricingRecheckMessages = {
  /** The choice, the learner or the price changed before the offer was saved. */
  changed: string;
  /** The buyer's own code, already used on an activation that is on record. */
  used: string;
  /** The buyer's own code, on an earlier order of theirs that needs following up first. */
  held: string;
};

export const pricingRecheckCopy: Readonly<Record<SupportedLocale, PricingRecheckMessages>> = {
  "ar-EG": {
    changed: "اختيارك أو المستفيد أو السعر اتغير قبل ما العرض يتحفظ. راجع السعر الحالي تاني.",
    used: "كود الخصم ده استخدمته قبل كده في اشتراك اتفعّل. كمّل من غيره أو جرّب كود تاني.",
    held: "كود الخصم ده على طلب سابق ليك لسه محتاج متابعة. تابع الطلب ده الأول، أو كمّل من غير الكود.",
  },
  "ar-MSA": {
    changed: "تغيّر اختيارك أو المستفيد أو السعر قبل حفظ العرض. راجع السعر الحالي مرة أخرى.",
    used: "سبق أن استخدمت رمز الخصم هذا في اشتراك تم تفعيله. أكمل بدونه أو جرّب رمزًا آخر.",
    held: "رمز الخصم هذا على طلب سابق لك ما زال يحتاج إلى متابعة. تابع ذلك الطلب أولًا، أو أكمل بدون الرمز.",
  },
  "ar-Gulf": {
    changed: "اختيارك أو المستفيد أو السعر تغيّر قبل ما ينحفظ العرض. راجع السعر الحالي مرة ثانية.",
    used: "كود الخصم هذا استخدمته من قبل في اشتراك تفعّل. كمّل بدونه أو جرّب كود ثاني.",
    held: "كود الخصم هذا على طلب سابق لك للحين يحتاج متابعة. تابع ذاك الطلب أول، أو كمّل بدون الكود.",
  },
  en: {
    changed:
      "Your choice, the learner or the price changed before the offer was saved. Review the current price again.",
    used: "You already used this discount code on a subscription that was activated. Continue without it or try another code.",
    held: "This discount code is on an earlier order of yours that still needs follow-up. Follow that order up first, or continue without the code.",
  },
};
