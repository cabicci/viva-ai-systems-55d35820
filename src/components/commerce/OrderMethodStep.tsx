import { useId, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/lib/locale/locale-context";
import { LOCALE_META, type SupportedLocale } from "@/lib/locale/types";
import {
  OrderMethodChoice,
  type OrderMethod,
  type OrderMethodChoiceResult,
} from "./OrderMethodChoice";

export type OrderTransferMethod = Exclude<OrderMethod, "card">;

type Copy = { until: string; noUntil: string; start: string; starting: string };
const copy: Record<SupportedLocale, Copy> = {
  "ar-EG": {
    until: "آخر ميعاد لرفع الإيصال (بتوقيت القاهرة)",
    noUntil: "ميعاد رفع الإيصال مش ظاهر دلوقتي، فمش هينفع تبدأ التحويل.",
    start: "اعرض بيانات التحويل",
    starting: "بنجهّز بيانات التحويل…",
  },
  "ar-MSA": {
    until: "آخر موعد لرفع الإيصال (بتوقيت القاهرة)",
    noUntil: "موعد رفع الإيصال غير متاح الآن، لذلك لا يمكن بدء التحويل.",
    start: "اعرض بيانات التحويل",
    starting: "جارٍ تجهيز بيانات التحويل…",
  },
  "ar-Gulf": {
    until: "آخر موعد لرفع الإيصال (بتوقيت القاهرة)",
    noUntil: "موعد رفع الإيصال مو متاح الحين، فما تقدر تبدأ التحويل.",
    start: "اعرض بيانات التحويل",
    starting: "جاري تجهيز بيانات التحويل…",
  },
  en: {
    until: "Upload the receipt by (Cairo time)",
    noUntil: "The receipt deadline is not available now, so the transfer cannot be started.",
    start: "Show the transfer details",
    starting: "Getting the transfer details…",
  },
};

const LONGEST = 200;
const unseen = /[\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u;
const formatterMarks = /[\u200e\u200f]/g;
const isText = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";
/** A formatted time fit to show: short, with only a formatter's own two direction marks. */
function isFormatted(value: unknown): value is string {
  if (!isText(value) || value.length > LONGEST) return false;
  const plain = value.replace(formatterMarks, "");
  return plain.trim() !== "" && !unseen.test(plain);
}
const known: readonly string[] = ["card", "bank", "instapay"];
/** The same reading of the owner's list as the choice itself makes, by content. */
function listIdentity(result: unknown, contextKey: unknown): string {
  if (!isText(contextKey) || typeof result !== "object" || result === null) return "";
  const { contextKey: readFor, methods } = result as Partial<OrderMethodChoiceResult>;
  if (readFor !== contextKey || !Array.isArray(methods) || methods.length === 0) return "";
  if (!methods.every((method) => typeof method === "string" && known.includes(method))) return "";
  if (new Set(methods).size !== methods.length) return "";
  return JSON.stringify([contextKey, methods]);
}

/**
 * Presentation only: one starting step for a new order. The learner picks a way from the owner's
 * list; nothing is picked beforehand and the pick alone starts nothing. A card pick shows the
 * card screen handed in as children. A transfer pick shows the last moment to upload the receipt
 * and one button that asks the parent, once, for the transfer details; no transfer details, no
 * transfer confirmation and no payment appear here, and it makes no call of its own. After that
 * press the way cannot be changed or asked again until the parent moves to a new context. A change
 * of context or list, or a list that does not hold, hides the button and the card and forgets the
 * pick. Holding the step holds the card screen too.
 */
export function OrderMethodStep({
  contextKey,
  result,
  disabled,
  paymentUntilText,
  onStart,
  children,
}: {
  /** The session context on screen now. */
  contextKey: string;
  result: OrderMethodChoiceResult;
  /** Anything but a clear no holds the whole step, the card screen included. */
  disabled: boolean;
  /** The last moment to upload the receipt, in Cairo time, ready to show. */
  paymentUntilText: string;
  /** Asked once, with the transfer way, when the learner asks for the transfer details. */
  onStart: (method: OrderTransferMethod) => void;
  /** The card screen; shown only after the learner picks the card. */
  children?: ReactNode;
}) {
  const { locale } = useLocale();
  const id = useId();
  const text = Object.hasOwn(copy, locale) ? copy[locale] : undefined;
  const identity = listIdentity(result, contextKey);
  const [state, setState] = useState<{
    identity: string;
    method: OrderMethod;
    started: boolean;
  } | null>(null);
  if (state !== null && state.identity !== identity) setState(null);
  if (!text || identity === "") return null;
  const now = state?.identity === identity ? state : null;
  const held = disabled !== false;
  const started = now?.started === true;
  const locked = held || started;
  const untilShown = isFormatted(paymentUntilText);

  return (
    <div dir={LOCALE_META[locale].dir} className="min-w-0 space-y-3 text-start">
      <OrderMethodChoice
        contextKey={contextKey}
        result={result}
        disabled={locked}
        onChoose={(method) => setState({ identity, method, started: false })}
      />
      {now?.method === "card" && children != null && (
        // A held native group takes its controls out of the keyboard's way; inert covers the rest.
        <fieldset
          disabled={held}
          inert={held}
          aria-disabled={held}
          className={`m-0 min-w-0 border-0 p-0 ${held ? "opacity-60" : ""}`}
        >
          {children}
        </fieldset>
      )}
      {now && now.method !== "card" && (
        <section
          aria-label={text.start}
          className="min-w-0 space-y-3 rounded-xl border bg-muted/30 p-3 text-sm [overflow-wrap:anywhere]"
        >
          {untilShown ? (
            <>
              <dl id={`${id}-until`} className="min-w-0 space-y-1">
                <dt className="text-muted-foreground">{text.until}</dt>
                <dd>
                  <bdi className="block min-w-0 text-base font-semibold [unicode-bidi:isolate]">
                    {paymentUntilText}
                  </bdi>
                </dd>
              </dl>
              <Button
                type="button"
                className={`h-auto min-h-11 w-full whitespace-normal focus-visible:ring-2 sm:w-auto ${
                  locked ? "cursor-not-allowed opacity-60" : ""
                }`}
                aria-disabled={locked}
                aria-describedby={`${id}-until`}
                onClick={() => {
                  if (locked || now.method === "card") return;
                  setState({ ...now, started: true });
                  onStart(now.method);
                }}
              >
                {text.start}
              </Button>
              <p role="status" className={started ? "text-muted-foreground" : "sr-only"}>
                {started ? text.starting : ""}
              </p>
            </>
          ) : (
            <p role="status">{text.noUntil}</p>
          )}
        </section>
      )}
    </div>
  );
}
