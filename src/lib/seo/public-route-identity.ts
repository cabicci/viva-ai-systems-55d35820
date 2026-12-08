import { languageLinks, localizedUrl } from "./language-urls";
import type { SupportedLocale } from "@/lib/locale/types";
export const PUBLIC_ROUTE_PATHS = {
  ai: "/ai",
  aiApplied: "/ai/paths/applied",
  home: "/",
  contact: "/contact",
  curriculum: "/curriculum",
  kids: "/kids",
  pricing: "/pricing",
  privacy: "/privacy",
  exchange: "/exchange-policy",
  refund: "/refund-policy",
  terms: "/terms",
  about: "/about",
  kidsPricing: "/kids/pricing",
  technical: "/technical",
  technicalPricing: "/technical/pricing",
} as const;

/** Build identity only from the public path and the resolved edition. */
export function buildPublicRouteIdentity(
  kind: keyof typeof PUBLIC_ROUTE_PATHS,
  locale: SupportedLocale,
) {
  const url = localizedUrl(PUBLIC_ROUTE_PATHS[kind], locale);
  return {
    meta: [{ property: "og:url", content: url }],
    links: languageLinks(PUBLIC_ROUTE_PATHS[kind], locale),
  };
}
