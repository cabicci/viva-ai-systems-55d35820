import { useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/lib/locale/locale-context";
import { LOCALE_META, type SupportedLocale } from "@/lib/locale/types";
import {
  ActivatedCoursePath,
  type ActivatedCoursePathData,
  type ActivatedCoursePathSaved,
} from "./ActivatedCoursePath";

/** One reading of a beneficiary's own path, as the parent got it; it says whom it was read for. */
export type LibraryPathResult =
  | {
      contextKey: string;
      beneficiaryReference: string;
      status: "loading" | "error" | "absent";
    }
  | {
      contextKey: string;
      beneficiaryReference: string;
      status: "ready";
      path: ActivatedCoursePathData;
    };

type Copy = { loading: string; error: string; retry: string };
const copy: Record<SupportedLocale, Copy> = {
  "ar-EG": {
    loading: "بنقرا مسارك.",
    error: "ما قدرناش نقرا مسارك دلوقتي. ده مش معناه إن مكتبتك فاضية.",
    retry: "اقرا تاني",
  },
  "ar-MSA": {
    loading: "جارٍ قراءة مسارك.",
    error: "تعذّرت قراءة مسارك الآن. هذا لا يعني أن مكتبتك فارغة.",
    retry: "أعد القراءة",
  },
  "ar-Gulf": {
    loading: "نقرا مسارك.",
    error: "ما قدرنا نقرا مسارك الحين. هذا ما يعني إن مكتبتك فاضية.",
    retry: "اقرا مرة ثانية",
  },
  en: {
    loading: "Reading your path.",
    error: "We could not read your path just now. This does not mean your library is empty.",
    retry: "Read again",
  },
};

const isText = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";

/**
 * The reading line, or the failure with its button. While a reading asked for by that button is
 * on its way, the button stays where it is, held, so the keyboard focus and the page keep still.
 */
function Reading({
  locale,
  text,
  state,
  onRetry,
}: {
  locale: SupportedLocale;
  text: Copy;
  state: "reading" | "retrying" | "failed";
  onRetry: () => void;
}) {
  const held = state === "retrying";
  return (
    <section
      dir={LOCALE_META[locale].dir}
      aria-busy={state !== "failed"}
      className="min-w-0 space-y-3 rounded-xl border bg-muted/30 p-3 text-start text-sm [overflow-wrap:anywhere]"
    >
      <p
        role={state === "failed" ? "alert" : "status"}
        className={state === "failed" ? "font-medium" : "text-muted-foreground"}
      >
        {state === "failed" ? text.error : text.loading}
      </p>
      {state !== "reading" && (
        // Not `disabled`: the keyboard focus stays on it while the new reading is on its way.
        <Button
          type="button"
          variant="outline"
          className="h-auto min-h-11 w-full whitespace-normal aria-disabled:cursor-not-allowed aria-disabled:opacity-50 sm:w-auto"
          aria-disabled={held}
          onClick={() => {
            if (!held) onRetry();
          }}
        >
          {text.retry}
        </Button>
      )}
    </section>
  );
}

/**
 * Presentation only: the place of a beneficiary's own path in the library, through the four
 * states of reading it. It reads nothing itself; the lessons of the page around it do not depend
 * on it. A reading made for another context or beneficiary is never shown: until the parent hands
 * over one for the pair on screen, the quiet reading line stands in. No path hides this card
 * alone; a failed reading says so and offers another try, without saying the library is empty.
 * So does a reading that came back ready with a path that cannot be shown, with nothing of it.
 *
 * Focus is never taken on opening. After the learner asks for another reading, the button keeps
 * the focus while it waits; when the path replaces it, the focus goes to the card, unless the
 * learner has moved on to something else.
 */
export function LibraryPathSection({
  contextKey,
  beneficiaryReference,
  result,
  onOpenCourse,
  onSaveName,
  onRetry,
}: {
  /** The session context and beneficiary on screen now. */
  contextKey: string;
  beneficiaryReference: string;
  result: LibraryPathResult;
  onOpenCourse: (courseReference: string) => void;
  onSaveName: (
    pathReference: string,
    expectedRevision: number,
    name: string | null,
  ) => Promise<ActivatedCoursePathSaved>;
  /** Asked once per press after a failed reading, with nothing; not while that reading is awaited. */
  onRetry: () => void;
}) {
  const { locale } = useLocale();
  const text = Object.hasOwn(copy, locale) ? copy[locale] : undefined;
  const sound =
    text !== undefined &&
    isText(contextKey) &&
    isText(beneficiaryReference) &&
    typeof result === "object" &&
    result !== null &&
    isText(result.contextKey) &&
    isText(result.beneficiaryReference);
  // A reading for someone else is on its way out: nothing of it is used, not even its state.
  const current =
    sound &&
    result.contextKey === contextKey &&
    result.beneficiaryReference === beneficiaryReference;
  const status = !sound ? "none" : current ? result.status : "loading";
  const pair = sound ? JSON.stringify([contextKey, beneficiaryReference]) : "";

  // The pair for which the learner asked to read again, and whether that reading has begun. It
  // ends with the pair, with no path, or with the answer to that reading.
  const [asked, setAsked] = useState<{ pair: string; begun: boolean } | null>(null);
  if (asked !== null) {
    if (
      asked.pair !== pair ||
      status === "absent" ||
      status === "none" ||
      (asked.begun && status !== "loading")
    ) {
      setAsked(null);
    } else if (!asked.begun && status === "loading") {
      setAsked({ pair, begun: true });
    }
  }
  const view =
    status === "ready"
      ? "path"
      : status === "error"
        ? "failed"
        : status === "loading"
          ? asked?.pair === pair
            ? "retrying"
            : "reading"
          : "none";

  const card = useRef<HTMLDivElement>(null);
  // Set by a press on the button only, so opening the screen never moves the focus.
  const owed = useRef(false);
  useLayoutEffect(() => {
    if (!owed.current) return;
    // Focus is given back only when it is nowhere: a learner who moved elsewhere is left alone.
    const active = document.activeElement;
    const nowhere = active === null || active === document.body;
    if (view === "retrying" || view === "failed") {
      // The button may have been drawn anew in another place of the card.
      if (nowhere) card.current?.querySelector("button")?.focus({ preventScroll: true });
      if (view === "failed") owed.current = false;
      return;
    }
    owed.current = false;
    // The button is gone with the focus it held; the card that replaced it takes the focus.
    if (view === "path" && nowhere) card.current?.focus({ preventScroll: true });
  }, [view, pair]);

  if (!text || view === "none") return null;
  const retry = () => {
    owed.current = true;
    setAsked({ pair, begun: status === "loading" });
    onRetry();
  };

  return (
    <div
      ref={card}
      tabIndex={-1}
      className="min-w-0 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {view === "path" ? (
        <ActivatedCoursePath
          contextKey={contextKey}
          beneficiaryReference={beneficiaryReference}
          path={"path" in result ? result.path : null}
          onOpenCourse={onOpenCourse}
          onSaveName={onSaveName}
          unreadable={<Reading locale={locale} text={text} state="failed" onRetry={retry} />}
        />
      ) : (
        <Reading locale={locale} text={text} state={view} onRetry={retry} />
      )}
    </div>
  );
}
