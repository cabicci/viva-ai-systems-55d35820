import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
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

/**
 * What the parent's newest read says about the offer whose confirmation is awaited, while no
 * order of it can be shown yet. It never brings an order, a permit or a way to pay.
 */
export type CourseOrderRecovery = {
  sessionKey: string;
  context: string;
  /** The offer that was confirmed from this screen. */
  offerReference: string;
  /** The number of the parent's read that brought it; it has to begin after the confirmation ended. */
  readNumber: number;
  status: CourseOrderRecoveryStatus;
  /** For "waiting" only: until when, as a ready text. */
  expiresText?: string;
};
export type CourseOrderRecoveryStatus =
  /** On record and not decided yet. */
  | "waiting"
  /** The read itself did not work. */
  | "failed"
  /** The server cannot say either way now. */
  | "unconfirmed"
  /** There is something, and its details may not be shown here. */
  | "hidden"
  /** Accepted, with the order itself still to come by `result`. */
  | "accepted"
  /** Cancelled, as the server's explicit word. */
  | "cancelled";

type Copy = {
  checking: string;
  recovery: Record<CourseOrderRecoveryStatus, string>;
  until: string;
  retry: string;
  help: string;
};
const copy: Record<SupportedLocale, Copy> = {
  "ar-EG": {
    checking: "بنتأكد من حالة طلبك. مش محتاج تبعت أو تأكد تاني.",
    recovery: {
      waiting: "طلبك وصل ولسه مستني. مش محتاج تبعت أو تأكد تاني.",
      failed: "معرفناش نقرا حالة طلبك دلوقتي. تقدر تجرّب تاني.",
      unconfirmed: "لسه مش قادرين نأكد حالة طلبك. مش محتاج تبعت أو تأكد تاني.",
      hidden: "مش هنقدر نعرض تفاصيل الطلب ده هنا.",
      accepted: "طلبك اتقبل. تفاصيله لسه ما وصلتش هنا.",
      cancelled: "الطلب ده اتلغى.",
    },
    until: "مستني لحد",
    retry: "شوف حالة الطلب",
    help: "تواصل معانا",
  },
  "ar-MSA": {
    checking: "نتحقق من حالة طلبك. لا حاجة إلى الإرسال أو التأكيد مرة أخرى.",
    recovery: {
      waiting: "وصل طلبك وما زال قيد الانتظار. لا حاجة إلى الإرسال أو التأكيد مرة أخرى.",
      failed: "تعذّرت قراءة حالة طلبك الآن. يمكنك المحاولة مرة أخرى.",
      unconfirmed: "لا يمكننا تأكيد حالة طلبك بعد. لا حاجة إلى الإرسال أو التأكيد مرة أخرى.",
      hidden: "لا يمكن عرض تفاصيل هذا الطلب هنا.",
      accepted: "قُبل طلبك. لم تصل تفاصيله إلى هنا بعد.",
      cancelled: "أُلغي هذا الطلب.",
    },
    until: "قيد الانتظار حتى",
    retry: "عرض حالة الطلب",
    help: "تواصل معنا",
  },
  "ar-Gulf": {
    checking: "نتأكد من حالة طلبك. ما تحتاج ترسل أو تأكد مرة ثانية.",
    recovery: {
      waiting: "طلبك وصل ولسا ينتظر. ما تحتاج ترسل أو تأكد مرة ثانية.",
      failed: "ما قدرنا نقرا حالة طلبك الحين. تقدر تجرّب مرة ثانية.",
      unconfirmed: "للحين ما نقدر نأكد حالة طلبك. ما تحتاج ترسل أو تأكد مرة ثانية.",
      hidden: "ما نقدر نعرض تفاصيل هالطلب هنا.",
      accepted: "طلبك انقبل. تفاصيله للحين ما وصلت هنا.",
      cancelled: "هالطلب انلغى.",
    },
    until: "ينتظر لين",
    retry: "شوف حالة الطلب",
    help: "تواصل معنا",
  },
  en: {
    checking: "We are checking where your order stands. There is no need to send or confirm again.",
    recovery: {
      waiting:
        "Your order arrived and is still waiting. There is no need to send or confirm again.",
      failed: "We could not read where your order stands now. You can try again.",
      unconfirmed:
        "We cannot confirm where your order stands yet. There is no need to send or confirm again.",
      hidden: "The details of this order cannot be shown here.",
      accepted: "Your order was accepted. Its details have not arrived here yet.",
      cancelled: "This order was cancelled.",
    },
    until: "Waiting until",
    retry: "Check the order status",
    help: "Contact us",
  },
};

const isText = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";
const isCount = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) > 0;

type Expecting =
  | {
      from: "confirm";
      offerReference: string;
      /** The newest read known when the confirmation ended; a later one only can say "none". */
      since: number;
    }
  | { from: "resume" };
type Accepted =
  | { kind: "order"; readNumber: number; state: ResumeOrderState }
  | { kind: "none"; readNumber: number };

/**
 * The parent's result as it may be used now, or nothing. It has to be read for this session and
 * family, by the parent's newest read, after the last change of either, and it has to agree with
 * itself. While a confirmation of this screen is awaited it also has to be about that offer, and
 * "nothing was recorded" counts only from a read that began after that confirmation ended.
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
  const awaited = expecting?.from === "confirm" ? expecting : undefined;

  if (data.kind === "none") {
    // Only an answer to the confirmation sent from here can say that it recorded nothing, and
    // only a read made after that confirmation ended: an earlier one may have missed the record.
    return awaited !== undefined &&
      data.offerReference === awaited.offerReference &&
      data.readNumber > awaited.since
      ? { kind: "none", readNumber: data.readNumber }
      : null;
  }
  if (data.kind !== "order" || !isText(data.orderReference)) return null;
  if (awaited !== undefined && data.offerReference !== awaited.offerReference) return null;
  if (typeof data.state !== "object" || data.state === null) return null;
  const state = data.state as Partial<ResumeOrderState>;
  if (state.orderReference !== data.orderReference || state.context !== now.context) return null;
  if (!Array.isArray(state.replies) || !Array.isArray(state.attempts)) return null;
  if (typeof state.requestNumber !== "number") return null;
  return { kind: "order", readNumber: data.readNumber, state: state as ResumeOrderState };
}

/**
 * The recovery as it may be shown now, or nothing. The same guards as for a result, and it has to
 * be about the awaited offer, from a read that began after its confirmation ended.
 */
function readRecovery(
  recovery: unknown,
  now: { sessionKey: string; context: string; readNumber: number },
  after: number,
  expecting: Expecting | null,
): { status: CourseOrderRecoveryStatus; expires?: string } | null {
  if (expecting?.from !== "confirm") return null;
  if (typeof recovery !== "object" || recovery === null) return null;
  const data = recovery as Partial<Record<keyof CourseOrderRecovery, unknown>>;
  if (!isText(now.sessionKey) || !isText(now.context)) return null;
  if (data.sessionKey !== now.sessionKey || data.context !== now.context) return null;
  if (!isCount(data.readNumber) || data.readNumber !== now.readNumber) return null;
  if (data.readNumber <= after || data.readNumber <= expecting.since) return null;
  if (data.offerReference !== expecting.offerReference) return null;
  const status = data.status as CourseOrderRecoveryStatus;
  if (typeof status !== "string" || !Object.hasOwn(copy.en.recovery, status)) return null;
  return status === "waiting" && isText(data.expiresText)
    ? { status, expires: data.expiresText.trim() }
    : { status };
}

/** Changes the lists the review reads, so it closes its offer; it is never drawn. */
const CLOSING_TRACK: CourseSelectionTrack = { id: "", name: "", courses: [] };

/**
 * Wiring only: the selection and its review first, then the order as the server holds it. It
 * moves on only with the parent's own result; between a confirmation and that result, and while a
 * newer read of a shown order is out, it waits with a plain sentence and no step can be taken.
 * It prices nothing, makes no payment permit, calls and stores nothing.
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
  recovery,
  onRetryRead,
  onHelp,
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
   * they are. After anything else this screen waits for `result` with no offer on it; a later
   * "none" result then ends as "stale" does: the choice and the coupon stay, nothing is resent.
   */
  onConfirm: (reference: string) => Promise<CourseConfirmReply>;
  /** Told once that an earlier order was found; the state alone moves nothing here. */
  onResume: (state: CourseResumeState) => void;
  /** The steps of the order on screen, exactly as ResumeOrder asks for them. */
  onOrderAction: (action: OrderResponseAction, target: ResumeOrderTarget) => Promise<void>;
  /**
   * While a confirmation from here is awaited and no order of it has come: what the newest read
   * says about that offer. A sound order in `result` always comes first.
   */
  recovery?: CourseOrderRecovery;
  /**
   * The learner asks to read the order's state again: one read per press, and no new press until
   * it settles. It creates and pays nothing. Without it no such step is offered.
   */
  onRetryRead?: () => Promise<void>;
  /** The parent's own way to help, offered when the details may not be shown. */
  onHelp?: () => void;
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
  // Counts the confirmations proven unrecorded, to hand each back to the review once.
  const [unrecorded, setUnrecorded] = useState(0);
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
    setExpecting(null);
  }
  if (accepted?.kind === "none" && order === null) {
    // Proven that nothing was recorded: the review gets its "stale" and keeps the choice.
    setExpecting(null);
    setTurn({ ...turn, after: accepted.readNumber });
    setUnrecorded(unrecorded + 1);
  }
  const shownOrder = isCurrent ? order : null;
  // Only the order of the parent's newest read can be acted on. Once another read is out, the
  // one on screen is old, whatever comes back, until that read's own result is accepted.
  const isOrderCurrent = shownOrder !== null && shownOrder.readNumber === readNumber;
  const isAwaited = isCurrent && shownOrder === null && expecting !== null;
  const isChecking = isAwaited || (shownOrder !== null && !isOrderCurrent);

  const isOfferAwaited = isAwaited && expecting?.from === "confirm";
  const recovered = isOfferAwaited
    ? readRecovery(recovery, { sessionKey, context, readNumber }, turn.after, expecting)
    : null;
  // A hidden or cancelled order has nothing more to read from here.
  const canRetry =
    isOfferAwaited &&
    onRetryRead !== undefined &&
    recovered?.status !== "hidden" &&
    recovered?.status !== "cancelled";
  // One read per press; a press while one is out is not another read.
  const [reading, setReading] = useState<number | null>(null);
  const isReading = useRef<number | null>(null);
  const retry = async () => {
    const mine = round.current;
    if (!onRetryRead || isReading.current === mine) return;
    isReading.current = mine;
    setReading(mine);
    try {
      await onRetryRead();
    } catch {
      // The parent's next read says what happened; nothing is concluded from this.
    } finally {
      // A read asked for before a change of account or family frees nothing after it.
      if (isReading.current === mine) isReading.current = null;
      setReading((now) => (now === mine ? null : now));
    }
  };

  const round = useRef(turn.round);
  const top = useRef(turn.top);
  const canAct = useRef(isOrderCurrent);
  useEffect(() => {
    round.current = turn.round;
    top.current = turn.top;
    canAct.current = isOrderCurrent;
  });
  const note = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (isChecking) note.current?.focus();
  }, [isChecking]);

  // The review's confirmation, kept open while the server's word is awaited.
  const held = useRef<{ round: number; settle: (reply: CourseConfirmReply) => void } | null>(null);
  useEffect(() => {
    if (unrecorded === 0) return;
    const open = held.current;
    held.current = null;
    if (open?.round === round.current) open.settle({ kind: "stale" });
  }, [unrecorded]);

  const confirm = async (reference: string) => {
    const mine = round.current;
    let reply: CourseConfirmReply | undefined;
    try {
      reply = await onConfirm(reference);
    } catch {
      reply = undefined;
    }
    const answer = reply as { recorded?: unknown; kind?: unknown } | null | undefined;
    if (answer?.recorded === false || answer?.kind === "stale") return reply as CourseConfirmReply;
    // Recorded, or not known: the offer is not shown again and only the server's result follows.
    // The review is not answered yet, so a proven "nothing recorded" can still reach it.
    return new Promise<CourseConfirmReply>((settle) => {
      if (round.current !== mine) return;
      held.current = { round: mine, settle };
      setExpecting({ from: "confirm", offerReference: reference, since: top.current });
    });
  };
  const resume = (state: CourseResumeState) => {
    setExpecting({ from: "resume" });
    onResume(state);
  };
  const act = async (action: OrderResponseAction, target: ResumeOrderTarget) => {
    if (!canAct.current) return;
    await onOrderAction(action, target);
  };

  return (
    <div dir={LOCALE_META[locale].dir} className="min-w-0 text-start">
      {isChecking && (
        <div className="space-y-3 text-sm [overflow-wrap:anywhere]">
          <p
            ref={note}
            tabIndex={-1}
            role="status"
            dir={LOCALE_META[locale].dir}
            className="space-y-1 rounded-xl border bg-muted/30 p-3"
          >
            {recovered ? text.recovery[recovered.status] : text.checking}
            {recovered?.expires !== undefined && (
              <span className="block text-muted-foreground">
                {text.until}: <bdi>{recovered.expires}</bdi>
              </span>
            )}
          </p>
          {canRetry && (
            // Not `disabled`: that would drop the keyboard focus.
            <Button
              type="button"
              variant="outline"
              aria-disabled={reading === turn.round}
              className="h-auto min-h-11 w-full whitespace-normal aria-disabled:cursor-not-allowed aria-disabled:text-muted-foreground"
              onClick={() => void retry()}
            >
              {text.retry}
            </Button>
          )}
          {isOfferAwaited && recovered?.status === "hidden" && onHelp && (
            <Button
              type="button"
              variant="outline"
              className="h-auto min-h-11 w-full whitespace-normal"
              onClick={onHelp}
            >
              {text.help}
            </Button>
          )}
        </div>
      )}
      {shownOrder ? (
        // Kept while a newer read is out, so a permit used here is not offered a second time.
        <div hidden={!isOrderCurrent} inert={!isOrderCurrent}>
          <ResumeOrder state={shownOrder.state} onAction={act} />
        </div>
      ) : (
        // Kept while waiting, so the choice and the coupon are there if nothing was recorded.
        <div hidden={isAwaited} inert={isAwaited}>
          <CourseReviewFlow
            key={turn.round}
            sessionKey={sessionKey}
            tracks={isOfferAwaited ? [...tracks, CLOSING_TRACK] : tracks}
            beneficiaries={beneficiaries}
            pendingOffer={pendingOffer}
            onReview={onReview}
            onConfirm={confirm}
            onResume={resume}
          />
        </div>
      )}
    </div>
  );
}
