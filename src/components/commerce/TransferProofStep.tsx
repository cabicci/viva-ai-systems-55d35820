import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { RECEIPT_LIMIT } from "@/lib/commerce/receipts";
import { useLocale } from "@/lib/locale/locale-context";
import { LOCALE_META, type SupportedLocale } from "@/lib/locale/types";
import { TransferStatus, type TransferStatusResult } from "./TransferStatus";

/**
 * Where the proof of a manual transfer stands, as the parent says it for one context: the three
 * states of the transfer itself, or one of the states of sending its receipt. `retrySameFile`: a
 * settled answer says the file was not saved, and the same file is asked for again.
 */
export type TransferProofResult = Omit<TransferStatusResult, "status"> & {
  status:
    | TransferStatusResult["status"]
    | "uploading"
    | "uploadUnconfirmed"
    | "invalidFile"
    | "replacementFailed"
    | "receiptWindowClosed"
    | "retrySameFile";
  /** With a failed replacement only, and the parent's word alone: the earlier receipt is kept. */
  previousStored?: boolean;
  /**
   * With `retrySameFile` only, and the parent's word alone: the file that arrived was not the
   * first one. Only a clear yes counts; nothing is worked out from a file's name or content.
   */
  originalFileMismatch?: boolean;
};

type Copy = {
  /** For the numbers in the texts. */
  lang: string;
  title: string;
  choose: string;
  /** `limit` is the size limit in megabytes, as text. */
  hint: (limit: string) => string;
  none: string;
  chosen: string;
  send: string;
  unusable: (limit: string) => string;
  sending: string;
  unconfirmed: string;
  check: string;
  refused: (limit: string) => string;
  notReplaced: string;
  retrySame: string;
  fileMismatch: string;
  /** Closes both lines above, said once. */
  retryHelp: string;
  previousStored: string;
  closed: string;
  closedAsk: string;
  notTransferred: string;
  transferredHelp: string;
  changeMethod: string;
  ifTransferred: string;
};
const copy: Record<SupportedLocale, Copy> = {
  "ar-EG": {
    title: "إيصال التحويل",
    lang: "ar-EG",
    choose: "اختار ملف الإيصال",
    hint: (limit) => `PNG أو JPEG أو PDF، لحد ${limit} ميجابايت.`,
    none: "لسه ما اخترتش ملف.",
    chosen: "الملف المختار:",
    send: "ابعت الإيصال",
    unusable: (limit) => `الملف ده ما ينفعش. اختار PNG أو JPEG أو PDF لحد ${limit} ميجابايت.`,
    sending: "بنبعت الإيصال.",
    unconfirmed: "مش متأكدين إن الإيصال وصل. ما تبعتوش تاني، وما تحوّلش تاني.",
    check: "راجع حالة الإيصال",
    refused: (limit) =>
      `الملف اللي اتبعت ما اتقبلش. اختار PNG أو JPEG أو PDF لحد ${limit} ميجابايت.`,
    notReplaced: "ما قدرناش نبدّل الإيصال.",
    retrySame: "ما قدرناش نحفظ الإيصال. ارفع نفس الملف تاني عشان يفضل وقت الرفع الأول محفوظ.",
    fileMismatch: "الملف اللي وصل مختلف عن الأول. ارفع نفس الملف الأصلي.",
    retryHelp: "لو الملف مش معاك، اطلب مساعدة. ما تحوّلش تاني.",
    previousStored: "الإيصال السابق لسه محفوظ.",
    closed: "مهلة رفع الإيصال للطلب ده انتهت.",
    closedAsk: "حوّلت فعلًا؟",
    notTransferred: "ما حوّلتش",
    transferredHelp: "حوّلت فعلًا، محتاج مساعدة",
    changeMethod: "ما حوّلتش وعايز أغيّر الطريقة",
    ifTransferred: "لو حوّلت فعلًا، ارفع إيصال نفس التحويل من هنا، وما تحوّلش تاني.",
  },
  "ar-MSA": {
    title: "إيصال التحويل",
    lang: "ar-EG",
    choose: "اختر ملف الإيصال",
    hint: (limit) => `PNG أو JPEG أو PDF، حتى ${limit} ميجابايت.`,
    none: "لم تختر ملفًا بعد.",
    chosen: "الملف المختار:",
    send: "أرسل الإيصال",
    unusable: (limit) => `هذا الملف غير مناسب. اختر PNG أو JPEG أو PDF حتى ${limit} ميجابايت.`,
    sending: "جارٍ إرسال الإيصال.",
    unconfirmed: "لم نتأكد من وصول الإيصال. لا ترسله مرة أخرى، ولا تحوّل مرة أخرى.",
    check: "راجع حالة الإيصال",
    refused: (limit) => `لم يُقبل الملف المرسل. اختر PNG أو JPEG أو PDF حتى ${limit} ميجابايت.`,
    notReplaced: "تعذّر استبدال الإيصال.",
    retrySame: "تعذّر حفظ الإيصال. ارفع الملف نفسه مرة أخرى ليبقى وقت الرفع الأول محفوظًا.",
    fileMismatch: "الملف الذي وصل مختلف عن الأول. ارفع الملف الأصلي نفسه.",
    retryHelp: "إذا لم يكن الملف معك فاطلب المساعدة. لا تحوّل مرة أخرى.",
    previousStored: "الإيصال السابق ما زال محفوظًا.",
    closed: "انتهت مهلة رفع الإيصال لهذا الطلب.",
    closedAsk: "هل حوّلت بالفعل؟",
    notTransferred: "لم أحوّل",
    transferredHelp: "حوّلت بالفعل وأحتاج مساعدة",
    changeMethod: "لم أحوّل وأريد تغيير الطريقة",
    ifTransferred: "إذا كنت قد حوّلت بالفعل، فارفع إيصال التحويل نفسه من هنا، ولا تحوّل مرة أخرى.",
  },
  "ar-Gulf": {
    title: "إيصال التحويل",
    lang: "ar-EG",
    choose: "اختر ملف الإيصال",
    hint: (limit) => `PNG أو JPEG أو PDF، لين ${limit} ميجابايت.`,
    none: "للحين ما اخترت ملف.",
    chosen: "الملف المختار:",
    send: "ارسل الإيصال",
    unusable: (limit) => `هذا الملف ما ينفع. اختر PNG أو JPEG أو PDF لين ${limit} ميجابايت.`,
    sending: "نرسل الإيصال.",
    unconfirmed: "مو متأكدين إن الإيصال وصل. لا ترسله مرة ثانية، ولا تحوّل مرة ثانية.",
    check: "راجع حالة الإيصال",
    refused: (limit) => `الملف المرسل ما انقبل. اختر PNG أو JPEG أو PDF لين ${limit} ميجابايت.`,
    notReplaced: "ما قدرنا نبدّل الإيصال.",
    retrySame: "ما قدرنا نحفظ الإيصال. ارفع نفس الملف مرة ثانية عشان يبقى وقت الرفع الأول محفوظ.",
    fileMismatch: "الملف اللي وصل مختلف عن الأول. ارفع نفس الملف الأصلي.",
    retryHelp: "لو الملف مو معك، اطلب مساعدة. لا تحوّل مرة ثانية.",
    previousStored: "الإيصال السابق للحين محفوظ.",
    closed: "مهلة رفع الإيصال لهذا الطلب انتهت.",
    closedAsk: "حوّلت فعلًا؟",
    notTransferred: "ما حوّلت",
    transferredHelp: "حوّلت فعلًا، أحتاج مساعدة",
    changeMethod: "ما حوّلت وأبي أغيّر الطريقة",
    ifTransferred: "لو حوّلت فعلًا، ارفع إيصال نفس التحويل من هنا، ولا تحوّل مرة ثانية.",
  },
  en: {
    title: "Transfer receipt",
    lang: "en-US",
    choose: "Choose the receipt file",
    hint: (limit) => `PNG, JPEG or PDF, up to ${limit} MB.`,
    none: "No file chosen yet.",
    chosen: "Chosen file:",
    send: "Send the receipt",
    unusable: (limit) => `This file cannot be used. Choose a PNG, JPEG or PDF up to ${limit} MB.`,
    sending: "Sending the receipt.",
    unconfirmed:
      "We are not sure the receipt arrived. Do not send it again, and do not transfer again.",
    check: "Check the receipt status",
    refused: (limit) =>
      `The file that was sent was not accepted. Choose a PNG, JPEG or PDF up to ${limit} MB.`,
    notReplaced: "We could not replace the receipt.",
    retrySame:
      "We could not save the receipt. Upload the same file again so the first upload time is kept.",
    fileMismatch:
      "The file that arrived is different from the first one. Upload the same original file.",
    retryHelp: "If you do not have the file, ask for help. Do not transfer again.",
    previousStored: "The earlier receipt is still stored.",
    closed: "The time to upload the receipt for this order has ended.",
    closedAsk: "Did you make the transfer?",
    notTransferred: "I did not transfer",
    transferredHelp: "I did transfer and need help",
    changeMethod: "I did not transfer and want to change the payment method",
    ifTransferred:
      "If you did transfer, upload the receipt of that same transfer here, and do not transfer again.",
  },
};

const RECEIPT_TYPES = ["image/png", "image/jpeg", "application/pdf"];
const methods = ["bank", "instapay"];
/** The states of the transfer itself, worded by TransferStatus; a receipt is asked for in two. */
const transferStates = ["awaitingReceipt", "inReview", "clearerReceipt"];
const sendingStates = [
  "uploading",
  "uploadUnconfirmed",
  "invalidFile",
  "replacementFailed",
  "receiptWindowClosed",
  "retrySameFile",
];
const askingStates = [
  "awaitingReceipt",
  "clearerReceipt",
  "invalidFile",
  "replacementFailed",
  "retrySameFile",
];

const isText = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";
/** By the file's own label and size only; its content is never read here. */
const usable = (file: File) =>
  RECEIPT_TYPES.includes(file.type) && file.size >= 8 && file.size <= RECEIPT_LIMIT;

/** The size limit in megabytes, from the one limit the receipts share, in the page's digits. */
const limitOf = (text: Copy) =>
  new Intl.NumberFormat(text.lang, { maximumFractionDigits: 1 }).format(RECEIPT_LIMIT / 1048576);
const heldClass = "aria-disabled:cursor-not-allowed aria-disabled:opacity-50";

const cardClass =
  "min-w-0 space-y-2 rounded-xl border bg-muted/30 p-3 text-start text-sm [overflow-wrap:anywhere]";

/**
 * The choice of a file and its one send. Mounted anew for every context and state, so a file
 * chosen for another order or account, or before the last answer, is never kept. After the send
 * both the choice and the send are held until the parent changes the state, however long it takes.
 */
function Picker({
  text,
  onSubmit,
  onChangeMethod,
  compact,
  takeFocus,
}: {
  text: Copy;
  onSubmit: (file: File) => void;
  /** Leaves out the line the instructions above already say. */
  compact: boolean;
  /** After a failed save the pressed button is gone: start the keyboard on the file choice. */
  takeFocus: boolean;
  /** Given only while a first receipt is awaited; asked once, and only before a file is chosen. */
  onChangeMethod?: () => void;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [state, setState] = useState<"idle" | "unusable" | "sent">("idle");
  const [asked, setAsked] = useState(false);
  const chooseButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // Only when the focus was lost with the screen before, never taken from where the learner is.
    const at = document.activeElement;
    if (takeFocus && (at === null || at === document.body)) chooseButton.current?.focus();
  }, [takeFocus]);
  const sent = state === "sent";
  const ready = file !== null && state === "idle";
  const limit = limitOf(text);

  return (
    <div className={cardClass}>
      {/* The browser's own control is kept out of sight and reach: its words are not ours. */}
      <input
        ref={input}
        hidden
        tabIndex={-1}
        type="file"
        accept={RECEIPT_TYPES.join(",")}
        onChange={(event) => {
          if (sent) return;
          const chosen = event.currentTarget.files?.[0] ?? null;
          if (chosen !== null && !usable(chosen)) {
            setFile(null);
            setState("unusable");
          } else {
            setFile(chosen);
            setState("idle");
          }
        }}
      />
      {/* Not `disabled`: the keyboard focus stays where it is. */}
      <Button
        ref={chooseButton}
        type="button"
        variant="outline"
        className={`h-auto min-h-11 w-full whitespace-normal sm:w-auto ${heldClass}`}
        aria-disabled={sent}
        aria-describedby={`${id}-hint ${id}-chosen`}
        onClick={() => {
          if (!sent) input.current?.click();
        }}
      >
        {text.choose}
      </Button>
      <p id={`${id}-hint`} className="text-muted-foreground">
        {text.hint(limit)}
      </p>
      <p id={`${id}-chosen`}>
        {file === null ? (
          text.none
        ) : (
          <>
            {text.chosen} <bdi className="font-medium">{file.name}</bdi>
          </>
        )}
      </p>
      <Button
        type="button"
        className={`h-auto min-h-11 w-full whitespace-normal sm:w-auto ${heldClass}`}
        aria-disabled={!ready}
        onClick={() => {
          if (!ready) return;
          setState("sent");
          onSubmit(file);
        }}
      >
        {text.send}
      </Button>
      <p role="status" className={state === "unusable" ? "font-medium" : "text-muted-foreground"}>
        {state === "unusable" ? text.unusable(limit) : sent ? text.sending : ""}
      </p>
      {onChangeMethod && file === null && !sent && (
        <div className="space-y-2 border-t pt-2">
          {!compact && <p id={`${id}-if`}>{text.ifTransferred}</p>}
          {/* It only asks the parent to show its confirmation; nothing is changed or sent here. */}
          <Button
            type="button"
            variant="outline"
            className={`h-auto min-h-11 w-full whitespace-normal sm:w-auto ${heldClass}`}
            aria-disabled={asked}
            aria-describedby={compact ? undefined : `${id}-if`}
            onClick={() => {
              if (asked) return;
              setAsked(true);
              onChangeMethod();
            }}
          >
            {text.changeMethod}
          </Button>
        </div>
      )}
    </div>
  );
}

/**
 * Presentation only: the step where a learner hands over the receipt of a manual transfer. It
 * reads no file and sends nothing itself: the chosen file goes to the parent once per press, and
 * every state comes from the parent. When the outcome of a send is in doubt, the only thing
 * offered is to check the receipt's status: no second send and no second transfer. When the time
 * for the receipt has ended there is nothing to send or pay: the learner may say that no transfer
 * was made, or ask for help with one that was; neither asks for a payment. An answer for another
 * context, or with a part missing or unknown, shows nothing at all.
 */
export function TransferProofStep({
  contextKey,
  result,
  onSubmit,
  onCheck,
  onLeave,
  onHelp,
  onChangeMethod,
  compact = false,
}: {
  /** The session context on screen now. */
  contextKey: string;
  result: TransferProofResult;
  /** Gets the chosen file as it is, once per press; only a PNG, JPEG or PDF up to the limit. */
  onSubmit: (file: File) => void;
  /** Asked with nothing, when the learner wants the receipt's status read again. */
  onCheck: () => void;
  /** Optional: asked with nothing when the learner says, after the time ended, that no transfer was made. */
  onLeave?: () => void;
  /** Optional: asked with nothing when the learner says a transfer was made and help is needed. */
  onHelp?: () => void;
  /**
   * Optional: asked with nothing, once, when a learner who is still to hand in a first receipt
   * says no transfer was made and another way is wanted. It asks the parent to show its
   * confirmation only; nothing is changed here.
   */
  onChangeMethod?: () => void;
  /**
   * Set to true, and only true, when the transfer instructions in their compact form sit right
   * above: the line they already say is left out here. Off by default.
   */
  compact?: boolean;
}) {
  const { locale } = useLocale();
  const id = useId();
  const text = Object.hasOwn(copy, locale) ? copy[locale] : undefined;
  if (!text || !isText(contextKey) || typeof result !== "object" || result === null) return null;
  if (result.contextKey !== contextKey) return null;
  const { method, status } = result;
  if (typeof method !== "string" || !methods.includes(method)) return null;
  if (typeof status !== "string") return null;
  const ofTransfer = transferStates.includes(status);
  if (!ofTransfer && !sendingStates.includes(status)) return null;
  const mismatch = status === "retrySameFile" && result.originalFileMismatch === true;
  const message =
    status === "uploading"
      ? text.sending
      : status === "uploadUnconfirmed"
        ? text.unconfirmed
        : status === "invalidFile"
          ? text.refused(limitOf(text))
          : status === "receiptWindowClosed"
            ? text.closed
            : status === "retrySameFile"
              ? `${mismatch ? text.fileMismatch : text.retrySame} ${text.retryHelp}`
              : text.notReplaced;

  return (
    <div dir={LOCALE_META[locale].dir} className="min-w-0 space-y-3">
      {ofTransfer ? (
        <TransferStatus
          contextKey={contextKey}
          result={{
            contextKey,
            method,
            status: status as TransferStatusResult["status"],
            termsHeld: result.termsHeld,
          }}
        />
      ) : (
        <section aria-labelledby={`${id}-title`} className={cardClass}>
          <h2 id={`${id}-title`} className="text-base font-bold">
            {text.title}
          </h2>
          <div role="status" aria-busy={status === "uploading"} className="space-y-1">
            <p className="font-medium">{message}</p>
            {status === "replacementFailed" && result.previousStored === true && (
              <p>{text.previousStored}</p>
            )}
          </div>
          {status === "uploadUnconfirmed" && (
            <Button
              type="button"
              variant="outline"
              className="h-auto min-h-11 w-full whitespace-normal sm:w-auto"
              onClick={() => onCheck()}
            >
              {text.check}
            </Button>
          )}
          {status === "receiptWindowClosed" && (onLeave || onHelp) && (
            <div role="group" aria-labelledby={`${id}-ask`} className="space-y-2">
              <p id={`${id}-ask`}>{text.closedAsk}</p>
              <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                {onLeave && (
                  <Button
                    type="button"
                    variant="outline"
                    className="h-auto min-h-11 w-full whitespace-normal sm:w-auto"
                    onClick={() => onLeave()}
                  >
                    {text.notTransferred}
                  </Button>
                )}
                {onHelp && (
                  <Button
                    type="button"
                    variant="outline"
                    className="h-auto min-h-11 w-full whitespace-normal sm:w-auto"
                    onClick={() => onHelp()}
                  >
                    {text.transferredHelp}
                  </Button>
                )}
              </div>
            </div>
          )}
        </section>
      )}
      {askingStates.includes(status) && (
        <Picker
          key={`${contextKey}\n${status}\n${mismatch}`}
          text={text}
          onSubmit={onSubmit}
          onChangeMethod={status === "awaitingReceipt" ? onChangeMethod : undefined}
          compact={compact === true}
          takeFocus={status === "retrySameFile"}
        />
      )}
    </div>
  );
}
