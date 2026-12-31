// Only exercises the real payment-method dialog and card handoff. No retired route or price list.
import { useState } from "react";
import { useLocale } from "@/lib/locale/locale-context";
import { PaymentMethods } from "../PaymentMethods";
import { stripeSelection } from "@/lib/commerce/stripe-selection";
import { uncertainCardCopy, useCardOutcome } from "@/lib/commerce/card-outcome";
import {
  cardHandoffFailure,
  clearCardFailure,
  type CheckoutFailure,
} from "@/lib/commerce/payment-methods";
import { resolveCheckoutUrl } from "@/lib/billing/checkout-client";
import { commercialCopy } from "@/lib/billing/commercial-copy";
import { commerceCopy } from "@/lib/commerce/copy";

function LineMethods({ line }: { line: "academic" | "technical" }) {
  const { locale } = useLocale();
  const w = commerceCopy(locale);
  const card = useCardOutcome(line);
  const [error, setError] = useState<CheckoutFailure>();
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(false);
  const [interval, setTerm] = useState<"month" | "year">("month");
  const [market, setMarket] = useState<"EG" | "INTL">("EG");
  async function checkout() {
    const attempt = card.begin();
    setBusy(true);
    setError(undefined);
    try {
      const target = await resolveCheckoutUrl(
        stripeSelection(line, market, interval, locale),
        undefined,
        attempt.check,
      );
      if (!attempt.open(target)) setBusy(false);
    } catch (reason) {
      if (!attempt.fail(reason))
        setError(cardHandoffFailure(reason, uncertainCardCopy(locale).failed));
      setBusy(false);
    }
  }
  return (
    <>
      <label>
        {w.duration}
        <select
          value={interval}
          disabled={busy || pending}
          onChange={(e) => {
            setTerm(e.target.value as "month" | "year");
            setError(undefined);
          }}
        >
          <option value="month">{w.month}</option>
          <option value="year">{w.year}</option>
        </select>
      </label>
      <label>
        {w.market}
        <select
          value={market}
          disabled={busy || pending}
          onChange={(e) => {
            setMarket(e.target.value as "EG" | "INTL");
            setError(undefined);
          }}
        >
          <option value="EG">Egypt</option>
          <option value="INTL">International</option>
        </select>
      </label>
      <PaymentMethods
        packageKey={line}
        interval={interval}
        market={market}
        stripe={checkout}
        disabled={busy}
        initialMethod="instapay"
        onBusyChange={setPending}
        cardOutcome={card}
        onLeaveCard={() => setError(clearCardFailure)}
        onActionStart={() => setError(undefined)}
        checkout={{
          title: line,
          error: card.showsFailure ? error?.message : undefined,
          summary: (
            <p>
              {market === "EG"
                ? interval === "month"
                  ? "421.00"
                  : "4,210.00"
                : interval === "month"
                  ? "11.00"
                  : "110.00"}{" "}
              {commercialCopy(locale).included}
            </p>
          ),
        }}
      >
        {w.continue}
      </PaymentMethods>
    </>
  );
}
export function Academic() {
  return <LineMethods line="academic" />;
}
export function Technical() {
  return <LineMethods line="technical" />;
}
