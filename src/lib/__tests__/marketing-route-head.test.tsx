import { languageLinks, localizedUrl } from "@/lib/seo/language-urls";
import { readFileSync } from "node:fs";
import { useState } from "react";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  HeadContent,
  notFound,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AnalyticsConsentGate } from "@/components/site/AnalyticsConsent";
import { RouteError, RouteNotFound } from "@/components/site/route-boundaries";
import { BOUNDARY_COPY } from "@/lib/boundary-copy";
import { ANALYTICS_CONSENT_STORAGE_KEY, resetAnalyticsRuntimeForTests } from "@/lib/analytics";
import { ANALYTICS_CONSENT_COPY } from "@/lib/analytics-consent-copy";
import { buildLocalizedPublicMeta } from "@/lib/locale/build-localized-public-meta";
import { buildLocalizedLearnerMeta } from "@/lib/locale/build-learner-route-meta";
import { SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import { PUBLIC_ROUTE_PATHS } from "@/lib/seo/public-route-identity";
import { PUBLIC_SITEMAP_PATHS } from "@/lib/seo/route-catalog";
import { SITE_STRUCTURED_DATA } from "@/lib/seo/site-structured-data";

vi.mock("@/lib/locale/locale-context", () => ({
  useLocale: () => ({ locale: "en", dir: "ltr", lang: "en" }),
  useBoundaryLocale: () => "en",
  useBoundaryHomeSearch: () => ({ locale: "en" }),
}));
vi.mock("@/lib/error-capture", () => ({ captureError: vi.fn() }));
vi.mock("@/lib/trustedsite", () => ({ applyTrustedSiteConsent: vi.fn() }));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ user: null, loading: false }) }));

type PublicKind = keyof typeof PUBLIC_ROUTE_PATHS;
const publicHead = (locale: SupportedLocale, kind: PublicKind) =>
  kind === "curriculum"
    ? buildLocalizedLearnerMeta(locale, kind)
    : buildLocalizedPublicMeta(locale, kind);

beforeEach(() => vi.spyOn(window, "scrollTo").mockImplementation(() => {}));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("settled localized page-view metadata", () => {
  it("keeps signup metadata in the requested language without publishing a signup sitemap identity", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const head = buildLocalizedPublicMeta(locale, "signup");
      expect(head.links).toBeUndefined();
      if (locale === "en") expect(JSON.stringify(head.meta)).not.toMatch(/[\u0600-\u06FF]/);
      else expect(JSON.stringify(head.meta)).toMatch(/[\u0600-\u06FF]/);
    }
  });
  beforeEach(() => {
    localStorage.clear();
    resetAnalyticsRuntimeForTests();
    localStorage.setItem(ANALYTICS_CONSENT_STORAGE_KEY, "granted");
  });
  afterEach(() => resetAnalyticsRuntimeForTests());

  function pageViews() {
    const dataLayer = (window as unknown as { dataLayer?: Record<string, unknown>[] }).dataLayer;
    return (dataLayer ?? []).filter((entry) => entry.event === "masaarat_page_view");
  }

  it.each([
    "/kids",
    "/courses/kids/reviewed-course",
    "/lessons/levels/level-1/1",
    "/outlines/kids/KAI-01",
    "/directory/kids",
    "/courses/technical/reviewed-course",
    "/admin/curricula",
  ])(
    "suppresses analytics and advertising on protected curriculum route %s despite an earlier adult grant",
    async (path) => {
      const root = createRootRoute({
        component: () => (
          <>
            <Outlet />
            <AnalyticsConsentGate />
          </>
        ),
      });
      const kids = createRoute({
        getParentRoute: () => root,
        path,
        component: () => <main>Kids</main>,
      });
      const adult = createRoute({
        getParentRoute: () => root,
        path: "/pricing",
        component: () => <main>Pricing</main>,
      });
      const router = createRouter({
        routeTree: root.addChildren([kids, adult]),
        history: createMemoryHistory({ initialEntries: [path] }),
      });
      await router.load();
      render(<RouterProvider router={router} />);
      await waitFor(() => expect(screen.getByRole("main")).toHaveTextContent("Kids"));
      expect(pageViews()).toHaveLength(0);
      expect(document.getElementById("masaarat-meta-pixel-script")).toBeNull();
      await act(() => router.navigate({ to: "/pricing" }));
      await waitFor(() => expect(pageViews()).toHaveLength(1));
      await act(() => router.navigate({ to: path }));
      expect(pageViews()).toHaveLength(1);
      expect(document.getElementById("masaarat-meta-pixel-script")).toBeNull();
    },
  );

  describe("guest notice on shared route boundaries", () => {
    const copy = ANALYTICS_CONSENT_COPY.en;
    const recovery = BOUNDARY_COPY.en;

    function RetryPage() {
      const [failed, setFailed] = useState(true);
      return failed ? (
        <RouteError error={new Error("fixture")} reset={() => setFailed(false)} />
      ) : (
        <main>Recovered</main>
      );
    }

    async function mountGuest(
      path: string,
      retryComponent = RetryPage,
      retryLoader?: () => Promise<never>,
    ) {
      localStorage.removeItem(ANALYTICS_CONSENT_STORAGE_KEY);
      const root = createRootRoute({
        notFoundComponent: RouteNotFound,
        component: () => (
          <>
            <AnalyticsConsentGate />
            <Outlet />
            <div id="privacy-settings-controls" />
          </>
        ),
      });
      const home = createRoute({
        getParentRoute: () => root,
        path: "/",
        component: () => <main>Home page</main>,
      });
      const missing = createRoute({
        getParentRoute: () => root,
        path: "/about",
        loader: () => {
          throw notFound();
        },
      });
      const retry = createRoute({
        getParentRoute: () => root,
        path: "/pricing",
        component: retryComponent,
        loader: retryLoader,
        errorComponent: RouteError,
      });
      const router = createRouter({
        routeTree: root.addChildren([home, missing, retry]),
        history: createMemoryHistory({ initialEntries: [path] }),
      });
      await router.load();
      render(<RouterProvider router={router} />);
      await screen.findByRole("complementary", { name: copy.ariaLabel });
      return router;
    }

    function checkNotice(inline: boolean) {
      const notice = screen.getByRole("complementary", { name: copy.ariaLabel });
      const host = document.getElementById("privacy-settings-controls")!;
      expect(host.contains(notice)).toBe(inline);
      expect(notice.classList.contains("fixed")).toBe(!inline);
      expect(screen.getByRole("button", { name: copy.deny })).toBeEnabled();
      expect(screen.getByRole("button", { name: copy.accept })).toBeEnabled();
      expect(localStorage.getItem(ANALYTICS_CONSENT_STORAGE_KEY)).toBeNull();
      expect(pageViews()).toHaveLength(0);
    }

    it.each(["/unknown-page", "/about"])("places the notice below the 404 on %s", async (path) => {
      await mountGuest(path);
      const home = screen.getByRole("link", { name: recovery.notFoundHome });
      expect(home).toHaveAttribute("href", "/?locale=en");
      checkNotice(true);
    });

    it("lets a guest go home without choosing and restores the floating notice", async () => {
      await mountGuest("/unknown-page");
      fireEvent.click(screen.getByRole("link", { name: recovery.notFoundHome }));
      await screen.findByText("Home page");
      checkNotice(false);
    });

    it("moves an existing notice when a child route reports not found", async () => {
      const router = await mountGuest("/");
      checkNotice(false);
      await act(() => router.navigate({ to: "/about" }));
      await screen.findByRole("link", { name: recovery.notFoundHome });
      checkNotice(true);
    });

    it("keeps the home link after declining on a missing page", async () => {
      await mountGuest("/unknown-page");
      fireEvent.click(screen.getByRole("button", { name: copy.deny }));
      expect(screen.queryByRole("complementary", { name: copy.ariaLabel })).toBeNull();
      expect(localStorage.getItem(ANALYTICS_CONSENT_STORAGE_KEY)).toBe("denied");
      expect(screen.getByRole("link", { name: recovery.notFoundHome })).toBeInTheDocument();
      expect(pageViews()).toHaveLength(0);
    });

    it("returns the notice below a repeated error without recording a choice while loading", async () => {
      let finish!: () => void;
      const pending = new Promise<void>((resolve) => {
        finish = resolve;
      });
      function DelayedRetry() {
        const [loading, setLoading] = useState(false);
        if (loading) return <main>Retry in progress</main>;
        return (
          <RouteError
            error={new Error("fixture")}
            reset={() => {
              setLoading(true);
              void pending.then(() => setLoading(false));
            }}
          />
        );
      }
      await mountGuest("/pricing", DelayedRetry);
      checkNotice(true);
      fireEvent.click(screen.getByRole("button", { name: recovery.retry }));
      await screen.findByText("Retry in progress");
      expect(localStorage.getItem(ANALYTICS_CONSENT_STORAGE_KEY)).toBeNull();
      expect(pageViews()).toHaveLength(0);
      await act(async () => {
        finish();
        await pending;
      });
      await screen.findByRole("button", { name: recovery.retry });
      checkNotice(true);
    });

    it("restores the guest notice when the route loader fails again after a delay", async () => {
      let finish!: () => void;
      const pending = new Promise<void>((resolve) => {
        finish = resolve;
      });
      const secondError = new Error("second load failed");
      const loader = vi.fn(async () => {
        await pending;
        throw secondError;
      });
      loader.mockRejectedValueOnce(new Error("first load failed"));
      const router = await mountGuest("/pricing", () => <main>Pricing</main>, loader);
      await screen.findByRole("button", { name: recovery.retry });
      checkNotice(true);

      fireEvent.click(screen.getByRole("button", { name: recovery.retry }));
      await waitFor(() => expect(loader).toHaveBeenCalledTimes(2));
      expect(router.state.isLoading).toBe(true);
      expect(localStorage.getItem(ANALYTICS_CONSENT_STORAGE_KEY)).toBeNull();
      expect(pageViews()).toHaveLength(0);

      await act(async () => {
        finish();
        await pending;
      });
      await waitFor(() => expect(router.state.matches.at(-1)?.error).toBe(secondError));
      await screen.findByRole("button", { name: recovery.retry });
      expect(loader).toHaveBeenCalledTimes(2);
      expect(router.state.location.pathname).toBe("/pricing");
      checkNotice(true);

      await act(() => router.navigate({ to: "/" }));
      await screen.findByText("Home page");
      checkNotice(false);
    });

    it("floats the notice again after a retry at the same URL", async () => {
      const router = await mountGuest("/pricing");
      checkNotice(true);
      expect(screen.getByRole("link", { name: recovery.home })).toHaveAttribute(
        "href",
        "/?locale=en",
      );
      fireEvent.click(screen.getByRole("button", { name: recovery.retry }));
      await screen.findByText("Recovered");
      expect(router.state.location.pathname).toBe("/pricing");
      checkNotice(false);
    });
  });

  async function mountRouter() {
    let releaseHead: (() => void) | undefined;
    let pendingHead: Promise<void> | undefined;
    const root = createRootRoute({
      head: () => ({ meta: [{ title: "Root fallback" }] }),
      component: () => (
        <>
          <HeadContent />
          <Outlet />
          <AnalyticsConsentGate />
        </>
      ),
    });
    const curriculum = createRoute({
      getParentRoute: () => root,
      path: "/curriculum",
      validateSearch: (search: Record<string, unknown>) => ({
        locale: search.locale === "en" ? ("en" as const) : ("ar-MSA" as const),
      }),
      head: async ({ match }) => {
        await pendingHead;
        return buildLocalizedLearnerMeta(match.search.locale, "curriculum");
      },
      component: () => <main>Curriculum</main>,
    });
    const router = createRouter({
      routeTree: root.addChildren([curriculum]),
      history: createMemoryHistory({ initialEntries: ["/curriculum?locale=ar-MSA"] }),
    });
    await router.load();
    render(<RouterProvider router={router} />);
    await waitFor(() => expect(pageViews()).toHaveLength(1));
    return {
      router,
      holdHead: () => {
        pendingHead = new Promise<void>((resolve) => {
          releaseHead = resolve;
        });
      },
      releaseHead: () => {
        releaseHead?.();
        pendingHead = undefined;
      },
    };
  }

  it("waits for asynchronous locale heads and emits one matching title per settled URL", async () => {
    const fixture = await mountRouter();
    expect(pageViews()[0].page_title).toBe("خريطة المنهج — مسارات");
    for (const [locale, title] of [
      ["en", "Curriculum map — masaarat"],
      ["ar-MSA", "خريطة المنهج — مسارات"],
    ] as const) {
      const count = pageViews().length;
      fixture.holdHead();
      let navigation!: Promise<void>;
      act(() => {
        navigation = fixture.router.navigate({ to: "/curriculum", search: { locale } });
      });
      await waitFor(() => expect(fixture.router.state.isLoading).toBe(true));
      expect(pageViews()).toHaveLength(count);
      await act(async () => {
        fixture.releaseHead();
        await navigation;
      });
      await waitFor(() => expect(pageViews()).toHaveLength(count + 1));
      expect(pageViews().at(-1)).toMatchObject({
        page_location: `${window.location.origin}/curriculum?locale=${locale}`,
        page_path: `/curriculum?locale=${locale}`,
        page_title: title,
      });
      expect(document.title).toBe(title);
    }
    await act(() => fixture.router.invalidate());
    expect(pageViews()).toHaveLength(3);
  });

  it("places privacy controls at the end of the page and keeps withdrawal available", async () => {
    const host = document.createElement("div");
    host.id = "privacy-settings-controls";
    document.body.append(host);

    try {
      await mountRouter();
      const copy = ANALYTICS_CONSENT_COPY.en;
      const button = await screen.findByRole("button", { name: copy.settingsAria });
      expect(host.contains(button)).toBe(true);
      expect(button.className.split(" ")).not.toContain("fixed");

      fireEvent.click(button);
      expect(button).toHaveAttribute("aria-expanded", "true");
      fireEvent.click(screen.getByRole("button", { name: copy.withdraw }));
      expect(button).toHaveAttribute("aria-expanded", "false");
      expect(localStorage.getItem(ANALYTICS_CONSENT_STORAGE_KEY)).toBe("denied");
    } finally {
      host.remove();
    }
  });

  it("does not emit the destination if consent is withdrawn while its head is pending", async () => {
    const fixture = await mountRouter();
    fixture.holdHead();
    let navigation!: Promise<void>;
    act(() => {
      navigation = fixture.router.navigate({ to: "/curriculum", search: { locale: "en" } });
    });
    await waitFor(() => expect(fixture.router.state.isLoading).toBe(true));
    const copy = ANALYTICS_CONSENT_COPY.en;
    fireEvent.click(screen.getByRole("button", { name: copy.settingsAria }));
    fireEvent.click(screen.getByRole("button", { name: copy.withdraw }));
    await act(async () => {
      fixture.releaseHead();
      await navigation;
    });
    expect(pageViews()).toHaveLength(1);
    expect(localStorage.getItem(ANALYTICS_CONSENT_STORAGE_KEY)).toBe("denied");
  });

  describe("consent notice on the account page", () => {
    const copy = ANALYTICS_CONSENT_COPY.en;
    const savedChoice = () => localStorage.getItem(ANALYTICS_CONSENT_STORAGE_KEY);
    const findNotice = () => screen.queryByRole("complementary", { name: copy.ariaLabel });
    const host = () => document.getElementById("privacy-settings-controls")!;
    beforeEach(() => localStorage.removeItem(ANALYTICS_CONSENT_STORAGE_KEY));

    /** The gate, the page and the host are in the same order as in the app root. */
    async function visit(path: string) {
      const root = createRootRoute({
        component: () => (
          <>
            <AnalyticsConsentGate />
            <Outlet />
            <div id="privacy-settings-controls" />
          </>
        ),
      });
      const pages = ["/pricing", "/account", "/account-x"].map((page) =>
        createRoute({
          getParentRoute: () => root,
          path: page,
          component: () => <main>{page}</main>,
        }),
      );
      const router = createRouter({
        routeTree: root.addChildren(pages),
        history: createMemoryHistory({ initialEntries: [path] }),
      });
      await router.load();
      render(<RouterProvider router={router} />);
      return router;
    }

    async function expectNotice(page: string, place: "after the content" | "fixed") {
      await waitFor(() => {
        const main = screen.getByRole("main");
        expect(main.textContent).toBe(page);
        const notice = findNotice()!;
        expect(notice).not.toBeNull();
        const inline = place === "after the content";
        expect(host().contains(notice)).toBe(inline);
        expect(notice.className.split(" ").includes("relative")).toBe(inline);
        expect(notice.className.split(" ").includes("fixed")).toBe(!inline);
        const followsContent =
          (main.compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
        expect(followsContent).toBe(inline);
      });
    }

    it("has its host right after the page content in both app root layouts", () => {
      const root = readFileSync("src/routes/__root.tsx", "utf8");
      // Both layouts must mount the shared block with the privacy controls after the page.
      expect(root).toMatch(
        /const content = \(\s*<>\s*<AnalyticsConsentGate \/>\s*<Outlet \/>\s*<div id="privacy-settings-controls" \/>/,
      );
      expect(root.match(/<AnalyticsConsentGate \/>/g)).toHaveLength(1);
      expect(root.match(/<div id="privacy-settings-controls" \/>/g)).toHaveLength(1);
      expect(root.match(/\{content\}/g)).toHaveLength(2);
      expect(root).toMatch(/<CloudHydration [^>]+\/>\s*\{content\}\s*<\/>/);
      expect(root).toMatch(
        /<OwnedJourneyReadBoundary [^>]+>\s*\{content\}\s*<\/OwnedJourneyReadBoundary>/,
      );
    });

    it.each(["/account", "/account/", "/account?locale=ar-EG", "/account/?locale=ar-EG"])(
      "follows the content without covering it at %s",
      async (path) => {
        await visit(path);
        await expectNotice("/account", "after the content");
        expect(savedChoice()).toBeNull();
        expect(pageViews()).toHaveLength(0);
      },
    );

    it.each([
      ["/pricing", "/account"],
      ["/account", "/pricing"],
    ])("moves with the page from %s to %s and back before a choice", async (first, second) => {
      const place = (page: string) => (page === "/account" ? "after the content" : "fixed");
      const router = await visit(first);
      await expectNotice(first, place(first));
      for (const page of [second, first]) {
        await act(() => router.navigate({ to: page }));
        await expectNotice(page, place(page));
      }
      expect(savedChoice()).toBeNull();
      expect(pageViews()).toHaveLength(0);
    });

    it("stays fixed on a page whose path only starts like the account page", async () => {
      await visit("/account-x");
      await expectNotice("/account-x", "fixed");
    });

    it("still records one account page view after an earlier grant", async () => {
      localStorage.setItem(ANALYTICS_CONSENT_STORAGE_KEY, "granted");
      const router = await visit("/account");
      await waitFor(() => expect(pageViews()).toHaveLength(1));
      expect(pageViews()[0].page_path).toBe("/account");
      expect(findNotice()).toBeNull();
      await act(() => router.invalidate());
      expect(pageViews()).toHaveLength(1);
    });

    it("saves a refusal on the account page and closes without recording a view", async () => {
      await visit("/account");
      await expectNotice("/account", "after the content");
      fireEvent.click(screen.getByRole("button", { name: copy.deny }));
      expect(savedChoice()).toBe("denied");
      expect(findNotice()).toBeNull();
      const settings = screen.getByRole("button", { name: copy.settingsAria });
      expect(host().contains(settings)).toBe(true);
      expect(pageViews()).toHaveLength(0);
    });
  });
});

describe("public route identity", () => {
  it.each(SUPPORTED_LOCALES)("uses catalogue identities for legacy redirects in %s", (locale) => {
    for (const [kind, path] of [
      ["kidsCurriculum", "/kids"],
      ["technicalCurriculum", "/technical"],
    ] as const) {
      const head = buildLocalizedPublicMeta(locale, kind);
      expect(head.links).toEqual(languageLinks(path, locale));
      expect(head.meta.filter((tag) => "property" in tag && tag.property === "og:url")).toEqual([
        { property: "og:url", content: localizedUrl(path, locale) },
      ]);
    }
    expect(readFileSync("src/routes/ai.paths.applied.tsx", "utf8")).toContain('"aiApplied"');
  });
  it.each(SUPPORTED_LOCALES)(
    "keeps localized metadata and one sitemap-aligned identity for %s",
    (locale) => {
      expect(PUBLIC_SITEMAP_PATHS).toEqual(
        expect.arrayContaining(Object.values(PUBLIC_ROUTE_PATHS)),
      );
      for (const [kind, path] of Object.entries(PUBLIC_ROUTE_PATHS)) {
        const head = publicHead(locale, kind as PublicKind);
        expect(head.links).toEqual(languageLinks(path, locale));
        expect(head.meta.filter((tag) => "property" in tag && tag.property === "og:url")).toEqual([
          { property: "og:url", content: localizedUrl(path, locale) },
        ]);
        expect(head.meta.find((tag) => "title" in tag)).toBeTruthy();
        expect(head.meta.find((tag) => "name" in tag && tag.name === "description")).toBeTruthy();
      }
    },
  );

  it("does not inherit a homepage identity from the root or utility metadata", () => {
    for (const kind of ["root", "login"] as const) {
      const head = buildLocalizedPublicMeta("en", kind);
      expect(head.links).toBeUndefined();
      expect(head.meta.some((tag) => "property" in tag && tag.property === "og:url")).toBe(false);
    }
    const root = readFileSync("src/routes/__root.tsx", "utf8");
    expect(root).not.toMatch(/rel: ["']canonical["']|property: ["']og:url["']/);
  });

  it("replaces canonical and og:url during real router SPA navigation", async () => {
    const root = createRootRoute({
      component: () => (
        <>
          <HeadContent />
          <Outlet />
        </>
      ),
    });
    const routes = Object.entries(PUBLIC_ROUTE_PATHS).map(([kind, path]) =>
      createRoute({
        getParentRoute: () => root,
        path,
        validateSearch: (raw) => ({
          locale: raw.locale === "ar-MSA" ? ("ar-MSA" as const) : ("en" as const),
        }),
        head: ({ match }) => publicHead(match.search.locale, kind as PublicKind),
        component: () => <main>Public route</main>,
      }),
    );
    const router = createRouter({
      routeTree: root.addChildren(routes),
      history: createMemoryHistory({ initialEntries: ["/?locale=en&utm_source=test#start"] }),
    });
    await router.load();
    render(<RouterProvider router={router} />);
    for (const path of ["/", "/contact", "/pricing", "/curriculum", "/privacy", "/terms", "/"]) {
      await act(() => router.navigate({ to: `${path}?locale=ar-MSA&utm_source=test#section` }));
      await waitFor(() => {
        expect(document.querySelectorAll('link[rel="canonical"]')).toHaveLength(1);
        expect(document.querySelector('link[rel="canonical"]')).toHaveAttribute(
          "href",
          localizedUrl(path, "ar-MSA"),
        );
        expect(document.querySelectorAll('meta[property="og:url"]')).toHaveLength(1);
        expect(document.querySelector('meta[property="og:url"]')).toHaveAttribute(
          "content",
          localizedUrl(path, "ar-MSA"),
        );
      });
    }
  });
});

describe("truthful course structured data", () => {
  it("keeps the five paths without advertising retired offers or certificates", () => {
    const graph = JSON.parse(JSON.stringify(SITE_STRUCTURED_DATA))["@graph"] as Array<
      Record<string, unknown>
    >;
    const paths = graph.find((entry) => entry["@type"] === "ItemList")!;
    const courses = paths.itemListElement as Array<{
      position: number;
    }>;
    expect(paths.numberOfItems).toBe(5);
    expect(courses).toHaveLength(5);
    expect(courses.map((entry) => entry.position)).toEqual([1, 2, 3, 4, 5]);
    for (const course of courses) expect(course).not.toHaveProperty("offers");
    expect(JSON.stringify(graph)).not.toContain("https://schema.org/InStock");
    expect(JSON.stringify(graph)).not.toMatch(
      /educationalCredentialAwarded|Certificate of Completion/,
    );
  });
});
