import type { SupportedLocale } from "@/lib/locale/types";

/**
 * Short guidance for a phone while a learner names their own path or types a discount code.
 * It names no person and no order, and says nothing about payment.
 */
export type SelectionGuidanceMessages = {
  /** The path name must be corrected: at most 48 characters and no control characters. */
  invalid: string;
  /** This change was not saved; the learner changes the name and looks at the choice again. */
  stale: string;
  /** A name is kept only when all that is left in the order is one learner's, two courses or more. */
  ineligible: string;
  /** A typed discount code must be applied or removed before going on. */
  draft: string;
};

export const selectionGuidance: Readonly<Record<SupportedLocale, SelectionGuidanceMessages>> = {
  "ar-EG": {
    invalid: "صحّح اسم المسار: لحد ٤٨ حرف، ومن غير رموز تحكّم مخفية.",
    stale: "التغيير ده ما اتحفظش. غيّر الاسم وراجع اختيارك تاني.",
    ineligible:
      "الاسم بيتحفظ بس لو كل اللي فاضل في الطلب لمستفيد واحد وفيه منهجين على الأقل. الشراء مش متأثر.",
    draft: "طبّق كود الخصم أو شيله عشان تكمّل.",
  },
  "ar-MSA": {
    invalid: "صحّح اسم المسار: ٤٨ حرفًا على الأكثر، ودون رموز تحكّم مخفية.",
    stale: "لم يُحفظ هذا التغيير. غيّر الاسم وراجع اختيارك مرة أخرى.",
    ineligible:
      "يُحفظ الاسم فقط إذا كان كل ما بقي في الطلب لمستفيد واحد وفيه منهجان على الأقل. الشراء لا يتأثر.",
    draft: "طبّق رمز الخصم أو احذفه لتكمل.",
  },
  "ar-Gulf": {
    invalid: "صحّح اسم المسار: لين ٤٨ حرف، وبدون رموز تحكّم مخفية.",
    stale: "هالتغيير ما انحفظ. غيّر الاسم وراجع اختيارك مرة ثانية.",
    ineligible:
      "الاسم ينحفظ بس إذا كل اللي باقي في الطلب لمستفيد واحد وفيه منهجين على الأقل. الشراء ما يتأثر.",
    draft: "طبّق كود الخصم أو احذفه عشان تكمّل.",
  },
  en: {
    invalid: "Fix the path name: up to 48 characters, with no hidden control characters.",
    stale: "This change was not saved. Change the name and review your choice again.",
    ineligible:
      "The name is saved only when all that is left in the order is for one learner, with two courses or more. Your purchase is not affected.",
    draft: "Apply the discount code or remove it to continue.",
  },
};
