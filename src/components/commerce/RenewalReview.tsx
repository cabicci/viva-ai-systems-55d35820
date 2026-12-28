import { useId } from "react";
import { BrandMark } from "@/components/brand/BrandMark";
import { useLocale } from "@/lib/locale/locale-context";
import type { SupportedLocale } from "@/lib/locale/types";

/** Names one reading of one renewal. All three are compared only, never shown. */
export type RenewalReviewScope = {
  /** Changes with the family or the account. */
  context: string;
  reference: string;
  /** Changes with every new reading. */
  cycle: string;
};

/** The server's word only. There is no place here for an amount or for what is being looked into. */
export type RenewalReviewReading = RenewalReviewScope & {
  /** "waiting" while the renewal waits for an earlier operation to be reviewed. */
  review: "waiting" | "settled";
  /** True only once it is confirmed that the learner may go on now. Anything else says nothing. */
  currentAccess?: boolean;
};

const copy: Record<SupportedLocale, { title: string; waiting: string; access: string }> = {
  "ar-EG": {
    title: "تجديدك مستني المراجعة",
    waiting: "بنراجع عملية سابقة، والتجديد مستني نتيجة المراجعة.",
    access: "تقدر تكمّل دروسك المتاحة ليك دلوقتي.",
  },
  "ar-MSA": {
    title: "تجديدك بانتظار المراجعة",
    waiting: "نراجع عملية سابقة، والتجديد بانتظار نتيجة المراجعة.",
    access: "يمكنك متابعة دروسك المتاحة لك حاليًا.",
  },
  "ar-Gulf": {
    title: "تجديدك ينتظر المراجعة",
    waiting: "نراجع عملية سابقة، والتجديد ينتظر نتيجة المراجعة.",
    access: "تقدر تكمل دروسك المتاحة لك الحين.",
  },
  en: {
    title: "Your renewal is waiting for a review",
    waiting: "We are reviewing an earlier operation, and the renewal waits for the result.",
    access: "You can go on with the lessons that are open to you now.",
  },
};

const isCurrent = (reading: RenewalReviewScope, current: RenewalReviewScope) =>
  current.context !== "" &&
  current.reference !== "" &&
  current.cycle !== "" &&
  reading.context === current.context &&
  reading.reference === current.reference &&
  reading.cycle === current.cycle;

/**
 * Presentation only: tells a learner that a renewal waits for a review. It neither opens nor closes
 * a lesson. Without a confirmed current access it is silent about access, which does not mean that
 * the access ended; once the review is settled it is silent altogether, whatever the result.
 */
export function RenewalReview({
  current,
  reading,
}: {
  current?: RenewalReviewScope;
  /** Leave out while waiting for it, or when it could not be read. */
  reading?: RenewalReviewReading;
}) {
  const { locale } = useLocale();
  const text = copy[locale];
  const id = useId();
  const shown =
    current && reading && isCurrent(reading, current) && reading.review === "waiting"
      ? reading
      : undefined;

  return (
    // Always there, so that a late answer is read out.
    <div role="status">
      {shown && (
        <section
          aria-labelledby={id}
          className="space-y-2 break-words rounded-xl border bg-muted/30 p-4 text-start text-sm"
        >
          <BrandMark className="h-9" alt="" />
          <h2 id={id} className="text-base font-bold">
            {text.title}
          </h2>
          <p>{text.waiting}</p>
          {shown.currentAccess === true && <p className="font-medium">{text.access}</p>}
        </section>
      )}
    </div>
  );
}
