import { useEffect, useRef } from "react";
import { Link } from "@tanstack/react-router";
import { BrandMark } from "@/components/brand/BrandMark";
import { Button } from "@/components/ui/button";
import { LOCALE_META, type SupportedLocale } from "@/lib/locale/types";

type AdminRefreshState = "checking" | "unavailable" | "verification";

const copy: Record<
  SupportedLocale,
  Record<AdminRefreshState, string> & { retry: string; verify: string }
> = {
  "ar-EG": {
    checking: "جارٍ التحقق من صلاحية الإدارة…",
    unavailable: "ماقدرناش نتأكد من صلاحية الإدارة مؤقتًا.",
    retry: "حاول تاني",
    verification: "محتاجين التحقق بخطوتين قبل ما تكمّل في الإدارة.",
    verify: "افتح التحقق في حسابك",
  },
  "ar-MSA": {
    checking: "جارٍ التحقق من صلاحية الإدارة…",
    unavailable: "تعذر التأكد من صلاحية الإدارة مؤقتًا.",
    retry: "أعد المحاولة",
    verification: "يلزم التحقق بخطوتين قبل المتابعة في الإدارة.",
    verify: "افتح التحقق في حسابك",
  },
  "ar-Gulf": {
    checking: "جارٍ التحقق من صلاحية الإدارة…",
    unavailable: "ما قدرنا نتأكد من صلاحية الإدارة مؤقتًا.",
    retry: "حاول مرة ثانية",
    verification: "نحتاج التحقق بخطوتين قبل ما تكمل في الإدارة.",
    verify: "افتح التحقق في حسابك",
  },
  en: {
    checking: "Checking administration access…",
    unavailable: "Administration access could not be confirmed for now.",
    retry: "Try again",
    verification: "Two-step verification is needed before you continue in administration.",
    verify: "Open verification in your account",
  },
};

const action =
  "mt-3 h-auto min-h-11 w-full whitespace-normal bg-foreground font-bold text-background hover:bg-foreground/90 sm:w-auto";

/** A second press this soon after the first is the same request. */
const SAME_PRESS_MS = 1000;

/**
 * Presentation only: says what is happening while an administrator's access is checked again.
 * It checks, fetches and protects nothing. The page decides the state, and what stays hidden.
 */
export function AdminRefreshNotice({
  locale,
  state,
  onRetry,
}: {
  locale: SupportedLocale;
  state: AdminRefreshState;
  /** The page is expected to answer by moving to "checking". */
  onRetry: () => void;
}) {
  const text = copy[locale];
  const { dir, lang } = LOCALE_META[locale];
  const card = useRef<HTMLDivElement>(null);
  const pressedAt = useRef<number | null>(null);

  useEffect(() => {
    // The pressed button is gone by now: keep a keyboard user in the same place.
    if (pressedAt.current !== null && document.activeElement === document.body) {
      card.current?.focus();
    }
    pressedAt.current = null;
  }, [state]);

  return (
    <div
      ref={card}
      tabIndex={-1}
      dir={dir}
      lang={lang}
      className="break-words rounded-xl border bg-muted/30 p-4 text-start text-sm"
    >
      <BrandMark className="mb-3 h-9" alt="" />
      {/* Always there, so that a change of state is read out. */}
      <div role="status">{state !== "unavailable" && <p>{text[state]}</p>}</div>
      {state === "unavailable" && (
        <>
          <p role="alert">{text.unavailable}</p>
          <Button
            type="button"
            className={action}
            onClick={(event) => {
              const last = pressedAt.current;
              if (last !== null && event.timeStamp - last < SAME_PRESS_MS) return;
              pressedAt.current = event.timeStamp;
              onRetry();
            }}
          >
            {text.retry}
          </Button>
        </>
      )}
      {state === "verification" && (
        <Button asChild className={action}>
          <Link to="/account" search={{ locale }} hash="admin-verification">
            {text.verify}
          </Link>
        </Button>
      )}
    </div>
  );
}
