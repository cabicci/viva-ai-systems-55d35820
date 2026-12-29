import type { SupportedLocale } from "@/lib/locale/types";

/**
 * Short guidance for a phone while a learner names their own path or types a discount code.
 * It names no person and no order, and says nothing about payment.
 */
export type SelectionGuidanceMessages = {
  /** The path name must be corrected: at most 48 characters and no control characters. */
  invalid: string;
  /** This change was not saved, because a newer or different edit is there. */
  stale: string;
  /** A name is kept only with two courses or more for one learner left in the order. */
  ineligible: string;
  /** A typed discount code must be applied or removed before going on. */
  draft: string;
};

export const selectionGuidance: Readonly<Record<SupportedLocale, SelectionGuidanceMessages>> = {
  "ar-EG": {
    invalid: "صحّح اسم المسار: لحد ٤٨ حرف، ومن غير رموز تحكّم مخفية.",
    stale: "التغيير ده ما اتحفظش عشان فيه تعديل أحدث أو مختلف. راجع الاسم الحالي.",
    ineligible: "الاسم بيتحفظ بس لو فضل في الطلب منهجين على الأقل لنفس المستفيد. الشراء مش متأثر.",
    draft: "طبّق كود الخصم أو شيله عشان تكمّل.",
  },
  "ar-MSA": {
    invalid: "صحّح اسم المسار: ٤٨ حرفًا على الأكثر، ودون رموز تحكّم مخفية.",
    stale: "لم يُحفظ هذا التغيير لوجود تعديل أحدث أو مختلف. راجع الاسم الحالي.",
    ineligible: "يُحفظ الاسم فقط إذا بقي في الطلب منهجان على الأقل لمستفيد واحد. الشراء لا يتأثر.",
    draft: "طبّق رمز الخصم أو احذفه لتكمل.",
  },
  "ar-Gulf": {
    invalid: "صحّح اسم المسار: لين ٤٨ حرف، وبدون رموز تحكّم مخفية.",
    stale: "هالتغيير ما انحفظ لأن فيه تعديل أحدث أو مختلف. راجع الاسم الحالي.",
    ineligible: "الاسم ينحفظ بس إذا بقى في الطلب منهجين على الأقل لنفس المستفيد. الشراء ما يتأثر.",
    draft: "طبّق كود الخصم أو احذفه عشان تكمّل.",
  },
  en: {
    invalid: "Fix the path name: up to 48 characters, with no hidden control characters.",
    stale:
      "This change was not saved because there is a newer or different edit. Check the current name.",
    ineligible:
      "The name is saved only if at least two courses for one learner stay in the order. Your purchase is not affected.",
    draft: "Apply the discount code or remove it to continue.",
  },
};
