// Entry for the isolated browser fixture. No account, price calculation or payment client.
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { LocaleProvider } from "@/lib/locale/locale-context";
import type { SupportedLocale } from "@/lib/locale/types";
import { Button } from "@/components/ui/button";
import {
  PricingController,
  type PricingOffers,
  type PricingQuoteRequest,
  type PricingReview,
} from "@/components/commerce/PricingController";
import type { PricingQuote } from "@/components/commerce/PricingSelection";
import { ChosenOffer, type ChosenOfferData } from "@/components/commerce/ChosenOffer";
import { AccessDates, type AccessDatesItem } from "@/components/commerce/AccessDates";

import { ResumeOrder, type ResumeOrderState, type ResumeOrderTarget } from "@/components/commerce/ResumeOrder";
import type { OrderResponseAction } from "@/components/commerce/OrderResponse";

import { PurchaseReceipt, type PurchaseReceiptData } from "@/components/commerce/PurchaseReceipt";

type Fixture = { locale: SupportedLocale; offers: PricingOffers };
type Confirmation =
  | { status: "active"; context: string; orderReference: string; queryNumber?: number; otherAmountInReview?: boolean; receiptUnavailable?: boolean;
      receipt?: Omit<PurchaseReceiptData, "orderReference" | "context" | "requestNumber">;
      items: AccessDatesItem[]; lessons: { id: string; label: string }[] }
  | { status: "pending" | "busy" | "review" | "expired" | "unavailable" };
type Reading = { status: "loading" | "denied" } | { status: "allowed"; text: string };

declare global {
  interface Window {
    monthFixture: Fixture;
    monthCall(op: "quote", payload: PricingQuoteRequest): Promise<PricingQuote>;
    monthCall(op: "review", payload: PricingReview): Promise<ChosenOfferData>;
    monthCall(op: "confirm" | "start", payload: string): Promise<OrderResult>;
    monthCall(op: "choose", payload: string): Promise<Restored>;
    monthCall(op: "status"): Promise<Restored>;
    monthCall(op: "dismiss", payload: string): Promise<{ status: "dismissed" | "unavailable" }>;
    monthCall(op: "open" | "resume", payload: string): Promise<{ allowed: boolean; text: string }>;
  }
}

const copy = {
  ar: {
    preview: "تجربة بأسعار افتراضية وبدون دفع حقيقي",
    loading: "جارٍ تحميل العرض…",
    active: "تم تفعيل الاشتراك التجريبي",
    pending: "ننتظر نتيجة التأكيد. لا تؤكد مرة أخرى.",
    busy: "يوجد طلب قيد المعالجة. لا تؤكد مرة أخرى.",
    review: "طلبك قيد المراجعة. لا تؤكد مرة أخرى.",
    expired: "انتهت صلاحية العرض.",
    unavailable: "تعذّر تأكيد العرض.",
    opening: "جارٍ فتح الدرس…",
    denied: "لا يمكن فتح هذا الدرس الآن.",
  },
  en: {
    preview: "Test preview · sample prices and no real payment",
    loading: "Loading your offer…",
    active: "Your test subscription is active",
    pending: "Waiting for confirmation. Do not confirm again.",
    busy: "An order is being processed. Do not confirm again.",
    review: "Your order is under review. Do not confirm again.",
    expired: "This offer has expired.",
    unavailable: "This offer could not be confirmed.",
    opening: "Opening the lesson…",
    denied: "This lesson cannot be opened right now.",
  },
};

type Session = { fixture: Fixture; current: () => boolean };

function useLesson({ fixture, current }: Session) {
  const text = copy[fixture.locale === "en" ? "en" : "ar"];
  const [reading, setReading] = useState<Reading>();
  const sequence = useRef(0);
  function clear() {
    ++sequence.current;
    setReading(undefined);
  }

  async function read(op: "open" | "resume", id: string) {
    if (!current()) return;
    const ticket = ++sequence.current;
    setReading({ status: "loading" });
    let next: Reading = { status: "denied" };
    try {
      const reply = await window.monthCall(op, id);
      if (reply.allowed === true && typeof reply.text === "string" && reply.text.trim()) {
        next = { status: "allowed", text: reply.text };
      }
    } catch {
      // A read failure must never restore text from a previous lesson.
    }
    if (ticket === sequence.current && current()) setReading(next);
  }

  return {
    read,
    clear,
    content: reading && (
      <p
        role="status"
        data-testid="lesson-result"
        data-status={reading.status}
        className="whitespace-pre-wrap break-words rounded-xl border bg-muted/30 p-3"
      >
        {reading.status === "allowed"
          ? reading.text
          : reading.status === "loading" ? text.opening : text.denied}
      </p>
    ),
  };
}

function Result({ result, fixture, current }: Session & { result: Confirmation }) {
  const text = copy[fixture.locale === "en" ? "en" : "ar"];
  const heading = useRef<HTMLHeadingElement>(null);
  const lesson = useLesson({ fixture, current });
  useEffect(() => heading.current?.focus(), []);

  return (
    <section
      data-testid="access-result"
      data-status={result.status}
      className="mx-auto max-w-xl space-y-4 break-words rounded-2xl border bg-card p-4 text-start"
    >
      <h1 ref={heading} tabIndex={-1} className="text-xl font-bold">
        {text[result.status]}
      </h1>
      {result.status === "active" && (
        <>
          <div data-testid="purchase-receipt">
            <PurchaseReceipt
              current={{ orderReference: result.orderReference, context: fixture.offers.familyContext ?? "", requestNumber: result.queryNumber ?? 1 }}
              outcome={{
                orderReference: result.orderReference, context: result.context,
                requestNumber: result.queryNumber ?? 1, activated: true,
                otherAmountInReview: result.otherAmountInReview === true,
                receiptUnavailable: result.receiptUnavailable === true,
              }}
              receipt={result.receipt && {
                ...result.receipt, orderReference: result.orderReference, context: result.context, requestNumber: result.queryNumber ?? 1,
              }}
            />
          </div>
          <AccessDates items={result.items} />
          {result.lessons.map(({ id, label }) => (
            <Button
              key={id}
              type="button"
              data-testid="open-lesson"
              className="h-auto min-h-11 w-full whitespace-normal bg-foreground text-background"
              onClick={() => void lesson.read("open", id)}
            >
              <bdi>{label}</bdi>
            </Button>
          ))}
          {lesson.content}
        </>
      )}
    </section>
  );
}

type Tracked = {
  context: string;
  orderReference: string;
  attempts: { permitId: string; failed: boolean }[];
};
type Payment = Tracked & (
  | { status: "pay"; paymentToken: string; dueTodayText: string; retry: boolean }
  | { status: "pending" | "review" | "expired" }
  | { status: "busy"; canReselect?: boolean }
  | { status: "refunded"; publicReference: string }
);
type OrderResult = Confirmation | Payment;
type Restored = OrderResult | { status: "empty" };

// All session-bound data is returned in a single response, never assembled
// from separate calls or retained across a family change.
function belongs(data: Restored, context: string, expected?: string): data is Payment | Extract<Confirmation, {status:"active"}> {
  return !!data && "orderReference" in data && !!context && context === data.context &&
    !!data.orderReference && (expected === undefined || data.orderReference === expected) &&
    (data.status === "active" || Array.isArray(data.attempts));
}

function PaymentStage({ result, fixture, current, update, choose }: Session & {
  result: Payment;
  update: (result: OrderResult) => void;
  choose: () => void;
}) {
  const context = fixture.offers.familyContext ?? "";
  const request = useRef(1);
  const busy = useRef(false);
  const initial = useRef<HTMLElement>(null);
  const en = fixture.locale === "en";
  const { orderReference, attempts, status } = result;
  const scope = { orderReference, context };
  const reselectable = result.status === "refunded" ||
    (result.status === "busy" && result.canReselect === true && attempts.length === 0);
  const [returning, setReturning] = useState(false);
  const [returnFailed, setReturnFailed] = useState(false);
  async function backToPlans() {
    if (!reselectable || !current() || busy.current) return;
    busy.current = true;
    setReturning(true);
    setReturnFailed(false);
    const number = ++request.current;
    try {
      const answer = await window.monthCall("choose", orderReference);
      if (!current() || request.current !== number) return;
      if (answer.status === "empty") {
        choose();
        return;
      }
      if (belongs(answer, context, orderReference)) {
        update(answer.status === "active" ? { ...answer, queryNumber: number } : answer);
      } else {
        setReturnFailed(true);
      }
    } catch {
      if (current() && request.current === number) setReturnFailed(true);
    } finally {
      busy.current = false;
      if (current() && request.current === number) setReturning(false);
    }
  }
  const token = result.status === "pay" ? result.paymentToken : undefined;
  useEffect(() => {
    if (!initial.current?.contains(document.activeElement)) initial.current?.focus();
  }, [orderReference, status]);
  const state: ResumeOrderState | null = status === "refunded" ? null : {
    ...scope,
    requestNumber: request.current,
    replies: [{
      ...scope, requestNumber: request.current,
      outcome: status === "pay" ? "accepted" : status,
      reviewRecorded: status === "review",
      settled: status === "review" || status === "expired",
    }],
    attempts: attempts.map((a) => ({ ...scope, ...a })),
    permit: token ? { ...scope, id: token } : undefined,
  };
  async function run(action: OrderResponseAction, target: ResumeOrderTarget) {
    if (!current() || busy.current || target.orderReference !== orderReference || target.context !== context) return;
    if (action === "pay" && (!token || target.permitId !== token)) return;
    if (action !== "check" && action !== "pay" && !(action === "choose" && status === "expired")) return;
    busy.current = true;
    const number = ++request.current;
    const hold: Payment = { status: "pending", orderReference, context, attempts };
    let answer: Restored;
    try {
      answer = action === "pay" && token
        ? await window.monthCall("start", token)
        : action === "choose" ? await window.monthCall("choose", orderReference) : await window.monthCall("status");
    } catch {
      answer = hold;
    } finally {
      busy.current = false;
    }
    if (!current() || request.current !== number) return;
    if (action === "choose" && answer.status === "empty") {
      choose();
      return;
    }
    if (!belongs(answer, context, orderReference)) {
      if (action === "choose") throw new Error("Could not restore choices");
      update(hold);
      return;
    }
    update(answer.status === "active" ? { ...answer, queryNumber: number } : answer);
  }
  return (
    <section
      ref={initial}
      tabIndex={-1}
      data-testid="payment-stage"
      data-status={status}
      className="mx-auto max-w-lg space-y-4 break-words rounded-2xl border bg-card p-4 text-start"
    >
      {result.status === "pay" && (
        <>
          {result.retry && (
            <p role="status">
              {en ? "Your last payment failed. You can try again." :
                fixture.locale === "ar-EG" ? "الدفع ما تمّش. تقدر تحاول تاني." : "لم تتم عملية الدفع. يمكنك المحاولة مجددًا."}
            </p>
          )}
          <p className="flex flex-wrap items-center justify-between gap-2">
            <span>{en ? "Due today" : "المطلوب اليوم"}</span>
            <bdi className="text-xl font-bold" data-testid="payment-total">{result.dueTodayText}</bdi>
          </p>
        </>
      )}
      {reselectable ? (
        <div className="space-y-3">
          {result.status === "refunded" ? (
            <p role="status" className="space-y-2">
              <span className="block text-lg font-bold">{en ? "This order was fully refunded." :
                fixture.locale === "ar-EG" ? "مبلغ الطلب اتردّ بالكامل." : "تم رد مبلغ الطلب بالكامل."}</span>
              <span>{en ? "Receipt" : "رقم الإيصال"} <bdi dir="ltr">{result.publicReference}</bdi></span>
            </p>
          ) : (
          <p role="status">
            {en ? "One of your choices is unavailable right now. This order wasn't confirmed and nothing was charged." :
              fixture.locale === "ar-EG" ? "في اختيار مش متاح دلوقتي. الطلب ده ما اتأكدش وما اتخصمش منك حاجة عليه." :
              "أحد اختياراتك غير متاح الآن. لم يتأكد هذا الطلب ولم يُخصم أي مبلغ بسببه."}
          </p>
          )}
          {returnFailed && (
            <p role="alert">
              {en ? "Refresh the page to check the status of your order." :
                fixture.locale === "ar-EG" ? "حدّث الصفحة عشان تعرف حالة الطلب." :
                "حدّث الصفحة للتحقق من حالة الطلب."}
            </p>
          )}
          <Button type="button" data-testid="reselect-plan" className="h-auto min-h-11 w-full whitespace-normal bg-foreground text-background"
            disabled={returning || returnFailed} onClick={() => void backToPlans()}>
            {result.status === "refunded" ? (en ? "Back to plans" : "الرجوع للباقات") :
              en ? "Choose a different plan" : fixture.locale === "ar-EG" ? "اختار باقة تانية" : "اختر باقة أخرى"}
          </Button>
        </div>
      ) : state && <ResumeOrder state={state} onAction={run} />}
    </section>
  );
}

function Screen({ fixture, current }: Session) {
  const text = copy[fixture.locale === "en" ? "en" : "ar"];
  const picker = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const latest = useRef<PricingQuoteRequest | null>(null);
  const finish = useRef<(() => void) | null>(null);
  const submitted = useRef(false);
  const prior = useLesson({ fixture, current });
  const reference = useRef<string | null>(null);
  const closing = useRef(false);
  // A late review belongs to the host that requested it.
  const [release] = useState(() => {
    const send = window.monthCall;
    return async (ref: string) => {
      try {
        return (await send("dismiss", ref)).status === "dismissed";
      } catch {
        return false;
      }
    };
  });
  const [loading, setLoading] = useState(false);
  const [offer, setOffer] = useState<ChosenOfferData | null>(null);
  const [result, setResult] = useState<OrderResult | null>(null);
  const [restoring, setRestoring] = useState(true);
  useEffect(() => {
    let live = true;
    async function restore() {
      let data: Restored;
      try {
        data = await window.monthCall("status");
      } catch {
        data = { status: "unavailable" };
      }
      if (!live || !current()) return;
      if (data?.status !== "empty") {
        submitted.current = true;
        setResult(belongs(data, fixture.offers.familyContext ?? "") ? data : { status: "unavailable" });
      }
      setRestoring(false);
    }
    void restore();
    return () => { live = false; };
  }, [current]);
  useEffect(() => {
    return () => {
      if (reference.current) void release(reference.current);
      finish.current?.();
    };
  }, [release]);

  function closeReview() {
    setOffer(null);
    finish.current?.();
    finish.current = null;
  }

  async function dismiss() {
    if (submitted.current || closing.current || !current()) return;
    const ref = reference.current;
    if (!ref) return closeReview();
    closing.current = true;
    reference.current = null;
    const dismissed = await release(ref);
    if (!current()) return;
    if (!dismissed) {
      latest.current = null;
      setResult({ status: "unavailable" });
    }
    closeReview();
    closing.current = false;
  }

  // Clearing the last child makes the choice incomplete, so no new quote need arrive.
  function invalidate() {
    prior.clear();
    latest.current = null;
  }

  async function requestQuote(request: PricingQuoteRequest): Promise<PricingQuote> {
    const cancelled = { status: "cancelled", requestId: request.requestId } as const;
    if (!current() || submitted.current || closing.current || offer || loading) return cancelled;
    invalidate();
    latest.current = request;
    const reply = await window.monthCall("quote", request);
    return current() && latest.current === request ? reply : cancelled;
  }

  async function review(selection: PricingReview): Promise<void> {
    const request = latest.current;
    if (!current() || submitted.current || closing.current || offer || loading ||
        !request || request.requestId !== selection.requestId ||
        JSON.stringify(request.choice) !== JSON.stringify(selection.choice)) return;
    returnFocus.current = picker.current?.querySelector<HTMLElement>("aside button") ?? null;
    prior.clear();
    setLoading(true);
    let answer: ChosenOfferData;
    try {
      answer = await window.monthCall("review", selection);
    } catch {
      answer = { status: "unavailable" };
    }
    const ref = answer?.status === "review" || answer?.status === "exempt" ? answer.reference : null;
    if (!current() || submitted.current || latest.current !== request) {
      if (ref) void release(ref);
      return;
    }
    reference.current = ref;
    setLoading(false);
    setOffer(answer ?? { status: "unavailable" });
    // PricingController keeps the review button guarded until this dialog closes.
    await new Promise<void>((resolve) => { finish.current = resolve; });
  }

  async function confirm(ref: string): Promise<void> {
    if (!current() || submitted.current || closing.current || !latest.current ||
        !ref || ref !== reference.current) return;
    submitted.current = true;
    reference.current = null;
    let reply: OrderResult;
    try {
      reply = await window.monthCall("confirm", ref);
    } catch {
      // Unknown outcome. Do not reject ChosenOffer's promise and re-enable confirmation.
      reply = { status: "pending" };
    }
    if (!current()) return;
    latest.current = null;
    closeReview();
    const context = fixture.offers.familyContext ?? "";
    if (belongs(reply, context, ref)) setResult(reply);
    else if (reply && !("orderReference" in reply) && reply.status !== "pending") setResult(reply);
    else setResult({ status: "pending", orderReference: ref, context, attempts: [] });
  }

  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <p className="mb-4 text-sm text-muted-foreground">{text.preview}</p>
      {restoring ? (
        <p data-testid="order-loading" role="status">{text.loading}</p>
      ) : result && result.status !== "active" && "orderReference" in result ? (
        <PaymentStage result={result} fixture={fixture} current={current} update={setResult}
          choose={() => {
            submitted.current = false;
            invalidate();
            setResult(null);
          }}
        />
      ) : result ? (
        <Result result={result} fixture={fixture} current={current} />
      ) : (
        <>
          <div
            ref={picker}
            onChangeCapture={(e) => {
              if (loading || offer || closing.current || submitted.current) {
                e.stopPropagation();
                return;
              }
              // A custom path name does not change the price.
              if (e.target instanceof HTMLInputElement && e.target.type !== "text") invalidate();
            }}
          >
            <PricingController
              offers={fixture.offers}
              requestQuote={requestQuote}
              onReview={review}
              onContinueLearning={(track) => {
                if (track === "b" && !loading && !offer && !submitted.current) {
                  void prior.read("resume", "first");
                }
              }}
            />
          </div>
          {prior.content}
          {loading && <p role="status">{text.loading}</p>}
          <ChosenOffer
            open={offer !== null}
            offer={offer ?? { status: "unavailable" }}
            returnFocusRef={returnFocus}
            onOpenChange={(open) => { if (!open) void dismiss(); }}
            onConfirm={confirm}
          />
        </>
      )}
    </main>
  );
}

const root = createRoot(document.getElementById("root")!);
let generation = 0;
function mount() {
  const id = ++generation;
  const fixture = structuredClone(window.monthFixture);
  const identity = JSON.stringify(fixture);
  const current = () => {
    if (id !== generation) return false;
    if (identity === JSON.stringify(window.monthFixture)) return true;
    mount();
    return false;
  };
  root.render(
    <LocaleProvider key={id} initialLocale={fixture.locale} effectiveLocale={fixture.locale}>
      <Screen fixture={fixture} current={current} />
    </LocaleProvider>,
  );
}

// The isolated host announces session changes even when the catalog is identical.
window.addEventListener("month-context-change", () => flushSync(mount));
mount();
