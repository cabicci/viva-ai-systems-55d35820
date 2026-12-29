import type { SupportedLocale } from "@/lib/locale/types";

const copy = {
  "ar-EG": {
    kids: "كيدز باقة اختيارية منفصلة.",
    notice: "الشراء المدفوع متوقف مؤقتًا.",
    codeHint: "لو معاك كود خصم ١٠٠٪، اكتبه وراجع السعر عشان تفعّل الباقة مجانًا.",
    review: "عرض التفاصيل",
    title: "تفاصيل السعر",
    activate: "فعّل الباقة مجانًا",
    month: "راجع الباقة الشهرية",
    year: "راجع الباقة السنوية",
  },
  "ar-MSA": {
    kids: "باقة كيدز اختيارية ومستقلة.",
    notice: "الشراء المدفوع متوقف مؤقتًا.",
    codeHint: "إذا كان لديك رمز خصم ١٠٠٪، فأدخله وراجع السعر لتفعيل الباقة مجانًا.",
    review: "عرض التفاصيل",
    title: "تفاصيل السعر",
    activate: "تفعيل الباقة مجانًا",
    month: "مراجعة الباقة الشهرية",
    year: "مراجعة الباقة السنوية",
  },
  "ar-Gulf": {
    kids: "كيدز باقة اختيارية منفصلة.",
    notice: "الشراء المدفوع متوقف مؤقتًا.",
    codeHint: "إذا عندك كود خصم ١٠٠٪، أدخله وراجع السعر عشان تفعّل الباقة مجانًا.",
    review: "عرض التفاصيل",
    title: "تفاصيل السعر",
    activate: "فعّل الباقة مجانًا",
    month: "راجع الباقة الشهرية",
    year: "راجع الباقة السنوية",
  },
  en: {
    kids: "Kids is an optional, separate plan.",
    notice: "Paid purchases are temporarily paused.",
    codeHint: "Enter a 100% discount code and review the price to activate your plan for free.",
    review: "View details",
    title: "Price details",
    activate: "Activate for free",
    month: "Review monthly plan",
    year: "Review annual plan",
  },
};

export function purchasePauseCopy(locale: SupportedLocale) {
  return copy[locale];
}
