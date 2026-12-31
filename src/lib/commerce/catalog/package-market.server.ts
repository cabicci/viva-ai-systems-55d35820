import { normalizeCountryCode } from "@/lib/locale/resolve-geo-locale";
import type { DisplayMarket } from "./package-display";

// Only the edge runtime may supply pricing geography. Browser language,
// cookies, generic country headers and forwarded addresses are not evidence.
export function packageMarket(request: Request): DisplayMarket | null {
  const country = (request as Request & { cf?: { country?: unknown } }).cf?.country;
  const code = typeof country === "string" ? normalizeCountryCode(country) : undefined;
  return code ? (code === "EG" ? "EG" : "INTL") : null;
}
