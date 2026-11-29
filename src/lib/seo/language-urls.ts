import { SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";

export const origin = "https://masaarat.ai";
export function localizedUrl(path: string, locale: SupportedLocale) {
  return origin + path + "?locale=" + locale;
}
export const languageRegions: Record<SupportedLocale, readonly string[]> = {
  "ar-EG": ["ar-EG"],
  "ar-MSA": ["ar"],
  "ar-Gulf": ["ar-AE", "ar-BH", "ar-KW", "ar-OM", "ar-QA", "ar-SA"],
  en: ["en"],
};
export function languageLinks(
  path: string,
  locale: SupportedLocale,
  available: readonly SupportedLocale[] = SUPPORTED_LOCALES,
) {
  const links: { rel: string; href: string; hrefLang?: string }[] = [
    { rel: "canonical", href: localizedUrl(path, locale) },
  ];
  for (const variant of available)
    for (const hrefLang of languageRegions[variant])
      links.push({ rel: "alternate", hrefLang, href: localizedUrl(path, variant) });
  if (available.includes("ar-EG"))
    links.push({ rel: "alternate", hrefLang: "x-default", href: origin + path });
  return links;
}
