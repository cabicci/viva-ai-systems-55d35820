import { useId } from "react";
import { useLocale } from "@/lib/locale/locale-context";
import { LOCALE_META, type SupportedLocale } from "@/lib/locale/types";

export type TransferInstructionsMethod = "bank" | "instapay";
/** What the trusted server says about the transfer attempt it has just fixed. */
export type TransferInstructionsResult = {
  /** The session context this answer was read for. */
  contextKey: string;
  method: TransferInstructionsMethod;
  /** The amount, ready to show, currency included. */
  amountText: string;
  /** Where to transfer to, ready to show. */
  destination: string;
  /** The name the learner should see on the receiving side. */
  recipient: string;
  /** The last moment to upload the receipt, ready to show, its time zone included. */
  paymentUntilText: string;
};

type Copy = {
  title: Record<TransferInstructionsMethod, string>;
  amount: string;
  destination: string;
  recipient: string;
  until: string;
  receipt: string;
  already: string;
  once: string;
  onceThenUpload: string;
};
const copy: Record<SupportedLocale, Copy> = {
  "ar-EG": {
    title: { bank: "تعليمات التحويل البنكي", instapay: "تعليمات التحويل بإنستاباي" },
    amount: "المبلغ",
    destination: "حوّل على",
    recipient: "اسم المستفيد",
    until: "آخر ميعاد لرفع الإيصال",
    receipt: "بعد التحويل ارفع إيصال نفس التحويل من هنا.",
    already: "لو حوّلت قبل كده، ارفع إيصال نفس التحويل من هنا.",
    once: "حوّل مرة واحدة بس. ما تحوّلش تاني للطلب ده.",
    onceThenUpload: "حوّل مرة واحدة بس. لو حوّلت، ارفع الإيصال هنا.",
  },
  "ar-MSA": {
    title: { bank: "تعليمات التحويل البنكي", instapay: "تعليمات التحويل عبر إنستاباي" },
    amount: "المبلغ",
    destination: "حوّل إلى",
    recipient: "اسم المستفيد",
    until: "آخر موعد لرفع الإيصال",
    receipt: "بعد التحويل ارفع إيصال التحويل نفسه من هنا.",
    already: "إذا كنت قد حوّلت من قبل، فارفع إيصال التحويل نفسه من هنا.",
    once: "حوّل مرة واحدة فقط. لا تحوّل مرة أخرى لهذا الطلب.",
    onceThenUpload: "حوّل مرة واحدة فقط. إذا حوّلت، فارفع الإيصال هنا.",
  },
  "ar-Gulf": {
    title: { bank: "تعليمات التحويل البنكي", instapay: "تعليمات التحويل بإنستاباي" },
    amount: "المبلغ",
    destination: "حوّل على",
    recipient: "اسم المستفيد",
    until: "آخر موعد لرفع الإيصال",
    receipt: "بعد التحويل ارفع إيصال نفس التحويل من هنا.",
    already: "لو حوّلت من قبل، ارفع إيصال نفس التحويل من هنا.",
    once: "حوّل مرة وحدة بس. لا تحوّل مرة ثانية لهذا الطلب.",
    onceThenUpload: "حوّل مرة وحدة بس. لو حوّلت، ارفع الإيصال هنا.",
  },
  en: {
    title: { bank: "Bank transfer instructions", instapay: "InstaPay transfer instructions" },
    amount: "Amount",
    destination: "Transfer to",
    recipient: "Recipient name",
    until: "Upload the receipt by",
    receipt: "After you transfer, upload the receipt of this same transfer here.",
    already: "If you already transferred, upload the receipt of that same transfer here.",
    once: "Transfer once only. Do not transfer again for this order.",
    onceThenUpload: "Transfer once only. If you transferred, upload the receipt here.",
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

function read(result: unknown, contextKey: unknown): TransferInstructionsResult | null {
  if (!isText(contextKey) || typeof result !== "object" || result === null) return null;
  const given = result as Partial<TransferInstructionsResult>;
  if (given.contextKey !== contextKey) return null;
  if (given.method !== "bank" && given.method !== "instapay") return null;
  if (!isFormatted(given.amountText) || !isFormatted(given.paymentUntilText)) return null;
  if (!isShown(given.destination) || !isShown(given.recipient)) return null;
  return given as TransferInstructionsResult;
}

/**
 * Presentation only: once the transfer attempt is fixed, the learner reads what to transfer, where
 * to, to whom, until when the receipt may be uploaded, how to hand in the receipt of that same transfer here (also when it
 * was made earlier), and not to transfer twice. It sits above the file choice. All
 * four values come from the trusted server as they are; none is written, guessed or completed
 * here, nothing is copied for the learner and no payment is ordered. Each value keeps its own
 * reading direction, so digits never mix with the Arabic around them. An answer for another
 * context, or with any part missing or unfit to show, shows nothing at all.
 */
export function TransferInstructions({
  contextKey,
  result,
  compact = false,
}: {
  /** The session context on screen now. */
  contextKey: string;
  result: TransferInstructionsResult;
  /**
   * Set to true, and only true, when the receipt upload sits right below: the three closing lines
   * become one warning, so a phone does not show the same words twice. Off by default.
   */
  compact?: boolean;
}) {
  const { locale } = useLocale();
  const id = useId();
  const text = Object.hasOwn(copy, locale) ? copy[locale] : undefined;
  const shown = read(result, contextKey);
  if (!text || !shown) return null;
  const row = "min-w-0 space-y-1 rounded-md border bg-background p-3";
  const label = "text-muted-foreground";
  const value = "block min-w-0 text-base font-semibold [unicode-bidi:isolate]";

  return (
    <section
      dir={LOCALE_META[locale].dir}
      aria-labelledby={`${id}-title`}
      className="min-w-0 space-y-3 rounded-xl border bg-muted/30 p-4 text-start text-sm [overflow-wrap:anywhere]"
    >
      <h2 id={`${id}-title`} className="text-base font-bold">
        {text.title[shown.method]}
      </h2>
      <dl className="min-w-0 space-y-2">
        <div className={row}>
          <dt className={label}>{text.amount}</dt>
          <dd>
            <bdi className={value}>{shown.amountText}</bdi>
          </dd>
        </div>
        <div className={row}>
          <dt className={label}>{text.destination}</dt>
          <dd>
            {/* Always read left to right, and broken anywhere when it is longer than the line. */}
            <bdi dir="ltr" className={`${value} text-start break-all`}>
              {shown.destination}
            </bdi>
          </dd>
        </div>
        <div className={row}>
          <dt className={label}>{text.recipient}</dt>
          <dd>
            <bdi className={value}>{shown.recipient}</bdi>
          </dd>
        </div>
        <div className={row}>
          <dt className={label}>{text.until}</dt>
          <dd>
            <bdi className={value}>{shown.paymentUntilText}</bdi>
          </dd>
        </div>
      </dl>
      {compact === true ? (
        <p className="font-semibold">{text.onceThenUpload}</p>
      ) : (
        <>
          <p>{text.receipt}</p>
          <p>{text.already}</p>
          <p className="font-semibold">{text.once}</p>
        </>
      )}
    </section>
  );
}
