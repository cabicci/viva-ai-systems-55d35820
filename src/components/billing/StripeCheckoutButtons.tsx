import { PAID_PURCHASES_PAUSED, PRO_MONTH_INSTAPAY_OPEN } from "@/lib/commerce/purchase-policy";
import { purchasePauseCopy } from "@/components/commerce/purchase-pause-copy";
import { CheckoutPlanSummary } from "@/components/billing/CheckoutPlanSummary";
import { useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { useLocale } from "@/lib/locale/locale-context";
import { useUiString } from "@/lib/locale/use-ui-strings";
import { useLocaleLinkSearch } from "@/lib/locale/use-locale-link-search";
import { getKidsCheckoutCopy } from "@/lib/kids/checkout-copy";
import { PaymentMethods } from "@/components/commerce/PaymentMethods";
import { uncertainCardCopy, useCardOutcome } from "@/lib/commerce/card-outcome";
import {
  cardHandoffFailure,
  clearCardFailure,
  type CheckoutFailure,
} from "@/lib/commerce/payment-methods";
import { resolveCheckoutUrl } from "@/lib/billing/checkout-client";

type PaidPlanKey = "pro" | "pro_plus";
type BillingInterval = "month" | "year";

export function StripeCheckoutButtons({
  plan,
  variant,
}: {
  plan: PaidPlanKey;
  variant: "violet" | "outline";
}) {
  const [loading, setLoading] = useState<BillingInterval | null>(null);
  const [pendingInterval, setPendingInterval] = useState<BillingInterval | null>(null);
  const [checkoutError, setCheckoutError] = useState<CheckoutFailure>();
  const card = useCardOutcome("core");
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [paymentBusy, setPaymentBusy] = useState(false);
  const returnFocusRef = useRef<HTMLButtonElement | null>(null);
  const { locale } = useLocale();
  const t = useUiString();
  const kidsCopy = getKidsCheckoutCopy(locale);
  const pause = PAID_PURCHASES_PAUSED ? purchasePauseCopy(locale) : undefined;
  const localeSearch = useLocaleLinkSearch();
  const marketCode = locale === "ar-EG" ? "EG" : "INTL";

  const monthOnly =
    PAID_PURCHASES_PAUSED && PRO_MONTH_INSTAPAY_OPEN && plan === "pro" && marketCode === "EG";

  async function startCheckout(billingInterval: BillingInterval) {
    if (loading) return;
    const attempt = card.begin();
    setLoading(billingInterval);
    setCheckoutError(undefined);
    let handingOff = false;
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      attempt.check(sessionData.session);
      if (!sessionData.session) {
        window.location.assign("/login");
        return;
      }

      handingOff = true;
      const url = await resolveCheckoutUrl(
        { product: "core", planKey: plan, billingInterval, marketCode },
        undefined,
        attempt.check,
      );
      if (!attempt.open(url)) setLoading(null);
    } catch (e) {
      const message = uncertainCardCopy(locale).failed;
      if (!attempt.fail(e))
        setCheckoutError(
          handingOff ? cardHandoffFailure(e, message) : { source: "general", message },
        );
      setLoading(null);
    }
  }

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {(["month", "year"] as const).map((period) => (
          <Button
            key={period}
            type="button"
            variant={variant}
            size="lg"
            className={pause ? "h-auto min-h-11 whitespace-normal px-3 py-2" : undefined}
            disabled={loading !== null || paymentBusy}
            onClick={(event) => {
              returnFocusRef.current = event.currentTarget;
              setPendingInterval(period);
              setCheckoutError(undefined);
              setCheckoutOpen(true);
            }}
          >
            <span className="min-w-0 whitespace-normal text-center leading-tight">
              {pause && !(monthOnly && period === "month")
                ? pause[period]
                : t(period === "month" ? "pricing.cta.payMonthly" : "pricing.cta.payYearly")}
            </span>
          </Button>
        ))}
      </div>
      {pendingInterval && (
        <PaymentMethods
          instaPayOnly={monthOnly && pendingInterval === "month"}
          packageKey={plan}
          interval={pendingInterval}
          market={marketCode}
          disabled={loading !== null}
          onBusyChange={setPaymentBusy}
          cardOutcome={card}
          onLeaveCard={() => setCheckoutError(clearCardFailure)}
          onActionStart={() => setCheckoutError(undefined)}
          stripe={() => startCheckout(pendingInterval)}
          checkout={{
            title: t(plan === "pro" ? "pricing.plan.pro.name" : "pricing.plan.proPlus.name"),
            error: card.showsFailure ? checkoutError?.message : undefined,
            open: checkoutOpen,
            onOpenChange: setCheckoutOpen,
            hideTrigger: true,
            returnFocusRef,
            summary: (
              <div className="space-y-2">
                <CheckoutPlanSummary
                  product={plan}
                  market={marketCode}
                  interval={pendingInterval}
                  allowance={t(
                    plan === "pro" ? "pricing.pro.feature.4" : "pricing.proPlus.feature.4",
                  )}
                />
                <p>{pause?.kids ?? kidsCopy.choice}</p>
                <Link
                  to="/kids/pricing"
                  search={localeSearch()}
                  className="inline-flex min-h-11 items-center font-bold text-primary underline"
                >
                  {kidsCopy.prices}
                </Link>
              </div>
            ),
          }}
        >
          {kidsCopy.adultOnly}
        </PaymentMethods>
      )}
    </div>
  );
}
