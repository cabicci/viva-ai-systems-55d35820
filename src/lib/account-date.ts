import type { SupportedLocale } from "@/lib/locale/types";

const DATE_LOCALE: Record<SupportedLocale, string> = {
  "ar-EG": "ar-EG",
  "ar-MSA": "ar",
  "ar-Gulf": "ar-AE",
  en: "en",
};

export function formatAccountDate(iso: string | null | undefined, locale: SupportedLocale) {
  if (!iso) return "—";
  try {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "—";
    return date.toLocaleDateString(DATE_LOCALE[locale], {
      year: "numeric",
      month: "long",
      day: "numeric",
    });
  } catch {
    return "—";
  }
}
