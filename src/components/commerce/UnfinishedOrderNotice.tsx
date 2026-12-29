import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/lib/locale/locale-context";
import { LOCALE_META, type SupportedLocale } from "@/lib/locale/types";

/** The trusted parent's word that this learner has an unfinished order of their own for the pick. */
export type UnfinishedOrderNoticeResult = {
  /** The session context this answer was read for. */
  contextKey: string;
  status: "ownOpen";
};

type Copy = { title: string; line: string; review: string; opening: string };
const copy: Record<SupportedLocale, Copy> = {
  "ar-EG": {
    title: "عندك طلب لسه ما خلصش",
    line: "راجع حالة طلبك الأول قبل ما تدفع.",
    review: "شوف حالة الطلب",
    opening: "بنفتح حالة الطلب…",
  },
  "ar-MSA": {
    title: "لديك طلب لم يكتمل بعد",
    line: "راجع حالة طلبك الأول قبل أن تدفع.",
    review: "اعرض حالة الطلب",
    opening: "جارٍ فتح حالة الطلب…",
  },
  "ar-Gulf": {
    title: "عندك طلب للحين ما خلص",
    line: "راجع حالة طلبك الأول قبل ما تدفع.",
    review: "شوف حالة الطلب",
    opening: "جاري فتح حالة الطلب…",
  },
  en: {
    title: "You have an order that is not finished yet",
    line: "Check the status of your first order before you pay.",
    review: "See the order status",
    opening: "Opening the order status…",
  },
};

const isText = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";

/** Only the two expected parts, and nothing beside them: more than that is not this answer. */
function holds(result: unknown, contextKey: unknown): boolean {
  if (!isText(contextKey) || typeof result !== "object" || result === null) return false;
  if (Array.isArray(result)) return false;
  const keys = Object.keys(result);
  if (keys.length !== 2 || !keys.includes("contextKey") || !keys.includes("status")) return false;
  const given = result as Partial<UnfinishedOrderNoticeResult>;
  return given.contextKey === contextKey && given.status === "ownOpen";
}

function Notice({ text, dir, onReview }: { text: Copy; dir: "rtl" | "ltr"; onReview: () => void }) {
  const id = useId();
  const [asked, setAsked] = useState(false);
  return (
    <section
      dir={dir}
      aria-labelledby={`${id}-title`}
      className="min-w-0 space-y-2 rounded-xl border bg-muted/30 p-3 text-start text-sm [overflow-wrap:anywhere]"
    >
      <h2 id={`${id}-title`} className="text-base font-bold">
        {text.title}
      </h2>
      <p id={`${id}-line`}>{text.line}</p>
      {/* Not `disabled`: the keyboard focus stays where it is while the parent answers. */}
      <Button
        type="button"
        className="h-auto min-h-11 w-full whitespace-normal focus-visible:ring-2 aria-disabled:cursor-not-allowed aria-disabled:opacity-60 sm:w-auto"
        aria-disabled={asked}
        aria-describedby={`${id}-line`}
        onClick={() => {
          if (asked) return;
          setAsked(true);
          onReview();
        }}
      >
        {text.review}
      </Button>
      <p role="status" className={asked ? "text-muted-foreground" : "sr-only"}>
        {asked ? text.opening : ""}
      </p>
    </section>
  );
}

/**
 * Presentation only: when a learner picks again something they already have an unfinished order
 * for, it says so and sends them to that order's status before paying. One button asks the parent,
 * once per context, to show the status; after the press it says it is opening and takes no second
 * press. It shows no number, name, provider or link, and nothing of anyone else's. It is shown
 * only for the parent's own answer for this context: another context, another status, a part
 * missing or anything added to the answer shows nothing at all. It opens no route of its own.
 */
export function UnfinishedOrderNotice({
  contextKey,
  result,
  onReview,
}: {
  /** The session context on screen now. */
  contextKey: string;
  result: UnfinishedOrderNoticeResult;
  /** Asked with nothing, once per context, when the learner wants the order's status. */
  onReview: () => void;
}) {
  const { locale } = useLocale();
  const text = Object.hasOwn(copy, locale) ? copy[locale] : undefined;
  if (!text || !holds(result, contextKey)) return null;
  return <Notice key={contextKey} text={text} dir={LOCALE_META[locale].dir} onReview={onReview} />;
}
