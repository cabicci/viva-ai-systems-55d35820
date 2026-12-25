import { CheckoutPlanSummary } from "@/components/billing/CheckoutPlanSummary";
import { CommercialPurchases } from "@/components/billing/CommercialPurchases";
import { createFileRoute } from "@tanstack/react-router";
import { Navbar } from "@/components/site/Navbar";
import { Footer } from "@/components/site/Footer";
import { LineIntroduction } from "@/components/site/LearningLines";
import { PlanAllowance } from "@/components/billing/PlanAllowance";
import { PlanPrices } from "@/components/site/PlanPrices";
import { getLineCopy, lineMeta } from "@/lib/learning-lines";
import { useLocale } from "@/lib/locale/locale-context";
import { parseLocaleSearchParam } from "@/lib/locale/locale-search";
import { resolveRouteHeadLocale } from "@/lib/locale/resolve-route-head-locale";
import { useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";
import { PaymentMethods } from "@/components/commerce/PaymentMethods";
import { uncertainCardCopy, useCardOutcome } from "@/lib/commerce/card-outcome";
import {
  cardHandoffFailure,
  clearCardFailure,
  type CheckoutFailure,
} from "@/lib/commerce/payment-methods";
import { commerceCopy } from "@/lib/commerce/copy";
import { useTechnicalProgress } from "@/lib/technical-education/client";
import { adminOfferCopy } from "@/lib/commerce/admin-offer-copy";
import { technicalUiCopy } from "@/lib/technical-education/ui-copy";
import { Button } from "@/components/ui/button";
import {
  BillingUnavailableError,
  billingUnavailableMessage,
  resolveCheckoutUrl,
  resolvePortalUrl,
} from "@/lib/billing/checkout-client";
import { toast } from "sonner";
export const Route = createFileRoute("/technical/pricing")({
  validateSearch: parseLocaleSearchParam,
  head: async ({ match }) =>
    lineMeta(
      await resolveRouteHeadLocale({ searchLocale: match.search.locale }),
      "technicalPricing",
    ),
  component: TechnicalPricing,
});
function TechnicalPricing() {
  const { locale } = useLocale();
  const c = getLineCopy(locale);
  const w = commerceCopy(locale),
    text = technicalUiCopy(locale),
    offers = adminOfferCopy(locale);
  const { user } = useAuth();
  const { stripe: hasStripe } = useTechnicalProgress();
  const [paymentBusy, setPaymentBusy] = useState(false);
  const card = useCardOutcome("technical");
  const [checkoutError, setCheckoutError] = useState<CheckoutFailure>();
  const [interval, setInterval] = useState<"month" | "year">("month");
  const [market, setMarket] = useState<"EG" | "INTL">("EG");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(false);
  async function portal() {
    setBusy(true);
    setError(false);
    try {
      const url = await resolvePortalUrl("technical", async () => {
        const { data, error } = await supabase.functions.invoke("billing-stripe-portal", {
          body: { scope: "technical" },
        });
        if (
          error ||
          typeof data?.url !== "string" ||
          new URL(data.url).origin !== "https://billing.stripe.com"
        )
          throw new Error("Unavailable");
        return data.url;
      });
      window.location.assign(url);
    } catch (e) {
      if (e instanceof BillingUnavailableError) toast.error(billingUnavailableMessage(locale));
      setError(true);
      setBusy(false);
    }
  }
  async function checkout() {
    const attempt = card.begin();
    setBusy(true);
    setCheckoutError(undefined);
    try {
      const url = await resolveCheckoutUrl(
        { product: "technical", billingInterval: interval, marketCode: market, locale },
        async (headers) => {
          const { data, error } = await supabase.functions.invoke("technical-stripe-checkout", {
            headers,
            body: { marketCode: market, billingInterval: interval, locale },
          });
          if (error || typeof data?.url !== "string") throw new Error("Unavailable");
          const testUrl = new URL(data.url);
          if (testUrl.origin !== "https://checkout.stripe.com") throw new Error("Invalid checkout");
          return testUrl.href;
        },
        undefined,
        attempt.check,
      );
      if (!attempt.open(url)) setBusy(false);
    } catch (e) {
      if (!attempt.fail(e))
        setCheckoutError(cardHandoffFailure(e, uncertainCardCopy(locale).failed));
      setBusy(false);
    }
  }
  return (
    <div>
      <Navbar />
      <main id="main-content">
        <LineIntroduction line="technical" />
        <section className="container mx-auto max-w-3xl px-4 py-12">
          <article className="rounded-3xl border border-primary/30 bg-card p-7">
            <h2 className="text-2xl font-black">{text.title}</h2>
            <ul className="my-5 list-disc ps-5 leading-relaxed text-muted-foreground">
              <li>{text.details}</li>
            </ul>
            <PlanPrices plan="pro_plus" />
            <PlanAllowance />
            {user ? (
              <div className="space-y-5">
                <label className="block">
                  {w.duration}
                  <select
                    className="mt-2 w-full rounded border bg-background p-3"
                    value={interval}
                    disabled={busy || paymentBusy}
                    onChange={(e) => {
                      setInterval(e.target.value as "month" | "year");
                      setCheckoutError(undefined);
                    }}
                  >
                    <option value="month">{w.month}</option>
                    <option value="year">{w.year}</option>
                  </select>
                </label>
                <label className="block">
                  {w.market}
                  <select
                    className="mt-2 w-full rounded border bg-background p-3"
                    value={market}
                    disabled={busy || paymentBusy}
                    onChange={(e) => {
                      setMarket(e.target.value as "EG" | "INTL");
                      setCheckoutError(undefined);
                    }}
                  >
                    <option value="EG">
                      {offers.egypt}
                      {locale !== "en" && " — EGP"}
                    </option>
                    <option value="INTL">
                      {offers.international}
                      {locale !== "en" && " — USD"}
                    </option>
                  </select>
                </label>
                <PaymentMethods
                  packageKey="technical"
                  interval={interval}
                  market={market}
                  stripe={() => checkout()}
                  disabled={busy}
                  initialMethod="instapay"
                  onBusyChange={setPaymentBusy}
                  cardOutcome={card}
                  onLeaveCard={() => setCheckoutError(clearCardFailure)}
                  onActionStart={() => setCheckoutError(undefined)}
                  checkout={{
                    title: text.title,
                    error: card.showsFailure ? checkoutError?.message : undefined,
                    summary: (
                      <CheckoutPlanSummary
                        product="technical"
                        market={market}
                        interval={interval}
                      />
                    ),
                  }}
                >
                  {w.continue}
                </PaymentMethods>
                {hasStripe && (
                  <Button variant="outline" disabled={busy} onClick={() => void portal()}>
                    {locale === "en"
                      ? "Manage subscription"
                      : locale === "ar-EG"
                        ? "إدارة اشتراكك"
                        : locale === "ar-Gulf"
                          ? "إدارة اشتراكك"
                          : "إدارة الاشتراك"}
                  </Button>
                )}
                {error && <p role="alert">{w.error}</p>}
              </div>
            ) : (
              <a
                className="inline-block rounded bg-primary px-5 py-3 font-bold text-primary-foreground"
                href={`/login?locale=${locale}`}
              >
                {text.login}
              </a>
            )}
            <p className="mt-4 text-sm leading-relaxed text-muted-foreground">{c.separate}</p>
          </article>
          <div className="mt-8">
            <CommercialPurchases area="technical" />
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}
