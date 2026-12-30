import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { CheckoutStep, type CheckoutPresentation } from "./CheckoutStep";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { useLocale } from "@/lib/locale/locale-context";
import { getUiString } from "@/lib/locale/ui-strings";
import { commerceCommand } from "@/lib/commerce/commerce.functions";
import { checkoutPolicy } from "@/lib/commerce/checkout-policy";
import { quoteRequest, orderRequest, paymentRoute } from "@/lib/commerce/checkout-order";
import { stripeSelection } from "@/lib/commerce/stripe-selection";
import { purchasePauseCopy } from "./purchase-pause-copy";
import { quoteDecision } from "@/lib/commerce/quote-decision";
import { commerceCopy, formatAmount, paymentInstructions } from "@/lib/commerce/copy";
import type {
  Order,
  PackageKey,
  PaymentMethod,
  Quote,
  OneTimeSelection,
} from "@/lib/commerce/contracts";
import { Button } from "@/components/ui/button";
import { OfferPhone } from "./OfferPhone";
import { normalizeOfferPhone } from "@/lib/commerce/offer-input";
import { offerCopy, offerError } from "@/lib/commerce/offer-copy";
import { TransferDestination } from "./TransferDestination";
import { ReceiptUpload } from "./ReceiptUpload";
import { UncertainCardNotice } from "./UncertainCardNotice";
import {
  subscriptionPurchase,
  uncertainCardCopy,
  useCardOutcome,
  type CardOutcome,
} from "@/lib/commerce/card-outcome";
import {
  cardHandoffFailure,
  clearCardFailure,
  type CheckoutFailure,
  paymentOptions,
  isPaymentMethodList,
} from "@/lib/commerce/payment-methods";
import {
  StripeCheckoutTrust,
  stripeCardMethodLabel,
} from "@/components/billing/StripeCheckoutTrust";
import { resolveCheckoutUrl } from "@/lib/billing/checkout-client";

type PaymentMethodsProps = {
  market: "EG" | "INTL";
  stripe: (offer?: { code: string; phone?: string }) => void | Promise<void>;
  disabled?: boolean;
  corePricing?: boolean;
  initialMethod?: "stripe" | "instapay";
  academicAssistant?: boolean;
  onBusyChange?: (busy: boolean) => void;
  /** Share the parent's record so either card path keeps the same notice. */
  cardOutcome?: CardOutcome;
  children: React.ReactNode;
} & (
  | {
      checkout?: CheckoutPresentation & { error?: never };
      onLeaveCard?: () => void;
      onActionStart?: () => void;
    }
  | { checkout: CheckoutPresentation; onLeaveCard: () => void; onActionStart: () => void }
) &
  (
    | { oneTime: OneTimeSelection; packageKey?: never; interval?: never }
    | { oneTime?: undefined; packageKey: PackageKey; interval: "month" | "year" }
  );

export function PaymentMethods({
  packageKey,
  interval,
  market,
  stripe,
  disabled = false,
  corePricing = false,
  initialMethod = "stripe",
  academicAssistant = false,
  oneTime,
  onBusyChange,
  checkout,
  onLeaveCard,
  onActionStart,
  cardOutcome,
  children,
}: PaymentMethodsProps) {
  const { locale } = useLocale(),
    w = commerceCopy(locale),
    s = offerCopy(locale);
  const policy = checkoutPolicy(corePricing, packageKey, market, interval);
  const paused = policy.methods.length === 0;
  const limited = policy.limited;
  const pinned = limited && policy.methods.length === 1 ? policy.methods[0] : undefined;
  const pause = paused ? purchasePauseCopy(locale) : undefined;
  const command = useServerFn(commerceCommand);
  const [methods, setMethods] = useState<PaymentMethod[]>([]),
    [requestedMethod, setMethod] = useState<string>(initialMethod),
    [code, setCode] = useState(""),
    [phone, setPhone] = useState(""),
    [quoteValue, setQuote] = useState<{ selection: string; quote: Quote }>(),
    [order, setOrder] = useState<Order>(),
    [error, setError] = useState<string>(),
    [cardFailure, setCardFailure] = useState<CheckoutFailure>(),
    [busy, setBusy] = useState(false);
  const [localCheckoutOpen, setCheckoutOpen] = useState(false);
  const checkoutOpen = checkout?.open ?? localCheckoutOpen;
  const inventoryEnabled = !checkout || checkoutOpen;
  const [inventoryState, setInventoryState] = useState<"pending" | "ready" | "error">("pending");
  const [inventoryRevision, setInventoryRevision] = useState(0);
  const inventoryCopy =
    locale === "en"
      ? {
          loading: "Loading payment methods…",
          error: "Payment methods could not be loaded. Try again to see available options.",
          retry: "Try again",
        }
      : {
          loading: "جارٍ تحميل وسائل الدفع…",
          error: "تعذر تحميل وسائل الدفع. أعد المحاولة لعرض الخيارات المتاحة.",
          retry: "إعادة المحاولة",
        };
  const [requestKey, setRequestKey] = useState(() => crypto.randomUUID());
  const [renewal, setRenewal] = useState(false);

  const [explicit, setExplicit] = useState(false);
  const inventoryReady = inventoryState === "ready";
  const options = paymentOptions(
    inventoryReady ? methods : [],
    oneTime || market === "EG" ? "EGP" : "USD",
    policy.methods,
  );
  const manualInventoryUnavailable =
    !paused && !limited && requestedMethod !== "stripe" && !inventoryReady;
  // Product pages may suggest a starting method before the inventory loads.
  const fallback =
    !paused &&
    !limited &&
    inventoryReady &&
    !explicit &&
    requestedMethod !== "stripe" &&
    !options.available(requestedMethod) &&
    options.cardAvailable;
  const method = pinned ?? (fallback ? "stripe" : requestedMethod);
  const available = options.available(method);
  const request = quoteRequest(
    oneTime ? { oneTime } : { packageKey, market, interval, renewal, academicAssistant },
    code,
  );
  const oneTimeKey = JSON.stringify(oneTime);
  const ownOutcome = useCardOutcome(oneTimeKey ?? subscriptionPurchase(packageKey));
  const card = cardOutcome ?? ownOutcome;
  const selection = JSON.stringify([
    packageKey,
    market,
    interval,
    code,
    method,
    renewal,
    academicAssistant,
    oneTimeKey,
  ]);
  const { view, retireFailure } = card;
  // A layout effect ends the old view in the same commit, before any later reply can be read.
  useLayoutEffect(() => {
    // A new object each time, so returning to the same selection does not revive an old attempt.
    view.current = inventoryEnabled ? { selection, phone } : null;
    return () => {
      view.current = null;
    };
  }, [view, inventoryEnabled, selection, phone]);
  // A card failure belongs to the selection it was for, here and in the parent screen.
  // Changing only the payment method is handled by onLeaveCard below.
  useLayoutEffect(() => {
    retireFailure();
  }, [retireFailure, packageKey, market, interval, academicAssistant, oneTimeKey, code, phone]);
  const activeSelection = useRef(selection);
  activeSelection.current = selection;
  const reviewNumber = useRef(0);
  useLayoutEffect(() => {
    return () => {
      // A → B → A is a new selection even when the same offer code comes back.
      reviewNumber.current += 1;
    };
  }, [selection, inventoryEnabled]);
  const reviewed = quoteValue?.selection === selection ? quoteValue : undefined;
  const decision = reviewed
    ? quoteDecision(reviewed.quote, oneTime ? "one_time" : "subscription", market)
    : "unquoted";
  const quote = decision === "invalid" ? undefined : reviewed?.quote;
  const free = decision === "activate";
  const hasOfferCode = !!code.trim();
  const canActivate = !oneTime && hasOfferCode && free;
  const showCode = oneTime?.kind !== "lifetime_course" && (!pause || !oneTime);
  const automaticDiscount =
    hasOfferCode &&
    packageKey === "kids" &&
    quote?.automatic_discount === true &&
    quote.offer_id == null;
  const codedCardUnavailable =
    !pause &&
    hasOfferCode &&
    method === "stripe" &&
    decision === "collect" &&
    quote?.live_stripe_available !== true;

  const route = paymentRoute({
    decision,
    oneTime: !!oneTime,
    method,
    available,
    hasCode: hasOfferCode,
    cardOffer: quote?.live_stripe_available === true,
    limited,
  });
  const confirmationBlocked =
    route.kind === "blocked" || (!!quote?.phone_required && !normalizeOfferPhone(phone));
  const actionInFlight = useRef(false);
  const previousMethod = useRef<string>(initialMethod);

  // Inventory can restore a requested manual method when the dialog reopens.
  // A pending inventory is not yet a change of payment method.
  useEffect(() => {
    if (!inventoryEnabled || manualInventoryUnavailable) return;
    const leftCard = previousMethod.current === "stripe" && method !== "stripe";
    previousMethod.current = method;
    if (leftCard) {
      setCardFailure(clearCardFailure);
      onLeaveCard?.();
    }
  }, [inventoryEnabled, manualInventoryUnavailable, method, onLeaveCard]);

  async function runAction(action: () => Promise<void>) {
    if (disabled || actionInFlight.current) return;
    actionInFlight.current = true;
    setBusy(true);
    setError(undefined);
    setCardFailure(undefined);
    try {
      await action();
    } finally {
      actionInFlight.current = false;
      setBusy(false);
    }
  }
  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);
  useEffect(() => {
    setQuote(undefined);
    setOrder(undefined);
    setRequestKey(crypto.randomUUID());
  }, [packageKey, market, interval, code, method, renewal, academicAssistant, oneTimeKey]);
  useEffect(() => {
    if (paused || !inventoryEnabled) return;
    let live = true;
    setInventoryState("pending");
    command({ data: { action: "methods", data: {} } })
      .then((result) => {
        if (!live) return;
        if (!isPaymentMethodList(result)) throw new Error("Invalid payment-method inventory");
        setMethods(result);
        setInventoryState("ready");
      })
      .catch(() => {
        if (live) setInventoryState("error");
      });
    return () => {
      live = false;
    };
  }, [command, inventoryRevision, inventoryEnabled, paused]);
  async function review() {
    const number = ++reviewNumber.current;
    setQuote(undefined);
    onActionStart?.();
    const captured = selection;
    try {
      const result = (await command({ data: request })) as unknown as Quote;
      if (number === reviewNumber.current) setQuote({ selection: captured, quote: result });
    } catch (err) {
      if (number === reviewNumber.current) setError(offerError(err, locale, w.error));
    }
  }
  async function proceed() {
    if (confirmationBlocked) return;
    if (quote?.phone_required && !normalizeOfferPhone(phone)) {
      setError(s.phoneError);
      return;
    }
    onActionStart?.();

    const verifiedPhone = quote?.phone_required
      ? (normalizeOfferPhone(phone) ?? undefined)
      : undefined;
    if (route.kind !== "order") {
      const attempt = card.begin();
      try {
        if (route.kind === "card_offer") {
          const offer = { code, ...(verifiedPhone ? { phone: verifiedPhone } : {}) };
          if (oneTime) await stripe(offer);
          else {
            const selection = stripeSelection(
              packageKey,
              market,
              interval,
              locale,
              academicAssistant,
            );
            const url = await resolveCheckoutUrl(
              { ...selection, offer: { ...offer, key: requestKey, renewal } },
              undefined,
              attempt.check,
            );
            attempt.open(url);
          }
        } else if (oneTime) await stripe(undefined);
        else await stripe();
      } catch (err) {
        if (!attempt.fail(err))
          setCardFailure(cardHandoffFailure(err, uncertainCardCopy(locale).failed));
      }
      return;
    }
    const captured = selection;
    try {
      const result = (await command({
        data: orderRequest(request, route.method, requestKey, verifiedPhone),
      })) as unknown as Order;
      if (activeSelection.current === captured) setOrder(result);
    } catch (err) {
      if (activeSelection.current === captured) setError(offerError(err, locale, w.error));
    }
  }
  const paymentContent = order ? (
    <div className="space-y-3 rounded-xl border p-4">
      <h3 className="font-bold">
        {w.reference}: <bdi className="break-all">{order.reference}</bdi>
      </h3>
      <p>
        {w.amount}: {formatAmount(order.final_minor, order.currency, locale)}
      </p>
      {!oneTime && (
        <p>
          {w.duration}: {w[interval]}
        </p>
      )}
      {order.review_status === "confirmed" && order.final_minor === 0 ? (
        <p>
          {locale === "en" ? "Free order confirmed" : "تم تأكيد الطلب مجانًا"} · {s.activation}
        </p>
      ) : (
        <>
          <p>
            {w.paymentExpiry}:{" "}
            {new Date(order.expires_at).toLocaleString(locale === "en" ? "en-US" : "ar")}
          </p>
          <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">
            {paymentInstructions(order.instructions_snapshot, locale)}
          </p>
          <p dir="auto">
            <TransferDestination value={order.instructions_snapshot.destination} />
          </p>
          {order.instructions_snapshot.qr_url && (
            <img src={order.instructions_snapshot.qr_url} alt="QR" className="max-h-48" />
          )}
          <p>{w.receiptNote}</p>
          {order.review_status !== "confirmed" && <ReceiptUpload orderId={order.id} />}
        </>
      )}
      <Link to="/payments" search={{ locale, order: order.id }} className="text-primary underline">
        {w.orders}
      </Link>
    </div>
  ) : (
    <div className="space-y-3">
      {pause && !checkout && <p role="status">{pause.notice}</p>}
      {!pause && inventoryState === "pending" && (
        <p role="status" aria-live="polite" className="text-sm text-muted-foreground">
          {inventoryCopy.loading}
        </p>
      )}
      {!pause && inventoryState === "error" && (
        <div role="alert" className="space-y-2 text-sm">
          <p>{inventoryCopy.error}</p>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => {
              setInventoryState("pending");
              setInventoryRevision((value) => value + 1);
            }}
          >
            {inventoryCopy.retry}
          </Button>
        </div>
      )}
      <fieldset disabled={disabled || busy} className="space-y-3">
        {pinned && pinned !== "stripe" && !canActivate && (
          <p className="text-sm font-semibold" role="status">
            {w[pinned]}
            {inventoryState === "ready" && !available && " — " + w.unavailable}
          </p>
        )}
        {!pause && !pinned && (
          <label className="block text-sm font-semibold">
            {w.methods}
            <select
              className="mt-1 min-h-11 w-full rounded-lg border bg-background p-2"
              value={method}
              onChange={(e) => {
                if (disabled || actionInFlight.current) return;
                setExplicit(true);
                setMethod(e.target.value);
                setQuote(undefined);
              }}
              disabled={disabled || busy}
            >
              {(options.cardAvailable || method === "stripe") && (
                <option value="stripe" disabled={!options.cardAvailable}>
                  {stripeCardMethodLabel(locale)}
                  {options.cardAvailable ? "" : " — " + w.unavailable}
                </option>
              )}
              {options.transfers.map(({ code, available }) => {
                // Bank transfer is deferred until an administrator explicitly
                // configures it for the customer's market.
                if (code === "bank" && !available && method !== "bank") return null;
                return (
                  <option value={code} key={code} disabled={!available}>
                    {w[code]}
                    {available ? "" : ` — ${w.unavailable}`}
                  </option>
                );
              })}
              <option disabled>{w.paymob}</option>
            </select>
          </label>
        )}
        {!pause &&
          checkout &&
          method !== "stripe" &&
          !free &&
          decision !== "invalid" &&
          (!limited || (available && !hasOfferCode)) && (
            <p className="text-sm text-muted-foreground">{w.receiptNote}</p>
          )}
        {decision === "invalid" && (
          <p role="alert" className="text-destructive">
            {w.error}
          </p>
        )}
        {showCode && (
          <>
            {(pause || limited) && <p className="text-sm">{purchasePauseCopy(locale).codeHint}</p>}
            <label className="block">
              {pause || limited ? s.code : w.code}
              <input
                className="min-h-11 w-full rounded border bg-background p-2"
                value={code}
                onChange={(e) => {
                  setCode(e.target.value);
                  setQuote(undefined);
                }}
                maxLength={64}
              />
            </label>
            {(pause || method !== "stripe" || hasOfferCode) && (
              <Button
                type="button"
                variant="outline"
                onClick={() => void runAction(review)}
                disabled={busy || disabled || manualInventoryUnavailable}
              >
                {w.quote}
              </Button>
            )}
            {quote && (
              <p>
                {w.original}: {formatAmount(quote.original_minor, quote.currency, locale)} ·{" "}
                {w.amount}:{" "}
                <strong>{formatAmount(quote.final_minor, quote.currency, locale)}</strong>
              </p>
            )}
            {quote?.phone_required && (!pause || canActivate) && (
              <OfferPhone
                value={phone}
                onChange={(value) => {
                  setPhone(value);
                  setRequestKey(crypto.randomUUID());
                }}
              />
            )}
            {quote && codedCardUnavailable && (
              <p role="status">{getUiString(locale, "commerce.coupon.cardUnavailable")}</p>
            )}
            {automaticDiscount && (
              <p role="status">{getUiString(locale, "commerce.coupon.automaticBetter")}</p>
            )}
            {limited && hasOfferCode && decision === "collect" && (
              <p role="status">الكود ده مش بيغطّي السعر كله. امسحه عشان تكمّل بالسعر العادي.</p>
            )}
            {!pause && !limited && !oneTime && method !== "stripe" && (
              <>
                <label className="flex gap-2 items-center min-h-11">
                  <input
                    type="checkbox"
                    checked={renewal}
                    onChange={(e) => setRenewal(e.target.checked)}
                  />
                  {w.renew} · {w.after_expiry}
                </label>
                <p className="text-sm text-muted-foreground">{w.noAutopay}</p>
              </>
            )}
          </>
        )}
        {!showCode && (pause || method !== "stripe") && (
          <Button
            type="button"
            variant="outline"
            onClick={() => void runAction(review)}
            disabled={busy || disabled || manualInventoryUnavailable}
          >
            {w.quote}
          </Button>
        )}
        {!showCode && quote && (
          <p>
            {w.amount}: {formatAmount(quote.final_minor, quote.currency, locale)}
          </p>
        )}
        {(!pause || canActivate) && (
          <Button
            type="button"
            disabled={disabled || busy || confirmationBlocked}
            onClick={() => void runAction(proceed)}
          >
            {limited
              ? canActivate
                ? purchasePauseCopy(locale).activate
                : "اعرض بيانات التحويل"
              : (pause?.activate ?? children)}
          </Button>
        )}
        {!pause && method === "stripe" && available && !free && decision !== "invalid" && (
          <StripeCheckoutTrust showLinkHelp />
        )}
      </fieldset>
      {cardFailure && card.showsFailure && (
        <p role="alert" className="text-destructive">
          {cardFailure.message}
        </p>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </div>
  );
  return checkout ? (
    <CheckoutStep
      {...checkout}
      locale={locale}
      open={checkoutOpen}
      onOpenChange={(value) => {
        if (!value) setInventoryState("pending");
        setCheckoutOpen(value);
        checkout.onOpenChange?.(value);
      }}
      busy={busy}
      disabled={busy || disabled}
      trigger={pause?.review ?? children}
      pause={
        limited ? { title: "اشتراك شهر", notice: "راجع السعر النهائي قبل ما تأكّد طلبك." } : pause
      }
    >
      <UncertainCardNotice card={card} />
      {paymentContent}
    </CheckoutStep>
  ) : (
    <>
      <UncertainCardNotice card={card} />
      {paymentContent}
    </>
  );
}
