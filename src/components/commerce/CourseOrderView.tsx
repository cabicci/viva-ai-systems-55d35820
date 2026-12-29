import { useEffect, useRef, useState } from "react";
import { useLocale } from "@/lib/locale/locale-context";
import { LOCALE_META, type SupportedLocale } from "@/lib/locale/types";
import {
  CourseReviewFlow,
  type CourseConfirmReply,
  type CoursePendingOffer,
  type CourseResumeState,
  type CourseReviewReply,
  type CourseReviewRequest,
} from "./CourseReviewFlow";
import type { CourseSelectionBeneficiary, CourseSelectionTrack } from "./CourseSelection";
import type { OrderResponseAction } from "./OrderResponse";
import { ResumeOrder, type ResumeOrderState, type ResumeOrderTarget } from "./ResumeOrder";

/** What the parent read from the server, with everything it was read for. */
export type CourseOrderResult = {
  /** The session and the family or account this was read for. */
  sessionKey: string;
  context: string;
  /** The number of the parent's read that brought it: 1, 2, 3… */
  readNumber: number;
} & (
  | {
      kind: "order";
      /** A neutral reference of the order; the same as in `state`. */
      orderReference: string;
      /** The offer whose confirmation made the order, when the server knows it. */
      offerReference?: string;
      state: ResumeOrderState;
    }
  /** The server is certain that confirming this offer recorded nothing. */
  | { kind: "none"; offerReference: string }
);

const copy: Record<SupportedLocale, { checking: string }> = {
  "ar-EG": { checking: "بنتأكد من حالة طلبك. مش محتاج تبعت أو تأكد تاني." },
  "ar-MSA": { checking: "نتحقق من حالة طلبك. لا حاجة إلى الإرسال أو التأكيد مرة أخرى." },
  "ar-Gulf": { checking: "نتأكد من حالة طلبك. ما تحتاج ترسل أو تأكد مرة ثانية." },
  en: {
    checking: "We are checking where your order stands. There is no need to send or confirm again.",
  },
};

const isText = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";
const isCount = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) > 0;

type Expecting = { from: "confirm"; offerReference: string } | { from: "resume" };
type Accepted =
  | { kind: "order"; readNumber: number; state: ResumeOrderState }
  | { kind: "none"; readNumber: number };

/**
 * The parent's result as it may be used now, or nothing. It has to be read for this session and
 * family, by the parent's newest read, after the last change of either, and it has to agree with
 * itself. While a confirmation of this screen is awaited it also has to be about that offer.
 */
function readResult(
  result: unknown,
  now: { sessionKey: string; context: string; readNumber: number },
  after: number,
  expecting: Expecting | null,
): Accepted | null {
  if (typeof result !== "object" || result === null) return null;
  const data = result as {
    sessionKey?: unknown;
    context?: unknown;
    readNumber?: unknown;
    kind?: unknown;
    orderReference?: unknown;
    offerReference?: unknown;
    state?: unknown;
  };
  if (!isText(now.sessionKey) || !isText(now.context)) return null;
  if (data.sessionKey !== now.sessionKey || data.context !== now.context) return null;
  if (!isCount(data.readNumber) || data.readNumber !== now.readNumber) return null;
  if (data.readNumber <= after) return null;
  const awaited = expecting?.from === "confirm" ? expecting.offerReference : undefined;

  if (data.kind === "none") {
    // Only an answer to the confirmation sent from here can say that it recorded nothing.
    return awaited !== undefined && data.offerReference === awaited
      ? { kind: "none", readNumber: data.readNumber }
      : null;
  }
  if (data.kind !== "order" || !isText(data.orderReference)) return null;
  if (awaited !== undefined && data.offerReference !== awaited) return null;
  if (typeof data.state !== "object" || data.state === null) return null;
  const state = data.state as Partial<ResumeOrderState>;
  if (state.orderReference !== data.orderReference || state.context !== now.context) return null;
  if (!Array.isArray(state.replies) || !Array.isArray(state.attempts)) return null;
  if (typeof state.requestNumber !== "number") return null;
  return { kind: "order", readNumber: data.readNumber, state: state as ResumeOrderState };
}

/**
 * Wiring only: the selection and its review first, then the order as the server holds it. It
 * moves on only with the parent's own result; between a confirmation and that result it waits
 * with a plain sentence. It prices nothing, makes no payment permit, calls and stores nothing.
 */
export function CourseOrderView({
  sessionKey,
  context,
  readNumber,
  result,
  tracks,
  beneficiaries,
  pendingOffer,
  onReview,
  onConfirm,
  onResume,
  onOrderAction,
}: {
  /** The outside session; a new value starts over. */
  sessionKey: string;
  /** Changes with the family or the account; a new value starts over. */
  context: string;
  /** The number of the parent's newest read of the order; an older result is not used. */
  readNumber: number;
  /** Leave out until the server has answered a read. */
  result?: CourseOrderResult;
  tracks: readonly CourseSelectionTrack[];
  beneficiaries: readonly CourseSelectionBeneficiary[];
  pendingOffer?: CoursePendingOffer;
  onReview: (request: CourseReviewRequest) => Promise<CourseReviewReply>;
  /**
   * As in CourseReviewFlow. `{ recorded: false }` and `{ kind: "stale" }` go back to the review as
   * they are; after anything else this screen waits for `result` and shows no offer again.
   */
  onConfirm: (reference: string) => Promise<CourseConfirmReply>;
  /** Told once that an earlier order was found; the state alone moves nothing here. */
  onResume: (state: CourseResumeState) => void;
  /** The steps of the order on screen, exactly as ResumeOrder asks for them. */
  onOrderAction: (action: OrderResponseAction, target: ResumeOrderTarget) => Promise<void>;
}) {
  const { locale } = useLocale();
  const text = copy[locale];

  // Whose screen this is. After a change nothing read before it is used again, even when the
  // same session and family come back: only a read newer than the change counts.
  const identity = JSON.stringify([sessionKey, context]);
  const highest = Math.max(isCount(readNumber) ? readNumber : 0, 0);
  const [turn, setTurn] = useState({ identity, after: 0, round: 0, top: highest });
  const [expecting, setExpecting] = useState<Expecting | null>(null);
  const [order, setOrder] = useState<{ readNumber: number; state: ResumeOrderState } | null>(null);
  if (turn.identity !== identity) {
    setTurn({
      identity,
      after: Math.max(turn.top, highest),
      round: turn.round + 1,
      top: Math.max(turn.top, highest),
    });
    setExpecting(null);
    setOrder(null);
  } else if (highest > turn.top) {
    setTurn({ ...turn, top: highest });
  }
  const isCurrent = turn.identity === identity;

  const accepted = isCurrent
    ? readResult(result, { sessionKey, context, readNumber }, turn.after, expecting)
    : null;
  if (accepted?.kind === "order" && (order === null || accepted.readNumber > order.readNumber)) {
    setOrder({ readNumber: accepted.readNumber, state: accepted.state });
  }
  if (accepted?.kind === "none" && order === null) {
    // Proven that nothing was recorded: back to a clean selection, behind this read.
    setExpecting(null);
    setTurn({ ...turn, after: accepted.readNumber, round: turn.round + 1 });
  }
  const shownOrder = isCurrent ? (order ?? (accepted?.kind === "order" ? accepted : null)) : null;
  const isChecking = isCurrent && shownOrder === null && expecting !== null;

  const round = useRef(turn.round);
  useEffect(() => {
    round.current = turn.round;
  }, [turn.round]);
  const note = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (isChecking) note.current?.focus();
  }, [isChecking]);

  const confirm = async (reference: string) => {
    const mine = round.current;
    let reply: CourseConfirmReply | undefined;
    let lost: unknown;
    try {
      reply = await onConfirm(reference);
    } catch (error) {
      lost = error ?? new Error("lost");
    }
    const answer = reply as { recorded?: unknown; kind?: unknown } | null | undefined;
    const isPlain = answer?.recorded === false || answer?.kind === "stale";
    // Recorded, or not known: the offer is not shown again, and only the server's order follows.
    if (!isPlain && round.current === mine) {
      setExpecting({ from: "confirm", offerReference: reference });
    }
    if (lost !== undefined) throw lost;
    return reply as CourseConfirmReply;
  };
  const resume = (state: CourseResumeState) => {
    setExpecting({ from: "resume" });
    onResume(state);
  };

  if (shownOrder) {
    return (
      <div dir={LOCALE_META[locale].dir} className="min-w-0 text-start">
        <ResumeOrder state={shownOrder.state} onAction={onOrderAction} />
      </div>
    );
  }
  if (isChecking) {
    return (
      <p
        ref={note}
        tabIndex={-1}
        role="status"
        dir={LOCALE_META[locale].dir}
        className="rounded-xl border bg-muted/30 p-3 text-start text-sm [overflow-wrap:anywhere]"
      >
        {text.checking}
      </p>
    );
  }
  return (
    <CourseReviewFlow
      key={turn.round}
      sessionKey={sessionKey}
      tracks={tracks}
      beneficiaries={beneficiaries}
      pendingOffer={pendingOffer}
      onReview={onReview}
      onConfirm={confirm}
      onResume={resume}
    />
  );
}
