import { useId } from "react";
import { useLocale } from "@/lib/locale/locale-context";
import type { SupportedLocale } from "@/lib/locale/types";

/**
 * Dates come ready to read, in Cairo time and in the language on screen; they are never read,
 * compared or worked out here.
 */
export type AccessRightKind = "monthly" | "yearly" | "assistant_monthly" | "permanent_course";

export type AccessDatesItem = {
  /** Stable id; names may repeat. */
  id: string;
  name: string;
  beneficiaryName?: string;
  /**
   * What kind of right this is, as the server says. Left out, the item reads as it always did.
   * A kind that does not fit the status puts the item under review: no promise and no dates.
   */
  rightKind?: AccessRightKind;
} & (
  | { status: "temporary"; startText: string; endText: string }
  | { status: "permanent"; startText: string }
  /** Held back by a free period. The start is the subscription's own, not the pause's. */
  | { status: "paused"; startText?: string }
  | { status: "review" }
);

const copy: Record<
  SupportedLocale,
  {
    title: string;
    cairo: string;
    beneficiary: string;
    start: string;
    end: string;
    status: Record<AccessDatesItem["status"], string>;
  }
> = {
  "ar-EG": {
    title: "مواعيد اشتراكك",
    cairo: "كل المواعيد بتوقيت القاهرة.",
    beneficiary: "لمين",
    start: "بداية الاشتراك",
    end: "نهاية الاشتراك",
    status: {
      temporary: "اشتراك لمدة محددة.",
      permanent: "اشتراك دائم، من غير تاريخ نهاية.",
      paused: "متوقف مؤقتًا لأن فيه فترة مجانية. تاريخ النهاية لسه ما اتحددش.",
      review: "تحت المراجعة. المواعيد لسه ما اتأكدتش.",
    },
  },
  "ar-MSA": {
    title: "مواعيد اشتراكك",
    cairo: "جميع المواعيد بتوقيت القاهرة.",
    beneficiary: "المستفيد",
    start: "بداية الاشتراك",
    end: "نهاية الاشتراك",
    status: {
      temporary: "اشتراك لمدة محددة.",
      permanent: "اشتراك دائم، بلا تاريخ نهاية.",
      paused: "متوقف مؤقتًا بسبب فترة مجانية. لم يُحدَّد تاريخ النهاية بعد.",
      review: "قيد المراجعة. لم تتأكد المواعيد بعد.",
    },
  },
  "ar-Gulf": {
    title: "مواعيد اشتراكك",
    cairo: "كل المواعيد بتوقيت القاهرة.",
    beneficiary: "لمين",
    start: "بداية الاشتراك",
    end: "نهاية الاشتراك",
    status: {
      temporary: "اشتراك لمدة محددة.",
      permanent: "اشتراك دائم، من دون تاريخ نهاية.",
      paused: "متوقف مؤقتًا لأن فيه فترة مجانية. تاريخ النهاية ما تحدد للحين.",
      review: "تحت المراجعة. المواعيد ما تأكدت للحين.",
    },
  },
  en: {
    title: "Your subscription dates",
    cairo: "All dates are in Cairo time.",
    beneficiary: "For",
    start: "Subscription starts",
    end: "Subscription ends",
    status: {
      temporary: "Subscription for a set period.",
      permanent: "Permanent subscription, with no end date.",
      paused: "Paused because of a free period. The end date is not set yet.",
      review: "Under review. The dates are not confirmed yet.",
    },
  },
};

const kindCopy: Record<
  SupportedLocale,
  {
    kind: Record<AccessRightKind, string>;
    /** Replaces the title when every item is a bought curriculum. */
    title: string;
    start: string;
    purchased: string;
    difference: string;
  }
> = {
  "ar-EG": {
    kind: {
      monthly: "اشتراك شهري",
      yearly: "اشتراك سنوي",
      assistant_monthly: "المساعد: اشتراك شهري",
      permanent_course: "منهج دائم (شراء)",
    },
    title: "مواعيد دخولك",
    start: "بداية الدخول",
    purchased: "شراء دائم، من غير تاريخ نهاية.",
    difference: "المنهج الدائم شراء لمرة واحدة ومالوش تاريخ نهاية، أما الاشتراك فبيكون لمدة.",
  },
  "ar-MSA": {
    kind: {
      monthly: "اشتراك شهري",
      yearly: "اشتراك سنوي",
      assistant_monthly: "المساعد: اشتراك شهري",
      permanent_course: "منهج دائم (شراء)",
    },
    title: "مواعيد دخولك",
    start: "بداية الدخول",
    purchased: "شراء دائم، بلا تاريخ نهاية.",
    difference: "المنهج الدائم شراء لمرة واحدة بلا تاريخ نهاية، أما الاشتراك فيكون لمدة.",
  },
  "ar-Gulf": {
    kind: {
      monthly: "اشتراك شهري",
      yearly: "اشتراك سنوي",
      assistant_monthly: "المساعد: اشتراك شهري",
      permanent_course: "منهج دائم (شراء)",
    },
    title: "مواعيد دخولك",
    start: "بداية الدخول",
    purchased: "شراء دائم، من دون تاريخ نهاية.",
    difference: "المنهج الدائم شراء لمرة وحدة ومن دون تاريخ نهاية، أما الاشتراك فيكون لمدة.",
  },
  en: {
    kind: {
      monthly: "Monthly subscription",
      yearly: "Yearly subscription",
      assistant_monthly: "Assistant: monthly subscription",
      permanent_course: "Permanent curriculum (purchase)",
    },
    title: "Your access dates",
    start: "Access starts",
    purchased: "Permanent purchase, with no end date.",
    difference:
      "A permanent curriculum is bought once and has no end date. A subscription runs for a period.",
  },
};

/** The kind when it is one of the four; anything else reads as no kind at all. */
const kindOf = (item: AccessDatesItem): AccessRightKind | undefined =>
  typeof item.rightKind === "string" && Object.hasOwn(kindCopy.en.kind, item.rightKind)
    ? item.rightKind
    : undefined;

/** A bought curriculum is permanent and a subscription is not; under review, either may be. */
const fits = (kind: AccessRightKind, status: AccessDatesItem["status"]) =>
  status === "review" || (kind === "permanent_course") === (status === "permanent");

/** A kind and a status that disagree are shown as under review, never guessed at. */
const shownAs = (item: AccessDatesItem): AccessDatesItem => {
  const kind = kindOf(item);
  return kind && !fits(kind, item.status)
    ? { id: item.id, name: item.name, beneficiaryName: item.beneficiaryName, status: "review" }
    : item;
};

/** Only the dates that belong to the state, even if the parent sends more. */
const datesOf = (item: AccessDatesItem): { startText?: string; endText?: string } => {
  switch (item.status) {
    case "temporary":
      return { startText: item.startText, endText: item.endText };
    case "permanent":
    case "paused":
      return { startText: item.startText };
    case "review":
      return {};
  }
};

/**
 * Presentation only: shows when each subscription starts and ends, in the parent's order. It says
 * nothing about renewing or paying, and shows nothing at all when there are no items.
 */
export function AccessDates({ items }: { items: readonly AccessDatesItem[] }) {
  const { locale } = useLocale();
  const text = copy[locale];
  const kindText = kindCopy[locale];
  const id = useId();
  if (items.length === 0) return null;
  const shown = items.map(shownAs);
  const bought = (item: AccessDatesItem) =>
    kindOf(item) === "permanent_course" && item.status === "permanent";

  return (
    <section
      aria-labelledby={`${id}-title`}
      className="space-y-3 break-words rounded-xl border bg-muted/30 p-3 text-start text-sm"
    >
      <h2 id={`${id}-title`} className="text-base font-bold">
        {shown.every(bought) ? kindText.title : text.title}
      </h2>
      {/* Before the dates, so it is known by the time they are read out. */}
      {shown.some((item) => datesOf(item).startText) && (
        <p className="text-muted-foreground">{text.cairo}</p>
      )}
      <ul aria-labelledby={`${id}-title`} className="space-y-2">
        {shown.map((item) => {
          const { startText, endText } = datesOf(item);
          const kind = kindOf(item);
          return (
            <li key={item.id} className="space-y-1 rounded-md border bg-background p-3">
              <p className="font-bold">
                <bdi>{item.name}</bdi>
              </p>
              {item.beneficiaryName && (
                <p>
                  {text.beneficiary}: <bdi>{item.beneficiaryName}</bdi>
                </p>
              )}
              {kind && <p className="font-medium">{kindText.kind[kind]}</p>}
              <p className="text-muted-foreground">
                {bought(item) ? kindText.purchased : text.status[item.status]}
              </p>
              {startText && (
                <p>
                  {bought(item) ? kindText.start : text.start}:{" "}
                  <bdi className="font-medium">{startText}</bdi>
                </p>
              )}
              {endText && (
                <p>
                  {text.end}: <bdi className="font-medium">{endText}</bdi>
                </p>
              )}
            </li>
          );
        })}
      </ul>
      {shown.some(bought) && <p className="text-muted-foreground">{kindText.difference}</p>}
    </section>
  );
}
