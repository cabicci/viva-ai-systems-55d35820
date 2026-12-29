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
};

type Copy = {
  title: Record<TransferInstructionsMethod, string>;
  amount: string;
  destination: string;
  recipient: string;
  receipt: string;
  once: string;
};
const copy: Record<SupportedLocale, Copy> = {
  "ar-EG": {
    title: { bank: "تعليمات التحويل البنكي", instapay: "تعليمات التحويل بإنستاباي" },
    amount: "المبلغ",
    destination: "حوّل على",
    recipient: "اسم المستفيد",
    receipt: "بعد التحويل ارفع إيصال نفس التحويل ده من صفحة الطلب.",
    once: "حوّل مرة واحدة بس. ما تحوّلش تاني للطلب ده.",
  },
  "ar-MSA": {
    title: { bank: "تعليمات التحويل البنكي", instapay: "تعليمات التحويل عبر إنستاباي" },
    amount: "المبلغ",
    destination: "حوّل إلى",
    recipient: "اسم المستفيد",
    receipt: "بعد التحويل ارفع إيصال التحويل نفسه من صفحة الطلب.",
    once: "حوّل مرة واحدة فقط. لا تحوّل مرة أخرى لهذا الطلب.",
  },
  "ar-Gulf": {
    title: { bank: "تعليمات التحويل البنكي", instapay: "تعليمات التحويل بإنستاباي" },
    amount: "المبلغ",
    destination: "حوّل على",
    recipient: "اسم المستفيد",
    receipt: "بعد التحويل ارفع إيصال نفس التحويل من صفحة الطلب.",
    once: "حوّل مرة وحدة بس. لا تحوّل مرة ثانية لهذا الطلب.",
  },
  en: {
    title: { bank: "Bank transfer instructions", instapay: "InstaPay transfer instructions" },
    amount: "Amount",
    destination: "Transfer to",
    recipient: "Recipient name",
    receipt: "After you transfer, upload the receipt of this same transfer from the order page.",
    once: "Transfer once only. Do not transfer again for this order.",
  },
};

const LONGEST = 200;
// Marks that turn the reading direction around, and other unseen control marks.
const unseen = /[\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u;
const isText = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";
/** A value fit to show as it is: a short text with nothing unseen in it. */
const isShown = (value: unknown): value is string =>
  isText(value) && value.length <= LONGEST && !unseen.test(value);

function read(result: unknown, contextKey: unknown): TransferInstructionsResult | null {
  if (!isText(contextKey) || typeof result !== "object" || result === null) return null;
  const given = result as Partial<TransferInstructionsResult>;
  if (given.contextKey !== contextKey) return null;
  if (given.method !== "bank" && given.method !== "instapay") return null;
  if (!isShown(given.amountText) || !isShown(given.destination) || !isShown(given.recipient)) {
    return null;
  }
  return given as TransferInstructionsResult;
}

/**
 * Presentation only: once the transfer attempt is fixed, the learner reads what to transfer, where
 * to and to whom, how to hand in the receipt of that same transfer, and not to transfer twice. All
 * three values come from the trusted server as they are; none is written, guessed or completed
 * here, nothing is copied for the learner and no payment is ordered. Each value keeps its own
 * reading direction, so digits never mix with the Arabic around them. An answer for another
 * context, or with any part missing or unfit to show, shows nothing at all.
 */
export function TransferInstructions({
  contextKey,
  result,
}: {
  /** The session context on screen now. */
  contextKey: string;
  result: TransferInstructionsResult;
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
      </dl>
      <p>{text.receipt}</p>
      <p className="font-semibold">{text.once}</p>
    </section>
  );
}
