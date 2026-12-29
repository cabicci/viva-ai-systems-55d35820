import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { RECEIPT_LIMIT } from "@/lib/commerce/receipts";
import { useLocale } from "@/lib/locale/locale-context";
import { LOCALE_META, type SupportedLocale } from "@/lib/locale/types";
import { TransferStatus, type TransferStatusResult } from "./TransferStatus";

/**
 * Where the proof of a manual transfer stands, as the parent says it for one context: the three
 * states of the transfer itself, or one of four states of sending its receipt.
 */
export type TransferProofResult = Omit<TransferStatusResult, "status"> & {
  status:
    | TransferStatusResult["status"]
    | "uploading"
    | "uploadUnconfirmed"
    | "invalidFile"
    | "replacementFailed";
  /** With a failed replacement only, and the parent's word alone: the earlier receipt is kept. */
  previousStored?: boolean;
};

type Copy = {
  title: string;
  choose: string;
  hint: string;
  chosen: string;
  send: string;
  unusable: string;
  sending: string;
  unconfirmed: string;
  check: string;
  refused: string;
  notReplaced: string;
  previousStored: string;
};
const copy: Record<SupportedLocale, Copy> = {
  "ar-EG": {
    title: "إيصال التحويل",
    choose: "اختار صورة الإيصال",
    hint: "PNG أو JPEG أو PDF، لحد ٥ ميجابايت.",
    chosen: "الملف المختار:",
    send: "ابعت الإيصال",
    unusable: "الملف ده ما ينفعش. اختار PNG أو JPEG أو PDF لحد ٥ ميجابايت.",
    sending: "بنبعت الإيصال.",
    unconfirmed: "مش متأكدين إن الإيصال وصل. ما تبعتوش تاني، وما تحوّلش تاني.",
    check: "راجع حالة الإيصال",
    refused: "الملف اللي اتبعت ما اتقبلش. اختار PNG أو JPEG أو PDF لحد ٥ ميجابايت.",
    notReplaced: "ما قدرناش نبدّل الإيصال.",
    previousStored: "الإيصال السابق لسه محفوظ.",
  },
  "ar-MSA": {
    title: "إيصال التحويل",
    choose: "اختر صورة الإيصال",
    hint: "PNG أو JPEG أو PDF، حتى ٥ ميجابايت.",
    chosen: "الملف المختار:",
    send: "أرسل الإيصال",
    unusable: "هذا الملف غير مناسب. اختر PNG أو JPEG أو PDF حتى ٥ ميجابايت.",
    sending: "جارٍ إرسال الإيصال.",
    unconfirmed: "لم نتأكد من وصول الإيصال. لا ترسله مرة أخرى، ولا تحوّل مرة أخرى.",
    check: "راجع حالة الإيصال",
    refused: "لم يُقبل الملف المرسل. اختر PNG أو JPEG أو PDF حتى ٥ ميجابايت.",
    notReplaced: "تعذّر استبدال الإيصال.",
    previousStored: "الإيصال السابق ما زال محفوظًا.",
  },
  "ar-Gulf": {
    title: "إيصال التحويل",
    choose: "اختر صورة الإيصال",
    hint: "PNG أو JPEG أو PDF، لين ٥ ميجابايت.",
    chosen: "الملف المختار:",
    send: "ارسل الإيصال",
    unusable: "هذا الملف ما ينفع. اختر PNG أو JPEG أو PDF لين ٥ ميجابايت.",
    sending: "نرسل الإيصال.",
    unconfirmed: "مو متأكدين إن الإيصال وصل. لا ترسله مرة ثانية، ولا تحوّل مرة ثانية.",
    check: "راجع حالة الإيصال",
    refused: "الملف المرسل ما انقبل. اختر PNG أو JPEG أو PDF لين ٥ ميجابايت.",
    notReplaced: "ما قدرنا نبدّل الإيصال.",
    previousStored: "الإيصال السابق للحين محفوظ.",
  },
  en: {
    title: "Transfer receipt",
    choose: "Choose the receipt picture",
    hint: "PNG, JPEG or PDF, up to 5 MB.",
    chosen: "Chosen file:",
    send: "Send the receipt",
    unusable: "This file cannot be used. Choose a PNG, JPEG or PDF up to 5 MB.",
    sending: "Sending the receipt.",
    unconfirmed:
      "We are not sure the receipt arrived. Do not send it again, and do not transfer again.",
    check: "Check the receipt status",
    refused: "The file that was sent was not accepted. Choose a PNG, JPEG or PDF up to 5 MB.",
    notReplaced: "We could not replace the receipt.",
    previousStored: "The earlier receipt is still stored.",
  },
};

const RECEIPT_TYPES = ["image/png", "image/jpeg", "application/pdf"];
const methods = ["bank", "instapay"];
/** The states of the transfer itself, worded by TransferStatus; a receipt is asked for in two. */
const transferStates = ["awaitingReceipt", "inReview", "clearerReceipt"];
const sendingStates = ["uploading", "uploadUnconfirmed", "invalidFile", "replacementFailed"];
const askingStates = ["awaitingReceipt", "clearerReceipt", "invalidFile", "replacementFailed"];

const isText = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";
/** By the file's own label and size only; its content is never read here. */
const usable = (file: File) =>
  RECEIPT_TYPES.includes(file.type) && file.size >= 8 && file.size <= RECEIPT_LIMIT;

const cardClass =
  "min-w-0 space-y-2 rounded-xl border bg-muted/30 p-3 text-start text-sm [overflow-wrap:anywhere]";

/**
 * The choice of a file and its one send. Mounted anew for every context and state, so a file
 * chosen for another order or account, or before the last answer, is never kept.
 */
function Picker({ text, onSubmit }: { text: Copy; onSubmit: (file: File) => void }) {
  const id = useId();
  const [file, setFile] = useState<File | null>(null);
  const [state, setState] = useState<"idle" | "unusable" | "sent">("idle");
  const ready = file !== null && state === "idle";

  return (
    <div className={cardClass}>
      <label htmlFor={`${id}-file`} className="block font-semibold">
        {text.choose}
      </label>
      <input
        id={`${id}-file`}
        type="file"
        accept={RECEIPT_TYPES.join(",")}
        aria-describedby={`${id}-hint`}
        className="block w-full min-w-0 max-w-full text-sm file:me-3 file:min-h-11 file:rounded-md file:border file:bg-background file:px-3"
        onChange={(event) => {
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
      <p id={`${id}-hint`} className="text-muted-foreground">
        {text.hint}
      </p>
      {file !== null && (
        <p>
          {text.chosen} <bdi className="font-medium">{file.name}</bdi>
        </p>
      )}
      {/* Not `disabled`: the keyboard focus stays on it. One send per chosen file. */}
      <Button
        type="button"
        className="h-auto min-h-11 w-full whitespace-normal aria-disabled:cursor-not-allowed aria-disabled:opacity-50 sm:w-auto"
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
        {state === "unusable" ? text.unusable : state === "sent" ? text.sending : ""}
      </p>
    </div>
  );
}

/**
 * Presentation only: the step where a learner hands over the receipt of a manual transfer. It
 * reads no file and sends nothing itself: the chosen file goes to the parent once per press, and
 * every state comes from the parent. When the outcome of a send is in doubt, the only thing
 * offered is to check the receipt's status: no second send and no second transfer. An answer for
 * another context, or with a part missing or unknown, shows nothing at all.
 */
export function TransferProofStep({
  contextKey,
  result,
  onSubmit,
  onCheck,
}: {
  /** The session context on screen now. */
  contextKey: string;
  result: TransferProofResult;
  /** Gets the chosen file as it is, once per press; only a PNG, JPEG or PDF up to the limit. */
  onSubmit: (file: File) => void;
  /** Asked with nothing, when the learner wants the receipt's status read again. */
  onCheck: () => void;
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
  const message =
    status === "uploading"
      ? text.sending
      : status === "uploadUnconfirmed"
        ? text.unconfirmed
        : status === "invalidFile"
          ? text.refused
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
        </section>
      )}
      {askingStates.includes(status) && (
        <Picker key={`${contextKey}\n${status}`} text={text} onSubmit={onSubmit} />
      )}
    </div>
  );
}
