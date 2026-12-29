import { useId } from "react";
import { useLocale } from "@/lib/locale/locale-context";
import { LOCALE_META, type SupportedLocale } from "@/lib/locale/types";

/** Where a manual transfer stands, as the server said it for one context. Nothing is decided here. */
export type TransferStatusResult = {
  /** The session context this answer was read for. */
  contextKey: string;
  method: "bank" | "instapay";
  status: "awaitingReceipt" | "inReview" | "clearerReceipt";
};

type Status = TransferStatusResult["status"];
type Copy = {
  title: string;
  methodLabel: string;
  method: Record<TransferStatusResult["method"], string>;
  /** A state may carry its own heading; the line under it then does not say it again. */
  status: Record<Status, { title?: string; line: string; note?: string }>;
};
const copy: Record<SupportedLocale, Copy> = {
  "ar-EG": {
    title: "حالة التحويل",
    methodLabel: "الطريقة:",
    method: { bank: "تحويل بنكي", instapay: "إنستاباي" },
    status: {
      awaitingReceipt: { line: "مستنيين ترفع صورة إيصال التحويل." },
      inReview: {
        title: "في انتظار مراجعة التحويل",
        line: "الإيصال وصل.",
        note: "لسه مفيش حاجة اتفعّلت، ومش محتاج تدفع تاني.",
      },
      clearerReceipt: {
        line: "محتاجين صورة أوضح لإيصال نفس التحويل.",
        note: "ما تحوّلش تاني.",
      },
    },
  },
  "ar-MSA": {
    title: "حالة التحويل",
    methodLabel: "الطريقة:",
    method: { bank: "تحويل بنكي", instapay: "إنستاباي" },
    status: {
      awaitingReceipt: { line: "ننتظر رفع صورة إيصال التحويل." },
      inReview: {
        title: "في انتظار مراجعة التحويل",
        line: "وصل الإيصال.",
        note: "لم يُفعَّل شيء بعد، ولا حاجة إلى دفع آخر.",
      },
      clearerReceipt: {
        line: "نحتاج صورة أوضح لإيصال التحويل نفسه.",
        note: "لا تحوّل مرة أخرى.",
      },
    },
  },
  "ar-Gulf": {
    title: "حالة التحويل",
    methodLabel: "الطريقة:",
    method: { bank: "تحويل بنكي", instapay: "إنستاباي" },
    status: {
      awaitingReceipt: { line: "ننتظر ترفع صورة إيصال التحويل." },
      inReview: {
        title: "في انتظار مراجعة التحويل",
        line: "وصل الإيصال.",
        note: "للحين ما تفعّل شي، وما تحتاج تدفع مرة ثانية.",
      },
      clearerReceipt: {
        line: "نحتاج صورة أوضح لإيصال نفس التحويل.",
        note: "لا تحوّل مرة ثانية.",
      },
    },
  },
  en: {
    title: "Transfer status",
    methodLabel: "Method:",
    method: { bank: "Bank transfer", instapay: "InstaPay" },
    status: {
      awaitingReceipt: { line: "We are waiting for you to upload the transfer receipt." },
      inReview: {
        title: "Awaiting transfer review",
        line: "The receipt arrived.",
        note: "Nothing is activated yet, and you do not need to pay again.",
      },
      clearerReceipt: {
        line: "We need a clearer picture of the receipt for the same transfer.",
        note: "Do not make another transfer.",
      },
    },
  },
};

const isText = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";

/**
 * Presentation only: says where a manual transfer stands, in the server's own three states. It
 * asks nothing, offers nothing to press, shows no number or time, and never says a payment was
 * made or anything was activated. An answer for another context, or one with a part missing or
 * unknown, is not shown at all.
 */
export function TransferStatus({
  contextKey,
  result,
}: {
  /** The session context on screen now. */
  contextKey: string;
  result: TransferStatusResult;
}) {
  const { locale } = useLocale();
  const id = useId();
  const text = Object.hasOwn(copy, locale) ? copy[locale] : undefined;
  if (!text || !isText(contextKey) || typeof result !== "object" || result === null) return null;
  if (result.contextKey !== contextKey) return null;
  const { method, status } = result;
  if (typeof method !== "string" || !Object.hasOwn(text.method, method)) return null;
  if (typeof status !== "string" || !Object.hasOwn(text.status, status)) return null;
  const { title = text.title, line, note } = text.status[status];

  return (
    <section
      dir={LOCALE_META[locale].dir}
      aria-labelledby={`${id}-title`}
      className="min-w-0 space-y-2 rounded-xl border bg-muted/30 p-3 text-start text-sm [overflow-wrap:anywhere]"
    >
      <h2 id={`${id}-title`} className="text-base font-bold">
        {title}
      </h2>
      <p className="text-muted-foreground">
        {text.methodLabel} {text.method[method]}
      </p>
      {/* Stays one live region, so a change of state is read out. */}
      <div role="status" className="space-y-1">
        <p className="font-medium">{line}</p>
        {note && <p className="font-semibold text-foreground">{note}</p>}
      </div>
    </section>
  );
}
