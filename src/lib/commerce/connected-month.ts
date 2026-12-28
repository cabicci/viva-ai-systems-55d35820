// Isolated server fixture. Only the opaque review token crosses the client boundary.
import type postgres from "postgres";
import { recoverMonth } from "./resume-month";
import { readMonthProof, readMonthProofIn, type MonthProof } from "./month-proof";
import { makeMonthOrder } from "./month-order";
import { makeMonthAccess, makeSimulatedReceipt } from "./month-access";
import { makeOrderStore } from "./personal-order-store";
import {
  acceptPersonalOrder, estimatePersonalOrder, purchaseAgain, replacePersonalOrder,
  type EstimatePeriod, type EstimateResult,
} from "./personal-order";
import { chooseRenewal } from "./renewal-store";

type Item = NonNullable<MonthProof["order"]>;
type Price = Extract<EstimateResult, { kind: "estimate" }>;
type Offer = {
  id: string;
  code: string | undefined;
  review: string;
  proof: MonthProof;
  price: Price;
  chosen: boolean;
};
type Link = { code: string; used: boolean; valid: boolean | null };
type Frame = MonthProof & { target: Link | null; sale: boolean };
type Access = {
  asOfMs: number;
  accessUntilMs: number | null;
  canReset: boolean;
  canReplay: boolean;
  needsConsent: boolean;
  invitePending: boolean;
};
type Snapshot = Access & {
  isReplacement: boolean;
  stage: "choose" | "open" | "wait" | "active";
  amountMinor: number;
  originalMinor: number;
  discountMinor: number;
  pricing: "regular" | "discounted" | "complimentary";
  invitation: boolean;
  review: string | null;
  renewal: null | {
    enabled: boolean; amountMinor: number; currency: "EGP"; dueAtMs: number; canStop: boolean;
  };
  currency: "EGP";
  plan: "pro";
  market: "EG";
  interval: "month";
  startsAtMs: number | null;
  endsAtMs: number | null;
  repeated: boolean;
  priorUntilMs: number | null;
  basis: Price["basis"] | null;
  notice: null | "updated" | "pending" | "renewal" | "replacement" | "coupon_unavailable";
  lesson?: typeof example;
};
type State = Access & {
  stage: "review" | "blocked_offer" | "ended" | "replace" | "stop_required" | "used";
  replacementReason: "expired_order" | "closed_renewal" | null;
  priorUntilMs: number | null;
  review: string | null;
  lesson?: typeof example;
};
type Result = Snapshot | State;
const month = { plan: "pro", market: "EG", interval: "month", currency: "EGP" } as const;

const example = {
  ar: {
    title: "راجع رد الأداة قبل ما تستخدمه",
    body: "اطلب من أداة الذكاء الاصطناعي تلخّص فقرة عندك في 3 نقط. بعدها ارجع للفقرة، واتأكد إن كل نقطة موجودة فيها فعلًا.",
    note: "ده مثال قصير مكان الدرس، مش من مناهج مسارات.",
  },
  en: {
    title: "Check the tool's reply before you use it",
    body: "Ask an AI tool to summarise one of your paragraphs in 3 points. Then go back to the paragraph and check that every point is really there.",
    note: "This is a short stand-in for a lesson. It is not from the Masaarat curricula.",
  },
};

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error("MONTH_UNAVAILABLE");
}

function complete(item: Item) {
  return item.phase === "paid" || item.phase === "waived";
}

function accessEnd(p: MonthProof) {
  const a = p.access;
  return a && p.covered && a.startsAtMs <= p.asOfMs && p.asOfMs < a.endsAtMs &&
    p.accessUntilMs !== null && p.accessUntilMs >= a.endsAtMs ? p.accessUntilMs : null;
}

function eligible(p: MonthProof) {
  if (p.orderUnderReview || p.renewalBlocked || p.stopAnchor ||
      p.covered !== (accessEnd(p) !== null)) return false;
  if (p.needsConsent && (!p.covered || p.renewal ||
      !["changed", "missing"].includes(p.needsConsent.issue))) return false;
  const r = p.renewal;
  if (r && (!p.covered || p.accessUntilMs !== r.dueAtMs || (r.enabled && !r.canStop))) return false;
  switch (p.purchase) {
    case "first": return !p.order && !p.lastCompletedId && !p.covered;
    case "again": return !!p.lastCompletedId && !!p.order && complete(p.order) &&
      p.order.orderId === p.lastCompletedId;
    case "replace": return p.order?.phase === "price" && p.order.origin === null;
    default: return false;
  }
}

function sameTarget(a: MonthProof, b: MonthProof) {
  return eligible(b) && a.purchase === b.purchase && a.lastCompletedId === b.lastCompletedId &&
    a.order?.orderId === b.order?.orderId && a.order?.quoteId === b.order?.quoteId &&
    a.order?.closedRenewal === b.order?.closedRenewal;
}

const cairoDay = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit",
});

// Confirm the Cairo dates of an immediate month and the exact instants of a queued one.
function samePeriod(a: Price, b: EstimatePeriod, now: number) {
  if (a.basis !== b.basis || now < a.calculatedAtMs) return false;
  if (a.basis === "after_balance") {
    return a.startsAtMs === b.startsAtMs && a.endsAtMs === b.endsAtMs;
  }
  return a.startsAtMs === a.calculatedAtMs && b.startsAtMs === now &&
    cairoDay.format(a.startsAtMs) === cairoDay.format(b.startsAtMs) &&
    cairoDay.format(a.endsAtMs) === cairoDay.format(b.endsAtMs);
}

function unchanged(a: MonthProof, b: MonthProof) {
  const x = a.renewal;
  const y = b.renewal;
  const i = a.needsConsent;
  const j = b.needsConsent;
  return sameTarget(a, b) &&
    a.stoppedReservationAtMs === b.stoppedReservationAtMs &&
    i?.anchorOrderId === j?.anchorOrderId && i?.lastSeq === j?.lastSeq &&
    i?.consentSeq === j?.consentSeq && i?.issue === j?.issue &&
    a.covered === b.covered && a.accessUntilMs === b.accessUntilMs &&
    x?.anchorOrderId === y?.anchorOrderId && x?.lastSeq === y?.lastSeq &&
    x?.consentSeq === y?.consentSeq && x?.enabled === y?.enabled &&
    x?.amountMinor === y?.amountMinor && x?.currency === y?.currency &&
    x?.dueAtMs === y?.dueAtMs && x?.canStop === y?.canStop;
}

function numbers(amountMinor: number, originalMinor: number) {
  check(Number.isSafeInteger(amountMinor) && Number.isSafeInteger(originalMinor) &&
    amountMinor >= 0 && originalMinor > 0 && originalMinor >= amountMinor);
  const discountMinor = originalMinor - amountMinor;
  const pricing: Snapshot["pricing"] = amountMinor === 0
    ? "complimentary" : discountMinor > 0 ? "discounted" : "regular";
  return { originalMinor, discountMinor, amountMinor, pricing };
}

function renewal(p: MonthProof, projectedEnd?: number) {
  const r = p.renewal;
  if (!r) return null;
  return {
    enabled: r.enabled, amountMinor: r.amountMinor, currency: r.currency,
    dueAtMs: r.enabled && projectedEnd !== undefined ? projectedEnd : r.dueAtMs,
    canStop: projectedEnd !== undefined && r.enabled && r.canStop,
  };
}

export async function makeConnectedMonth(
  db: ReturnType<typeof postgres>,
  clock: () => number,
  session: Readonly<{ accountId: string; adult: boolean }>,
  mode: "start" | "resume" = "resume",
  invitation?: string,
) {
  check(session?.adult === true && (mode === "start" || mode === "resume"));
  const owner = { accountId: session.accountId, adult: session.adult };
  const actor = owner.accountId;
  const initial = await recoverMonth(db, owner, clock);
  check(initial.kind !== "blocked" && (initial.kind !== "missing" || mode === "start"));
  const orders = makeMonthOrder(db, clock);
  const access = makeMonthAccess(db, clock);
  let invited = invitation !== undefined;
  let stopReview: { token: string; proof: MonthProof } | null = null;
  let held = initial.kind === "found" ? initial.orderId : null;
  let offer: Offer | null = null;
  let boundAttempt: string | null = null;
  let repeated = false;
  let viewed = false;
  let lastNotice: Snapshot["notice"] = null;

  function sameSession() {
    check(session.accountId === actor && session.adult === true);
  }

  async function proof(): Promise<Frame> {
    sameSession();
    const p = await readMonthProof(db, owner, clock);
    check(p);
    const target = invited ? await link(p.asOfMs) : null;
    const [sale] = eligible(p) ? await db`
      SELECT 1 FROM lab.terms WHERE product_id='pro' AND plan='pro' AND market='EG'
        AND term='month' AND currency='EGP' AND amount>0 AND revision>0
    ` : [];
    sameSession();
    return { ...p, target, sale: !!sale };
  }

  // A used invitation proves neither current eligibility nor access. Check the grant separately.
  async function link(now: number) {
    if (invitation !== "demo-invite-one") return null;
    const [match] = await db<Link[]>`
      SELECT i.code, (c.enabled AND c.capacity = 1 AND c.eligible_students = ARRAY[i.student]
        AND t.amount > 0 AND t.currency = 'EGP' AND t.revision > 0
        AND lab.coupon_room(c, i.student, NULL)
        AND c.starts_at_ms <= ${now}::bigint AND ${now}::bigint < c.ends_at_ms) AS valid,
        EXISTS (
          SELECT 1 FROM lab.coupon_reservations r
          JOIN lab.coupon_outcomes x ON x.order_id = r.order_id
          WHERE r.code = i.code AND r.student = i.student AND x.state = 'redeemed'
            AND lab.has_exemption(r.order_id)
        ) AS used
      FROM lab.invitations i JOIN lab.coupons c ON c.code = i.code
      LEFT JOIN lab.terms t ON t.product_id = 'pro' AND t.plan = 'pro'
        AND t.market = 'EG' AND t.term = 'month'
      WHERE i.reference = ${invitation} AND i.code = 'PRIVATE_MONTH' AND i.student = ${actor}
    `;
    return match ?? null;
  }

  function pendingInvite(p: Frame) {
    return invited && p.target?.valid === true && !p.target.used;
  }

  function allowReset(p: Frame) {
    return p.sale && eligible(p) && (!invited || (p.target?.used === true && !p.covered));
  }

  function replayable(p: MonthProof) {
    const item = p.order;
    return p.purchase === "again" && accessEnd(p) !== null && !p.orderUnderReview &&
      !!item && item.origin === "paid" && item.phase === "paid" && item.amountMinor > 0 &&
      !!item.simulationAttemptId && p.lastCompletedId === item.orderId;
  }

  function accessFields(p: Frame): Access {
    return {
      asOfMs: p.asOfMs, accessUntilMs: accessEnd(p), canReset: allowReset(p),
      canReplay: false, needsConsent: !!p.needsConsent, invitePending: pendingInvite(p),
    };
  }

  function state(p: Frame, stage: State["stage"]): State {
    let review: string | null = null;
    if (stage === "stop_required") {
      if (p.stopAnchor && p.purchase === stage) {
        stopReview = { token: globalThis.crypto.randomUUID(), proof: p };
        review = stopReview.token;
      } else stage = "blocked_offer";
    }
    if (stage === "review" && !p.orderUnderReview) stage = "blocked_offer";
    return {
      ...accessFields(p), stage, priorUntilMs: accessEnd(p), review,
      replacementReason: stage === "replace"
        ? p.order?.closedRenewal ? "closed_renewal" : "expired_order"
        : null,
    };
  }

  // A failed purchase never removes an independent, proven lesson.
  function current(p: Frame): Result {
    if (p.orderUnderReview || p.purchase === "review") return state(p, "review");
    if (p.purchase === "pending") return saved(p);
    if (p.purchase === "stop_required" || p.purchase === "replace") return state(p, p.purchase);
    if (invited && p.target?.used && !p.covered) return state(p, "used");
    if (p.purchase === "again") return p.covered ? saved(p) : state(p, "ended");
    return state(p, "blocked_offer");
  }

  function saved(p: Frame): Snapshot {
    const item = p.order;
    check(item);
    const active = complete(item);
    check(item.phase !== "price" && (active
      ? p.purchase === "again" && accessEnd(p) !== null && item.endsAtMs === p.accessUntilMs
      : p.purchase === "pending" && item.origin === null));
    if (held !== item.orderId) repeated = false;
    held = item.orderId;
    boundAttempt = item.simulationAttemptId;
    const notice = !active && pendingInvite(p) ? "pending" : null;
    const canReplay = active && replayable(p);
    return {
      ...accessFields(p), ...month, ...numbers(item.amountMinor, item.originalMinor),
      stage: active ? "active" : item.phase === "wait" ? "wait" : "open",
      review: null, startsAtMs: item.startsAtMs, endsAtMs: item.endsAtMs,
      basis: null, invitation: item.invitation, isReplacement: false, canReplay,
      repeated: repeated && canReplay, renewal: renewal(p), notice,
      priorUntilMs: active ? null : accessEnd(p),
    };
  }

  function card(o: Offer, p: Frame, notice: Snapshot["notice"] = null): Snapshot {
    const q = o.price;
    lastNotice = notice;
    return {
      ...accessFields(p), ...month, ...numbers(q.amountMinor, q.originalMinor ?? q.amountMinor),
      stage: "choose", invitation: invited, review: o.review, invitePending: false,
      startsAtMs: q.startsAtMs, endsAtMs: q.endsAtMs, repeated: false,
      renewal: renewal(p, q.endsAtMs), priorUntilMs: accessEnd(p), basis: q.basis,
      isReplacement: p.purchase === "replace", notice,
    };
  }

  async function estimate(p: MonthProof, id: string): Promise<Price | null> {
    if (!eligible(p)) return null;
    const store = makeOrderStore(db, clock, (t) => t + 60_000);
    const q = p.purchase === "replace" && p.order
      ? await estimatePersonalOrder(store, owner, id, { kind: "replace", expectedOrderId: p.order.orderId })
      : p.lastCompletedId === null
        ? await orders.estimate(owner, id)
        : await estimatePersonalOrder(store, owner, id,
            { kind: "again", expectedPaidOrderId: p.lastCompletedId });
    if (!("kind" in q) || q.plan !== "pro" || q.market !== "EG" || q.interval !== "month" ||
        q.currency !== "EGP" || q.timeZone !== "Africa/Cairo" ||
        (invited && (q.amountMinor !== 0 || !q.originalMinor)) ||
        (p.covered ? q.basis !== "after_balance" || q.startsAtMs !== p.accessUntilMs
                   : q.basis !== "from_availability" || q.startsAtMs !== q.calculatedAtMs)) return null;
    return q;
  }

  function samePrice(a: Price, b: Price) {
    return a.originalMinor === b.originalMinor && a.amountMinor === b.amountMinor &&
      samePeriod(a, b, b.calculatedAtMs);
  }

  function present(
    p: Frame, id: string, price: Price, code: string | undefined, notice: Snapshot["notice"],
  ): Snapshot {
    offer = { id, code, proof: p, price, review: globalThis.crypto.randomUUID(), chosen: false };
    repeated = false;
    return card(offer, p, notice);
  }

  // A rejected entry invalidates the old confirmation, including for a private code.
  // Retain any still-valid discount. Never turn an invitation into a paid offer.
  async function badCoupon(p: Frame, previous: Offer | null): Promise<Result> {
    offer = null;
    if (!eligible(p)) return current(p);
    if (invited || !allowReset(p)) return state(p, "blocked_offer");
    if (previous && sameTarget(previous.proof, p) && p.asOfMs < previous.price.expiresAtMs) {
      const retained = await estimate(p, previous.id);
      if (retained) return present(p, previous.id, retained, previous.code, "coupon_unavailable");
    }
    return issue(p, undefined, "coupon_unavailable");
  }

  async function issue(
    p: Frame, code?: string, notice: Snapshot["notice"] = null,
  ): Promise<Result> {
    const previous = offer;
    offer = null;
    if (!eligible(p)) return current(p);
    if (invited) {
      if (!pendingInvite(p) || !p.target) return state(p, "blocked_offer");
      code = p.target.code;
    } else if (code !== undefined) {
      if (!code || code.length > 120 || /[\s\0]/u.test(code)) return badCoupon(p, previous);
      const [privateLink] = await db`
        SELECT 1 FROM lab.invitations WHERE code = ${code} OR reference = ${code}
      `;
      if (privateLink || code === "PRIVATE_MONTH") return badCoupon(p, previous);
    }
    sameSession();
    const issued = await orders.issue(owner, code);
    const price = issued && await estimate(p, issued.quoteId);
    if (!issued || !price) {
      const latest = await proof();
      if (!sameTarget(p, latest)) return current(latest);
      return !invited && code !== undefined
        ? badCoupon(latest, previous) : state(latest, "blocked_offer");
    }
    return present(p, issued.quoteId, price, code, notice);
  }

  // Reuse the displayed token only while the same terms and decision hold.
  async function refresh(p: Frame, o: Offer, choose: boolean): Promise<Result> {
    if (!sameTarget(o.proof, p)) {
      offer = null;
      return current(p);
    }
    if (p.asOfMs >= o.price.expiresAtMs) return issue(p, o.code, "updated");
    const price = await estimate(p, o.id);
    if (!price) {
      offer = null;
      const latest = await proof();
      if (!sameTarget(o.proof, latest)) return current(latest);
      // A valid personal invitation covers the month at the current price.
      // Reissue once for a fresh review. A failed issue never retries an invitation.
      if (pendingInvite(latest) || latest.asOfMs >= o.price.expiresAtMs) {
        return issue(latest, o.code, "updated");
      }
      return !invited && o.code !== undefined
        ? badCoupon(latest, null) : state(latest, "blocked_offer");
    }
    if (!unchanged(o.proof, p) || !samePrice(o.price, price)) {
      return present(p, o.id, price, o.code, "updated");
    }
    if (choose) o.chosen = true;
    return card(o, p, choose ? null : lastNotice);
  }

  async function accept(p: Frame, token: string): Promise<Result> {
    const o = offer;
    if (!o || !sameTarget(o.proof, p)) {
      offer = null;
      return current(p);
    }
    if (o.review !== token) return state(p, "blocked_offer");
    if (!unchanged(o.proof, p) || p.asOfMs >= o.price.expiresAtMs) return refresh(p, o, false);
    if (o.price.amountMinor > 0 && !o.chosen) return state(p, "blocked_offer");

    // The store already holds the slot, orders, terms, agreement, events and coupon.
    // The same transaction rechecks the displayed decision before any new insert.
    const store = makeOrderStore(db, clock, (t) => t + 60_000, async (tx, q, now, range) => {
      sameSession();
      if (offer !== o || q.quoteId !== o.id || q.productId !== "pro" || q.plan !== "pro" ||
          q.market !== "EG" || q.interval !== "month" || q.currency !== "EGP" ||
          q.amountMinor !== o.price.amountMinor ||
          q.originalMinor !== (o.price.originalMinor ?? o.price.amountMinor) ||
          !samePeriod(o.price, range, now) || now >= q.expiresAtMs) return false;
      const current = await readMonthProofIn(tx, owner, now);
      if (!current || !unchanged(o.proof, current)) return false;
      if (o.code === undefined) return q.couponRevision === null && !invited;
      // Omit this one verified reservation only while replacing its own order.
      const skip = current.purchase === "replace" ? current.order?.orderId ?? null : null;
      const [source] = await tx<{ reference: string | null; student: string | null }[]>`
        SELECT i.reference, i.student FROM lab.coupon_quotes b
        LEFT JOIN lab.invitations i ON i.code = b.code
        WHERE b.quote_id = ${q.quoteId} AND b.student = ${actor} AND b.code = ${o.code}
          AND lab.valid_coupon_quote(b.quote_id, ${now}::bigint, ${skip}::text)
      `;
      return !!source && (invited
        ? source.reference === invitation && source.student === actor &&
          q.amountMinor === 0 && q.discountMinor === q.originalMinor
        : source.reference === null);
    });
    const prior = o.proof.lastCompletedId;
    try {
      if (o.proof.purchase === "replace" && o.proof.order) {
        await replacePersonalOrder(store, owner, o.id, o.proof.order.orderId);
      } else if (prior === null) {
        await acceptPersonalOrder(store, owner, o.id);
      } else {
        await purchaseAgain(store, owner, o.id, prior);
      }
    } catch (error) {
      // A lost commit response must not trigger another acceptance.
      const observed = await proof();
      if (sameTarget(o.proof, observed)) throw error;
      offer = null;
      return current(observed);
    }
    const after = await proof();
    if (after.order?.quoteId === o.id) {
      check(after.order.amountMinor === o.price.amountMinor &&
        after.order.originalMinor === (o.price.originalMinor ?? o.price.amountMinor) &&
        after.order.invitation === invited &&
        (after.order.amountMinor > 0 || after.order.phase === "waived"));
    }
    if (offer === o && sameTarget(o.proof, after)) {
      // The date or the agreement may have changed while waiting for the lock.
      const response = await refresh(after, o, false);
      if (response.stage !== "choose" || response.review !== token) return response;
      offer = null;
      return state(after, "blocked_offer");
    }
    offer = null;
    return current(after);
  }

  function canStop(p: MonthProof, token: string) {
    if (stopReview?.token === token) {
      const a = stopReview.proof.stopAnchor;
      const b = p.stopAnchor;
      return !!a && !!b && p.purchase === "stop_required" && !p.covered &&
        stopReview.proof.lastCompletedId === p.lastCompletedId &&
        a.anchorOrderId === b.anchorOrderId && a.lastSeq === b.lastSeq &&
        a.consentSeq === b.consentSeq && a.reservationAtMs === b.reservationAtMs &&
        stopReview.proof.order?.orderId === p.order?.orderId;
    }
    return !!offer && offer.review === token && p.renewal?.enabled && p.renewal.canStop &&
      unchanged(offer.proof, p) && p.asOfMs < offer.price.expiresAtMs;
  }

  async function stop(p: Frame, token: string): Promise<Result> {
    const o = offer;
    const ended = stopReview?.token === token;
    const r = ended ? p.stopAnchor : p.renewal;
    if (!r || !canStop(p, token)) {
      if (o && sameTarget(o.proof, p)) return refresh(p, o, false);
      offer = null;
      return current(p);
    }
    // chooseRenewal owns begin(). Restrict that transaction before its normal locked command.
    const guarded = new Proxy(db, {
      get(target, key) {
        if (key !== "begin") throw new Error("MONTH_UNAVAILABLE");
        return <T>(mode: string, work: (tx: postgres.TransactionSql) => Promise<T>) =>
          target.begin(mode, async (tx) => {
            await tx`SELECT pg_advisory_xact_lock(hashtext(${actor}), hashtext('pro'))`;
            const now = clock();
            const locked = await readMonthProofIn(tx, owner, now);
            sameSession();
            if (!locked || !canStop(locked, token)) return null;
            return work(tx);
          });
      },
    });
    const reserved = ended ? p.stopAnchor?.reservationAtMs ?? null : null;
    const result = await chooseRenewal(guarded, actor, r.anchorOrderId, clock, {
      type: "stop", seenSeq: r.lastSeq, commandId: globalThis.crypto.randomUUID(),
    }).catch(async (error) => {
      if (canStop(await proof(), token)) throw error;
      return null;
    });
    const after = await proof();
    offer = null;
    stopReview = null;
    if (reserved !== null) {
      // A raced dispatch stays unresolved. An unsent reservation is released
      // only when a fresh read proves this exact reservation has been stopped.
      if (after.stoppedReservationAtMs !== reserved || after.purchase !== "again") {
        return after.orderUnderReview || after.purchase === "stop_required"
          ? current(after) : state(after, "blocked_offer");
      }
      if (result && result.outcome !== "stale" && (result.outcome !== "reconcile" ||
          result.enabled !== false || result.lastSeq !== r.lastSeq + 1)) {
        return state(after, "blocked_offer");
      }
    }
    if (ended || !o || !sameTarget(o.proof, after)) return current(after);
    if (after.renewal?.enabled !== false || after.renewal.anchorOrderId !== r.anchorOrderId ||
        after.renewal.lastSeq !== r.lastSeq + 1) return current(after);
    const price = await estimate(after, o.id);
    if (!price) return state(after, "blocked_offer");
    return present(after, o.id, price, o.code, "updated");
  }

  async function respond(p: Frame, action: unknown, value: unknown): Promise<Result> {
    if (action === "lesson") {
      // No quote issuance, acceptance, repricing or attempt on lesson revalidation.
      check(accessEnd(p) !== null);
      const display = offer && unchanged(offer.proof, p) && p.asOfMs < offer.price.expiresAtMs
        ? card(offer, p, lastNotice) : current(p);
      return { ...display, lesson: example };
    }
    if (action === "view") {
      const first = !viewed;
      viewed = true;
      if (offer) return refresh(p, offer, false);
      if (!eligible(p)) return current(p);
      if (invited) {
        if (p.target?.used) return current(p);
        if (!pendingInvite(p)) return state(p, "blocked_offer");
        if (p.purchase === "replace" || !first) return current(p);
        return issue(p);
      }
      if (first && p.purchase === "first" && mode === "start") return issue(p);
      return current(p);
    }
    if (action === "accept" || action === "stop") {
      check(typeof value === "string" && value.length > 0);
      return action === "accept" ? accept(p, value) : stop(p, value);
    }
    if (action === "choose" || action === "reset") {
      check(viewed);
      if (!eligible(p) || (offer && !sameTarget(offer.proof, p))) {
        offer = null;
        return current(p);
      }
      if (action === "reset") {
        if (!allowReset(p)) return state(p, "blocked_offer");
        invited = false;
        return issue(p);
      }
      if (value === undefined && offer) return refresh(p, offer, true);
      if (invited) {
        if (value === undefined && pendingInvite(p)) return issue(p);
        if (value === undefined && p.target?.used && p.covered &&
            p.purchase === "again" && p.order?.invitation === false) {
          invited = false;
          return issue(p);
        }
        if (p.target?.used && !p.covered && p.purchase === "replace") invited = false;
        else return current(p);
      }
      if (value === undefined) {
        if (p.purchase === "replace") return issue(p, p.order?.couponCode ?? undefined);
        if (p.purchase !== "again") return state(p, "blocked_offer");
      }
      return issue(p, typeof value === "string" ? value : undefined);
    }
    check(action === "continue");
    const item = p.order;
    if (offer || !item || item.orderId !== held || p.purchase !== "pending" ||
        item.phase !== "pending_estimate" || item.amountMinor <= 0 || item.origin !== null) {
      offer = null;
      return current(p);
    }
    // A lost start reply or stale button cannot authorize another attempt.
    try {
      await access.start(owner, item.orderId);
    } catch (error) {
      const now = await proof();
      if (now.order?.orderId === item.orderId && now.order.phase === "pending_estimate") throw error;
      return current(now);
    }
    return current(await proof());
  }

  async function student(action: unknown, value?: unknown): Promise<Result> {
    check(arguments.length === 1 || (arguments.length === 2 && typeof value === "string" &&
      (action === "choose" || action === "accept" || action === "stop")));
    const result = await respond(await proof(), action, value);
    sameSession();
    return result;
  }

  async function simulation(action: unknown): Promise<Result> {
    check(arguments.length === 1 && !offer &&
      (action === "signal" || action === "confirm" || action === "repeat"));
    const before = await proof();
    const item = before.order;
    check(item && item.amountMinor > 0 && item.origin !== "renewal" &&
      item.simulationAttemptId && (item.phase === "continue" || item.phase === "wait" || item.phase === "paid"));
    if (before.purchase === "review" && item.origin === null && !boundAttempt &&
        (held === null || held === item.orderId)) {
      // The reader supplies only the verified, already-started manual attempt.
      held = item.orderId;
      boundAttempt = item.simulationAttemptId;
    }
    check(held === item.orderId && boundAttempt === item.simulationAttemptId);
    if (action === "signal" && item.phase !== "continue") return current(before);
    if (action === "confirm" && item.phase === "paid") return current(before);
    if (action === "repeat") check(replayable(before));
    if (action === "confirm") check(item.phase === "wait");

    const receipt = "receipt-" + item.orderId;
    const performed = await db.begin("isolation level read committed", async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtext(${actor}), hashtext('pro'))`;
      sameSession();
      const now = clock();
      const locked = await readMonthProofIn(tx, owner, now);
      check(locked);
      const order = locked.order;
      if (!order || order.orderId !== item.orderId || order.simulationAttemptId !== item.simulationAttemptId ||
          order.amountMinor !== item.amountMinor || order.currency !== item.currency ||
          order.phase !== item.phase || order.origin !== item.origin) return false;
      // Run the original fixture channel on this transaction, never a parallel connection.
      const connection = new Proxy(db, {
        apply(_target, _receiver, args) { return Reflect.apply(tx, tx, args); },
      });
      const channel = makeSimulatedReceipt(connection, () => now);
      if (action === "signal") {
        check(await channel.save(item.orderId, receipt) === "saved");
      } else {
        if (action === "repeat") {
          check(replayable(locked));
          const [paid] = await tx<{ paid_at: Date }[]>`
            SELECT paid_at FROM lab.orders WHERE order_id = ${item.orderId}
              AND student = ${actor} AND buyer = ${actor} AND paid_at IS NOT NULL
          `;
          check(paid && paid.paid_at.getTime() <= now);
          const replay = makeSimulatedReceipt(connection, () => paid.paid_at.getTime());
          check(await replay.save(item.orderId, receipt) === "duplicate");
        }
        const applied = await channel.apply(receipt);
        check(applied === "granted" || (action === "confirm" && applied === "review"));
      }
      return true;
    });
    const after = await proof();
    if (performed && action === "repeat") {
      check(after.order?.orderId === item.orderId && after.order.phase === "paid" &&
        item.startsAtMs === after.order.startsAtMs && item.endsAtMs === after.order.endsAtMs);
      repeated = true;
    }
    return current(after);
  }

  return { student, simulation };
}
