import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useLocale } from "@/lib/locale/locale-context";
import { LOCALE_META, type SupportedLocale } from "@/lib/locale/types";
import { ChosenOffer, type ChosenOfferData } from "./ChosenOffer";
import {
  CourseSelection,
  type CourseSelectionBeneficiary,
  type CourseSelectionReview,
  type CourseSelectionTrack,
  type CourseSelectionValue,
} from "./CourseSelection";
import { OwnedCoursesNotice, type OwnedCourseItem } from "./OwnedCoursesNotice";

export type CourseReviewRequest = CourseSelectionReview & {
  /**
   * The same for the same selection, coupon and lists within one mount, and new for anything
   * else: asking again after a plain failure, or coming back to an earlier selection, repeats the
   * key with a higher `attempt`. A neutral label, unique to this mount; it names no one.
   */
  requestKey: string;
  /** Counts from 1 for each `requestKey`. */
  attempt: number;
  /** Trimmed; left out when the field is empty. Never checked or priced here. */
  couponCode?: string;
};

export type CourseReviewReply =
  | { kind: "offer"; offer: ChosenOfferData }
  | { kind: "owned"; items: OwnedCourseItem[] }
  | { kind: "invalid_coupon" | "unavailable" | "review" }
  /** Nothing was looked at; the learner may ask again by hand. */
  | { ok: false };

/** `false` only when the server is certain nothing was recorded; anything else waits. */
export type CourseConfirmReply = { recorded: boolean };

/** An offer the server already holds; it can be read but not confirmed again. */
export type CoursePendingOffer = Extract<ChosenOfferData, { reference: string }> & {
  status: "pending";
};

export const COUPON_CODE_MAX_LENGTH = 40;

const copy: Record<
  SupportedLocale,
  {
    couponLabel: string;
    invalidCoupon: string;
    unavailable: string;
    review: string;
    showOffer: string;
    waiting: string;
  }
> = {
  "ar-EG": {
    couponLabel: "كود الخصم (اختياري)",
    invalidCoupon: "كود الخصم ده مش مقبول مع الاختيار ده. غيّره أو امسحه واطلب المراجعة تاني.",
    unavailable: "الاختيار ده مش متاح دلوقتي. غيّر اختيارك واطلب المراجعة تاني.",
    review: "اختيارك محتاج مراجعة قبل ما نعرضه عليك. مفيش حاجة مطلوبة منك دلوقتي.",
    showOffer: "اعرض الطلب",
    waiting: "طلبك مستني التحقق. مش محتاج تبعته تاني.",
  },
  "ar-MSA": {
    couponLabel: "رمز الخصم (اختياري)",
    invalidCoupon: "رمز الخصم غير مقبول مع هذا الاختيار. غيّره أو احذفه واطلب المراجعة مرة أخرى.",
    unavailable: "هذا الاختيار غير متاح الآن. غيّر اختيارك واطلب المراجعة مرة أخرى.",
    review: "اختيارك يحتاج إلى مراجعة قبل عرضه عليك. لا شيء مطلوب منك الآن.",
    showOffer: "اعرض الطلب",
    waiting: "طلبك في انتظار التحقق. لا حاجة إلى إرساله مرة أخرى.",
  },
  "ar-Gulf": {
    couponLabel: "كود الخصم (اختياري)",
    invalidCoupon: "كود الخصم مو مقبول مع هالاختيار. غيّره أو امسحه واطلب المراجعة مرة ثانية.",
    unavailable: "هالاختيار مو متاح الحين. غيّر اختيارك واطلب المراجعة مرة ثانية.",
    review: "اختيارك يحتاج مراجعة قبل ما نعرضه عليك. ما فيه شي مطلوب منك الحين.",
    showOffer: "اعرض الطلب",
    waiting: "طلبك ينتظر التحقق. ما تحتاج ترسله مرة ثانية.",
  },
  en: {
    couponLabel: "Discount code (optional)",
    invalidCoupon:
      "This discount code is not accepted with this choice. Change or clear it and ask for the review again.",
    unavailable: "This choice is not available right now. Change it and ask for the review again.",
    review: "Your choice needs a review before we can show it. Nothing is needed from you now.",
    showOffer: "Show the order",
    waiting: "Your order is waiting to be verified. There is no need to send it again.",
  },
};

type Outcome =
  | { kind: "offer"; offer: ChosenOfferData }
  | { kind: "owned"; items: OwnedCourseItem[] }
  | { kind: "invalid_coupon" | "unavailable" | "review" };

/** Only a reply of a known shape is an answer; anything else is no clear answer at all. */
function readOutcome(reply: unknown): Outcome | null {
  if (typeof reply !== "object" || reply === null) return null;
  const { kind, offer, items } = reply as { kind?: unknown; offer?: unknown; items?: unknown };
  if (kind === "invalid_coupon" || kind === "unavailable" || kind === "review") return { kind };
  if (kind === "owned") {
    return Array.isArray(items) && items.length > 0 ? { kind, items } : null;
  }
  if (kind !== "offer" || typeof offer !== "object" || offer === null) return null;
  const { status, reference } = offer as { status?: unknown; reference?: unknown };
  if (status === "unavailable") return { kind, offer: { status } };
  const known = status === "review" || status === "exempt" || status === "pending";
  if (!known || typeof reference !== "string" || reference.trim() === "") return null;
  return { kind, offer: offer as ChosenOfferData };
}

const newMountKey = () =>
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

type Props = {
  /**
   * The outside session this screen belongs to. Beneficiary references are temporary and mean
   * something only inside it, so a new value throws away every choice, answer and open offer.
   */
  sessionKey: string;
  tracks: readonly CourseSelectionTrack[];
  beneficiaries: readonly CourseSelectionBeneficiary[];
  /** The server's word that an order is already waiting; nothing can be chosen or sent then. */
  pendingOffer?: CoursePendingOffer;
  /**
   * Asks the server what the selection comes to. Reject, or answer in another shape, when it is
   * not clear whether the request was looked at: the same selection is then not asked again.
   */
  onReview: (request: CourseReviewRequest) => Promise<CourseReviewReply>;
  /**
   * Confirms the offer on screen by its reference, once. `{ recorded: false }` lets the learner
   * confirm again; a rejection or any other answer is an unknown outcome and waits for the server.
   */
  onConfirm: (reference: string) => Promise<CourseConfirmReply>;
};

/**
 * Wiring only: the selection, the server's answer to it and the confirmation of the offer shown.
 * It prices nothing, calls nothing but the two callbacks, and takes no payment.
 */
export function CourseReviewFlow(props: Props) {
  return <Flow key={props.sessionKey} {...props} />;
}

function Flow({ tracks, beneficiaries, pendingOffer, onReview, onConfirm }: Props) {
  const { locale } = useLocale();
  const text = copy[locale];
  const id = useId();
  const [mountKey] = useState(newMountKey);
  const [value, setValue] = useState<CourseSelectionValue>({ choices: [] });
  const [coupon, setCoupon] = useState("");
  // Remounting the selection frees its button after a change it cannot see: the coupon.
  const [selectionRound, setSelectionRound] = useState(0);
  const [answer, setAnswer] = useState<{ lists: string; outcome: Outcome } | null>(null);
  // The offer whose confirmation is out or of unknown result; it outlives every other change.
  const [sent, setSent] = useState<{ offer: ChosenOfferData; waiting: boolean } | null>(null);
  const [open, setOpen] = useState(false);

  const turn = useRef(0);
  const asked = useRef(false);
  const alive = useRef(true);
  const requests = useRef(new Map<string, { key: string; attempts: number }>());
  const returnFocus = useRef<HTMLElement | null>(null);
  const showButton = useRef<HTMLButtonElement>(null);

  const lists = JSON.stringify([tracks, beneficiaries]);
  useEffect(() => {
    turn.current += 1;
  }, [lists]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // A change of the lists ends what was answered under them, even if they change back.
  const [seenLists, setSeenLists] = useState(lists);
  if (seenLists !== lists) {
    setSeenLists(lists);
    setAnswer(null);
    setOpen(false);
  }
  // An answer stands only for the lists it was given under.
  const outcome = answer?.lists === lists ? answer.outcome : null;
  const fresh = outcome?.kind === "offer" ? outcome.offer : null;
  const isWaiting = pendingOffer !== undefined || sent?.waiting === true;
  const offer: ChosenOfferData | null =
    pendingOffer ??
    (sent
      ? sent.waiting && sent.offer.status !== "unavailable"
        ? { ...sent.offer, status: "pending" }
        : sent.offer
      : fresh);
  const isOpen = open && offer !== null;

  // What was pressed may be gone once the order waits, and some browsers do not focus a pressed
  // button at all; the button that stays takes its place before the offer closes.
  useEffect(() => {
    if (!returnFocus.current?.isConnected) {
      returnFocus.current = showButton.current;
    }
  });

  const forget = () => {
    turn.current += 1;
    setAnswer(null);
    setOpen(false);
  };
  const changeCoupon = (next: string) => {
    forget();
    setCoupon(next.slice(0, COUPON_CODE_MAX_LENGTH));
    if (asked.current) {
      asked.current = false;
      setSelectionRound((round) => round + 1);
    }
  };

  const review = async (selection: CourseSelectionReview) => {
    const couponCode = coupon.trim();
    const signature = JSON.stringify([selection, couponCode, lists]);
    const known = requests.current.get(signature) ?? {
      key: `${mountKey}:${requests.current.size + 1}`,
      attempts: 0,
    };
    known.attempts += 1;
    requests.current.set(signature, known);
    asked.current = true;
    const pressed = document.activeElement;
    const mine = (turn.current += 1);
    setAnswer(null);

    const reply: unknown = await onReview({
      ...selection,
      requestKey: known.key,
      attempt: known.attempts,
      ...(couponCode === "" ? {} : { couponCode }),
    });
    if ((reply as { ok?: unknown } | null)?.ok === false) return { ok: false };
    const next = readOutcome(reply);
    if (!next) throw new Error("unclear review answer");
    // Late for what is on screen now: the selection has moved on and ignores this too.
    if (!alive.current || turn.current !== mine) return { ok: true };
    returnFocus.current =
      pressed instanceof HTMLElement && pressed !== document.body ? pressed : null;
    setAnswer({ lists, outcome: next });
    setOpen(next.kind === "offer");
    return { ok: true };
  };

  const confirm = async (reference: string) => {
    const shown = offer;
    const canConfirm =
      shown !== null &&
      !isWaiting &&
      sent === null &&
      (shown.status === "review" || shown.status === "exempt") &&
      shown.reference === reference;
    // Not the offer on screen: certain that nothing was sent, so nothing was recorded.
    if (!canConfirm) throw new Error("not the offer on screen");
    setSent({ offer: shown, waiting: false });
    let recorded: unknown;
    try {
      recorded = (await onConfirm(reference))?.recorded;
    } catch {
      recorded = undefined;
    }
    if (recorded === false) {
      if (alive.current) setSent(null);
      throw new Error("not recorded");
    }
    if (alive.current) setSent({ offer: shown, waiting: true });
  };

  const message =
    outcome?.kind === "unavailable"
      ? text.unavailable
      : outcome?.kind === "review"
        ? text.review
        : null;

  return (
    <div dir={LOCALE_META[locale].dir} className="min-w-0 space-y-4 text-start text-sm">
      {isWaiting ? (
        <p role="status" className="rounded-xl border bg-muted/30 p-3 [overflow-wrap:anywhere]">
          {text.waiting}
        </p>
      ) : (
        <>
          <div className="space-y-2">
            <Label htmlFor={`${id}-coupon`}>{text.couponLabel}</Label>
            <Input
              id={`${id}-coupon`}
              dir="ltr"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              className="h-11"
              maxLength={COUPON_CODE_MAX_LENGTH}
              aria-invalid={outcome?.kind === "invalid_coupon"}
              aria-describedby={`${id}-coupon-state`}
              value={coupon}
              onChange={(e) => changeCoupon(e.target.value)}
            />
            <p id={`${id}-coupon-state`} role="alert" className="text-destructive">
              {outcome?.kind === "invalid_coupon" ? text.invalidCoupon : null}
            </p>
          </div>
          <CourseSelection
            key={selectionRound}
            tracks={tracks}
            beneficiaries={beneficiaries}
            value={value}
            onChange={(next) => {
              forget();
              setValue(next);
            }}
            onReview={review}
          />
          <div aria-live="polite" className="space-y-3 [overflow-wrap:anywhere]">
            {message && <p className="rounded-xl border bg-muted/30 p-3">{message}</p>}
            {outcome?.kind === "owned" && <OwnedCoursesNotice items={outcome.items} />}
          </div>
        </>
      )}
      {/* Stays in place under the open offer, so there is always somewhere to come back to. */}
      {offer !== null && (
        <Button
          ref={showButton}
          type="button"
          variant="outline"
          className="h-auto min-h-11 w-full whitespace-normal"
          onClick={() => {
            returnFocus.current = showButton.current;
            setOpen(true);
          }}
        >
          {text.showOffer}
        </Button>
      )}
      {offer !== null && (
        <ChosenOffer
          offer={offer}
          open={isOpen}
          onOpenChange={setOpen}
          returnFocusRef={returnFocus}
          onConfirm={confirm}
        />
      )}
    </div>
  );
}
