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

const copy: Record<SupportedLocale, { loading: string; error: string; retry: string }> = {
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
 * Presentation only: the place of a beneficiary's own path in the library, through the four
 * states of reading it. It reads nothing itself; the lessons of the page around it do not depend
 * on it. A reading made for another context or beneficiary is never shown: until the parent hands
 * over one for the pair on screen, the quiet reading line stands in. No path hides this card
 * alone; a failed reading says so and offers another try, without saying the library is empty.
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
  /** Asked once per press after a failed reading, with nothing. */
  onRetry: () => void;
}) {
  const { locale } = useLocale();
  const text = Object.hasOwn(copy, locale) ? copy[locale] : undefined;
  if (!text || !isText(contextKey) || !isText(beneficiaryReference)) return null;
  if (typeof result !== "object" || result === null) return null;
  if (!isText(result.contextKey) || !isText(result.beneficiaryReference)) return null;

  // A reading for someone else is on its way out: nothing of it is used, not even its state.
  const current =
    result.contextKey === contextKey && result.beneficiaryReference === beneficiaryReference;
  const status = current ? result.status : "loading";

  if (status === "ready") {
    return (
      <ActivatedCoursePath
        contextKey={contextKey}
        beneficiaryReference={beneficiaryReference}
        path={"path" in result ? result.path : null}
        onOpenCourse={onOpenCourse}
        onSaveName={onSaveName}
      />
    );
  }
  if (status === "loading") {
    return (
      <section
        dir={LOCALE_META[locale].dir}
        aria-busy="true"
        className="min-w-0 rounded-xl border bg-muted/30 p-3 text-start text-sm [overflow-wrap:anywhere]"
      >
        <p role="status" className="text-muted-foreground">
          {text.loading}
        </p>
      </section>
    );
  }
  if (status === "error") {
    return (
      <section
        dir={LOCALE_META[locale].dir}
        className="min-w-0 space-y-3 rounded-xl border bg-muted/30 p-3 text-start text-sm [overflow-wrap:anywhere]"
      >
        <p role="alert" className="font-medium">
          {text.error}
        </p>
        <Button
          type="button"
          variant="outline"
          className="h-auto min-h-11 w-full whitespace-normal sm:w-auto"
          onClick={() => onRetry()}
        >
          {text.retry}
        </Button>
      </section>
    );
  }
  // No path, or a state this card does not know: the card alone is left out.
  return null;
}
