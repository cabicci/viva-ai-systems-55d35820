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
   * A random UUID (version 4) that names no one. It stays the same for the same pairs of
   * curriculum and beneficiary with the same coupon, in whatever order they were chosen, so asking
   * again after a plain failure or a lost answer repeats it with a higher `attempt`. Path names
   * are no part of it. Only a `stale` answer from the server ends a key: the next review of those
   * pairs carries a new one.
   */
  requestKey: string;
  /** Counts from 1 for each `requestKey`. */
  attempt: number;
  /** Trimmed; left out when the field is empty. Never checked or priced here. */
  couponCode?: string;
};

/** The server's word that the offer ended or changed and that nothing was recorded. */
export type CourseStaleReply = { kind: "stale" };

/** Where an order that was confirmed before stands now; it carries no names and no amounts. */
export type CourseResumeState = "accepted" | "active" | "pending";

export type CourseReviewReply =
  | { kind: "offer"; offer: ChosenOfferData }
  /** This key was confirmed before: nothing is offered, asked or confirmed again. */
  | { kind: "resume"; state: CourseResumeState }
  | { kind: "owned"; items: OwnedCourseItem[] }
  | { kind: "invalid_coupon" | "unavailable" | "review" }
  | CourseStaleReply
  /** Nothing was looked at; the learner may ask again by hand. */
  | { ok: false };

/** `false` only when the server is certain nothing was recorded; anything unclear waits. */
export type CourseConfirmReply = { recorded: boolean } | CourseStaleReply;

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
    stale: string;
    accepted: string;
    active: string;
  }
> = {
  "ar-EG": {
    couponLabel: "كود الخصم (اختياري)",
    invalidCoupon: "كود الخصم ده مش مقبول مع الاختيار ده. غيّره أو امسحه واطلب المراجعة تاني.",
    unavailable: "الاختيار ده مش متاح دلوقتي. غيّر اختيارك واطلب المراجعة تاني.",
    review: "اختيارك محتاج مراجعة قبل ما نعرضه عليك. مفيش حاجة مطلوبة منك دلوقتي.",
    showOffer: "اعرض الطلب",
    waiting: "طلبك مستني التحقق. مش محتاج تبعته تاني.",
    stale: "العرض اتغيّر أو انتهى، ومفيش حاجة اتسجلت. اطلب المراجعة تاني علشان تشوف العرض الجديد.",
    accepted: "طلبك اتأكد قبل كده، وباقي خطوة الدفع.",
    active: "اختيارك متفعّل بالفعل. مفيش حاجة مطلوبة منك هنا.",
  },
  "ar-MSA": {
    couponLabel: "رمز الخصم (اختياري)",
    invalidCoupon: "رمز الخصم غير مقبول مع هذا الاختيار. غيّره أو احذفه واطلب المراجعة مرة أخرى.",
    unavailable: "هذا الاختيار غير متاح الآن. غيّر اختيارك واطلب المراجعة مرة أخرى.",
    review: "اختيارك يحتاج إلى مراجعة قبل عرضه عليك. لا شيء مطلوب منك الآن.",
    showOffer: "اعرض الطلب",
    waiting: "طلبك في انتظار التحقق. لا حاجة إلى إرساله مرة أخرى.",
    stale: "تغيّر العرض أو انتهى، ولم يُسجَّل شيء. اطلب المراجعة مرة أخرى لترى العرض الجديد.",
    accepted: "تم تأكيد طلبك من قبل، وبقيت خطوة الدفع.",
    active: "اختيارك مفعَّل بالفعل. لا شيء مطلوب منك هنا.",
  },
  "ar-Gulf": {
    couponLabel: "كود الخصم (اختياري)",
    invalidCoupon: "كود الخصم مو مقبول مع هالاختيار. غيّره أو امسحه واطلب المراجعة مرة ثانية.",
    unavailable: "هالاختيار مو متاح الحين. غيّر اختيارك واطلب المراجعة مرة ثانية.",
    review: "اختيارك يحتاج مراجعة قبل ما نعرضه عليك. ما فيه شي مطلوب منك الحين.",
    showOffer: "اعرض الطلب",
    waiting: "طلبك ينتظر التحقق. ما تحتاج ترسله مرة ثانية.",
    stale: "العرض تغيّر أو انتهى، وما انسجّل شي. اطلب المراجعة مرة ثانية عشان تشوف العرض الجديد.",
    accepted: "طلبك تأكّد من قبل، وباقي خطوة الدفع.",
    active: "اختيارك مفعّل من قبل. ما فيه شي مطلوب منك هنا.",
  },
  en: {
    couponLabel: "Discount code (optional)",
    invalidCoupon:
      "This discount code is not accepted with this choice. Change or clear it and ask for the review again.",
    unavailable: "This choice is not available right now. Change it and ask for the review again.",
    review: "Your choice needs a review before we can show it. Nothing is needed from you now.",
    showOffer: "Show the order",
    waiting: "Your order is waiting to be verified. There is no need to send it again.",
    stale:
      "The offer changed or ended, and nothing was recorded. Ask for the review again to see the new one.",
    accepted: "Your order was confirmed before, and the payment step is still to come.",
    active: "Your choice is already active. Nothing is needed from you here.",
  },
};

type Outcome =
  | { kind: "offer"; offer: ChosenOfferData }
  | { kind: "owned"; items: OwnedCourseItem[] }
  | { kind: "invalid_coupon" | "unavailable" | "review" | "stale" }
  | { kind: "resume"; state: CourseResumeState };

const isText = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";
/** The same test the notice applies: a list with a gap is no ground for saying anything is owned. */
const isOwnedList = (items: unknown): items is OwnedCourseItem[] =>
  Array.isArray(items) &&
  items.length > 0 &&
  items.every(
    (item) =>
      typeof item === "object" &&
      item !== null &&
      isText(item.id) &&
      isText(item.name) &&
      (item.beneficiaryName === undefined || typeof item.beneficiaryName === "string"),
  ) &&
  new Set(items.map((item) => item.id)).size === items.length;

/** Only a reply of a known shape is an answer; anything else is no clear answer at all. */
function readOutcome(reply: unknown): Outcome | null {
  if (typeof reply !== "object" || reply === null) return null;
  const { kind, offer, items, state } = reply as {
    kind?: unknown;
    offer?: unknown;
    items?: unknown;
    state?: unknown;
  };
  if (kind === "resume") {
    return state === "accepted" || state === "active" || state === "pending"
      ? { kind, state }
      : null;
  }
  if (kind === "invalid_coupon" || kind === "unavailable" || kind === "review") return { kind };
  if (kind === "stale") return { kind };
  if (kind === "owned") return isOwnedList(items) ? { kind, items } : null;
  if (kind !== "offer" || typeof offer !== "object" || offer === null) return null;
  const { status, reference } = offer as { status?: unknown; reference?: unknown };
  if (status === "unavailable") return { kind, offer: { status } };
  const known = status === "review" || status === "exempt" || status === "pending";
  if (!known || !isText(reference)) return null;
  return { kind, offer: offer as ChosenOfferData };
}

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
/** From the platform's own generator or not at all: a guessable key is worse than none. */
function newRequestKey(): string | null {
  try {
    const key = globalThis.crypto.randomUUID();
    return UUID_V4.test(key) ? key : null;
  } catch {
    return null;
  }
}

type Props = {
  /**
   * The outside session this screen belongs to. Beneficiary references are temporary and mean
   * something only inside it, so a new value throws away every choice, answer and open offer.
   */
  sessionKey: string;
  tracks: readonly CourseSelectionTrack[];
  beneficiaries: readonly CourseSelectionBeneficiary[];
  /**
   * The server's word that an order is already waiting; nothing can be chosen or sent then.
   * When it is taken away again, the server has settled it: the screen is free and starts with
   * no offer at all.
   */
  pendingOffer?: CoursePendingOffer;
  /**
   * Asks the server what the selection comes to. Reject, or answer in another shape, when it is
   * not clear whether the request was looked at: the same selection is then not asked again.
   * An offer that is already `pending` closes the screen like `pendingOffer`.
   */
  onReview: (request: CourseReviewRequest) => Promise<CourseReviewReply>;
  /**
   * Confirms the offer on screen by its reference, once. `{ recorded: false }` lets the learner
   * confirm again and `{ kind: "stale" }` asks for a new review; a rejection or any other answer
   * is an unknown outcome and waits for the server.
   */
  onConfirm: (reference: string) => Promise<CourseConfirmReply>;
  /**
   * Hands the next step to the parent page when the review finds an order confirmed before. Called
   * once, with the state alone, and only for an answer to the request now on screen in this
   * session; nothing is sent again.
   */
  onResume: (state: CourseResumeState) => void;
};

/**
 * Wiring only: the selection, the server's answer to it and the confirmation of the offer shown.
 * It prices nothing, calls nothing but the two callbacks, and takes no payment.
 */
export function CourseReviewFlow(props: Props) {
  return <Flow key={props.sessionKey} {...props} />;
}

function Flow({ tracks, beneficiaries, pendingOffer, onReview, onConfirm, onResume }: Props) {
  const { locale } = useLocale();
  const text = copy[locale];
  const id = useId();
  const [value, setValue] = useState<CourseSelectionValue>({ choices: [] });
  const [coupon, setCoupon] = useState("");
  // Remounting the selection frees its button after a change it cannot see.
  const [selectionRound, setSelectionRound] = useState(0);
  const [answer, setAnswer] = useState<{ signature: string; outcome: Outcome } | null>(null);
  // A confirmation that is out or of unknown result. It blocks choosing and sending until the
  // server speaks again; its details go for good once the lists change under it.
  const [sent, setSent] = useState<{ offer: ChosenOfferData | null; waiting: boolean } | null>(
    null,
  );
  const [open, setOpen] = useState(false);
  // An order confirmed before this mount: the screen shows where it stands and nothing else.
  const [resumed, setResumed] = useState<CourseResumeState | null>(null);

  const turn = useRef(0);
  const asked = useRef(false);
  const alive = useRef(true);
  const requests = useRef(new Map<string, { key: string; attempts: number }>());
  const returnFocus = useRef<HTMLElement | null>(null);
  const showButton = useRef<HTMLButtonElement>(null);
  const staleNote = useRef<HTMLParagraphElement>(null);
  const resumeNote = useRef<HTMLParagraphElement>(null);
  const [staleFocus, setStaleFocus] = useState(0);

  const lists = JSON.stringify([tracks, beneficiaries]);
  const hasPending = pendingOffer !== undefined;
  // New lists or another order waiting outdate an answer still on its way.
  useEffect(() => {
    turn.current += 1;
  }, [lists, hasPending]);
  useEffect(() => {
    if (resumed !== null) resumeNote.current?.focus();
  }, [resumed]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (staleFocus > 0) staleNote.current?.focus();
  }, [staleFocus]);

  // A change of the lists ends what was answered or shown under them, even if they change back:
  // names and details of someone who may no longer be allowed must not stay or return.
  const [seenLists, setSeenLists] = useState(lists);
  if (seenLists !== lists) {
    setSeenLists(lists);
    setAnswer(null);
    setOpen(false);
    if (sent) setSent({ ...sent, offer: null });
  }
  // The parent's waiting order replaces whatever was here; when it goes, nothing old comes back.
  const [hadPending, setHadPending] = useState(hasPending);
  if (hadPending !== hasPending) {
    setHadPending(hasPending);
    setAnswer(null);
    setSent(null);
    setResumed(null);
    if (!hasPending) setOpen(false);
  }

  const outcome = answer?.outcome ?? null;
  const fresh = outcome?.kind === "offer" ? outcome.offer : null;
  const isBlocked = hasPending || sent !== null || resumed !== null;
  // While the confirmation is out, the offer stays as it was read; the wait shows it as pending.
  const isWaiting = hasPending || sent?.waiting === true || (sent !== null && sent.offer === null);
  const offer: ChosenOfferData | null =
    pendingOffer ??
    (sent
      ? sent.waiting && sent.offer !== null && sent.offer.status !== "unavailable"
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
  const freeSelection = () => {
    if (!asked.current) return;
    asked.current = false;
    setSelectionRound((round) => round + 1);
  };
  const changeCoupon = (next: string) => {
    forget();
    setCoupon(next.slice(0, COUPON_CODE_MAX_LENGTH));
    freeSelection();
  };

  const review = async (selection: CourseSelectionReview) => {
    // Nothing is sent while an order waits, whatever is still on screen.
    if (isBlocked) return { ok: false };
    const couponCode = coupon.trim();
    // The pairs alone, in one order: a path name or the order of choosing makes no new request.
    const pairs = selection.choices
      .map((choice) => JSON.stringify([choice.beneficiaryId, choice.itemId]))
      .sort();
    const signature = JSON.stringify([pairs, couponCode]);
    let known = requests.current.get(signature);
    if (!known) {
      const key = newRequestKey();
      // Without a key the request cannot be told from a new one later, so it does not go.
      if (key === null) return { ok: false };
      known = { key, attempts: 0 };
      requests.current.set(signature, known);
    }
    known.attempts += 1;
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
    // The server ended this key, whenever its word arrives; a newer key of the same pairs stays.
    if (next.kind === "stale" && requests.current.get(signature)?.key === known.key) {
      requests.current.delete(signature);
    }
    // Late for what is on screen now: the selection has moved on and ignores this too.
    if (!alive.current || turn.current !== mine) return { ok: true };
    if (next.kind === "resume") {
      setResumed(next.state);
      onResume(next.state);
      return { ok: true };
    }
    setAnswer({ signature, outcome: next });
    if (next.kind === "stale") return { ok: false };
    if (next.kind === "offer" && next.offer.status === "pending") {
      setSent({ offer: next.offer, waiting: true });
    }
    returnFocus.current =
      pressed instanceof HTMLElement && pressed !== document.body ? pressed : null;
    setOpen(next.kind === "offer");
    return { ok: true };
  };

  const confirm = async (reference: string) => {
    const shown = offer;
    const signature = answer?.signature;
    const canConfirm =
      shown !== null &&
      !isBlocked &&
      signature !== undefined &&
      (shown.status === "review" || shown.status === "exempt") &&
      shown.reference === reference;
    // Not the offer on screen: certain that nothing was sent, so nothing was recorded.
    if (!canConfirm) throw new Error("not the offer on screen");
    setSent({ offer: shown, waiting: false });
    let reply: { recorded?: unknown; kind?: unknown } | null | undefined;
    try {
      reply = await onConfirm(reference);
    } catch {
      reply = undefined;
    }
    if (reply?.kind === "stale") {
      // Ended without a record: the offer and its key go, the choice and the coupon stay.
      requests.current.delete(signature);
      if (alive.current) {
        turn.current += 1;
        setSent(null);
        setOpen(false);
        setAnswer({ signature, outcome: { kind: "stale" } });
        freeSelection();
        setStaleFocus((count) => count + 1);
      }
      throw new Error("stale offer");
    }
    if (reply?.recorded === false) {
      if (alive.current) setSent(null);
      throw new Error("not recorded");
    }
    // Recorded or unknown: wait. Details dropped meanwhile stay dropped.
    if (alive.current) setSent((now) => (now ? { ...now, waiting: true } : now));
  };

  const message =
    outcome?.kind === "unavailable"
      ? text.unavailable
      : outcome?.kind === "review"
        ? text.review
        : null;

  return (
    <div dir={LOCALE_META[locale].dir} className="min-w-0 space-y-4 text-start text-sm">
      {isWaiting || resumed !== null ? (
        <p
          ref={resumeNote}
          tabIndex={-1}
          role="status"
          className="rounded-xl border bg-muted/30 p-3 [overflow-wrap:anywhere]"
        >
          {hasPending || resumed === null || resumed === "pending" ? text.waiting : text[resumed]}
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
            {outcome?.kind === "stale" && (
              <p ref={staleNote} tabIndex={-1} className="rounded-xl border bg-muted/30 p-3">
                {text.stale}
              </p>
            )}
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
