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
      urlLocale: includeUrl
        ? readInput(() => new URL(request.url).searchParams.get("locale"))
        : undefined,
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
  const keepDefault =
    locale === DEFAULT_LOCALE && resolveRequestLocale(request, false) !== DEFAULT_LOCALE;
  return new Response(renderErrorPage(locale, keepDefault, request.method === "GET"), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store" },
  });
}

export function renderErrorPage(
  locale: SupportedLocale,
  keepDefault = false,
  canRetry = false,
): string {
  const { lang, dir } = LOCALE_META[locale];
  const copy = BOUNDARY_COPY[locale];
  const home = locale === DEFAULT_LOCALE && !keepDefault ? "/" : `/?locale=${locale}`;
  // Keep the fallback usable without the application bundle, stylesheet or fonts.
  return `<!doctype html>
<html lang="${lang}" dir="${dir}">
  <head>
    <meta charset="utf-8" />
    <title>${copy.errorTitle}</title>
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <style>
      * { box-sizing: border-box; }
      body {
        margin: 0;
        min-height: 100vh;
        min-height: 100dvh;
        padding: clamp(1rem, 4vw, 2rem);
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        place-items: center;
        font: 1rem/1.65 Tajawal, Cairo, system-ui, sans-serif;
        color: #02425c;
        background: #f6fafc;
        background:
          radial-gradient(ellipse 60% 50% at 15% 10%, oklch(0.91 0.05 165 / 0.55), transparent 60%),
          radial-gradient(ellipse 60% 50% at 85% 5%, oklch(0.90 0.045 20 / 0.45), transparent 60%),
          radial-gradient(ellipse 70% 50% at 50% 100%, oklch(0.97 0.07 100 / 0.55), transparent 60%),
          linear-gradient(180deg, oklch(1 0 0), oklch(0.99 0.005 230));
      }
      .card {
        width: 100%;
        max-width: 30rem;
        padding: clamp(1.25rem, 5vw, 2.5rem);
        text-align: center;
        overflow-wrap: anywhere;
        background: white;
        background: linear-gradient(160deg, white, oklch(0.98 0.01 230));
        border: 1px solid #e2ebef;
        border-radius: 1.5rem;
        box-shadow: 0 12px 40px -20px rgb(35 48 68 / 12%);
      }
      .brand {
        display: block;
        width: 8.75em;
        overflow-wrap: normal;
        max-width: 100%;
        height: auto;
        margin: 0 auto 1.5rem;
        font-weight: 700;
        color: inherit;
      }
      h1 { margin: 0; font-size: 1.6rem; line-height: 1.45; text-wrap: balance; }
      p {
        margin: 0.6rem auto 1.6rem;
        color: #536478;
        color: oklch(0.50 0.03 250);
        max-width: 36ch;
        text-wrap: balance;
      }
      .actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 0.75rem; }
      a {
        flex: 1 1 7em;
        min-width: 0;
        min-height: 3.25rem;
        padding: 0.65rem 0.875rem;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        border: 1.5px solid transparent;
        border-radius: 1rem;
        font: inherit;
        font-size: 1.125rem;
        line-height: 1.35;
        font-weight: 700;
        color: inherit;
        text-decoration: none;
        cursor: pointer;
        scroll-margin-block: 0.5rem;
        box-shadow: 0 1px 3px rgb(35 48 68 / 8%);
      }
      .primary { background: #c3ecd9; }
      .secondary { background: white; border-color: #678e9d; border-color: #02425c99; }
      @media (hover: hover) {
        .primary:hover { background: #afe6ce; }
        .secondary:hover { background: #e5f7ef; }
      }
      .primary:active, .secondary:active { background: #a2dfc4; }
      a:focus { outline: 3px solid #02425c; outline-offset: 2px; }
      @media (max-width: 22rem) { .actions { flex-direction: column; } a { flex: auto; } }
      @media (max-height: 36rem) {
        .card { padding-block: 1rem; }
        .brand, p { margin-bottom: 0.875rem; }
      }
    </style>
  </head>
  <body>
    <div class="card">
      <img class="brand" src="/brand/masaarat-logo-lockup.png" width="574" height="172" alt="${lang === "en" ? "Masaarat" : "مسارات"}" />
      <h1>${copy.errorTitle}</h1>
      <p>${canRetry ? copy.errorBody : copy.unconfirmedBody}</p>
      <div class="actions">
        ${canRetry ? `<a class="primary" href="">${copy.retry}</a>` : ""}
        <a class="secondary" href="${home}">${copy.home}</a>
      </div>
    </div>
  </body>
</html>`;
}
