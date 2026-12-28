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

type Fixture = { locale: SupportedLocale; offers: PricingOffers };
type Confirmation =
  | { status: "active"; items: AccessDatesItem[]; lessons: { id: string; label: string }[] }
  | { status: "pending" | "busy" | "review" | "expired" | "unavailable" };
type Reading = { status: "loading" | "denied" } | { status: "allowed"; text: string };

declare global {
  interface Window {
    monthFixture: Fixture;
    monthCall(op: "quote", payload: PricingQuoteRequest): Promise<PricingQuote>;
    monthCall(op: "review", payload: PricingReview): Promise<ChosenOfferData>;
    monthCall(op: "confirm", payload: string): Promise<Confirmation>;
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
  const [result, setResult] = useState<Confirmation | null>(null);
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
    let reply: Confirmation;
    try {
      reply = await window.monthCall("confirm", ref);
    } catch {
      // Unknown outcome. Do not reject ChosenOffer's promise and re-enable confirmation.
      reply = { status: "pending" };
    }
    if (!current()) return;
    latest.current = null;
    closeReview();
    setResult(reply ?? { status: "pending" });
  }

  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <p className="mb-4 text-sm text-muted-foreground">{text.preview}</p>
      {result ? (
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
