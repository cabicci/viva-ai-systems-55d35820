import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import type { AuthContinuity, AuthGeneration } from "@/lib/auth-context";
import type { CheckoutCheck, PurchaseOutcome } from "@/lib/billing/checkout-client";
import type { PackageKey } from "./contracts";
import type { SupportedLocale } from "@/lib/locale/types";

type UncertainCardCopy = {
  /** One failed card request. It says nothing about a charge and invites no second payment. */
  failed: string;
  message: string;
  /** Another question top-up, never the one last clicked on this screen. */
  earlierTopup: string;
  topupNotSent: string;
  laterAttempt: string;
  help: string;
  contact: string;
};

/** The message neither confirms nor denies a charge. Only evidence about the attempt can. */
const UNCERTAIN: Record<SupportedLocale, UncertainCardCopy> = {
  "ar-EG": {
    failed: "مقدرناش نكمّل طلب الدفع ده. لو ليك محاولة سابقة، اتأكد من نتيجتها الأول.",
    message: "لسه ما اتأكدناش من نتيجة الدفع. ما تدفعش تاني قبل ما تتأكد من حالة الطلب.",
    earlierTopup: "نتيجة شحنة سابقة لسه مش مؤكدة.",
    topupNotSent: "محاولة الشحن دي ما اتبعتش.",
    laterAttempt: "الطلب الأخير اترفض، ولسه فيه محاولة سابقة ما اتأكدناش من نتيجتها.",
    help: "ابعتلنا نوع الطلب ووقت المحاولة، ومن غير أي بيانات للبطاقة.",
    contact: "تواصل معانا",
  },
  "ar-MSA": {
    failed: "تعذّر إكمال طلب الدفع هذا. إن كانت لديك محاولة سابقة، فتحقق من نتيجتها أولًا.",
    message: "لم نتأكد بعد من نتيجة الدفع. لا تدفع مرة أخرى قبل التحقق من حالة الطلب.",
    earlierTopup: "ما زالت نتيجة عملية شحن سابقة غير مؤكدة.",
    topupNotSent: "لم تُرسل محاولة الشحن هذه.",
    laterAttempt: "رُفض الطلب الأخير، وما زالت نتيجة محاولة سابقة غير مؤكدة.",
    help: "أرسل لنا نوع الطلب ووقت المحاولة، دون أي بيانات للبطاقة.",
    contact: "تواصل معنا",
  },
  "ar-Gulf": {
    failed: "ما قدرنا نكمل طلب الدفع هذا. لو عندك محاولة سابقة، تأكد من نتيجتها أول.",
    message: "للحين ما تأكدنا من نتيجة الدفع. لا تدفع مرة ثانية قبل ما تتأكد من حالة الطلب.",
    earlierTopup: "نتيجة شحنة سابقة للحين مو مؤكدة.",
    topupNotSent: "هالمحاولة للشحن ما انرسلت.",
    laterAttempt: "الطلب الأخير انرفض، وللحين ما تأكدنا من نتيجة محاولة سابقة.",
    help: "أرسل لنا نوع الطلب ووقت المحاولة، بدون أي بيانات للبطاقة.",
    contact: "تواصل معنا",
  },
  en: {
    failed:
      "We couldn't complete this payment request. If you made an earlier attempt, check its result first.",
    message:
      "We couldn't confirm the payment outcome. Please check your order status before making another payment.",
    earlierTopup: "The result of an earlier top-up is still unconfirmed.",
    topupNotSent: "This top-up attempt wasn’t sent.",
    laterAttempt:
      "Your latest request was refused, and we still haven't confirmed the result of an earlier attempt.",
    help: "Send us the order type and the time of the attempt, without any card details.",
    contact: "Contact us",
  },
};

export function uncertainCardCopy(locale: SupportedLocale): UncertainCardCopy {
  return UNCERTAIN[locale] ?? UNCERTAIN.en;
}

/** `failed` claims nothing more. A Test call can fail after it was sent. */
type AttemptOutcome = PurchaseOutcome | "failed";

/** Only the checkout client knows whether a purchase request was sent and refused. */
function attemptOutcome(cause: unknown): AttemptOutcome {
  const outcome = (cause as { outcome?: unknown } | null | undefined)?.outcome;
  return outcome === "unknown" || outcome === "refused" || outcome === "not_sent"
    ? outcome
    : "failed";
}

type CardAuth = {
  user?: { id: string } | null;
  authContinuity: AuthContinuity;
  authGeneration: AuthGeneration;
  isAuthGenerationCurrent: (captured: AuthGeneration) => boolean;
};
/** Outside the app root there is no session to follow. */
const NO_AUTH: CardAuth = Object.freeze({
  authContinuity: Object.freeze({ continuity: 0 }),
  authGeneration: Object.freeze({ value: 0 }),
  isAuthGenerationCurrent: () => true,
});

/** One click. Its number is its place in the order in which attempts started. */
type Started = Readonly<{ request?: string; sequence: number }>;
type Purchase = Readonly<{
  /** The attempt that started last, and its result unless that is a link or still unknown. */
  latest: Started & Readonly<{ result?: Exclude<AttemptOutcome, "unknown"> }>;
  /** Every unresolved request, kept apart from the others. */
  unresolved: readonly Started[];
}>;
type Purchases = Readonly<Record<string, Purchase | undefined>>;
const NONE: Purchases = Object.freeze({});
export type CardOutcomeStore = {
  auth: CardAuth;
  purchases: Purchases;
  start: (purchase: string, request?: string) => Started;
  settle: (purchase: string, attempt: Started, result: AttemptOutcome) => void;
  isLatest: (purchase: string, attempt: Started) => boolean;
  hasUnresolved: (purchase: string) => boolean;
};

/**
 * One uninterrupted session's record, held only in this component's memory.
 * Auth continuity decides what is displayed: a repeated sign-in event keeps it,
 * while signing out or changing account hides it in the same render. Whether a
 * late reply is accepted is decided by the auth generation, in `useCardOutcome`.
 */
export function useCardOutcomeStore(auth: CardAuth = NO_AUTH): CardOutcomeStore {
  const session = auth.authContinuity;
  const [saved, setSaved] = useState({ session, purchases: NONE });
  /** The same record, readable by a reply that arrives before the next render. */
  const record = useRef(saved);
  const sequence = useRef(0);
  const update = useCallback(
    (purchase: string, change: (before: Purchase | undefined) => Purchase) => {
      const current = record.current;
      // A reply to an ended session cannot replace the record of a newer one.
      if (current.session.continuity > session.continuity) return;
      const purchases = current.session === session ? current.purchases : NONE;
      record.current = {
        session,
        purchases: { ...purchases, [purchase]: change(purchases[purchase]) },
      };
      setSaved(record.current);
    },
    [session],
  );
  const start = useCallback(
    (purchase: string, request?: string) => {
      sequence.current += 1;
      const attempt = { request, sequence: sequence.current };
      // Starting an attempt retires the line about the one before it, whatever comes back.
      update(purchase, (before) => ({ latest: attempt, unresolved: before?.unresolved ?? [] }));
      return attempt;
    },
    [update],
  );
  const settle = useCallback(
    (purchase: string, attempt: Started, result: AttemptOutcome) =>
      update(purchase, (before) => {
        const { latest, unresolved } = before ?? { latest: attempt, unresolved: [] };
        if (result === "unknown") {
          const others = unresolved.filter((entry) => entry.request !== attempt.request);
          return { latest, unresolved: [...others, attempt] };
        }
        // A late reply says nothing about an attempt that started after it.
        if (latest.sequence !== attempt.sequence) return { latest, unresolved };
        return { latest: { ...attempt, result }, unresolved };
      }),
    [update],
  );
  const isLatest = useCallback(
    (purchase: string, attempt: Started) =>
      record.current.purchases[purchase]?.latest.sequence === attempt.sequence,
    [],
  );
  const hasUnresolved = useCallback(
    (purchase: string) => {
      const { session: owner, purchases } = record.current;
      return owner === session && !!purchases[purchase]?.unresolved.length;
    },
    [session],
  );
  const purchases = saved.session === session ? saved.purchases : NONE;
  return useMemo(
    () => ({ auth, purchases, start, settle, isLatest, hasUnresolved }),
    [auth, purchases, start, settle, isLatest, hasUnresolved],
  );
}

export const CardOutcomeContext = createContext<CardOutcomeStore | null>(null);

/** One click on a card button. Use it right after the last wait, with nothing in between. */
export type CardAttempt = {
  /**
   * Throw, before anything is sent or opened, unless this is still the active attempt
   * of the same sign-in. Pass the session just read to compare its owner as well.
   */
  check: CheckoutCheck;
  /** Open the card page if this attempt is still the one on the screen. */
  open: (url: string) => boolean;
  /**
   * Record a failure. True when the caller must not show its own error: this or
   * an earlier attempt is unresolved, or this attempt is no longer the active one.
   */
  fail: (cause: unknown) => boolean;
};

export type CardOutcome = {
  /** This purchase, or the independent order last clicked on this screen, is unresolved. */
  uncertain: boolean;
  /** Another independent order of this purchase is still unresolved. */
  earlier: boolean;
  /**
   * The last click on this screen failed, is still the latest, its selection has not
   * changed since, and nothing is unresolved.
   */
  showsFailure: boolean;
  /** The attempt that started last was refused while another result is unresolved. */
  laterRefused: boolean;
  /** The top-up last clicked on this screen was not sent while another result is unresolved. */
  topupNotSent: boolean;
  /**
   * A new object for each opened checkout or selection, and null once it is closed.
   * Undefined means that no `PaymentMethods` is attached, which is not a closed one.
   */
  view: RefObject<object | null | undefined>;
  /**
   * The customer changed what is being bought, the code included. The failure of the
   * last click does not come back with the old selection. Notices are not affected.
   */
  retireFailure: () => void;
  /** Call on the click, before any wait. Independent orders pass their request id. */
  begin: (request?: string) => CardAttempt;
};

/** Pro and Pro Plus are one adult subscription. */
export function subscriptionPurchase(packageKey: PackageKey | undefined): string {
  return packageKey === "pro" || packageKey === "pro_plus" ? "core" : String(packageKey);
}

/**
 * Unresolved card attempts for one purchase, shared by every page of the open app.
 * Later refusals, price reviews and method changes are not evidence about an
 * earlier attempt, so nothing here clears it. Independent orders keep separate
 * notices: the one last clicked on this screen, and a single one for all the others.
 * Outside the app root the record lasts only as long as the component.
 */
export function useCardOutcome(purchase: string): CardOutcome {
  const local = useCardOutcomeStore();
  const store = useContext(CardOutcomeContext) ?? local;
  const view = useRef<object | null | undefined>(undefined);
  /** This screen's visit to this purchase. It ends in the commit that leaves it. */
  const visit = useRef<object | null>(null);
  useLayoutEffect(() => {
    visit.current = { purchase };
    return () => {
      visit.current = null;
    };
  }, [purchase]);
  /** The last click on this screen. Only independent orders have a request id. */
  const [clicked, setClicked] = useState<Started & { retired?: true }>();
  const retireFailure = useCallback(
    () => setClicked((last) => last && { ...last, retired: true }),
    [],
  );
  const { latest, unresolved = [] } = store.purchases[purchase] ?? {};
  const pending = unresolved.length > 0;
  const ownLatest = latest !== undefined && latest.sequence === clicked?.sequence;
  return {
    uncertain: unresolved.some((entry) => entry.request === clicked?.request),
    earlier: unresolved.some((entry) => entry.request !== clicked?.request),
    showsFailure: !pending && ownLatest && latest.result !== undefined && !clicked?.retired,
    laterRefused: pending && latest?.result === "refused",
    topupNotSent:
      pending && ownLatest && latest.result === "not_sent" && latest.request !== undefined,
    view,
    retireFailure,
    begin(request) {
      const { auth } = store;
      const generation = auth.authGeneration;
      const owner = auth.user?.id;
      const startedVisit = visit.current;
      const startedView = view.current;
      const attempt = store.start(purchase, request);
      const keepNotice = () => store.settle(purchase, attempt, "unknown");
      /** Read the live identities, because an older reply can arrive before the next render. */
      const isActive = () =>
        startedVisit !== null &&
        visit.current === startedVisit &&
        startedView !== null &&
        view.current === startedView &&
        store.isLatest(purchase, attempt);
      let stopped = false;
      setClicked(attempt);
      return {
        check(session) {
          const sameOwner = auth === NO_AUTH || !session || session.user.id === owner;
          if (sameOwner && isActive() && auth.isAuthGenerationCurrent(generation)) return;
          stopped = true;
          throw new Error("CHECKOUT_CHANGED");
        },
        open(url) {
          if (!auth.isAuthGenerationCurrent(generation)) {
            keepNotice();
            return false;
          }
          if (!isActive()) return false;
          try {
            window.location.assign(url);
            return true;
          } catch {
            keepNotice();
            return false;
          }
        },
        fail(cause) {
          const current = auth.isAuthGenerationCurrent(generation);
          const reply = stopped ? "not_sent" : attemptOutcome(cause);
          // A refusal read after the sign-in changed is not shown as one.
          const outcome = reply === "refused" && !current ? "unknown" : reply;
          store.settle(purchase, attempt, outcome);
          if (outcome === "unknown" || stopped || !current || !isActive()) return true;
          return store.hasUnresolved(purchase);
        },
      };
    },
  };
}
