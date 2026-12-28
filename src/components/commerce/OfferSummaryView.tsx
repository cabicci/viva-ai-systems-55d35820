import { useId } from "react";
import { useLocale } from "@/lib/locale/locale-context";
import type { SupportedLocale } from "@/lib/locale/types";

const FIELDS = [
  "status",
  "contents",
  "duration",
  "finalPrice",
  "discount",
  "freeScope",
  "timing",
] as const;
type Field = (typeof FIELDS)[number];

/** Ready to show, one entry per line; never read, compared or added up here. */
export type OfferTerms = Record<Field, readonly string[]>;

export type OfferSummary = {
  /** Shown too, since two offers may share a name and a price. */
  id: string;
  name: string;
  current: OfferTerms;
  proposed: OfferTerms;
  studentEffect: string;
  /** Reasons from the server. An empty list is not a promise that the offer can be saved. */
  conflicts: readonly string[];
};

const copy: Record<
  SupportedLocale,
  {
    title: string;
    note: string;
    updating: string;
    error: string;
    empty: string;
    id: string;
    current: string;
    proposed: string;
    effect: string;
    conflict: string;
    missing: string;
    field: Record<Field, string>;
  }
> = {
  "ar-EG": {
    title: "ملخص العروض",
    note: "الشاشة دي للمراجعة بس، ومش بتحفظ أي تغيير.",
    updating: "بنحدّث الملخص، استنى لحظة.",
    error: "ماقدرناش نعرض الملخص دلوقتي.",
    empty: "مفيش عروض للمراجعة.",
    id: "معرّف العرض",
    current: "الحالي",
    proposed: "المقترح",
    effect: "الأثر على الطالب",
    conflict: "فيه تعارض",
    missing: "غير مذكور",
    field: {
      status: "حالة العرض",
      contents: "العناصر",
      duration: "المدة",
      finalPrice: "السعر النهائي",
      discount: "الخصم",
      freeScope: "نطاق المجانية",
      timing: "التوقيت",
    },
  },
  "ar-MSA": {
    title: "ملخص العروض",
    note: "هذه الشاشة للمراجعة فقط، ولا تحفظ أي تغيير.",
    updating: "جارٍ تحديث الملخص، يُرجى الانتظار.",
    error: "تعذّر عرض الملخص الآن.",
    empty: "لا توجد عروض للمراجعة.",
    id: "معرّف العرض",
    current: "الحالي",
    proposed: "المقترح",
    effect: "الأثر على الطالب",
    conflict: "يوجد تعارض",
    missing: "غير مذكور",
    field: {
      status: "حالة العرض",
      contents: "العناصر",
      duration: "المدة",
      finalPrice: "السعر النهائي",
      discount: "الخصم",
      freeScope: "نطاق المجانية",
      timing: "التوقيت",
    },
  },
  "ar-Gulf": {
    title: "ملخص العروض",
    note: "هالشاشة للمراجعة بس، وما تحفظ أي تغيير.",
    updating: "نحدّث الملخص الحين، انتظر لحظة.",
    error: "ما قدرنا نعرض الملخص الحين.",
    empty: "ما فيه عروض للمراجعة.",
    id: "معرّف العرض",
    current: "الحالي",
    proposed: "المقترح",
    effect: "الأثر على الطالب",
    conflict: "فيه تعارض",
    missing: "غير مذكور",
    field: {
      status: "حالة العرض",
      contents: "العناصر",
      duration: "المدة",
      finalPrice: "السعر النهائي",
      discount: "الخصم",
      freeScope: "نطاق المجانية",
      timing: "التوقيت",
    },
  },
  en: {
    title: "Offer summary",
    note: "This screen is for review only and saves no change.",
    updating: "Updating the summary, one moment.",
    error: "We could not show the summary right now.",
    empty: "There are no offers to review.",
    id: "Offer ID",
    current: "Current",
    proposed: "Proposed",
    effect: "Effect on the student",
    conflict: "There is a conflict",
    missing: "Not stated",
    field: {
      status: "Offer status",
      contents: "Items",
      duration: "Duration",
      finalPrice: "Final price",
      discount: "Discount",
      freeScope: "What is free",
      timing: "Timing",
    },
  },
};

/** Blank text is said out loud instead of leaving a gap that looks like "nothing changes". */
function Lines({ lines, missing }: { lines: readonly string[]; missing: string }) {
  const filled = lines.filter((line) => line.trim());
  if (filled.length === 0) return <span className="text-muted-foreground">{missing}</span>;
  return filled.map((line, i) => (
    <span key={i} className="block">
      <bdi>{line}</bdi>
    </span>
  ));
}

/**
 * Presentation only, for the admin to read before anything is saved. Every term, effect and
 * conflict comes ready from the parent; nothing is calculated, judged, fetched or changed here.
 */
export function OfferSummaryView({
  state,
  offers,
}: {
  /** Anything but "ready" hides every offer, so old terms are never left on screen. */
  state: "ready" | "updating" | "error";
  offers: readonly OfferSummary[];
}) {
  const { locale } = useLocale();
  const text = copy[locale];
  const id = useId();
  const ready = state === "ready";

  return (
    <section
      aria-labelledby={`${id}-title`}
      aria-busy={state === "updating"}
      className="space-y-4 text-start"
    >
      <div className="space-y-1">
        <h2 id={`${id}-title`} className="text-lg font-bold">
          {text.title}
        </h2>
        <p className="text-sm text-muted-foreground">{text.note}</p>
      </div>
      {/* Stays mounted, so waiting, a failure and an empty list are announced. */}
      <p role="status" className={state === "error" ? "text-sm text-destructive" : "text-sm"}>
        {ready ? offers.length === 0 && text.empty : text[state]}
      </p>
      {ready &&
        offers.map((offer) => {
          const own = `${id}-${offer.id}`;
          return (
            <article
              key={offer.id}
              aria-labelledby={`${own}-name ${own}-id`}
              className="space-y-4 break-words rounded-2xl border bg-card p-4 text-sm"
            >
              <div>
                <h3 id={`${own}-name`} className="text-base font-bold">
                  <bdi>{offer.name}</bdi>
                </h3>
                <p id={`${own}-id`} className="text-muted-foreground">
                  {text.id}: <bdi>{offer.id}</bdi>
                </p>
              </div>
              {offer.conflicts.length > 0 && (
                <div className="space-y-1 rounded-xl border border-destructive p-3">
                  <h4 id={`${own}-conflict`} className="font-semibold text-destructive">
                    {text.conflict}
                  </h4>
                  <ul aria-labelledby={`${own}-conflict`} className="list-disc ps-5">
                    {offer.conflicts.map((reason, i) => (
                      <li key={i}>
                        <Lines lines={[reason]} missing={text.missing} />
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {/* The term sits above its two values, so they stay side by side on a phone too. */}
              <table aria-labelledby={`${own}-name`} className="w-full table-fixed text-start">
                <thead>
                  <tr>
                    <th scope="col" className="pb-2 pe-3 text-start font-bold">
                      {text.current}
                    </th>
                    <th scope="col" className="pb-2 text-start font-bold">
                      {text.proposed}
                    </th>
                  </tr>
                </thead>
                {FIELDS.map((field) => (
                  <tbody key={field} className="border-t">
                    <tr>
                      <th
                        scope="rowgroup"
                        colSpan={2}
                        className="pt-2 text-start text-xs font-medium text-muted-foreground"
                      >
                        {text.field[field]}
                      </th>
                    </tr>
                    <tr className="align-top">
                      <td className="pb-2 pe-3">
                        <Lines lines={offer.current[field]} missing={text.missing} />
                      </td>
                      <td className="pb-2">
                        <Lines lines={offer.proposed[field]} missing={text.missing} />
                      </td>
                    </tr>
                  </tbody>
                ))}
              </table>
              <div className="rounded-xl border bg-muted/30 p-3">
                <h4 className="font-semibold">{text.effect}</h4>
                <p>
                  <Lines lines={[offer.studentEffect]} missing={text.missing} />
                </p>
              </div>
            </article>
          );
        })}
    </section>
  );
}
