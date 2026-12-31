import { purchasePolicies } from "@/lib/purchase-policies";
import { useLocaleLinkSearch } from "@/lib/locale/use-locale-link-search";
import { useEffect, useRef } from "react";
import { createFileRoute, Link, redirect, useNavigate } from "@tanstack/react-router";
import { Navbar } from "@/components/site/Navbar";
import { Footer } from "@/components/site/Footer";
import { Button } from "@/components/ui/button";
import { PublicCatalogue } from "@/components/commerce/PackageCatalogue";
import {
  publicPriceCards,
  PUBLIC_PACKAGES_ENABLED,
} from "@/lib/commerce/catalog/package-public-prices";
import { readPublicPrices } from "@/lib/commerce/catalog/package-public-prices.functions";
import { buildLocalizedPublicMeta } from "@/lib/locale/build-localized-public-meta";
import { parseLocaleSearchParam } from "@/lib/locale/locale-search";
import { useLocale } from "@/lib/locale/locale-context";
import { resolveRouteHeadLocale } from "@/lib/locale/resolve-route-head-locale";
import { useUiString } from "@/lib/locale/use-ui-strings";
import type { UiStringKey } from "@/lib/locale/ui-strings";
import { useAuth } from "@/lib/auth-context";

const FAQ_KEYS = [
  { q: "pricing.faq.1.q", a: "pricing.faq.1.a" },
  { q: "pricing.faq.2.q", a: "pricing.faq.2.a" },
  { q: "pricing.faq.3.q", a: "pricing.faq.3.a" },
  { q: "pricing.faq.4.q", a: "pricing.faq.4.a" },
] as const satisfies readonly { q: UiStringKey; a: UiStringKey }[];

export const Route = createFileRoute("/pricing")({
  validateSearch: (raw: Record<string, unknown>) => parseLocaleSearchParam(raw),
  beforeLoad: ({ location, search }) => {
    if (location.hash.replace(/^#/, "") === "kids") {
      throw redirect({ to: "/kids/pricing", search: { locale: search.locale }, replace: true });
    }
  },
  head: async ({ match }) => {
    const locale = await resolveRouteHeadLocale({
      searchLocale: match.search.locale,
    });
    return buildLocalizedPublicMeta(locale, "pricing");
  },
  loader: async () => {
    if (!PUBLIC_PACKAGES_ENABLED) return [];
    try {
      return await readPublicPrices();
    } catch {
      return null;
    }
  },
  component: PricingPage,
});

function PricingPage() {
  const t = useUiString();
  const { dir, locale } = useLocale();
  const localeSearch = useLocaleLinkSearch();
  const { user } = useAuth();

  const offers = Route.useLoaderData();
  const cards = publicPriceCards(offers ?? [], locale);
  const unavailable = offers == null || cards.length !== offers.length;

  // Fragments aren't sent with the initial HTTP request. Check once after
  // hydration for external links, including returns from a canceled checkout.
  const navigate = useNavigate();
  const checkedKidsHash = useRef(false);
  useEffect(() => {
    if (checkedKidsHash.current) return;
    checkedKidsHash.current = true;
    if (window.location.pathname !== "/pricing" || window.location.hash !== "#kids") return;
    void navigate({ to: "/kids/pricing", search: { locale }, replace: true });
  }, [locale, navigate]);

  return (
    <div className="min-h-dvh flex flex-col" dir={dir}>
      <Navbar />
      <main id="main-content" className="flex-1" style={{ background: "var(--gradient-hero)" }}>
        <div className="container mx-auto px-4 py-12 md:py-16 max-w-5xl space-y-14">
          <header className="text-center space-y-4 max-w-2xl mx-auto">
            <p className="text-xs font-mono uppercase tracking-widest text-accent">
              {t("pricing.eyebrow")}
            </p>
            <h1 className="text-3xl md:text-4xl font-black">{t("pricing.hero.title")}</h1>
            <p className="text-muted-foreground leading-relaxed text-sm md:text-base">
              {t("pricing.hero.subtitle")}
            </p>
          </header>

          <section className="glass flex flex-col gap-4 rounded-2xl border border-border/60 p-6 sm:flex-row sm:items-center sm:justify-between md:p-8">
            <div>
              <h2 className="text-xl font-bold">{t("pricing.plan.free.name")}</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {t("pricing.plan.free.subtitle")}
              </p>
            </div>
            <Button asChild variant="hero" size="lg">
              <Link to={user ? "/dashboard" : "/signup"} search={localeSearch()}>
                {t(user ? "cta.myDashboard" : "pricing.cta.startFree")}
              </Link>
            </Button>
          </section>
          {unavailable ? (
            <div role="alert" className="space-y-3 text-center">
              <p>{t("plans.catalogue.failed")}</p>
              <Button asChild variant="outline">
                <Link to="/pricing" search={{ locale }} reloadDocument>
                  {t("plans.catalogue.retry")}
                </Link>
              </Button>
            </div>
          ) : cards.length ? (
            <PublicCatalogue cards={cards} />
          ) : (
            <p role="status" className="text-center text-muted-foreground">
              {t("plans.catalogue.empty")}
            </p>
          )}
          <div className="text-center">
            <Button
              asChild
              variant="outline"
              className="h-auto min-h-11 max-w-full whitespace-normal"
            >
              {user ? (
                <Link to="/payments" search={{ locale }}>
                  {t("pricing.cta.redeem")}
                </Link>
              ) : (
                <Link to="/login" search={{ locale, returnTo: "/pricing" }}>
                  {t("pricing.cta.signInForCode")}
                </Link>
              )}
            </Button>
          </div>
          <section className="space-y-4">
            <h2 className="text-lg font-bold">{t("pricing.faq.title")}</h2>
            <div className="grid gap-3">
              {FAQ_KEYS.map((item) => (
                <details
                  key={item.q}
                  className="glass rounded-xl border border-border/50 p-4 group"
                >
                  <summary className="cursor-pointer list-none font-semibold text-sm flex items-center justify-between gap-3">
                    {t(item.q)}
                    <span className="text-muted-foreground text-xs group-open:rotate-180 transition-transform">
                      ▾
                    </span>
                  </summary>
                  <p className="text-sm text-muted-foreground leading-relaxed mt-3">{t(item.a)}</p>
                </details>
              ))}
            </div>
          </section>

          <section className="text-center text-xs text-muted-foreground leading-relaxed border-t border-border/40 pt-8">
            <p>
              {t("pricing.legal.note")}{" "}
              <Link
                to="/privacy"
                search={localeSearch()}
                className="text-primary underline underline-offset-2 hover:text-foreground transition"
              >
                {t("pricing.legal.privacy")}
              </Link>{" "}
              {t("pricing.legal.and")}{" "}
              <Link
                to="/terms"
                search={localeSearch()}
                className="text-primary underline underline-offset-2 hover:text-foreground transition"
              >
                {t("pricing.legal.terms")}
              </Link>
              .
            </p>
            <div className="mt-2 flex justify-center gap-4 text-primary underline">
              <Link to="/exchange-policy" search={localeSearch()}>
                {purchasePolicies(locale).exchange.title}
              </Link>
              <Link to="/refund-policy" search={localeSearch()}>
                {purchasePolicies(locale).refund.title}
              </Link>
            </div>
          </section>
        </div>
      </main>
      <Footer />
    </div>
  );
}
