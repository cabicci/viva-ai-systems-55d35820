import { useEffect, useId, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useLocale } from "@/lib/locale/locale-context";
import { LOCALE_META, type SupportedLocale } from "@/lib/locale/types";
import { CheckoutStep } from "./CheckoutStep";

export type ChosenOfferItem = {
  /** Stable id; names may repeat. */
  id: string;
  name: string;
  beneficiaryName?: string;
  /** Ready to show; never read, compared or added up here. */
  durationText: string;
  dateText: string;
  /** Left out when there is no discount. */
  priceBeforeText?: string;
  priceText: string;
};

export type ChosenOfferData =
  | { status: "unavailable" }
  | {
      /** "exempt" needs no payment; "pending" is already with the server and is not confirmed again. */
      status: "review" | "exempt" | "pending";
      /** Names exactly this version of the offer; it changes whenever the offer does. */
      reference: string;
      /** The offer already differs from what the learner chose on the page before. */
      changed?: boolean;
      items: readonly ChosenOfferItem[];
      dueTodayText: string;
    };

const copy: Record<
  SupportedLocale,
  {
    title: string;
    back: string;
    items: string;
    beneficiary: string;
    duration: string;
    date: string;
    before: string;
    after: string;
    price: string;
    dueToday: string;
    changed: string;
    seen: string;
    confirm: string;
    confirmExempt: string;
    payLater: string;
    exempt: string;
    pending: string;
    unavailable: string;
    confirming: string;
    refused: string;
  }
> = {
  "ar-EG": {
    title: "راجع اختيارك",
    back: "ارجع لاختياراتك",
    items: "اللي اخترته",
    beneficiary: "لمين",
    duration: "المدة",
    date: "الموعد",
    before: "قبل الخصم",
    after: "بعد الخصم",
    price: "السعر",
    dueToday: "إجمالي النهارده",
    changed: "العرض اتغير. راجع الملخص الجديد قبل ما تأكد.",
    seen: "راجعت الملخص الجديد",
    confirm: "أكّد اختيارك",
    confirmExempt: "أكّد من غير دفع",
    payLater: "وسيلة الدفع بتختارها بعد التأكيد.",
    exempt: "إعفاء كامل: مش مطلوب منك دفع ولا وسيلة دفع.",
    pending: "اختيارك تحت المراجعة. مش محتاج تأكده تاني.",
    unavailable: "ماقدرناش نعرض اختيارك دلوقتي. ارجع لاختياراتك.",
    confirming: "بنبعت تأكيدك، استنى لحظة.",
    refused: "التأكيد ما اتقبلش. راجع اختيارك قبل ما تأكد تاني.",
  },
  "ar-MSA": {
    title: "راجع اختيارك",
    back: "العودة إلى اختياراتك",
    items: "ما اخترته",
    beneficiary: "المستفيد",
    duration: "المدة",
    date: "الموعد",
    before: "قبل الخصم",
    after: "بعد الخصم",
    price: "السعر",
    dueToday: "إجمالي اليوم",
    changed: "تغيّر العرض. راجع الملخص الجديد قبل التأكيد.",
    seen: "راجعتُ الملخص الجديد",
    confirm: "تأكيد اختيارك",
    confirmExempt: "تأكيد دون دفع",
    payLater: "تختار وسيلة الدفع بعد التأكيد.",
    exempt: "إعفاء كامل: لا يُطلب منك دفع ولا وسيلة دفع.",
    pending: "اختيارك قيد المراجعة. لا حاجة إلى تأكيده مرة أخرى.",
    unavailable: "تعذّر عرض اختيارك الآن. عُد إلى اختياراتك.",
    confirming: "جارٍ إرسال تأكيدك، يُرجى الانتظار.",
    refused: "لم يُقبل التأكيد. راجع اختيارك قبل التأكيد مرة أخرى.",
  },
  "ar-Gulf": {
    title: "راجع اختيارك",
    back: "ارجع لاختياراتك",
    items: "اللي اخترته",
    beneficiary: "لمين",
    duration: "المدة",
    date: "الموعد",
    before: "قبل الخصم",
    after: "بعد الخصم",
    price: "السعر",
    dueToday: "إجمالي اليوم",
    changed: "العرض تغيّر. راجع الملخص الجديد قبل ما تأكد.",
    seen: "راجعت الملخص الجديد",
    confirm: "أكّد اختيارك",
    confirmExempt: "أكّد من دون دفع",
    payLater: "وسيلة الدفع تختارها بعد التأكيد.",
    exempt: "إعفاء كامل: ما ينطلب منك دفع ولا وسيلة دفع.",
    pending: "اختيارك تحت المراجعة. ما يحتاج تأكده مرة ثانية.",
    unavailable: "ما قدرنا نعرض اختيارك الحين. ارجع لاختياراتك.",
    confirming: "نرسل تأكيدك، انتظر لحظة.",
    refused: "التأكيد ما انقبل. راجع اختيارك قبل ما تأكد مرة ثانية.",
  },
  en: {
    title: "Review your choice",
    back: "Back to your choices",
    items: "What you chose",
    beneficiary: "For",
    duration: "Duration",
    date: "Date",
    before: "Before discount",
    after: "After discount",
    price: "Price",
    dueToday: "Total today",
    changed: "The offer has changed. Review the new summary before you confirm.",
    seen: "I have reviewed the new summary",
    confirm: "Confirm your choice",
    confirmExempt: "Confirm without payment",
    payLater: "You choose a payment method after confirming.",
    exempt: "Full exemption: no payment and no payment method is needed.",
    pending: "Your choice is under review. There is no need to confirm it again.",
    unavailable: "We could not show your choice right now. Go back to your choices.",
    confirming: "Sending your confirmation, one moment.",
    refused: "The confirmation was not accepted. Review your choice before confirming again.",
  },
};

/**
 * Takes the focus when the summary appears. Otherwise the dialog would start on its first button,
 * the confirmation, past the summary on a phone and one key press away from being sent unread.
 */
function SummaryHeading({ id, children }: { id: string; children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <h3 ref={heading} id={id} tabIndex={-1} className="font-bold">
      {children}
    </h3>
  );
}

/** The same dialog without the payment wording that CheckoutStep always carries. */
function PlainStep({
  title,
  description,
  backLabel,
  open,
  onOpenChange,
  busy,
  error,
  returnFocusRef,
  children,
}: {
  title: string;
  description: string;
  backLabel: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  busy: boolean;
  error?: string;
  returnFocusRef: RefObject<HTMLElement | null>;
  children: ReactNode;
}) {
  const { locale } = useLocale();
  const { dir } = LOCALE_META[locale];
  return (
    <Dialog open={open} onOpenChange={(value) => !busy && onOpenChange(value)}>
      <DialogContent
        dir={dir}
        overlayClassName="z-[103]"
        className="z-[104] max-h-[85dvh] w-[calc(100%_-_2rem)] overflow-y-auto rounded-2xl text-start"
        closeLabel={backLabel}
        closeDisabled={busy}
        closeButtonClassName={dir === "rtl" ? "left-4 right-auto" : undefined}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocusRef.current?.focus();
        }}
      >
        <DialogHeader className="pe-6 text-start sm:text-start">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * Presentation only: every name, date and amount comes ready from the parent. Confirming hands
 * over the reference of the offer on screen, and nothing here is a payment or a promise of one.
 */
export function ChosenOffer({
  offer,
  open,
  onOpenChange,
  returnFocusRef,
  onConfirm,
}: {
  offer: ChosenOfferData;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** What the learner pressed to get here; focus goes back to it. */
  returnFocusRef: RefObject<HTMLElement | null>;
  /**
   * Called at most once per reference. Reject only when it is certain that nothing was recorded;
   * when that is unknown, resolve and move the offer to "pending".
   */
  onConfirm: (reference: string) => Promise<void>;
}) {
  const { locale } = useLocale();
  const text = copy[locale];
  const id = useId();

  const shown = offer.status === "unavailable" ? undefined : offer;
  // Everything the learner reads. Any difference asks for another look, even under one reference.
  const version =
    shown && JSON.stringify([shown.reference, shown.status, shown.items, shown.dueTodayText]);
  // `first` is what the learner found on opening; empty when it had already changed by then.
  const first = shown?.changed ? "" : version;
  const [view, setView] = useState({ open: false, first, seen: "" });
  if (view.open !== open) setView({ open, first, seen: "" });
  else if (view.first === undefined && version) setView({ ...view, first });
  const changed = shown && shown.status !== "pending" && view.first !== version;
  const seen = view.seen === version;

  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<readonly string[]>([]);
  const [refusedVersion, setRefusedVersion] = useState<string>();
  // State is too late for the second click of a double click.
  const locked = useRef(new Set<string>());
  const waiting = useRef(false);

  const isSent = shown !== undefined && sent.includes(shown.reference);
  const pending = shown?.status === "pending" || (isSent && !busy);
  const blocked = busy || isSent || Boolean(changed && !seen);

  const confirm = async () => {
    if (!shown || blocked || waiting.current || locked.current.has(shown.reference)) return;
    const { reference } = shown;
    locked.current.add(reference);
    waiting.current = true;
    setBusy(true);
    setRefusedVersion(undefined);
    try {
      await onConfirm(reference);
      setSent((old) => [...old, reference]);
    } catch {
      locked.current.delete(reference);
      setRefusedVersion(version);
    } finally {
      waiting.current = false;
      setBusy(false);
    }
  };

  // Swapping one dialog for the other closes the first; the page may take the focus back only when
  // the learner really leaves.
  const stillOpen = useRef(open);
  useEffect(() => {
    stillOpen.current = open;
  }, [open]);
  const returnRef = useMemo(
    () => ({
      get current() {
        return stillOpen.current ? null : returnFocusRef.current;
      },
    }),
    [returnFocusRef],
  );

  const close = (value: boolean) => {
    if (!value) setRefusedVersion(undefined);
    onOpenChange(value);
  };
  const error = refusedVersion && refusedVersion === version ? text.refused : undefined;

  const body = (
    <>
      {shown && (
        <div className="min-w-0 space-y-3 break-words rounded-xl border bg-muted/30 p-3 text-sm">
          <SummaryHeading id={`${id}-items`}>{text.items}</SummaryHeading>
          <ul aria-labelledby={`${id}-items`} className="space-y-2">
            {shown.items.map((item) => (
              <li key={item.id} className="space-y-1 rounded-md border bg-background p-3">
                <p className="font-medium">
                  <bdi>{item.name}</bdi>
                </p>
                {item.beneficiaryName && (
                  <p>
                    {text.beneficiary}: <bdi>{item.beneficiaryName}</bdi>
                  </p>
                )}
                <p>
                  {text.duration}: <bdi>{item.durationText}</bdi>
                </p>
                <p>
                  {text.date}: <bdi>{item.dateText}</bdi>
                </p>
                {item.priceBeforeText && (
                  <p className="text-muted-foreground">
                    {text.before}:{" "}
                    <bdi>
                      <del>{item.priceBeforeText}</del>
                    </bdi>
                  </p>
                )}
                <p>
                  {item.priceBeforeText ? text.after : text.price}:{" "}
                  <bdi className="font-medium">{item.priceText}</bdi>
                </p>
              </li>
            ))}
          </ul>
          <p className="border-t pt-3">
            {text.dueToday}: <bdi className="text-base font-bold">{shown.dueTodayText}</bdi>
          </p>
        </div>
      )}
      {/* Stays mounted, so a change and waiting are announced. */}
      <p role="status" className="text-sm">
        {busy ? text.confirming : changed && !pending ? text.changed : null}
      </p>
      {shown && !pending && (
        <>
          {changed && (
            <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border bg-muted/30 p-3 text-sm has-checked:border-primary has-checked:bg-primary/10">
              <input
                type="checkbox"
                className="size-5 shrink-0 accent-primary"
                checked={seen}
                disabled={busy}
                onChange={(e) =>
                  setView({ ...view, seen: e.target.checked && version ? version : "" })
                }
              />
              {text.seen}
            </label>
          )}
          {/* Not `disabled`: that would drop the keyboard focus in the middle of the dialog. */}
          <Button
            type="button"
            aria-disabled={blocked}
            aria-describedby={shown.status === "review" ? `${id}-pay` : undefined}
            className="h-11 w-full bg-foreground font-bold text-background aria-disabled:cursor-not-allowed aria-disabled:border aria-disabled:border-dashed aria-disabled:border-muted-foreground aria-disabled:bg-muted aria-disabled:font-medium aria-disabled:text-muted-foreground aria-disabled:shadow-none"
            onClick={() => void confirm()}
          >
            {shown.status === "exempt" ? text.confirmExempt : text.confirm}
          </Button>
          {shown.status === "review" && (
            <p id={`${id}-pay`} className="text-sm text-muted-foreground">
              {text.payLater}
            </p>
          )}
        </>
      )}
      <Button
        type="button"
        variant="outline"
        className="h-11 w-full"
        disabled={busy}
        onClick={() => close(false)}
      >
        {text.back}
      </Button>
    </>
  );

  // CheckoutStep always says to choose a payment method, so it is used only when one will follow.
  if (shown?.status === "review" && !pending) {
    return (
      <CheckoutStep
        title={text.title}
        locale={locale}
        open={open}
        onOpenChange={close}
        busy={busy}
        disabled={false}
        trigger={null}
        hideTrigger
        returnFocusRef={returnRef}
        error={error}
      >
        {body}
      </CheckoutStep>
    );
  }
  return (
    <PlainStep
      title={text.title}
      description={!shown ? text.unavailable : pending ? text.pending : text.exempt}
      backLabel={text.back}
      open={open}
      onOpenChange={close}
      busy={busy}
      error={error}
      returnFocusRef={returnRef}
    >
      {body}
    </PlainStep>
  );
}
