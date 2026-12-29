import { useLocale } from "@/lib/locale/locale-context";
import { LOCALE_META, type SupportedLocale } from "@/lib/locale/types";

export type TransferReturnState = "returning" | "review" | "notReceived";
export type TransferReturnNoticeResult = {
  /** The session context this answer was read for. */
  contextKey: string;
  /**
   * `returning`: the learner is being taken back to choose a way. `review`: the transfer has to
   * be reviewed first. `notReceived`: a settled answer says no receipt was stored.
   */
  state: TransferReturnState;
};

const copy: Record<SupportedLocale, Record<TransferReturnState, string>> = {
  "ar-EG": {
    returning: "بنرجّع لك اختيار طريقة الدفع",
    review: "محتاجين نراجع التحويل قبل ما تغيّر طريقة الدفع",
    notReceived: "ما وصلناش إيصال. تقدر تختار الملف وتبعته تاني.",
  },
  "ar-MSA": {
    returning: "نعيد لك اختيار طريقة الدفع",
    review: "نحتاج إلى مراجعة التحويل قبل أن تغيّر طريقة الدفع",
    notReceived: "لم يصلنا إيصال. يمكنك اختيار الملف وإرساله مرة أخرى.",
  },
  "ar-Gulf": {
    returning: "نرجّع لك اختيار طريقة الدفع",
    review: "نحتاج نراجع التحويل قبل ما تغيّر طريقة الدفع",
    notReceived: "ما وصلنا إيصال. تقدر تختار الملف وترسله مرة ثانية.",
  },
  en: {
    returning: "We are taking you back to choosing a payment method",
    review: "We need to review the transfer before you change the payment method",
    notReceived: "We did not receive a receipt. You can choose the file and send it again.",
  },
};

const isText = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";

/**
 * Presentation only: one line of status after the learner asked to change the way of paying, or
 * after a settled answer said no receipt was stored. It hints at no money answer and offers
 * nothing to press. The live region is always there, empty, so a screen reader hears the line
 * when it arrives; an answer for another context, or with a state this line does not know, leaves
 * it empty.
 */
export function TransferReturnNotice({
  contextKey,
  result,
}: {
  /** The session context on screen now. */
  contextKey: string;
  result: TransferReturnNoticeResult;
}) {
  const { locale } = useLocale();
  const lines = Object.hasOwn(copy, locale) ? copy[locale] : undefined;
  const state =
    lines &&
    isText(contextKey) &&
    typeof result === "object" &&
    result !== null &&
    result.contextKey === contextKey &&
    typeof result.state === "string" &&
    Object.hasOwn(lines, result.state)
      ? result.state
      : null;

  return (
    <div role="status" aria-atomic="true" dir={LOCALE_META[locale]?.dir}>
      {lines && state && (
        <p className="min-w-0 rounded-md border bg-muted/30 p-3 text-start text-sm font-medium [overflow-wrap:anywhere]">
          {lines[state]}
        </p>
      )}
    </div>
  );
}
