// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { Route } from "@/routes/__root";
import { RouteError, RouteNotFound } from "@/components/site/route-boundaries";
import { LocaleProvider } from "@/lib/locale/locale-context";
import { parseLocaleSearchParam } from "@/lib/locale/locale-search";

const read = vi.hoisted(() => vi.fn());
vi.mock("@/lib/locale/read-locale-runtime-inputs", () => ({ readLocaleRuntimeInputs: read }));
vi.mock("@/lib/locale/feature-flags", async (original) => ({
  ...(await original<typeof import("@/lib/locale/feature-flags")>()),
  geoLocaleEnabled: true,
}));
vi.mock("@/lib/error-capture", () => ({ captureError: vi.fn() }));
vi.mock("@/lib/auth-context", () => ({ AuthProvider: () => null }));
vi.mock("@/components/ui/sonner", () => ({ Toaster: () => null }));
vi.mock("@/components/site/BackToDashboard", () => ({ BackToDashboard: () => null }));
vi.mock("@/components/site/AnalyticsConsent", () => ({ AnalyticsConsentGate: () => null }));
vi.mock("@/components/site/CloudHydration", () => ({
  CloudHydration: () => null,
  OwnedJourneyReadBoundary: () => null,
}));
vi.mock("@/lib/locale/resolve-route-head-locale", () => ({ resolveRouteHeadLocale: () => null }));

afterEach(() => {
  vi.restoreAllMocks();
  read.mockReset();
});

const cases = [
  ["ar-EG", "en", "EG", "/?locale=ar-EG"],
  ["ar-EG", undefined, "US", "/?locale=ar-EG"],
  ["ar-EG", "ar-EG", "US", "/"],
  [undefined, undefined, "EG", "/"],
  ["en", "ar-EG", "EG", "/?locale=en"],
] as const;

for (const kind of ["404", "error"] as const) {
  for (const [urlLocale, cookieLocale, countryCode, expected] of cases) {
    it(`${kind} home ${urlLocale}/${cookieLocale}/${countryCode}`, async () => {
      read.mockResolvedValueOnce({ urlLocale, cookieLocale, countryCode });
      const loader = Route.options.loader;
      if (typeof loader !== "function") throw new Error("Missing root loader");
      const data = await loader({} as never);
      vi.spyOn(Route, "useLoaderData").mockReturnValue(data);

      if (
        !("shellComponent" in Route.options) ||
        typeof Route.options.shellComponent !== "function"
      ) {
        throw new Error("Missing root shell");
      }
      const Shell = Route.options.shellComponent as React.ComponentType<React.PropsWithChildren>;
      const routeTree = createRootRoute({
        validateSearch: parseLocaleSearchParam,
        component: () => (
          <Shell>
            {kind === "404" ? (
              <LocaleProvider effectiveLocale={data.effectiveLocale}>
                <RouteNotFound />
              </LocaleProvider>
            ) : (
              <RouteError error={new Error("sample")} reset={() => {}} />
            )}
          </Shell>
        ),
      });
      const entry = "/?other=discard" + (urlLocale ? `&locale=${urlLocale}` : "");
      const router = createRouter({
        routeTree,
        history: createMemoryHistory({ initialEntries: [entry] }),
        isServer: true,
      });
      await router.load();
      const html = renderToString(<RouterProvider router={router} />);
      expect(html).toContain("skip-to-content");
      const root = html.match(/<html\b[^>]*>/)?.[0];
      expect(root).toContain(expected.endsWith("=en") ? 'lang="en"' : 'lang="ar"');
      expect(root).toContain(expected.endsWith("=en") ? 'dir="ltr"' : 'dir="rtl"');
      const href = html.match(/<a [^>]*href="(\/[^"]*)"/)?.[1];
      expect(href).toBe(expected);
    });
  }
}
