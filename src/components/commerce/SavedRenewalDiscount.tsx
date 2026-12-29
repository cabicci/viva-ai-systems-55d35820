import { useId } from "react";
import { Button } from "@/components/ui/button";
import { LOCALE_META, type SupportedLocale } from "@/lib/locale/types";

/** A discount the server holds for coming renewals; whether it is due is the server's word. */
export type SavedRenewalCredit = {
  /** The session context this credit was read for. */
  contextKey: string;
  /** Hundredths of a percent, 1 to 9999. */
  bps: number;
  /** Payments it still covers, 1 or more. */
  payments: number;
  term: "month" | "year";
};

type Copy = {
  lang: string;
  percent: (number: string) => string;
  title: string;
  /** `count` is the number as text; `payments` picks the right plural. */
  line: (percent: string, payments: number, count: string, term: "month" | "year") => string;
  note: string;
  review: string;
  busy: string;
};
const arabicPlan = { month: "الشهرية", year: "السنوية" };
const copy: Record<SupportedLocale, Copy> = {
  "ar-EG": {
    lang: "ar-EG",
    percent: (number) => `${number}٪`,
    title: "خصم محفوظ ليك على التجديد",
    line: (percent, payments, count, term) =>
      `خصم ${percent} على ${
        payments === 1
          ? "دفعة واحدة جاية"
          : payments === 2
            ? "دفعتين جايين"
            : `${count} ${payments <= 10 ? "دفعات" : "دفعة"} جاية`
      } من باقتك ${arabicPlan[term]}.`,
    note: "دي مراجعة بس: مش بتفعّل التجديد ومش بتدفع حاجة.",
    review: "راجع السعر الحالي قبل الموافقة",
    busy: "بنجهّز المراجعة.",
  },
  "ar-MSA": {
    lang: "ar-EG",
    percent: (number) => `${number}٪`,
    title: "خصم محفوظ لك على التجديد",
    line: (percent, payments, count, term) =>
      `خصم ${percent} على ${
        payments === 1
          ? "دفعة واحدة قادمة"
          : payments === 2
            ? "دفعتين قادمتين"
            : `${count} ${payments <= 10 ? "دفعات" : "دفعة"} قادمة`
      } من باقتك ${arabicPlan[term]}.`,
    note: "هذه مراجعة فقط: لا تفعّل التجديد ولا تدفع شيئًا.",
    review: "راجع السعر الحالي قبل الموافقة",
    busy: "جارٍ تجهيز المراجعة.",
  },
  "ar-Gulf": {
    lang: "ar-EG",
    percent: (number) => `${number}٪`,
    title: "خصم محفوظ لك على التجديد",
    line: (percent, payments, count, term) =>
      `خصم ${percent} على ${
        payments === 1
          ? "دفعة وحدة جاية"
          : payments === 2
            ? "دفعتين جايات"
            : `${count} ${payments <= 10 ? "دفعات" : "دفعة"} جاية`
      } من باقتك ${arabicPlan[term]}.`,
    note: "هذي مراجعة بس: ما تفعّل التجديد وما تدفع شي.",
    review: "راجع السعر الحالي قبل الموافقة",
    busy: "نجهّز المراجعة.",
  },
  en: {
    lang: "en-US",
    percent: (number) => `${number}%`,
    title: "A discount saved for your renewal",
    line: (percent, payments, count, term) =>
      `${percent} off ${payments === 1 ? "the next payment" : `the next ${count} payments`} of your ${
        term === "year" ? "yearly" : "monthly"
      } plan.`,
    note: "This is a review only: it does not turn renewal on and takes no payment.",
    review: "Review the current price before agreeing",
    busy: "Preparing the review.",
  },
};

const isText = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";
const isWhole = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max;

/** Basis points as a percentage with at most two decimals; built from whole numbers, never rounded. */
function percentOf(bps: number, text: Copy): string {
  const digits = (value: number, min = 1) =>
    new Intl.NumberFormat(text.lang, { minimumIntegerDigits: min, useGrouping: false }).format(
      value,
    );
  const hundredths = bps % 100;
  if (hundredths === 0) return text.percent(digits(bps / 100));
  const separator =
    new Intl.NumberFormat(text.lang, { minimumFractionDigits: 1 })
      .formatToParts(0.5)
      .find((part) => part.type === "decimal")?.value ?? ".";
  const fraction = hundredths % 10 === 0 ? digits(hundredths / 10) : digits(hundredths, 2);
  return text.percent(`${digits(Math.trunc(bps / 100))}${separator}${fraction}`);
}

/**
 * Presentation only: tells a learner that a discount is held for coming renewals, and offers a
 * look at the current price. It applies nothing, turns nothing on and takes no payment; no code,
 * reference or amount is shown. Anything missing, unsound or read for another context hides it.
 */
export function SavedRenewalDiscount({
  locale,
  contextKey,
  credit,
  onReview,
  busy,
}: {
  locale: SupportedLocale;
  /** The session context on screen now. */
  contextKey: string;
  credit: SavedRenewalCredit | null;
  /** Asked with the context on screen and nothing else; not while busy. */
  onReview: (contextKey: string) => void;
  busy: boolean;
}) {
  const id = useId();
  const text = Object.hasOwn(copy, locale) ? copy[locale] : undefined;
  if (!text || !isText(contextKey) || typeof credit !== "object" || credit === null) return null;
  if (credit.contextKey !== contextKey) return null;
  if (!isWhole(credit.bps, 1, 9999) || !isWhole(credit.payments, 1, Number.MAX_SAFE_INTEGER)) {
    return null;
  }
  if (credit.term !== "month" && credit.term !== "year") return null;
  const waiting = busy !== false;

  return (
    <section
      dir={LOCALE_META[locale].dir}
      aria-labelledby={`${id}-title`}
      className="min-w-0 space-y-3 rounded-xl border bg-muted/30 p-3 text-start text-sm [overflow-wrap:anywhere]"
    >
      <h2 id={`${id}-title`} className="text-base font-bold">
        {text.title}
      </h2>
      <p className="font-medium">
        {text.line(
          percentOf(credit.bps, text),
          credit.payments,
          new Intl.NumberFormat(text.lang).format(credit.payments),
          credit.term,
        )}
      </p>
      <p id={`${id}-note`} className="text-muted-foreground">
        {text.note}
      </p>
      {/* Not `disabled`: the keyboard focus stays where it is while the review is prepared. */}
      <Button
        type="button"
        variant="outline"
        className="h-auto min-h-11 w-full whitespace-normal aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
        aria-disabled={waiting}
        aria-describedby={`${id}-note`}
        onClick={() => {
          if (!waiting) onReview(contextKey);
        }}
      >
        {text.review}
      </Button>
      <p role="status" className="text-muted-foreground">
        {waiting ? text.busy : ""}
      </p>
    </section>
  );
}
