import { useId } from "react";
import { useLocale } from "@/lib/locale/locale-context";
import type { SupportedLocale } from "@/lib/locale/types";

export type RenewalBreakdownItem = {
  /** Stable id; names may repeat. */
  id: string;
  name: string;
  /** Ready to show; never read, compared or added up here. */
  priceText: string;
  dateText: string;
  /** Set by the parent only when the renewal price really differs from the one agreed before. */
  priceChanged?: boolean;
  /** For a stopped renewal only: the server's last day of access, if it sent one. */
  availableUntilText?: string;
  status: "confirmed" | "stopped" | "needsConsent" | "permanent";
};

const copy: Record<
  SupportedLocale,
  {
    title: string;
    paymentTitle: string;
    updating: string;
    error: string;
    dueNow: string;
    later: string;
    access: string;
    separate: string;
    date: string;
    price: string;
    newPrice: string;
    availableUntil: string;
    newPriceConsent: string;
    status: Record<RenewalBreakdownItem["status"], string>;
  }
> = {
  "ar-EG": {
    title: "ملخص الدفع والتجديد",
    paymentTitle: "ملخص الدفع",
    updating: "بنحدّث الملخص، استنى لحظة.",
    error: "ماقدرناش نعرض الملخص دلوقتي.",
    dueNow: "إجمالي الطلب",
    later: "التجديد بعد كده",
    access: "مدة الوصول",
    separate: "مبالغ التجديد خارج إجمالي الطلب.",
    date: "موعد التجديد",
    price: "سعر التجديد",
    newPrice: "السعر الجديد",
    availableUntil: "متاح لغاية",
    newPriceConsent: "مش هيتجدد غير لو وافقت على السعر الجديد.",
    status: {
      confirmed: "التجديد مؤكد في موعده.",
      stopped: "التجديد متوقف، ومش هيتجدد تلقائيًا.",
      needsConsent: "مش هيتجدد غير لو وافقت على سعر التجديد.",
      permanent: "مدة الوصول: دائمة.",
    },
  },
  "ar-MSA": {
    title: "ملخص الدفع والتجديد",
    paymentTitle: "ملخص الدفع",
    updating: "جارٍ تحديث الملخص، يُرجى الانتظار.",
    error: "تعذّر عرض الملخص الآن.",
    dueNow: "إجمالي الطلب",
    later: "التجديد لاحقًا",
    access: "مدة الوصول",
    separate: "مبالغ التجديد خارج إجمالي الطلب.",
    date: "موعد التجديد",
    price: "سعر التجديد",
    newPrice: "السعر الجديد",
    availableUntil: "متاح حتى",
    newPriceConsent: "لن يُجدَّد إلا إذا وافقت على السعر الجديد.",
    status: {
      confirmed: "التجديد مؤكد في موعده.",
      stopped: "التجديد متوقف، ولن يُجدَّد تلقائيًا.",
      needsConsent: "لن يُجدَّد إلا إذا وافقت على سعر التجديد.",
      permanent: "مدة الوصول: دائمة.",
    },
  },
  "ar-Gulf": {
    title: "ملخص الدفع والتجديد",
    paymentTitle: "ملخص الدفع",
    updating: "نحدّث الملخص الحين، انتظر لحظة.",
    error: "ما قدرنا نعرض الملخص الحين.",
    dueNow: "إجمالي الطلب",
    later: "التجديد بعدين",
    access: "مدة الوصول",
    separate: "مبالغ التجديد خارج إجمالي الطلب.",
    date: "موعد التجديد",
    price: "سعر التجديد",
    newPrice: "السعر الجديد",
    availableUntil: "متاح لغاية",
    newPriceConsent: "ما راح يتجدد إلا إذا وافقت على السعر الجديد.",
    status: {
      confirmed: "التجديد مؤكد في موعده.",
      stopped: "التجديد متوقف، وما راح يتجدد تلقائيًا.",
      needsConsent: "ما راح يتجدد إلا إذا وافقت على سعر التجديد.",
      permanent: "مدة الوصول: دائمة.",
    },
  },
  en: {
    title: "Payment and renewal summary",
    paymentTitle: "Payment summary",
    updating: "Updating the summary, one moment.",
    error: "We could not show the summary right now.",
    dueNow: "Order total",
    later: "Later renewals",
    access: "Length of access",
    separate: "Renewal amounts are outside the order total.",
    date: "Renewal date",
    price: "Renewal price",
    newPrice: "New price",
    availableUntil: "Available until",
    newPriceConsent: "It will not renew unless you agree to the new price.",
    status: {
      confirmed: "Renewal is confirmed for its date.",
      stopped: "Renewal is stopped and will not happen automatically.",
      needsConsent: "It will not renew unless you agree to the renewal price.",
      permanent: "Length of access: permanent.",
    },
  },
};

/**
 * Presentation only: every amount, date and state comes ready from the parent and is shown in the
 * parent's order. A stopped or permanent course shows no renewal amount or date, even if one is sent.
 */
export function RenewalBreakdown({
  state,
  discountLines = [],
  dueNowText,
  items,
}: {
  /** Anything but "ready" hides all amounts, so an old summary is never left on screen. */
  state: "ready" | "updating" | "error";
  /** Ready discount texts, shown just above the order total; a line may say it does not apply. */
  discountLines?: readonly string[];
  /** The order total, ready to show; always shown when ready, whatever the discount lines say. */
  dueNowText: string;
  items: readonly RenewalBreakdownItem[];
}) {
  const { locale } = useLocale();
  const text = copy[locale];
  const id = useId();
  const ready = state === "ready";
  // Permanent courses alone: renewing is then not mentioned at all.
  const onlyPermanent =
    ready && items.length > 0 && items.every((item) => item.status === "permanent");
  const renews = (item: RenewalBreakdownItem) =>
    item.status === "confirmed" || item.status === "needsConsent";

  return (
    <section
      aria-labelledby={`${id}-title`}
      aria-busy={state === "updating"}
      className="space-y-3 break-words rounded-xl border bg-muted/30 p-3 text-start text-sm"
    >
      <h2 id={`${id}-title`} className="text-base font-bold">
        {onlyPermanent ? text.paymentTitle : text.title}
      </h2>
      {ready &&
        discountLines.map((line, i) => (
          <p key={i}>
            <bdi>{line}</bdi>
          </p>
        ))}
      {/* Stays mounted, so a new total or a failure is announced. */}
      <p role="status" className={state === "error" ? "text-destructive" : undefined}>
        {ready ? (
          <>
            {text.dueNow}: <bdi className="text-base font-bold">{dueNowText}</bdi>
          </>
        ) : (
          text[state]
        )}
      </p>
      {ready && items.length > 0 && (
        <div className="space-y-2 border-t pt-3">
          {!onlyPermanent && <h3 className="font-semibold">{text.later}</h3>}
          {items.some(renews) && <p className="text-muted-foreground">{text.separate}</p>}
          <ul aria-label={onlyPermanent ? text.access : text.later} className="space-y-2">
            {items.map((item) => (
              <li key={item.id} className="space-y-1 rounded-md border bg-background p-3">
                <p className="font-medium">
                  <bdi>{item.name}</bdi>
                </p>
                {renews(item) && (
                  <>
                    <p>
                      {text.date}: <bdi>{item.dateText}</bdi>
                    </p>
                    <p>
                      {item.priceChanged ? text.newPrice : text.price}: <bdi>{item.priceText}</bdi>
                    </p>
                  </>
                )}
                <p className="text-muted-foreground">
                  {item.status === "needsConsent" && item.priceChanged
                    ? text.newPriceConsent
                    : text.status[item.status]}
                </p>
                {item.status === "stopped" && item.availableUntilText && (
                  <p>
                    {text.availableUntil}: <bdi>{item.availableUntilText}</bdi>
                  </p>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
