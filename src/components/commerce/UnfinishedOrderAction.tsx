import { useEffect, useRef, useState } from "react";
import { useLocale } from "@/lib/locale/locale-context";
import { LOCALE_META, type SupportedLocale } from "@/lib/locale/types";
import { UnfinishedOrderNotice, type UnfinishedOrderNoticeResult } from "./UnfinishedOrderNotice";

/** What the parent found when it opened the learner's unfinished order. */
export type UnfinishedOrderOutcome = "one" | "many" | "closed";

const notOpened: Record<SupportedLocale, string> = {
  "ar-EG": "ما فتحناش الطلب. تقدر تجرّب تاني.",
  "ar-MSA": "لم نفتح الطلب. يمكنك المحاولة مرة أخرى.",
  "ar-Gulf": "ما فتحنا الطلب. تقدر تجرّب مرة ثانية.",
  en: "We did not open the order. You can try again.",
};

const outcomes: readonly unknown[] = ["one", "many", "closed"];

/** The same answer the notice accepts; anything else leaves nothing mounted to hear a late reply. */
function holds(result: unknown, contextKey: unknown): boolean {
  if (typeof contextKey !== "string" || contextKey.trim() === "") return false;
  if (typeof result !== "object" || result === null || Array.isArray(result)) return false;
  const keys = Object.keys(result);
  if (keys.length !== 2 || !keys.includes("contextKey") || !keys.includes("status")) return false;
  const given = result as Partial<UnfinishedOrderNoticeResult>;
  return given.contextKey === contextKey && given.status === "ownOpen";
}

type Props = {
  /** The session context on screen now. */
  contextKey: string;
  result: UnfinishedOrderNoticeResult;
  /** The parent opens the order's status with a reference only it holds, and says what it found. */
  open: () => Promise<UnfinishedOrderOutcome | "failed">;
  /** Told once, for the context that asked, when the parent found one, many or none still open. */
  onOutcome: (outcome: UnfinishedOrderOutcome) => void;
};

function Action({
  contextKey,
  result,
  open,
  onOutcome,
  text,
  dir,
}: Props & { text: string; dir: "rtl" | "ltr" }) {
  const frame = useRef<HTMLDivElement>(null);
  const here = useRef(false);
  const waiting = useRef(false);
  // Each failed try shows the notice afresh, which is what lets its one button be pressed again.
  const [tries, setTries] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  // The fresh notice has a new button: keep the keyboard on it instead of dropping to the page.
  useEffect(() => {
    if (tries > 0) frame.current?.querySelector("button")?.focus();
  }, [tries]);

  const review = () => {
    if (waiting.current) return;
    waiting.current = true;
    setFailed(false);
    const fail = () => {
      if (!here.current) return;
      waiting.current = false;
      setFailed(true);
      setTries((count) => count + 1);
    };
    // `then` first, so an `open` that throws at once is a failure like any other.
    Promise.resolve()
      .then(() => open())
      .then((outcome) => {
        if (!here.current) return;
        if (!outcomes.includes(outcome)) return fail();
        onOutcome(outcome as UnfinishedOrderOutcome);
      }, fail);
  };

  return (
    <div ref={frame} dir={dir} className="min-w-0 space-y-2 [overflow-wrap:anywhere]">
      <UnfinishedOrderNotice
        key={tries}
        contextKey={contextKey}
        result={result}
        onReview={review}
      />
      <p role="alert" className={failed ? "text-start text-sm font-medium" : "sr-only"}>
        {failed ? text : ""}
      </p>
    </div>
  );
}

/**
 * Presentation only: joins the unfinished-order notice to the parent's own way of opening that
 * order's status. A press asks `open()` once, with nothing; the parent keeps the reference and does
 * the moving. `one`, `many` or `closed` is handed to `onOutcome` once and the button stays held.
 * A failure, a throw or any other answer says shortly that the order was not opened and frees the
 * button again; another try is the learner's own press, never automatic. An answer that arrives
 * after the context or the result changed, or after the screen is left, is dropped. It shows no
 * order data and opens no route or payment itself.
 */
export function UnfinishedOrderAction(props: Props) {
  const { locale } = useLocale();
  if (!Object.hasOwn(notOpened, locale) || !holds(props.result, props.contextKey)) return null;
  return (
    <Action
      key={props.contextKey}
      {...props}
      text={notOpened[locale]}
      dir={LOCALE_META[locale].dir}
    />
  );
}
