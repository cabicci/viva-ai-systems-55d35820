import { purchasePolicies } from "@/lib/purchase-policies";
import { useLocaleLinkSearch } from "@/lib/locale/use-locale-link-search";
import { useEffect, useRef, useState } from "react";
import { AddedCurricula } from "@/components/course-intake/AddedCurricula";
import { CommercialPurchases } from "@/components/billing/CommercialPurchases";
import { createFileRoute, Link, redirect, useNavigate } from "@tanstack/react-router";
import { Check } from "lucide-react";
import { Navbar } from "@/components/site/Navbar";
import { Footer } from "@/components/site/Footer";
import { Button } from "@/components/ui/button";
import { StripeCheckoutButtons } from "@/components/billing/StripeCheckoutButtons";
import { RenewalNotice } from "@/components/billing/PlanAllowance";
import { packageBenefits } from "@/lib/billing/package-benefits";
import { PublicCatalogue } from "@/components/commerce/PackageCatalogue";
import {
  publicPriceCards,
  PUBLIC_PACKAGES_ENABLED,
} from "@/lib/commerce/catalog/package-public-prices";
import { readPublicPrices } from "@/lib/commerce/catalog/package-public-prices.functions";
import { PlanPrices } from "@/components/site/PlanPrices";
import { buildLocalizedPublicMeta } from "@/lib/locale/build-localized-public-meta";
import { parseLocaleSearchParam } from "@/lib/locale/locale-search";
import { useLocale } from "@/lib/locale/locale-context";
import { resolveRouteHeadLocale } from "@/lib/locale/resolve-route-head-locale";
import { useUiString } from "@/lib/locale/use-ui-strings";
import type { UiStringKey } from "@/lib/locale/ui-strings";
import { useAuth } from "@/lib/auth-context";

const FREE_FEATURE_KEYS = [
  "pricing.free.feature.1",
  "pricing.free.feature.2",
  "pricing.free.feature.3",
  "pricing.free.feature.4",
  "pricing.free.feature.5",
] as const satisfies readonly UiStringKey[];

const PRO_FEATURE_KEYS = [
  "pricing.pro.feature.1",
  "pricing.pro.feature.2",
  "pricing.pro.feature.3",
  "pricing.pro.feature.4",
] as const satisfies readonly UiStringKey[];

const PRO_PLUS_FEATURE_KEYS = [
  "pricing.proPlus.feature.1",
  "pricing.proPlus.feature.2",
  "pricing.proPlus.feature.3",
  "pricing.proPlus.feature.4",
] as const satisfies readonly UiStringKey[];

const COMPARISON_ROWS = [
  {
    labelKey: "pricing.compare.row.lessonCount.label",
    freeKey: "pricing.compare.row.lessonCount.free",
    proKey: "pricing.compare.row.lessonCount.pro",
    proPlusKey: "pricing.compare.row.lessonCount.proPlus",
  },
  {
    labelKey: "pricing.compare.row.builder.label",
    free: false,
    pro: false,
    proPlus: true,
  },
  {
    labelKey: "pricing.compare.row.video.label",
    free: false,
    pro: true,
    proPlus: true,
  },
  {
    labelKey: "pricing.compare.row.rag.label",
    free: true,
    pro: true,
    proPlus: true,
  },
  {
    labelKey: "pricing.compare.row.assistant.label",
    freeKey: "pricing.compare.row.assistant.free",
    proKey: "pricing.compare.row.assistant.pro",
    proPlusKey: "pricing.compare.row.assistant.proPlus",
  },
  {
    labelKey: "pricing.compare.row.aiEval.label",
    free: false,
    pro: true,
    proPlus: true,
  },
] as const;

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
      return [];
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
  const cards = PUBLIC_PACKAGES_ENABLED ? publicPriceCards(offers, locale) : [];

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
          {cards.length ? (
            <PublicCatalogue cards={cards} />
          ) : (
            <>
              <header className="text-center space-y-4 max-w-2xl mx-auto">
                <p className="text-xs font-mono uppercase tracking-widest text-accent">
                  {t("pricing.eyebrow")}
                </p>
                <h1 className="text-3xl md:text-4xl font-black">{t("pricing.hero.title")}</h1>
                <p className="text-muted-foreground leading-relaxed text-sm md:text-base">
                  {t("pricing.hero.subtitle")}
                </p>
              </header>

              <section className="grid min-w-0 lg:grid-cols-3 gap-5 items-stretch">
                <article className="glass rounded-2xl border border-border/60 p-6 md:p-8 flex flex-col">
                  <div className="mb-6">
                    <h2 className="text-2xl font-black">{t("pricing.plan.free.name")}</h2>
                    <p className="text-sm text-muted-foreground mt-1">
                      {t("pricing.plan.free.subtitle")}
                    </p>
                  </div>
                  <ul className="space-y-3 text-sm flex-1 mb-8">
                    {FREE_FEATURE_KEYS.map((key) => (
                      <li key={key} className="flex items-start gap-2.5">
                        <Check className="h-4 w-4 text-primary shrink-0 mt-0.5" />
                        <span>{t(key)}</span>
                      </li>
                    ))}
                    <li className="flex items-start gap-2.5">
                      <Check className="h-4 w-4 text-primary shrink-0 mt-0.5" />
                      <span>{packageBenefits(locale).freeRenewal}</span>
                    </li>
                  </ul>
                  <p className="mb-5 text-3xl font-black">{t("pricing.price.free")}</p>
                  <Button asChild variant="hero" size="lg" className="w-full">
                    <Link to={user ? "/dashboard" : "/signup"} search={localeSearch()}>
                      {t("pricing.cta.startFree")}
                    </Link>
                  </Button>
                </article>

                <article className="glass min-w-0 rounded-2xl border border-primary/30 bg-primary/[0.03] p-6 md:p-8 flex flex-col relative overflow-hidden">
                  <div className="mb-6">
                    <h2 className="text-2xl font-black">{t("pricing.plan.pro.name")}</h2>
                    <p className="text-sm text-muted-foreground mt-1">
                      {t("pricing.plan.pro.subtitle")}
                    </p>
                  </div>
                  <ul className="space-y-3 text-sm flex-1 mb-8">
                    {PRO_FEATURE_KEYS.map((key) => (
                      <li key={key} className="flex items-start gap-2.5">
                        <Check className="h-4 w-4 text-primary shrink-0 mt-0.5" />
                        <span>{t(key)}</span>
                      </li>
                    ))}
                    {packageBenefits(locale).paid.map((line) => (
                      <li key={line} className="flex items-start gap-2.5">
                        <Check className="h-4 w-4 text-primary shrink-0 mt-0.5" />
                        <span>{line}</span>
                      </li>
                    ))}
                  </ul>
                  <IncludedAiCurricula />
                  <PlanPrices plan="pro" />
                  <StripeCheckoutButtons plan="pro" variant="violet" />
                </article>

                <article className="glass min-w-0 rounded-2xl border border-accent/40 bg-accent/[0.04] p-6 md:p-8 flex flex-col relative overflow-hidden">
                  <div className="mb-6">
                    <h2 className="text-2xl font-black">{t("pricing.plan.proPlus.name")}</h2>
                    <p className="text-sm text-muted-foreground mt-1">
                      {t("pricing.plan.proPlus.subtitle")}
                    </p>
                  </div>
                  <ul className="space-y-3 text-sm flex-1 mb-8">
                    {PRO_PLUS_FEATURE_KEYS.map((key) => (
                      <li key={key} className="flex items-start gap-2.5">
                        <Check className="h-4 w-4 text-accent shrink-0 mt-0.5" />
                        <span>{t(key)}</span>
                      </li>
                    ))}
                    {packageBenefits(locale).paid.map((line) => (
                      <li key={line} className="flex items-start gap-2.5">
                        <Check className="h-4 w-4 text-accent shrink-0 mt-0.5" />
                        <span>{line}</span>
                      </li>
                    ))}
                  </ul>
                  <IncludedAiCurricula />
                  <PlanPrices plan="pro_plus" />
                  <StripeCheckoutButtons plan="pro_plus" variant="outline" />
                </article>
              </section>
            </>
          )}
          <RenewalNotice />
          <CommercialPurchases area="ai" />

          {!cards.length && (
            <>
              <section className="glass rounded-2xl border border-border/60 p-6 md:p-8">
                <h2 className="text-lg font-bold mb-5">{t("pricing.compare.title")}</h2>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm min-w-[320px]">
                    <thead>
                      <tr className="border-b border-border/50 text-muted-foreground">
                        <th className="text-start py-2 font-medium">
                          {t("pricing.compare.colFeature")}
                        </th>
                        <th className="text-center py-2 font-medium w-24">
                          {t("pricing.compare.colFree")}
                        </th>
                        <th className="text-center py-2 font-medium w-24">
                          {t("pricing.compare.colPro")}
                        </th>
                        <th className="text-center py-2 font-medium w-28">
                          {t("pricing.compare.colProPlus")}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {COMPARISON_ROWS.map((row) => (
                        <tr key={row.labelKey} className="border-b border-border/30 last:border-0">
                          <td className="py-3 text-foreground/90">{t(row.labelKey)}</td>
                          <td className="py-3 text-center">
                            <ComparisonCell
                              value={
                                "freeKey" in row ? t(row.freeKey) : "free" in row ? row.free : false
                              }
                              availableLabel={t("pricing.compare.availableAria")}
                            />
                          </td>
                          <td className="py-3 text-center">
                            <ComparisonCell
                              value={
                                "proKey" in row ? t(row.proKey) : "pro" in row ? row.pro : true
                              }
                              availableLabel={t("pricing.compare.availableAria")}
                            />
                          </td>
                          <td className="py-3 text-center">
                            <ComparisonCell
                              value={
                                "proPlusKey" in row
                                  ? t(row.proPlusKey)
                                  : "proPlus" in row
                                    ? row.proPlus
                                    : true
                              }
                              availableLabel={t("pricing.compare.availableAria")}
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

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
                      <p className="text-sm text-muted-foreground leading-relaxed mt-3">
                        {t(item.a)}
                      </p>
                    </details>
                  ))}
                </div>
              </section>
            </>
          )}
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

function ComparisonCell({
  value,
  availableLabel,
}: {
  value: boolean | string;
  availableLabel: string;
}) {
  if (value === true) {
    return <Check className="h-4 w-4 text-primary inline-block" aria-label={availableLabel} />;
  }
  if (value === false) {
    return <span className="text-muted-foreground/50">—</span>;
  }
  return <span className="text-xs text-muted-foreground">{value}</span>;
}

function IncludedAiCurricula() {
  const { locale } = useLocale();
  const [open, setOpen] = useState(false);
  return (
    <details className="mb-5" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer font-semibold text-primary underline underline-offset-4">
        {locale === "en" ? "View included AI curricula" : "شوف مناهج الذكاء الاصطناعي المشمولة"}
      </summary>
      {open && (
        <div className="mt-3 grid gap-2">
          <AddedCurricula area="ai" />
        </div>
      )}
    </details>
  );
}
