import { useEffect, useState } from "react";
import { useLocale } from "@/lib/locale/locale-context";
import { commerceCopy } from "@/lib/commerce/copy";
import { adminOfferCopy } from "@/lib/commerce/admin-offer-copy";
import type { PackageKey } from "@/lib/commerce/contracts";
import { Select } from "./AdminShared";
import { PaymentMethods } from "./PaymentMethods";
import { subscriptionPurchase, uncertainCardCopy, useCardOutcome } from "@/lib/commerce/card-outcome";
import {
  cardHandoffFailure,
  clearCardFailure,
  type CheckoutFailure,
} from "@/lib/commerce/payment-methods";
import { supabase } from "@/integrations/supabase/client";
import { resolveCheckoutUrl } from "@/lib/billing/checkout-client";
import { stripeSelection } from "@/lib/commerce/stripe-selection";
export function RedeemOffer() {
  const { locale } = useLocale(),
    w = commerceCopy(locale),
    s = adminOfferCopy(locale);
  const [pack, setPack] = useState<PackageKey>("pro"),
    [market, setMarket] = useState<"EG" | "INTL">("EG"),
    [interval, setInterval] = useState<"month" | "year">("month");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState<CheckoutFailure>();
  const card = useCardOutcome(subscriptionPurchase(pack));
  useEffect(() => {
    setError(undefined);
  }, [pack, market, interval]);
  async function checkout() {
    if (busy) return;
    const attempt = card.begin();
    setBusy(true);
    setError(undefined);
    try {
      const selected = stripeSelection(pack, market, interval, locale);
      const url = await resolveCheckoutUrl(selected.live, async (headers) => {
        const { data, error } = await supabase.functions.invoke(selected.functionName, { headers, body: selected.body });
        if (error || typeof data?.url !== "string" || new URL(data.url).origin !== "https://checkout.stripe.com")
          throw new Error("CHECKOUT_UNAVAILABLE");
        return data.url as string;
      }, undefined, attempt.check);
      attempt.open(url);
    } catch (err) {
      if (!attempt.fail(err))
        setError(cardHandoffFailure(err, uncertainCardCopy(locale).failed));
    } finally { setBusy(false); }
  }
  return (
    <section className="space-y-4 rounded-xl border p-4">
      <h2 className="font-bold">{s.code}</h2>
      <div className="grid gap-3 sm:grid-cols-3">
        <Select
          label={w.package}
          value={pack}
          onChange={(v) => setPack(v as PackageKey)}
          options={[
            ["pro", "Pro"],
            ["pro_plus", "Pro Plus"],
            ["kids", "Masaarat Kids"],
            ["technical", "Masaarat TECH"],
            ["academic", "Masaarat Academic"],
          ]}
        />
        <Select
          label={s.market}
          value={market}
          onChange={(v) => setMarket(v as "EG" | "INTL")}
          options={[
            ["EG", s.egypt],
            ["INTL", s.international],
          ]}
        />
        <Select
          label={w.interval}
          value={interval}
          onChange={(v) => setInterval(v as "month" | "year")}
          options={[
            ["month", w.month],
            ["year", w.year],
          ]}
        />
      </div>
      <PaymentMethods
        packageKey={pack}
        market={market}
        interval={interval}
        disabled={busy}
        cardOutcome={card}
        onLeaveCard={() => setError(clearCardFailure)}
        onActionStart={() => setError(undefined)}
        stripe={() => void checkout()}
      >
        {w.continue}
      </PaymentMethods>
      {error && card.showsFailure && (
        <p role="alert" className="text-destructive">
          {error.message}
        </p>
      )}
    </section>
  );
}
