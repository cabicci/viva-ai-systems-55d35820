import { useId, useState } from "react";
import { useLocale } from "@/lib/locale/locale-context";
import { LOCALE_META, type SupportedLocale } from "@/lib/locale/types";

export type OrderMethod = "card" | "bank" | "instapay";
/** The ways of paying the owner offers for the order on screen, in the owner's order. */
export type OrderMethodChoiceResult = {
  /** The session context this list was read for. */
  contextKey: string;
  methods: readonly OrderMethod[];
};

type Copy = {
  legend: string;
  hint: string;
  method: Record<OrderMethod, string>;
  afterPayment: string;
  afterCheck: string;
};
const copy: Record<SupportedLocale, Copy> = {
  "ar-EG": {
    legend: "اختار وسيلة الدفع",
    hint: "الاختيار لوحده مش بيبدأ أي دفع.",
    method: { card: "كارت ائتمان أو خصم", bank: "تحويل بنكي", instapay: "إنستاباي" },
    afterPayment: "الطلب بيتفعّل بعد تأكيد الدفع.",
    afterCheck: "الطلب بيتفعّل بعد ما الإدارة تتحقق من التحويل. صورة الإيصال لوحدها مش بتفعّله.",
  },
  "ar-MSA": {
    legend: "اختر وسيلة الدفع",
    hint: "الاختيار وحده لا يبدأ أي دفع.",
    method: { card: "بطاقة ائتمان أو خصم", bank: "تحويل بنكي", instapay: "إنستاباي" },
    afterPayment: "يُفعَّل الطلب بعد تأكيد الدفع.",
    afterCheck: "يُفعَّل الطلب بعد تحقق الإدارة من التحويل. صورة الإيصال وحدها لا تفعّله.",
  },
  "ar-Gulf": {
    legend: "اختر وسيلة الدفع",
    hint: "الاختيار لحاله ما يبدأ أي دفع.",
    method: { card: "بطاقة ائتمان أو خصم", bank: "تحويل بنكي", instapay: "إنستاباي" },
    afterPayment: "الطلب يتفعّل بعد تأكيد الدفع.",
    afterCheck: "الطلب يتفعّل بعد ما الإدارة تتحقق من التحويل. صورة الإيصال لحالها ما تفعّله.",
  },
  en: {
    legend: "Choose a payment method",
    hint: "Choosing alone does not start any payment.",
    method: { card: "Credit or debit card", bank: "Bank transfer", instapay: "InstaPay" },
    afterPayment: "The order is activated after the payment is confirmed.",
    afterCheck:
      "The order is activated after our team verifies the transfer. The receipt picture alone does not activate it.",
  },
};

const isText = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";
const known: readonly string[] = ["card", "bank", "instapay"];

/** The offered ways, or null when the list is missing, empty, repeated or holds an unknown one. */
function readMethods(result: unknown, contextKey: unknown): OrderMethod[] | null {
  if (!isText(contextKey) || typeof result !== "object" || result === null) return null;
  const { contextKey: readFor, methods } = result as Partial<OrderMethodChoiceResult>;
  if (readFor !== contextKey || !Array.isArray(methods) || methods.length === 0) return null;
  if (!methods.every((method) => typeof method === "string" && known.includes(method))) {
    return null;
  }
  if (new Set(methods).size !== methods.length) return null;
  return methods as OrderMethod[];
}

/**
 * Presentation only: the learner picks one of the ways of paying the owner offers for the order
 * on screen. Nothing is picked for them, and picking starts no payment and continues nowhere: the
 * parent is told the choice and nothing else. No account number, gateway, price or order is shown.
 * A list for another context, or one that is missing, repeated or holds a way this screen does not
 * know, offers nothing at all. The choice is forgotten when the context or the list changes.
 */
export function OrderMethodChoice({
  contextKey,
  result,
  disabled,
  onChoose,
}: {
  /** The session context on screen now. */
  contextKey: string;
  result: OrderMethodChoiceResult;
  /** Anything but a clear no holds the choice as it is. */
  disabled: boolean;
  /** Told the way the learner picked, once per pick. It is a choice only. */
  onChoose: (method: OrderMethod) => void;
}) {
  const { locale } = useLocale();
  const id = useId();
  const text = Object.hasOwn(copy, locale) ? copy[locale] : undefined;
  const methods = readMethods(result, contextKey);
  const identity = methods ? JSON.stringify([contextKey, methods]) : "";
  const [picked, setPicked] = useState<{ identity: string; method: OrderMethod } | null>(null);
  if (picked !== null && picked.identity !== identity) setPicked(null);
  if (!text || !methods) return null;
  const held = disabled !== false;
  const chosen = picked?.identity === identity ? picked.method : null;

  return (
    <fieldset
      dir={LOCALE_META[locale].dir}
      aria-describedby={`${id}-hint`}
      className="min-w-0 space-y-2 rounded-xl border bg-muted/30 p-3 text-start text-sm [overflow-wrap:anywhere]"
    >
      <legend className="px-1 text-base font-bold">{text.legend}</legend>
      <p id={`${id}-hint`} className="text-muted-foreground">
        {text.hint}
      </p>
      {methods.map((method) => (
        <label
          key={method}
          className={`flex min-h-11 min-w-0 items-start gap-3 rounded-md border bg-background p-3 ${
            held ? "cursor-not-allowed opacity-60" : "cursor-pointer"
          } has-[:checked]:border-primary has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring`}
        >
          {/* Not `disabled`: the keyboard focus stays where it is while the choice is held. */}
          <input
            type="radio"
            name={`${id}-method`}
            value={method}
            checked={chosen === method}
            aria-disabled={held}
            aria-labelledby={`${id}-${method}-name`}
            aria-describedby={`${id}-${method}-note`}
            className="mt-1 size-4 shrink-0 accent-primary"
            onChange={() => {
              if (held || chosen === method) return;
              setPicked({ identity, method });
              onChoose(method);
            }}
          />
          <span className="min-w-0 space-y-1">
            <span id={`${id}-${method}-name`} className="block font-semibold">
              {text.method[method]}
            </span>
            <span id={`${id}-${method}-note`} className="block text-muted-foreground">
              {method === "card" ? text.afterPayment : text.afterCheck}
            </span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
