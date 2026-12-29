import { useId } from "react";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/lib/locale/locale-context";
import { LOCALE_META, type SupportedLocale } from "@/lib/locale/types";

/** A discount the server holds for a new subscription to the same plan; whether it is due is the server's word. */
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
  plan: string;
  recipient: string;
  /** `count` is the number as text; `payments` picks the right plural. */
  line: (percent: string, payments: number, count: string, term: "month" | "year") => string;
  note: string;
  review: string;
  busy: string;
};
const arabicPlan = { month: "الشهرية", year: "السنوية" };
/** One, two, a few, many: the Arabic count of payments, the same in the three registers. */
const arabicPayments = (payments: number, count: string, one: string) =>
  payments === 1
    ? one
    : payments === 2
      ? "دفعتين"
      : `${count} ${payments <= 10 ? "دفعات" : "دفعة"}`;
const copy: Record<SupportedLocale, Copy> = {
  "ar-EG": {
    lang: "ar-EG",
    percent: (number) => `${number}٪`,
    title: "ليك خصم محفوظ",
    plan: "الباقة:",
    recipient: "المستفيد:",
    line: (percent, payments, count, term) =>
      `خصم ${percent} على ${arabicPayments(payments, count, "دفعة واحدة")} لو اشتركت من جديد في نفس الباقة ${arabicPlan[term]}.`,
    note: "دي مراجعة بس: مش بتفعّل التجديد ومش بتدفع حاجة.",
    review: "راجع السعر الحالي قبل الموافقة",
    busy: "بنجهّز المراجعة.",
  },
  "ar-MSA": {
    lang: "ar-EG",
    percent: (number) => `${number}٪`,
    title: "لك خصم محفوظ",
    plan: "الباقة:",
    recipient: "المستفيد:",
    line: (percent, payments, count, term) =>
      `خصم ${percent} على ${arabicPayments(payments, count, "دفعة واحدة")} إن اشتركت من جديد في الباقة ${arabicPlan[term]} نفسها.`,
    note: "هذه مراجعة فقط: لا تفعّل التجديد ولا تدفع شيئًا.",
    review: "راجع السعر الحالي قبل الموافقة",
    busy: "جارٍ تجهيز المراجعة.",
  },
  "ar-Gulf": {
    lang: "ar-EG",
    percent: (number) => `${number}٪`,
    title: "لك خصم محفوظ",
    plan: "الباقة:",
    recipient: "المستفيد:",
    line: (percent, payments, count, term) =>
      `خصم ${percent} على ${arabicPayments(payments, count, "دفعة وحدة")} لو اشتركت من جديد في نفس الباقة ${arabicPlan[term]}.`,
    note: "هذي مراجعة بس: ما تفعّل التجديد وما تدفع شي.",
    review: "راجع السعر الحالي قبل الموافقة",
    busy: "نجهّز المراجعة.",
  },
  en: {
    lang: "en-US",
    percent: (number) => `${number}%`,
    title: "You have a saved discount",
    plan: "Plan:",
    recipient: "For:",
    line: (percent, payments, count, term) =>
      `${percent} off ${payments === 1 ? "one payment" : `${count} payments`} if you subscribe again to the same ${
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
 * Presentation only: tells a learner that a discount is held for subscribing again to the same
 * plan, and offers a look at the current price. It does not suggest the old renewal comes back.
 * The card names the plan and the person it is for, as the caller is allowed to show them, and
 * never makes a name up. It applies nothing, turns nothing on and takes no payment; no code,
 * reference or amount is shown. Anything missing, unsound or read for another context hides it.
 */
export function SavedRenewalDiscount({
  locale,
  contextKey,
  credit,
  planTitle,
  recipientLabel,
  onReview,
  busy,
}: {
  locale: SupportedLocale;
  /** The session context on screen now. */
  contextKey: string;
  credit: SavedRenewalCredit | null;
  /** The plan's name, read in the same context as the credit; shown as given. */
  planTitle: string;
  /** Who the plan is for, read in the same context; a name the caller may show, never a reference. */
  recipientLabel: string;
  /** Asked with the context on screen and nothing else; not while busy. */
  onReview: (contextKey: string) => void;
  busy: boolean;
}) {
  const id = useId();
  const text = Object.hasOwn(copy, locale) ? copy[locale] : undefined;
  if (!text || !isText(contextKey) || typeof credit !== "object" || credit === null) return null;
  if (credit.contextKey !== contextKey) return null;
  if (!isText(planTitle) || !isText(recipientLabel)) return null;
  if (!isWhole(credit.bps, 1, 9999) || !isWhole(credit.payments, 1, Number.MAX_SAFE_INTEGER)) {
    return null;
  }
  if (credit.term !== "month" && credit.term !== "year") return null;
  const waiting = busy !== false;

  return (
    <section
      dir={LOCALE_META[locale].dir}
      aria-labelledby={`${id}-title ${id}-plan ${id}-who`}
      className="min-w-0 space-y-3 rounded-xl border bg-muted/30 p-3 text-start text-sm [overflow-wrap:anywhere]"
    >
      <h2 id={`${id}-title`} className="text-base font-bold">
        {text.title}
      </h2>
      {/* Each name sits in its own direction, so a name in another script keeps its order. */}
      <p className="flex flex-wrap gap-x-4 gap-y-1">
        <span id={`${id}-plan`} className="min-w-0">
          {text.plan} <bdi className="font-semibold">{planTitle.trim()}</bdi>
        </span>
        <span id={`${id}-who`} className="min-w-0">
          {text.recipient} <bdi className="font-semibold">{recipientLabel.trim()}</bdi>
        </span>
      </p>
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
      {/* Not `disabled`: the keyboard focus stays where it is while the review is prepared.
          Its spoken name starts with the words on it, then says which plan and for whom. */}
      <Button
        type="button"
        variant="outline"
        className="h-auto min-h-11 w-full whitespace-normal aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
        aria-disabled={waiting}
        aria-labelledby={`${id}-review ${id}-plan ${id}-who`}
        aria-describedby={`${id}-note`}
        onClick={() => {
          if (!waiting) onReview(contextKey);
        }}
      >
        <span id={`${id}-review`}>{text.review}</span>
      </Button>
      <p role="status" className="text-muted-foreground">
        {waiting ? text.busy : ""}
      </p>
    </section>
  );
}

/** What the server says about the saved discount for the order on screen. Nothing is decided here. */
export type SavedDiscountNoticeResult = {
  /** The session context this answer was read for. */
  contextKey: string;
  status: "noSaving" | "reserved" | "recheck";
};

const noticeCopy: Record<
  SupportedLocale,
  { title: string; status: Record<SavedDiscountNoticeResult["status"], string> }
> = {
  "ar-EG": {
    title: "الخصم المحفوظ",
    status: {
      noSaving: "الخصم ده مش بيغيّر السعر في الطلب ده، ولسه محفوظ ليك.",
      reserved: "الخصم محجوز لطلب تاني. راجع طلباتك.",
      recheck: "محتاجين نراجع الخصم قبل ما تكمّل الدفع.",
    },
  },
  "ar-MSA": {
    title: "الخصم المحفوظ",
    status: {
      noSaving: "هذا الخصم لا يغيّر السعر في هذا الطلب، وما زال محفوظًا لك.",
      reserved: "الخصم محجوز لطلب آخر. راجع طلباتك.",
      recheck: "نحتاج إلى مراجعة الخصم قبل متابعة الدفع.",
    },
  },
  "ar-Gulf": {
    title: "الخصم المحفوظ",
    status: {
      noSaving: "هذا الخصم ما يغيّر السعر في هذا الطلب، وللحين محفوظ لك.",
      reserved: "الخصم محجوز لطلب ثاني. راجع طلباتك.",
      recheck: "نحتاج نراجع الخصم قبل ما تكمّل الدفع.",
    },
  },
  en: {
    title: "Saved discount",
    status: {
      noSaving:
        "This discount does not change the price of this order, and it is still saved for you.",
      reserved: "The discount is held for another order. Check your orders.",
      recheck: "We need to review the discount before you continue to payment.",
    },
  },
};

/**
 * Presentation only: words the server's own state of the saved discount for the order on screen.
 * No amount, code or sum; nothing to press, and no decision or request to pay. An answer for
 * another context, or with a part missing or unknown, is not shown at all.
 */
export function SavedDiscountNotice({
  contextKey,
  result,
}: {
  /** The session context on screen now. */
  contextKey: string;
  result: SavedDiscountNoticeResult;
}) {
  const { locale } = useLocale();
  const id = useId();
  const text = Object.hasOwn(noticeCopy, locale) ? noticeCopy[locale] : undefined;
  if (!text || !isText(contextKey) || typeof result !== "object" || result === null) return null;
  if (result.contextKey !== contextKey) return null;
  const { status } = result;
  if (typeof status !== "string" || !Object.hasOwn(text.status, status)) return null;

  return (
    <section
      dir={LOCALE_META[locale].dir}
      aria-labelledby={`${id}-title`}
      className="min-w-0 space-y-2 rounded-xl border bg-muted/30 p-3 text-start text-sm [overflow-wrap:anywhere]"
    >
      <h2 id={`${id}-title`} className="text-base font-bold">
        {text.title}
      </h2>
      {/* A live region, so a change of state is read out. */}
      <p role="status" className="font-medium">
        {text.status[status]}
      </p>
    </section>
  );
}
