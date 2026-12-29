import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/lib/locale/locale-context";
import { type SupportedLocale } from "@/lib/locale/types";
import { OfferLineSavings } from "./OfferLineSavings";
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
  bundleDiscountText?: string;
  couponDiscountText?: string;
  /** Only for agreed renewals, including period and any later price after a limited coupon. */
  renewalPriceText?: string;
};

const isShown = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";

function visibleSavings(item: ChosenOfferItem, status: ChosenOfferData["status"]) {
  const hasOriginal = Boolean(item.priceBeforeText?.trim());
  return {
    bundleDiscountText: hasOriginal ? item.bundleDiscountText?.trim() || undefined : undefined,
    couponDiscountText: hasOriginal ? item.couponDiscountText?.trim() || undefined : undefined,
    renewalPriceText: status !== "exempt" ? item.renewalPriceText?.trim() || undefined : undefined,
  };
}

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
      /**
       * When a temporary offer stops being open for confirmation: date, time and UTC, ready to
       * show. It is the offer's end, not the end of any study period, and nothing here counts
       * down to it or compares it with the clock. Read only while the offer can be confirmed.
       */
      expiresText?: string;
      /**
       * Permanent curricula the server took out of the order because they are owned already.
       * Read only while the offer can still be confirmed; the learner must say they saw it.
       */
      excludedItems?: Array<{ id: string; name: string; beneficiaryName?: string }>;
      /** The server's word that the bundle discount is no longer what it was. */
      bundleChanged?: boolean;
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
    expires: string;
    changed: string;
    seen: string;
    confirm: string;
    confirmExempt: string;
    review: string;
    exempt: string;
    pending: string;
    unavailable: string;
    confirming: string;
    refused: string;
    excluded: string;
    owned: string;
    /** Around the beneficiary's name. */
    ownedBy: readonly [string, string];
    bundleChanged: string;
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
    expires: "العرض ده ساري لحد",
    changed: "العرض اتغير. راجع الملخص الجديد قبل ما تأكد.",
    seen: "راجعت الملخص الجديد",
    confirm: "أكّد اختيارك",
    confirmExempt: "أكّد من غير دفع",
    review: "اقرا التفاصيل قبل ما تأكد. الدفع خطوة تانية بعد التأكيد.",
    exempt: "إعفاء كامل: مش مطلوب منك دفع ولا وسيلة دفع.",
    pending: "اختيارك تحت المراجعة. مش محتاج تأكده تاني.",
    unavailable: "ماقدرناش نعرض اختيارك دلوقتي. ارجع لاختياراتك.",
    confirming: "بنبعت تأكيدك، استنى لحظة.",
    refused: "التأكيد ما اتقبلش. راجع اختيارك قبل ما تأكد تاني.",
    excluded: "اتشال من طلبك",
    owned: "المنهج عندك بالفعل",
    ownedBy: ["المنهج عند ", " بالفعل"],
    bundleChanged: "خصم التجميع اتغيّر بعد اللي اتشال. الإجمالي اللي تحت هو الجديد.",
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
    expires: "هذا العرض سارٍ حتى",
    changed: "تغيّر العرض. راجع الملخص الجديد قبل التأكيد.",
    seen: "راجعتُ الملخص الجديد",
    confirm: "تأكيد اختيارك",
    confirmExempt: "تأكيد دون دفع",
    review: "اقرأ التفاصيل قبل التأكيد. الدفع خطوة لاحقة بعد التأكيد.",
    exempt: "إعفاء كامل: لا يُطلب منك دفع ولا وسيلة دفع.",
    pending: "اختيارك قيد المراجعة. لا حاجة إلى تأكيده مرة أخرى.",
    unavailable: "تعذّر عرض اختيارك الآن. عُد إلى اختياراتك.",
    confirming: "جارٍ إرسال تأكيدك، يُرجى الانتظار.",
    refused: "لم يُقبل التأكيد. راجع اختيارك قبل التأكيد مرة أخرى.",
    excluded: "أُزيل من طلبك",
    owned: "المنهج لديك بالفعل",
    ownedBy: ["المنهج لدى ", " بالفعل"],
    bundleChanged: "تغيّر خصم التجميع بعد الإزالة. الإجمالي أدناه هو الجديد.",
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
    expires: "هالعرض ساري لين",
    changed: "العرض تغيّر. راجع الملخص الجديد قبل ما تأكد.",
    seen: "راجعت الملخص الجديد",
    confirm: "أكّد اختيارك",
    confirmExempt: "أكّد من دون دفع",
    review: "اقرأ التفاصيل قبل ما تأكد. الدفع خطوة ثانية بعد التأكيد.",
    exempt: "إعفاء كامل: ما ينطلب منك دفع ولا وسيلة دفع.",
    pending: "اختيارك تحت المراجعة. ما يحتاج تأكده مرة ثانية.",
    unavailable: "ما قدرنا نعرض اختيارك الحين. ارجع لاختياراتك.",
    confirming: "نرسل تأكيدك، انتظر لحظة.",
    refused: "التأكيد ما انقبل. راجع اختيارك قبل ما تأكد مرة ثانية.",
    excluded: "انشال من طلبك",
    owned: "المنهج عندك بالفعل",
    ownedBy: ["المنهج عند ", " بالفعل"],
    bundleChanged: "خصم التجميع تغيّر بعد اللي انشال. الإجمالي اللي تحت هو الجديد.",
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
    expires: "This offer is open until",
    changed: "The offer has changed. Review the new summary before you confirm.",
    seen: "I have reviewed the new summary",
    confirm: "Confirm your choice",
    confirmExempt: "Confirm without payment",
    review: "Read the details before you confirm. Payment is a separate step after that.",
    exempt: "Full exemption: no payment and no payment method is needed.",
    pending: "Your choice is under review. There is no need to confirm it again.",
    unavailable: "We could not show your choice right now. Go back to your choices.",
    confirming: "Sending your confirmation, one moment.",
    refused: "The confirmation was not accepted. Review your choice before confirming again.",
    excluded: "Removed from your order",
    owned: "You already have this curriculum",
    ownedBy: ["", " already has this curriculum"],
    bundleChanged: "The bundle discount changed after the removal. The total below is the new one.",
  },
};

/**
 * Takes the focus when the summary appears. Otherwise the dialog would start on its first button,
 * the confirmation, past the summary on a phone and one key press away from being sent unread.
 */
function SummaryHeading({
  id,
  step,
  children,
}: {
  id: string;
  /** A new value brings the learner back to the summary: what they had focused may be gone. */
  step: string;
  children: ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), [step]);
  return (
    <h3 ref={heading} id={id} tabIndex={-1} className="scroll-mt-40 font-bold">
      {children}
    </h3>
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
  // Only an offer that can still be confirmed says what was taken out of it.
  const confirmable = shown !== undefined && shown.status !== "pending";
  const excluded = (confirmable && Array.isArray(shown.excludedItems) ? shown.excludedItems : [])
    .filter((item) => isShown(item?.id) && isShown(item?.name))
    .map((item) => ({
      id: item.id,
      name: item.name.trim(),
      beneficiaryName: isShown(item.beneficiaryName) ? item.beneficiaryName.trim() : undefined,
    }));
  const bundleChanged = confirmable && shown.bundleChanged === true;
  const expires = confirmable && isShown(shown.expiresText) ? shown.expiresText.trim() : undefined;
  // Everything the learner reads, and nothing else: the same words in a new object are no change.
  const version =
    shown &&
    JSON.stringify([
      shown.reference,
      shown.status,
      shown.dueTodayText,
      shown.items.map((item) => [
        item.id,
        item.name,
        item.beneficiaryName || null,
        item.durationText,
        item.dateText,
        item.priceBeforeText || null,
        item.priceText,
        visibleSavings(item, shown.status),
      ]),
      excluded.map((item) => [item.id, item.name, item.beneficiaryName ?? null]),
      bundleChanged,
      expires ?? null,
    ]);
  const [refusedVersion, setRefusedVersion] = useState<string>();
  // `changed` holds until the review is closed, so an offer that comes back is looked at again too.
  const [view, setView] = useState({ open: false, version, changed: false, seen: false });
  if (view.open !== open) {
    setView({ open, version, changed: false, seen: false });
  } else if (view.version !== version) {
    // The first offer to arrive replaces nothing the learner has read.
    const replaced = view.changed || view.version !== undefined;
    setView({ open, version, changed: replaced, seen: false });
    setRefusedVersion(undefined);
  } else if ((shown?.changed || excluded.length > 0) && !view.changed) {
    // A removal is a change from the first time it is shown.
    setView({ ...view, changed: true });
  }
  const { seen } = view;
  const changed = view.changed && shown !== undefined && shown.status !== "pending";

  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<readonly string[]>([]);
  // State is too late for the second click of a double click.
  const locked = useRef(new Set<string>());
  const waiting = useRef(false);

  const isSent = shown !== undefined && sent.includes(shown.reference);
  const pending = shown?.status === "pending" || (isSent && !busy);
  const blocked = busy || isSent || (changed && !seen);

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

  const close = (value: boolean) => {
    if (!value) setRefusedVersion(undefined);
    onOpenChange(value);
  };
  const error = refusedVersion && refusedVersion === version ? text.refused : undefined;

  const body = (
    <div className="grid min-w-0 grid-cols-1 gap-4 [overflow-wrap:anywhere]">
      {shown && (
        <div className="min-w-0 space-y-3 break-words rounded-xl border bg-muted/30 p-3 text-sm">
          <SummaryHeading id={`${id}-items`} step={pending ? "pending" : "review"}>
            {text.items}
          </SummaryHeading>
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
                <OfferLineSavings {...visibleSavings(item, shown.status)} />
              </li>
            ))}
          </ul>
          {(excluded.length > 0 || bundleChanged) && (
            <div className="space-y-1 border-t pt-3">
              {excluded.length > 0 && (
                <>
                  <p id={`${id}-excluded`} className="font-bold">
                    {text.excluded}
                  </p>
                  <ul aria-labelledby={`${id}-excluded`} className="space-y-1">
                    {excluded.map((item, index) => (
                      <li key={`${index}:${item.id}`}>
                        <bdi className="font-medium">{item.name}</bdi>:{" "}
                        {item.beneficiaryName ? (
                          <>
                            {text.ownedBy[0]}
                            <bdi>{item.beneficiaryName}</bdi>
                            {text.ownedBy[1]}
                          </>
                        ) : (
                          text.owned
                        )}
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {bundleChanged && <p>{text.bundleChanged}</p>}
            </div>
          )}
          <div className="space-y-1 border-t pt-3">
            <p>
              {text.dueToday}: <bdi className="text-base font-bold">{shown.dueTodayText}</bdi>
            </p>
            {expires && (
              <p>
                {text.expires}: <bdi className="font-medium">{expires}</bdi>
              </p>
            )}
          </div>
        </div>
      )}
      {/* Stays mounted, so a change and waiting are announced. */}
      <p role="status" className="text-sm">
        {busy
          ? text.confirming
          : pending
            ? // Already on screen as the description, which is not announced when it changes.
              isSent && <span className="sr-only">{text.pending}</span>
            : changed
              ? text.changed
              : null}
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
                onChange={(e) => setView({ ...view, seen: e.target.checked })}
              />
              {text.seen}
            </label>
          )}
          {/* Not `disabled`: that would drop the keyboard focus in the middle of the dialog. */}
          <Button
            type="button"
            aria-disabled={blocked}
            className="h-auto min-h-11 w-full min-w-0 whitespace-normal py-2 bg-foreground font-bold text-background aria-disabled:cursor-not-allowed aria-disabled:border aria-disabled:border-dashed aria-disabled:border-muted-foreground aria-disabled:bg-muted aria-disabled:font-medium aria-disabled:text-muted-foreground aria-disabled:shadow-none"
            onClick={() => void confirm()}
          >
            {shown.status === "exempt" ? text.confirmExempt : text.confirm}
          </Button>
        </>
      )}
      <Button
        type="button"
        variant="outline"
        className="h-auto min-h-11 w-full min-w-0 whitespace-normal py-2"
        disabled={busy}
        onClick={() => close(false)}
      >
        {text.back}
      </Button>
    </div>
  );

  return (
    <CheckoutStep
      title={text.title}
      wording={{
        description: !shown
          ? text.unavailable
          : pending
            ? text.pending
            : shown.status === "exempt"
              ? text.exempt
              : text.review,
        closeLabel: text.back,
      }}
      locale={locale}
      open={open}
      onOpenChange={close}
      busy={busy}
      disabled={false}
      trigger={null}
      hideTrigger
      returnFocusRef={returnFocusRef}
      error={error}
    >
      {body}
    </CheckoutStep>
  );
}
