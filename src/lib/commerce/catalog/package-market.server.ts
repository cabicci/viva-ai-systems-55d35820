import { AsyncLocalStorage } from "node:async_hooks";
import { normalizeCountryCode } from "@/lib/locale/resolve-geo-locale";
import type { DisplayMarket } from "./package-display";

// Only the edge runtime may supply pricing geography. Browser language,
// cookies, generic country headers and forwarded addresses are not evidence.
function edgeMarket(request: Request): DisplayMarket | null {
  const country = (request as Request & { cf?: { country?: unknown } }).cf?.country;
  const code = typeof country === "string" ? normalizeCountryCode(country) : undefined;
  return code ? (code === "EG" ? "EG" : "INTL") : null;
}

// Preserve the original worker decision across framework request reconstruction.
// A missing country stays unknown even if downstream code creates a new Request.
const originalMarket = new AsyncLocalStorage<DisplayMarket | null>();

export function withPackageMarket<T>(incoming: Request, run: () => T): T {
  return originalMarket.run(edgeMarket(incoming), run);
}

export function packageMarket(request: Request): DisplayMarket | null {
  const market = originalMarket.getStore();
  return market === undefined ? edgeMarket(request) : market;
}
