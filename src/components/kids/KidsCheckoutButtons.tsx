import { PAID_PURCHASES_PAUSED } from "@/lib/commerce/purchase-policy";
import { purchasePauseCopy } from "@/components/commerce/purchase-pause-copy";
import { CheckoutPlanSummary } from "@/components/billing/CheckoutPlanSummary";
import { useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useLocale } from "@/lib/locale/locale-context";
import { Button } from "@/components/ui/button";
import { PaymentMethods } from "@/components/commerce/PaymentMethods";
import { uncertainCardCopy, useCardOutcome } from "@/lib/commerce/card-outcome";
import {
  cardHandoffFailure,
  clearCardFailure,
  type CheckoutFailure,
} from "@/lib/commerce/payment-methods";
import { resolveCheckoutUrl } from "@/lib/billing/checkout-client";

const copy = {
  "ar-EG": {
    month: "اشترك شهريًا",
    year: "اشترك سنويًا",
  },
  "ar-MSA": {
    month: "اشترك شهريًا",
    year: "اشترك سنويًا",
  },
  "ar-Gulf": {
    month: "اشترك شهريًا",
    year: "اشترك سنويًا",
  },
  en: {
    month: "Subscribe monthly",
    year: "Subscribe yearly",
  },
};

export function KidsCheckoutButtons({ market }: { market: "EG" | "INTL" }) {
  const { locale } = useLocale();
  const words = copy[locale];
  const [pending, setPending] = useState(false);
  const [selectedInterval, setSelectedInterval] = useState<"month" | "year" | null>(null);

  const [checkoutError, setCheckoutError] = useState<CheckoutFailure>();
  const card = useCardOutcome("kids");
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [paymentBusy, setPaymentBusy] = useState(false);
  const returnFocusRef = useRef<HTMLButtonElement | null>(null);

  async function checkout(billingInterval: "month" | "year") {
    if (pending) return;
    const attempt = card.begin();
    setPending(true);
    setCheckoutError(undefined);
    let handingOff = false;
    try {
      const { data: session } = await supabase.auth.getSession();
      attempt.check(session.session);
      if (!session.session) {
        window.location.assign(`/login?intent=kids&locale=${encodeURIComponent(locale)}`);
        return;
      }
      const access = await supabase.rpc("kids_parent_can_manage_profiles" as never);
      attempt.check();
      if (access.error) throw access.error;
      if (access.data !== true) {
        window.location.assign(`/kids/family?locale=${encodeURIComponent(locale)}`);
        return;
      }
      // The 10% family variant is decided on the server from the parent's account.
      handingOff = true;
      const url = await resolveCheckoutUrl(
        { product: "kids", billingInterval, marketCode: market, locale },
        undefined,
        attempt.check,
      );
      if (!attempt.open(url)) setPending(false);
    } catch (e) {
      const message = uncertainCardCopy(locale).failed;
      if (!attempt.fail(e))
        setCheckoutError(
          handingOff ? cardHandoffFailure(e, message) : { source: "general", message },
        );
      setPending(false);
    }
  }

  return (
    <div className="mt-4 grid gap-2 sm:grid-cols-2">
      {(["month", "year"] as const).map((period) => (
        <Button
          key={period}
          type="button"
          variant={period === "year" ? "outline" : "default"}
          className={
            PAID_PURCHASES_PAUSED ? "h-auto min-h-11 whitespace-normal px-3 py-2" : undefined
          }
          disabled={pending || paymentBusy}
          onClick={(event) => {
            returnFocusRef.current = event.currentTarget;
            setSelectedInterval(period);
            setCheckoutError(undefined);
            setCheckoutOpen(true);
          }}
        >
          {PAID_PURCHASES_PAUSED ? purchasePauseCopy(locale)[period] : words[period]}
        </Button>
      ))}
      {selectedInterval && (
        <PaymentMethods
          packageKey="kids"
          interval={selectedInterval}
          market={market}
          disabled={pending}
          onBusyChange={setPaymentBusy}
          cardOutcome={card}
          onLeaveCard={() => setCheckoutError(clearCardFailure)}
          onActionStart={() => setCheckoutError(undefined)}
          stripe={() => checkout(selectedInterval)}
          checkout={{
            title: locale === "en" ? "Kids family plan" : "باقة كيدز العائلية",
            error: card.showsFailure ? checkoutError?.message : undefined,
            open: checkoutOpen,
            onOpenChange: setCheckoutOpen,
            hideTrigger: true,
            returnFocusRef,
            summary: (
              <CheckoutPlanSummary product="kids" market={market} interval={selectedInterval} />
            ),
          }}
        >
          {words[selectedInterval]}
        </PaymentMethods>
      )}
    </div>
  );
}
