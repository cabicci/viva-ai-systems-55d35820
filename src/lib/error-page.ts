import { BOUNDARY_COPY } from "./boundary-copy";
import { parseLocaleCookieHeader } from "./locale/locale-cookie";
import { readCountryCodeFromHeaders } from "./locale/read-request-country";
import { resolvePublicLocale } from "./locale/resolve-public-locale";
import { DEFAULT_LOCALE, LOCALE_META, type SupportedLocale } from "./locale/types";

// An unavailable input must not discard a valid language from a different source.
function readInput(read: () => string | null | undefined): string | undefined {
  try {
    return read() ?? undefined;
  } catch {
    return undefined;
  }
}

// This also runs when the application failed to load. Avoid the router and request context.
function resolveRequestLocale(request: Request, includeUrl: boolean): SupportedLocale | undefined {
  try {
    return resolvePublicLocale({
      urlLocale: includeUrl ? readInput(() => new URL(request.url).searchParams.get("locale")) : undefined,
      cookieLocale: readInput(() => parseLocaleCookieHeader(request.headers.get("cookie"))),
      countryCode: readInput(() => readCountryCodeFromHeaders(request.headers)),
    }).locale;
  } catch {
    return undefined;
  }
}

export function readErrorPageLocale(request: Request): SupportedLocale {
  return resolveRequestLocale(request, true) ?? DEFAULT_LOCALE;
}

export function brandedErrorResponse(request: Request): Response {
  const locale = readErrorPageLocale(request);
  // The standalone page cannot persist a URL selection before the user follows Home.
  const keepDefault = locale === DEFAULT_LOCALE && resolveRequestLocale(request, false) !== DEFAULT_LOCALE;
  return new Response(renderErrorPage(locale, keepDefault), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store" },
  });
}

export function renderErrorPage(locale: SupportedLocale, keepDefault = false): string {
  const { lang, dir } = LOCALE_META[locale];
  const copy = BOUNDARY_COPY[locale];
  const home = locale === DEFAULT_LOCALE && !keepDefault ? "/" : `/?locale=${locale}`;
  return `<!doctype html>
<html lang="${lang}" dir="${dir}">
  <head>
    <meta charset="utf-8" />
    <title>${copy.errorTitle}</title>
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <style>
      body { font: 15px/1.5 system-ui, -apple-system, sans-serif; background: #fafafa; color: #111; display: grid; grid-template-columns: minmax(0, 1fr); place-items: center; box-sizing: border-box; min-height: 100vh; min-height: 100dvh; margin: 0; padding: 1.5rem; }
      .card { max-width: 28rem; width: 100%; text-align: center; padding: 2rem 0; overflow-wrap: anywhere; }
      h1 { font-size: 1.25rem; margin: 0 0 0.5rem; }
      p { color: #4b5563; margin: 0 0 1.5rem; }
      .actions { display: flex; gap: 0.5rem; justify-content: center; flex-wrap: wrap; }
      a, button { padding: 0.5rem 1rem; border-radius: 0.375rem; font: inherit; cursor: pointer; text-decoration: none; border: 1px solid transparent; }
      .primary { background: #111; color: #fff; }
      .secondary { background: #fff; color: #111; border-color: #d1d5db; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>${copy.errorTitle}</h1>
      <p>${copy.errorBody}</p>
      <div class="actions">
        <button class="primary" onclick="location.reload()">${copy.retry}</button>
        <a class="secondary" href="${home}">${copy.home}</a>
      </div>
    </div>
  </body>
</html>`;
}
