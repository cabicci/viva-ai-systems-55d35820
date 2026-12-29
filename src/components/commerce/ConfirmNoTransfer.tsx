import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/lib/locale/locale-context";
import { LOCALE_META, type SupportedLocale } from "@/lib/locale/types";

export type ConfirmNoTransferMethod = "bank" | "instapay";
export type ConfirmNoTransferResult = {
  /** The session context this answer was read for. */
  contextKey: string;
  method: ConfirmNoTransferMethod;
};

type Copy = {
  title: string;
  what: Record<ConfirmNoTransferMethod, string>;
  notActivated: string;
  ifTransferred: string;
  back: string;
  help: string;
  confirm: string;
  closing: string;
};
const copy: Record<SupportedLocale, Copy> = {
  "ar-EG": {
    title: "تأكيد إنك ما حوّلتش",
    what: {
      bank: "لو أكدت، محاولة التحويل البنكي للطلب ده هتتقفل، ومش هينفع ترفع عليها إيصال.",
      instapay: "لو أكدت، محاولة التحويل بإنستاباي للطلب ده هتتقفل، ومش هينفع ترفع عليها إيصال.",
    },
    notActivated: "الطلب مش هيتفعّل من المحاولة دي.",
    ifTransferred: "لو حوّلت فعلًا، ما تأكدش. اطلب مساعدة.",
    back: "رجوع",
    help: "حوّلت فعلًا، محتاج مساعدة",
    confirm: "أيوه، ما حوّلتش. اقفل المحاولة",
    closing: "بنقفل المحاولة…",
  },
  "ar-MSA": {
    title: "تأكيد أنك لم تحوّل",
    what: {
      bank: "إذا أكدت، ستُغلق محاولة التحويل البنكي لهذا الطلب، ولن يمكن رفع إيصال عليها.",
      instapay:
        "إذا أكدت، ستُغلق محاولة التحويل عبر إنستاباي لهذا الطلب، ولن يمكن رفع إيصال عليها.",
    },
    notActivated: "لن يُفعَّل الطلب من هذه المحاولة.",
    ifTransferred: "إذا كنت قد حوّلت بالفعل فلا تؤكد، واطلب المساعدة.",
    back: "رجوع",
    help: "حوّلت بالفعل وأحتاج مساعدة",
    confirm: "نعم، لم أحوّل. أغلق المحاولة",
    closing: "جارٍ إغلاق المحاولة…",
  },
  "ar-Gulf": {
    title: "تأكيد إنك ما حوّلت",
    what: {
      bank: "لو أكدت، محاولة التحويل البنكي لهذا الطلب بتتقفل، وما تقدر ترفع عليها إيصال.",
      instapay: "لو أكدت، محاولة التحويل بإنستاباي لهذا الطلب بتتقفل، وما تقدر ترفع عليها إيصال.",
    },
    notActivated: "الطلب ما راح يتفعّل من هذه المحاولة.",
    ifTransferred: "لو حوّلت فعلًا، لا تأكد. اطلب مساعدة.",
    back: "رجوع",
    help: "حوّلت فعلًا، أحتاج مساعدة",
    confirm: "إي، ما حوّلت. اقفل المحاولة",
    closing: "جاري قفل المحاولة…",
  },
  en: {
    title: "Confirm you did not transfer",
    what: {
      bank: "If you confirm, the bank transfer attempt for this order will be closed, and no receipt can be uploaded to it.",
      instapay:
        "If you confirm, the InstaPay transfer attempt for this order will be closed, and no receipt can be uploaded to it.",
    },
    notActivated: "The order will not be activated from this attempt.",
    ifTransferred: "If you did transfer, do not confirm. Ask for help instead.",
    back: "Back",
    help: "I did transfer and need help",
    confirm: "Yes, I did not transfer. Close the attempt",
    closing: "Closing the attempt…",
  },
};

const isText = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";

function readMethod(result: unknown, contextKey: unknown): ConfirmNoTransferMethod | null {
  if (!isText(contextKey) || typeof result !== "object" || result === null) return null;
  const { contextKey: readFor, method } = result as Partial<ConfirmNoTransferResult>;
  if (readFor !== contextKey) return null;
  return method === "bank" || method === "instapay" ? method : null;
}

type Actions = { busy: boolean; onConfirm: () => void; onBack: () => void; onHelp: () => void };

function Step({
  text,
  method,
  dir,
  busy,
  onConfirm,
  onBack,
  onHelp,
}: Actions & { text: Copy; method: ConfirmNoTransferMethod; dir: "rtl" | "ltr" }) {
  const id = useId();
  const back = useRef<HTMLButtonElement>(null);
  const [pressed, setPressed] = useState(false);
  const [wasBusy, setWasBusy] = useState(false);
  const working = busy !== false;
  // The parent finished its try without leaving this screen: one more press is allowed.
  if (wasBusy !== working) {
    setWasBusy(working);
    if (!working && pressed) setPressed(false);
  }
  const held = working || pressed;
  const heldClass = held ? "cursor-not-allowed opacity-60" : "";
  // The safe way out is where the keyboard starts.
  useEffect(() => {
    back.current?.focus();
  }, []);

  return (
    <section
      dir={dir}
      aria-labelledby={`${id}-title`}
      className="min-w-0 space-y-3 rounded-xl border bg-muted/30 p-4 text-start text-sm [overflow-wrap:anywhere]"
    >
      <h2 id={`${id}-title`} className="text-base font-bold">
        {text.title}
      </h2>
      <div id={`${id}-what`} className="space-y-1">
        <p>{text.what[method]}</p>
        <p>{text.notActivated}</p>
      </div>
      <p id={`${id}-if`} className="font-semibold">
        {text.ifTransferred}
      </p>
      <p role="status" className={held ? "text-muted-foreground" : "sr-only"}>
        {held ? text.closing : ""}
      </p>
      <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap">
        {/* Not `disabled`: the keyboard focus stays where it is while the answer is on its way. */}
        <Button
          ref={back}
          type="button"
          variant="outline"
          className={`h-auto min-h-11 w-full whitespace-normal focus-visible:ring-2 sm:w-auto ${heldClass}`}
          aria-disabled={held}
          onClick={() => {
            if (!held) onBack();
          }}
        >
          {text.back}
        </Button>
        <Button
          type="button"
          variant="outline"
          className="h-auto min-h-11 w-full whitespace-normal focus-visible:ring-2 sm:w-auto"
          aria-describedby={`${id}-if`}
          onClick={() => onHelp()}
        >
          {text.help}
        </Button>
        <Button
          type="button"
          className={`h-auto min-h-11 w-full whitespace-normal focus-visible:ring-2 sm:w-auto ${heldClass}`}
          aria-disabled={held}
          aria-describedby={`${id}-what ${id}-if`}
          onClick={() => {
            if (held) return;
            setPressed(true);
            onConfirm();
          }}
        >
          {text.confirm}
        </Button>
      </div>
    </section>
  );
}

/**
 * Presentation only: after the time to upload a receipt has ended, the learner confirms that no
 * transfer was made. It says what ending the transfer attempt does, sends a learner who did
 * transfer to help instead, and starts with the keyboard on the way back. One press ends the
 * attempt, once. It starts no payment, activates nothing and promises no money back; it makes no
 * call of its own. An answer for another context, or with a way this screen does not know, shows
 * nothing.
 */
export function ConfirmNoTransfer({
  contextKey,
  result,
  busy,
  onConfirm,
  onBack,
  onHelp,
}: Actions & {
  /** The session context on screen now. */
  contextKey: string;
  result: ConfirmNoTransferResult;
}) {
  const { locale } = useLocale();
  const text = Object.hasOwn(copy, locale) ? copy[locale] : undefined;
  const method = readMethod(result, contextKey);
  if (!text || !method) return null;
  return (
    <Step
      key={JSON.stringify([contextKey, method])}
      text={text}
      method={method}
      dir={LOCALE_META[locale].dir}
      busy={busy}
      onConfirm={onConfirm}
      onBack={onBack}
      onHelp={onHelp}
    />
  );
}
