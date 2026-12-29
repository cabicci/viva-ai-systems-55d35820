import { useId } from "react";
import { useLocale } from "@/lib/locale/locale-context";
import { LOCALE_META, type SupportedLocale } from "@/lib/locale/types";

/** Where a manual transfer stands, as the server said it for one context. Nothing is decided here. */
export type TransferStatusResult = {
  /** The session context this answer was read for. */
  contextKey: string;
  method: "bank" | "instapay";
  status: "awaitingReceipt" | "inReview" | "clearerReceipt";
  /**
   * Optional, and the server's word alone: true when the order's price and any discount on it are
   * held until the transfer is reviewed. It counts only while the receipt is being looked at.
   */
  termsHeld?: boolean;
};

type Status = TransferStatusResult["status"];
type Copy = {
  title: string;
  methodLabel: string;
  method: Record<TransferStatusResult["method"], string>;
  /** A state may carry its own heading; the line under it then does not say it again. */
  status: Record<Status, { title?: string; line: string; note?: string }>;
  /** Said only when the server says the order's terms are held during the review. */
  termsHeld: string;
};
const copy: Record<SupportedLocale, Copy> = {
  "ar-EG": {
    title: "حالة التحويل",
    methodLabel: "الطريقة:",
    method: { bank: "تحويل بنكي", instapay: "إنستاباي" },
    termsHeld: "سعر الطلب وأي خصم عليه محفوظين لحد ما نراجع التحويل.",
    status: {
      awaitingReceipt: {
        line: "مستنيين ترفع إيصال التحويل.",
        note: "رفع الإيصال لوحده مش بيفعّل الطلب.",
      },
      inReview: {
        title: "في انتظار مراجعة التحويل",
        line: "الإيصال وصل.",
        note: "الطلب ده لسه ما اتفعّلش، ومش محتاج تدفع تاني.",
      },
      clearerReceipt: {
        line: "محتاجين نسخة أوضح من إيصال نفس التحويل.",
        note: "ده مش طلب دفع جديد. ما تحوّلش تاني.",
      },
    },
  },
  "ar-MSA": {
    title: "حالة التحويل",
    methodLabel: "الطريقة:",
    method: { bank: "تحويل بنكي", instapay: "إنستاباي" },
    termsHeld: "سعر الطلب وأي خصم عليه محفوظان إلى أن نراجع التحويل.",
    status: {
      awaitingReceipt: {
        line: "ننتظر رفع إيصال التحويل.",
        note: "رفع الإيصال وحده لا يفعّل الطلب.",
      },
      inReview: {
        title: "في انتظار مراجعة التحويل",
        line: "وصل الإيصال.",
        note: "لم يُفعَّل هذا الطلب بعد، ولا حاجة إلى دفع آخر.",
      },
      clearerReceipt: {
        line: "نحتاج نسخة أوضح من إيصال التحويل نفسه.",
        note: "هذا ليس طلب دفع جديد. لا تحوّل مرة أخرى.",
      },
    },
  },
  "ar-Gulf": {
    title: "حالة التحويل",
    methodLabel: "الطريقة:",
    method: { bank: "تحويل بنكي", instapay: "إنستاباي" },
    termsHeld: "سعر الطلب وأي خصم عليه محفوظين لين نراجع التحويل.",
    status: {
      awaitingReceipt: {
        line: "ننتظر ترفع إيصال التحويل.",
        note: "رفع الإيصال لحاله ما يفعّل الطلب.",
      },
      inReview: {
        title: "في انتظار مراجعة التحويل",
        line: "وصل الإيصال.",
        note: "هذا الطلب للحين ما تفعّل، وما تحتاج تدفع مرة ثانية.",
      },
      clearerReceipt: {
        line: "نحتاج نسخة أوضح من إيصال نفس التحويل.",
        note: "هذا مو طلب دفع جديد. لا تحوّل مرة ثانية.",
      },
    },
  },
  en: {
    title: "Transfer status",
    methodLabel: "Method:",
    method: { bank: "Bank transfer", instapay: "InstaPay" },
    termsHeld:
      "The price of the order and any discount on it are held until we review the transfer.",
    status: {
      awaitingReceipt: {
        line: "We are waiting for you to upload the transfer receipt.",
        note: "Uploading the receipt alone does not activate the order.",
      },
      inReview: {
        title: "Awaiting transfer review",
        line: "The receipt arrived.",
        note: "This order is not activated yet, and you do not need to pay again.",
      },
      clearerReceipt: {
        line: "We need a clearer copy of the receipt for the same transfer.",
        note: "This is not a request for a new payment. Do not make another transfer.",
      },
    },
  },
};

const isText = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";

/**
 * Presentation only: says where a manual transfer stands, in the server's own three states. It
 * asks nothing, offers nothing to press, shows no number or time, and never says a payment was
 * made or anything was activated; what is not activated yet is this order alone. An answer for another context, or one with a part missing or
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
  const held = status === "inReview" && result.termsHeld === true;

  return (
    <section
      dir={LOCALE_META[locale].dir}
      aria-labelledby={`${id}-title`}
      className="min-w-0 space-y-2 rounded-xl border bg-muted/30 p-3 text-start text-sm [overflow-wrap:anywhere]"
    >
      {/* Read out when it changes, so the review state is announced by its title, once. */}
      <h2 id={`${id}-title`} aria-live="polite" aria-atomic="true" className="text-base font-bold">
        {title}
      </h2>
      <p className="text-muted-foreground">
        {text.methodLabel} {text.method[method]}
      </p>
      {/* Stays one live region, so a change of state is read out. */}
      <div role="status" className="space-y-1">
        <p className="font-medium">{line}</p>
        {note && <p className="font-semibold text-foreground">{note}</p>}
        {held && <p>{text.termsHeld}</p>}
      </div>
    </section>
  );
}
