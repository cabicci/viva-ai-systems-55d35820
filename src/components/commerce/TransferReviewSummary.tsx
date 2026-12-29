import { useId } from "react";
import { useLocale } from "@/lib/locale/locale-context";
import { LOCALE_META, type SupportedLocale } from "@/lib/locale/types";

export type TransferReviewMethod = "bank" | "instapay";
export type TransferReviewState = "needsMatch" | "ambiguous" | "matched";
/** What the trusted server says about one transfer waiting for an authorised reviewer. */
export type TransferReviewSummaryResult = {
  /** The session context this answer was read for. */
  contextKey: string;
  method: TransferReviewMethod;
  /** The safe order reference, ready to show. */
  orderText: string;
  /** The order's amount, ready to show, currency included. */
  amountText: string;
  /** When the receipt was received, ready to show, its time zone included. */
  receiptTimeText: string;
  /**
   * Optional: when the money arrived, as the server alone says, ready to show. It is a time of its
   * own, apart from the receipt's; left out, the summary says it is not confirmed yet.
   */
  arrivalTimeText?: string | null;
  /** The last moment to upload the receipt, ready to show, its time zone included. */
  cutoffText: string;
  /** Where the review stands, as the server says; nothing is worked out here. */
  reviewState: TransferReviewState;
  /** Whether the original price and discount are held for this review. */
  originalTermsHeld: boolean;
};

type Copy = {
  title: string;
  order: string;
  amount: string;
  method: string;
  methods: Record<TransferReviewMethod, string>;
  receiptTime: string;
  arrivalTime: string;
  arrivalUnknown: string;
  cutoff: string;
  state: string;
  states: Record<TransferReviewState, string>;
  pictureAlone: string;
  match: string;
  termsHeld: string;
  periodStart: string;
};
const copy: Record<SupportedLocale, Copy> = {
  "ar-EG": {
    title: "ملخص مراجعة التحويل",
    order: "مرجع الطلب",
    amount: "قيمة الطلب",
    method: "طريقة التحويل",
    methods: { bank: "تحويل بنكي", instapay: "إنستاباي" },
    receiptTime: "وقت استلام الإيصال",
    arrivalTime: "وقت وصول المبلغ",
    arrivalUnknown: "وقت وصول المبلغ لسه مش مؤكّد",
    cutoff: "آخر ميعاد لرفع الإيصال",
    state: "موقف المراجعة",
    states: {
      needsMatch: "محتاج مطابقة",
      ambiguous: "المطابقة مش واضحة",
      matched: "الحركة مطابقة، ولسه محتاجة اعتماد",
    },
    pictureAlone: "صورة الإيصال لوحدها مش إثبات إن الفلوس وصلت.",
    match: "طابق المبلغ والعملة والحركة الفريدة في الحساب قبل أي قرار.",
    termsHeld: "السعر والخصم الأصليين محفوظين للمراجعة دي.",
    periodStart: "مدة الاشتراك ما بتتحسبش من وقت الإيصال ولا من وقت وصول المبلغ.",
  },
  "ar-MSA": {
    title: "ملخص مراجعة التحويل",
    order: "مرجع الطلب",
    amount: "قيمة الطلب",
    method: "طريقة التحويل",
    methods: { bank: "تحويل بنكي", instapay: "إنستاباي" },
    receiptTime: "وقت استلام الإيصال",
    arrivalTime: "وقت وصول المبلغ",
    arrivalUnknown: "وقت وصول المبلغ غير مؤكد بعد",
    cutoff: "آخر موعد لرفع الإيصال",
    state: "حالة المراجعة",
    states: {
      needsMatch: "بحاجة إلى مطابقة",
      ambiguous: "المطابقة غير واضحة",
      matched: "الحركة مطابقة، وما زالت بحاجة إلى اعتماد",
    },
    pictureAlone: "صورة الإيصال وحدها لا تثبت وصول المال.",
    match: "طابق المبلغ والعملة والحركة الفريدة في الحساب قبل أي قرار.",
    termsHeld: "السعر والخصم الأصليان محفوظان لهذه المراجعة.",
    periodStart: "مدة الاشتراك لا تُحسب من وقت الإيصال ولا من وقت وصول المبلغ.",
  },
  "ar-Gulf": {
    title: "ملخص مراجعة التحويل",
    order: "مرجع الطلب",
    amount: "قيمة الطلب",
    method: "طريقة التحويل",
    methods: { bank: "تحويل بنكي", instapay: "إنستاباي" },
    receiptTime: "وقت استلام الإيصال",
    arrivalTime: "وقت وصول المبلغ",
    arrivalUnknown: "وقت وصول المبلغ للحين مو مؤكد",
    cutoff: "آخر موعد لرفع الإيصال",
    state: "حالة المراجعة",
    states: {
      needsMatch: "يحتاج مطابقة",
      ambiguous: "المطابقة مو واضحة",
      matched: "الحركة مطابقة، وللحين تحتاج اعتماد",
    },
    pictureAlone: "صورة الإيصال لحالها ما تثبت إن المبلغ وصل.",
    match: "طابق المبلغ والعملة والحركة الفريدة في الحساب قبل أي قرار.",
    termsHeld: "السعر والخصم الأصليين محفوظين لهذه المراجعة.",
    periodStart: "مدة الاشتراك ما تنحسب من وقت الإيصال ولا من وقت وصول المبلغ.",
  },
  en: {
    title: "Transfer review summary",
    order: "Order reference",
    amount: "Order amount",
    method: "Transfer method",
    methods: { bank: "Bank transfer", instapay: "InstaPay" },
    receiptTime: "Receipt received at",
    arrivalTime: "Money arrived at",
    arrivalUnknown: "The time the money arrived is not confirmed yet",
    cutoff: "Upload the receipt by",
    state: "Review state",
    states: {
      needsMatch: "Needs matching",
      ambiguous: "Match unclear",
      matched: "The entry matches and still needs approval",
    },
    pictureAlone: "The receipt picture alone does not prove the money arrived.",
    match:
      "Match the amount, the currency and the unique entry in the account before any decision.",
    termsHeld: "The original price and discount are held for this review.",
    periodStart:
      "The subscription period is not counted from the receipt time or from the time the money arrived.",
  },
};

const LONGEST = 200;
// Marks that turn the reading direction around, and other unseen control marks.
const unseen = /[\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u;
// The two plain direction marks a number or date formatter puts around digits and currency.
const formatterMarks = /[\u200e\u200f]/g;
const isText = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";
/** A value fit to show as it is: a short text with nothing unseen in it. */
const isShown = (value: unknown): value is string =>
  isText(value) && value.length <= LONGEST && !unseen.test(value);
/** The same, for a formatted amount or time: the formatter's own two marks may stay. */
const isFormatted = (value: unknown): value is string =>
  isText(value) && isShown(value.replace(formatterMarks, ""));

const isBlank = (value: unknown) => typeof value === "string" && value.trim() === "";

function read(result: unknown, contextKey: unknown, text: Copy) {
  if (!isText(contextKey) || typeof result !== "object" || result === null) return null;
  const given = result as Partial<TransferReviewSummaryResult>;
  if (given.contextKey !== contextKey) return null;
  if (typeof given.method !== "string" || !Object.hasOwn(text.methods, given.method)) return null;
  if (typeof given.reviewState !== "string" || !Object.hasOwn(text.states, given.reviewState)) {
    return null;
  }
  if (typeof given.originalTermsHeld !== "boolean") return null;
  if (!isShown(given.orderText) || !isFormatted(given.amountText)) return null;
  if (!isFormatted(given.receiptTimeText) || !isFormatted(given.cutoffText)) return null;
  // Left out or blank, the arrival is simply not confirmed; anything else must be fit to show.
  const arrival = given.arrivalTimeText;
  const arrivalGiven = arrival !== undefined && arrival !== null && !isBlank(arrival);
  if (arrivalGiven && !isFormatted(arrival)) return null;
  return {
    ...(given as TransferReviewSummaryResult),
    arrivalTimeText: arrivalGiven ? arrival : null,
  };
}

/**
 * Presentation only, for an authorised reviewer: what the server says about one transfer under
 * review. Every value is shown as it came; nothing is worked out, read or called here, and there
 * is nothing to press: no approval, no name, no link, no account number. It always reminds the
 * reviewer that a receipt picture alone does not prove money arrived, and what to match. A matched entry is
 * worded as still needing approval, the time the money arrived is its own value and never taken
 * from the receipt's, and the subscription period is said not to be counted from either of those times, with no
 * start promised. It never says the order is
 * active or approved. An answer for another context, or with any part missing,
 * unknown or unfit to show, shows nothing at all.
 */
export function TransferReviewSummary({
  contextKey,
  result,
}: {
  /** The session context on screen now. */
  contextKey: string;
  result: TransferReviewSummaryResult;
}) {
  const { locale } = useLocale();
  const id = useId();
  const text = Object.hasOwn(copy, locale) ? copy[locale] : undefined;
  const shown = text ? read(result, contextKey, text) : null;
  if (!text || !shown) return null;
  const row = "min-w-0 space-y-1 rounded-md border bg-background p-3";
  const label = "text-muted-foreground";
  const value = "block min-w-0 text-base font-semibold [unicode-bidi:isolate]";
  const rows: [string, string, "ltr" | undefined][] = [
    [text.order, shown.orderText, "ltr"],
    [text.amount, shown.amountText, undefined],
    [text.method, text.methods[shown.method], undefined],
    [text.receiptTime, shown.receiptTimeText, undefined],
    [text.arrivalTime, shown.arrivalTimeText ?? text.arrivalUnknown, undefined],
    [text.cutoff, shown.cutoffText, undefined],
    [text.state, text.states[shown.reviewState], undefined],
  ];

  return (
    <section
      dir={LOCALE_META[locale].dir}
      aria-labelledby={`${id}-title`}
      className="min-w-0 space-y-3 rounded-xl border bg-muted/30 p-4 text-start text-sm [overflow-wrap:anywhere]"
    >
      <h2 id={`${id}-title`} className="text-base font-bold">
        {text.title}
      </h2>
      <dl className="grid min-w-0 gap-2 sm:grid-cols-2">
        {rows.map(([name, shownValue, dir]) => (
          <div key={name} className={row}>
            <dt className={label}>{name}</dt>
            <dd>
              <bdi dir={dir} className={dir ? `${value} text-start break-all` : value}>
                {shownValue}
              </bdi>
            </dd>
          </div>
        ))}
      </dl>
      <div role="note" className="space-y-1 rounded-md border border-dashed p-3">
        <p className="font-semibold">{text.pictureAlone}</p>
        <p>{text.match}</p>
        <p>{text.periodStart}</p>
      </div>
      {shown.originalTermsHeld && <p>{text.termsHeld}</p>}
    </section>
  );
}
