import { quoteDecision } from "./quote-decision";

type Session = { accountId: string; adult: boolean };

export type Terms = Readonly<{
  productId: string;
  plan: string;
  market: string;
  interval: string;
  revision: number;
  currency: string;
  amountMinor: number;
}>;

export type Quote = Terms &
  Readonly<{
    quoteId: string;
    buyer: string;
    student: string;
    expiresAtMs: number;
    originalMinor: number;
    couponRevision: number | null;
    discountMinor: number | null;
    issuedAtMs: number;
  }>;

export type Order = Quote &
  Readonly<{
    orderId: string;
    acceptedAtMs: number;
    retryUntilMs: number;
    replacedBy: string | null;
    previousPaidId: string | null;
    paidAtMs: number | null;
    completedAtMs: number | null;
    collection: "not_authorized";
  }>;

type Replaced = Readonly<{ reason: "replaced"; replacementOrderId: string }>;
export type OrderAction = "none" | "pay" | "continue" | "price" | "wait" | "review";
type Review = Readonly<{
  reason: "review_open_order";
  existingOrderId: string;
  action: OrderAction;
  reasonCode: "changed_order" | "blocked" | "needs_replacement";
}>;
export type AcceptanceResult = Order | Replaced | Review | null;

export type EstimatePeriod = Readonly<{
  basis: "after_balance" | "from_availability";
  startsAtMs: number;
  endsAtMs: number;
}>;

type Rejection =
  | "unavailable"
  | "already_accepted"
  | "changed_order"
  | "review"
  | "wait"
  | "pending_order"
  | "price_changed"
  | "expired"
  | "blocked";

export type EstimateResult =
  | Readonly<{ reason: Rejection }>
  | (EstimatePeriod &
      Readonly<{
        kind: "estimate";
        plan: string;
        market: string;
        interval: string;
        currency: string;
        amountMinor: number;
        originalMinor?: number;
        calculatedAtMs: number;
        expiresAtMs: number;
        timeZone: "Africa/Cairo";
      }>);

type QuoteContext = {
  saved: Order | null;
  open: Order | null;
  previousId: string | null;
  lastPaid: Order | null;
  canPurchaseAgain: boolean;
  action: OrderAction | null;
  quote: Quote | null;
  current: Terms | null;
  nowMs: number;
};

export type EstimateContext = QuoteContext & {
  period: () => Promise<EstimatePeriod | null>;
};

export type LockedContext = QuoteContext & {
  insert: (q: Quote, replaces: string | null, previousPaidId: string | null) => Promise<Order>;
};

export type OrderStore = {
  withEstimate<T>(
    accountId: string,
    quoteId: string,
    work: (c: EstimateContext) => Promise<T>,
  ): Promise<T>;
  withLockedQuote<T>(
    accountId: string,
    quoteId: string,
    work: (c: LockedContext) => Promise<T>,
  ): Promise<T>;
  readOwned(accountId: string, orderId: string): Promise<Order | null>;
};

function validId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 120 &&
    !/\s/u.test(value) &&
    !value.includes("\0")
  );
}

function validAt(q: Quote, owner: string, at: number): boolean {
  return (
    validId(q.quoteId) &&
    q.buyer === owner &&
    q.student === owner &&
    (q.productId === "pro" || q.productId === "pro_plus") &&
    q.productId === q.plan &&
    (q.interval === "month" || q.interval === "year") &&
    (q.market === "EG" || q.market === "INTL") &&
    Number.isSafeInteger(q.revision) &&
    q.revision > 0 &&
    Number.isSafeInteger(q.issuedAtMs) &&
    Number.isSafeInteger(q.expiresAtMs) &&
    Number.isSafeInteger(at) &&
    q.issuedAtMs <= at &&
    at < q.expiresAtMs &&
    (q.originalMinor === q.amountMinor
      ? q.couponRevision === null && q.discountMinor === null
      : q.couponRevision !== null && Number.isSafeInteger(q.couponRevision) &&
        q.couponRevision > 0 && q.discountMinor === q.originalMinor - q.amountMinor) &&
    quoteDecision(
      {
        original_minor: q.originalMinor, final_minor: q.amountMinor, currency: q.currency,
        offer_kind: q.couponRevision !== null && q.amountMinor === 0 ? "complimentary" : undefined,
      },
      "subscription",
      q.market,
    ) === (q.amountMinor === 0 ? "activate" : "collect")
  );
}

function sameTerms(a: Terms, b: Terms): boolean {
  return (
    a.productId === b.productId &&
    a.plan === b.plan &&
    a.market === b.market &&
    a.interval === b.interval &&
    a.revision === b.revision &&
    a.currency === b.currency &&
    a.amountMinor === b.amountMinor
  );
}

// Recheck the saved snapshot at acceptance, independent of today's catalog and clock.
function snapshot(order: Order, owner: string): Order | null {
  if (
    !validId(order.orderId) ||
    order.collection !== "not_authorized" ||
    !Number.isSafeInteger(order.retryUntilMs) ||
    order.retryUntilMs <= order.acceptedAtMs ||
    (order.replacedBy !== null && !validId(order.replacedBy)) ||
    (order.previousPaidId !== null && !validId(order.previousPaidId)) ||
    (order.completedAtMs !== null &&
      (!Number.isSafeInteger(order.completedAtMs) ||
        order.completedAtMs < order.acceptedAtMs || order.replacedBy !== null)) ||
    (order.amountMinor === 0
      ? order.paidAtMs !== null || order.completedAtMs !== order.acceptedAtMs
      : order.paidAtMs !== order.completedAtMs) ||
    !validAt(order, owner, order.acceptedAtMs)
  ) {
    return null;
  }
  return Object.freeze({ ...order });
}

function ownedResult(order: Order): Order | Replaced {
  return order.replacedBy === null
    ? order
    : { reason: "replaced", replacementOrderId: order.replacedBy };
}

function review(order: Order, action: OrderAction, reasonCode: Review["reasonCode"]): Review {
  return { reason: "review_open_order", existingOrderId: order.orderId, action, reasonCode };
}

export type Intent =
  | { kind: "accept" }
  | { kind: "replace"; expectedOrderId: string }
  | { kind: "again"; expectedPaidOrderId: string };

type Decision =
  | { allowed: false; reason: Rejection; result: AcceptanceResult }
  | { allowed: true; quote: Quote; replaces: string | null; predecessor: string | null };

function reject(reason: Rejection, result: AcceptanceResult = null): Decision {
  return { allowed: false, reason, result };
}

// Pure decision shared by the read snapshot and the fully locked acceptance.
function evaluate(ctx: QuoteContext, owner: string, quoteId: string, intent: Intent): Decision {
  const { quote, current, nowMs, previousId, action } = ctx;
  if (!quote || quote.quoteId !== quoteId || quote.buyer !== owner || quote.student !== owner) {
    return reject("unavailable");
  }
  const open = ctx.open && snapshot(ctx.open, owner);
  const last = ctx.lastPaid && snapshot(ctx.lastPaid, owner);
  if (ctx.open && (!open || open.plan !== quote.plan || open.replacedBy || open.completedAtMs !== null)) {
    return reject("unavailable");
  }
  if (ctx.lastPaid && (!last || last.plan !== quote.plan || last.completedAtMs === null)) {
    return reject("unavailable");
  }
  const predecessor = last?.orderId ?? null;
  const reference = open ?? last;
  if (open && open.previousPaidId !== predecessor) return reject("unavailable");

  // Idempotent acceptance may return the exact saved purchase. Estimates never return it.
  if (ctx.saved) {
    const saved = snapshot(ctx.saved, owner);
    if (!saved || saved.quoteId !== quoteId || saved.plan !== quote.plan) return reject("unavailable");
    if (saved.replacedBy !== null) return reject("already_accepted", ownedResult(saved));
    if (!reference || !action) return reject("unavailable");
    if (
      (intent.kind === "replace" && previousId !== intent.expectedOrderId) ||
      (intent.kind === "again" && saved.previousPaidId !== intent.expectedPaidOrderId)
    ) {
      return reject("changed_order", review(reference, action, "changed_order"));
    }
    if (saved.completedAtMs !== null) return reject("already_accepted", saved);
    if (!open || saved.orderId !== open.orderId) return reject("unavailable");
    if (action === "pay") return reject("already_accepted", saved);
    const code = action === "price" ? "needs_replacement" : "blocked";
    return reject("already_accepted", review(open, action, code));
  }

  if (
    (intent.kind === "again" && predecessor !== intent.expectedPaidOrderId) ||
    (intent.kind === "replace" && open?.orderId !== intent.expectedOrderId)
  ) {
    return reject("changed_order", reference && action ? review(reference, action, "changed_order") : null);
  }
  if (reference) {
    if (!action) return reject("unavailable");
    if (action === "wait" || action === "review") {
      return reject(action, review(reference, action, "blocked"));
    }
    if (open) {
      if (intent.kind !== "replace" || (action !== "pay" && action !== "price")) {
        const code = action === "price" ? "needs_replacement" : "blocked";
        return reject("pending_order", review(open, action, code));
      }
    } else if (intent.kind !== "again" || action !== "none" || !ctx.canPurchaseAgain) {
      return reject("blocked", review(reference, action, "blocked"));
    }
  }

  if (nowMs >= quote.expiresAtMs) return reject("expired");
  if (!validAt(quote, owner, nowMs)) return reject("unavailable");
  if (!current || !sameTerms({ ...quote, amountMinor: quote.originalMinor }, current)) return reject("price_changed");
  return { allowed: true, quote, replaces: open?.orderId ?? null, predecessor };
}

export async function estimatePersonalOrder(
  store: OrderStore,
  session: Session,
  quoteId: unknown,
  intent: Intent = { kind: "accept" },
): Promise<EstimateResult> {
  if (
    session?.adult !== true ||
    !validId(session.accountId) ||
    !validId(quoteId) ||
    !intent ||
    (intent.kind !== "accept" &&
      !(intent.kind === "again" && validId(intent.expectedPaidOrderId)) &&
      !(intent.kind === "replace" && validId(intent.expectedOrderId)))
  ) {
    return { reason: "unavailable" };
  }
  const owner = session.accountId;
  return store.withEstimate<EstimateResult>(owner, quoteId, async (ctx) => {
    const decision = evaluate(ctx, owner, quoteId, intent);
    if (decision.allowed === false) return { reason: decision.reason };
    const period = await ctx.period();
    if (!period) return { reason: "review" };
    const { quote } = decision;
    return {
      kind: "estimate",
      basis: period.basis,
      startsAtMs: period.startsAtMs,
      endsAtMs: period.endsAtMs,
      plan: quote.plan,
      market: quote.market,
      interval: quote.interval,
      currency: quote.currency,
      amountMinor: quote.amountMinor,
      ...(quote.couponRevision === null ? {} : { originalMinor: quote.originalMinor }),
      calculatedAtMs: ctx.nowMs,
      expiresAtMs: quote.expiresAtMs,
      timeZone: "Africa/Cairo",
    };
  });
}

export type PendingEstimateResult =
  | Readonly<{
      reason: "unavailable" | "paid" | "waived" | "replaced" | "review" | "wait" | "continue" | "price";
    }>
  | (Omit<Extract<EstimateResult, { kind: "estimate" }>, "kind" | "expiresAtMs"> &
      Readonly<{ kind: "pending_estimate"; retryUntilMs: number }>);

function matchesSavedQuote(order: Order, quote: Quote): boolean {
  return (
    order.quoteId === quote.quoteId &&
    order.buyer === quote.buyer &&
    order.student === quote.student &&
    order.issuedAtMs === quote.issuedAtMs &&
    order.expiresAtMs === quote.expiresAtMs &&
    order.originalMinor === quote.originalMinor &&
    order.couponRevision === quote.couponRevision &&
    order.discountMinor === quote.discountMinor &&
    sameTerms(order, quote)
  );
}

// Preview only the requested purchase. Its saved terms outlive the original offer.
export async function previewPendingOrder(
  store: OrderStore,
  session: Session,
  quoteId: unknown,
  expectedOrderId: unknown,
): Promise<PendingEstimateResult> {
  const unavailable = { reason: "unavailable" } as const;
  if (
    session?.adult !== true ||
    !validId(session.accountId) ||
    !validId(quoteId) ||
    !validId(expectedOrderId)
  ) {
    return unavailable;
  }
  const owner = session.accountId;
  return store.withEstimate<PendingEstimateResult>(owner, quoteId, async (ctx) => {
    const { quote, nowMs, action } = ctx;
    const saved = ctx.saved && snapshot(ctx.saved, owner);
    if (
      !quote ||
      quote.quoteId !== quoteId ||
      !saved ||
      saved.orderId !== expectedOrderId ||
      !matchesSavedQuote(saved, quote)
    ) {
      return unavailable;
    }
    if (saved.completedAtMs !== null) return { reason: saved.paidAtMs === null ? "waived" : "paid" };
    if (saved.replacedBy !== null) return { reason: "replaced" };

    const open = ctx.open && snapshot(ctx.open, owner);
    const last = ctx.lastPaid && snapshot(ctx.lastPaid, owner);
    if (
      !open ||
      open.orderId !== expectedOrderId ||
      open.replacedBy !== null ||
      open.completedAtMs !== null ||
      !matchesSavedQuote(open, quote) ||
      open.acceptedAtMs !== saved.acceptedAtMs ||
      open.retryUntilMs !== saved.retryUntilMs ||
      open.previousPaidId !== saved.previousPaidId ||
      (ctx.lastPaid && (!last || last.plan !== saved.plan || last.completedAtMs === null)) ||
      open.previousPaidId !== (last?.orderId ?? null) ||
      !Number.isSafeInteger(nowMs) ||
      nowMs < saved.acceptedAtMs
    ) {
      return unavailable;
    }

    if (action === "review" || action === "wait" || action === "continue" || action === "price") {
      return { reason: action };
    }
    if (action !== "pay") return unavailable;
    if (nowMs >= saved.retryUntilMs) return { reason: "price" };

    const period = await ctx.period();
    if (!period) return { reason: "review" };
    return {
      kind: "pending_estimate",
      plan: saved.plan,
      market: saved.market,
      interval: saved.interval,
      currency: saved.currency,
      amountMinor: saved.amountMinor,
      ...(saved.couponRevision === null ? {} : { originalMinor: saved.originalMinor }),
      basis: period.basis,
      startsAtMs: period.startsAtMs,
      endsAtMs: period.endsAtMs,
      calculatedAtMs: nowMs,
      retryUntilMs: saved.retryUntilMs,
      timeZone: "Africa/Cairo",
    };
  });
}

async function decide(
  store: OrderStore,
  session: Session,
  quoteId: unknown,
  intent: Intent,
): Promise<AcceptanceResult> {
  if (session?.adult !== true || !validId(session.accountId) || !validId(quoteId)) return null;
  const owner = session.accountId;
  return store.withLockedQuote<AcceptanceResult>(owner, quoteId, async (ctx) => {
    const decision = evaluate(ctx, owner, quoteId, intent);
    if (decision.allowed === false) return decision.result;
    const { quote, replaces, predecessor } = decision;
    const { nowMs } = ctx;
    const created = snapshot(await ctx.insert(quote, replaces, predecessor), owner);
    if (
      !created ||
      created.replacedBy !== null ||
      created.paidAtMs !== null ||
      created.previousPaidId !== predecessor ||
      created.quoteId !== quoteId ||
      !matchesSavedQuote(created, quote) ||
      created.completedAtMs !== (quote.amountMinor === 0 ? nowMs : null) ||
      created.acceptedAtMs !== nowMs ||
      created.issuedAtMs !== quote.issuedAtMs ||
      created.expiresAtMs !== quote.expiresAtMs
    ) {
      // A bad write must roll back the entire replacement, including the old order.
      throw new Error("ORDER_SNAPSHOT_MISMATCH");
    }
    return created;
  });
}

export async function acceptPersonalOrder(
  store: OrderStore,
  session: Session,
  quoteId: unknown,
): Promise<AcceptanceResult> {
  return decide(store, session, quoteId, { kind: "accept" });
}

export async function purchaseAgain(
  store: OrderStore,
  session: Session,
  quoteId: unknown,
  expectedPaidOrderId: unknown,
): Promise<AcceptanceResult> {
  if (!validId(expectedPaidOrderId)) return null;
  return decide(store, session, quoteId, { kind: "again", expectedPaidOrderId });
}

export async function replacePersonalOrder(
  store: OrderStore,
  session: Session,
  quoteId: unknown,
  expectedOrderId: unknown,
): Promise<AcceptanceResult> {
  if (!validId(expectedOrderId)) return null;
  return decide(store, session, quoteId, { kind: "replace", expectedOrderId });
}

export async function readOwnedOrder(
  store: OrderStore,
  session: Session,
  orderId: unknown,
): Promise<Order | Replaced | null> {
  if (session?.adult !== true || !validId(session.accountId) || !validId(orderId)) return null;
  const owner = session.accountId;
  const row = await store.readOwned(owner, orderId);
  const order = row?.orderId === orderId ? snapshot(row, owner) : null;
  return order ? ownedResult(order) : null;
}

