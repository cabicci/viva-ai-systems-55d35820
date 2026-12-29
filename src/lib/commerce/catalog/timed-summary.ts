/**
 * Turns a saved, still valid offer for timed items (tracks for a month or a year, or one monthly
 * assistant) into the texts of the review screen. Display only: every amount is the saved
 * quote's own, checked against itself and never worked out here, and no date is made up. It
 * imports nothing at run time and gives no consent, permit or right.
 */

export type TimedSummaryLocale = "ar-EG" | "ar-MSA" | "ar-Gulf" | "en";
export type TimedPair = { itemId: string; beneficiaryId: string };

export type TimedSummaryContext = {
  /** The buyer, from the server's own session. */
  person: string;
  orderId: string;
  /** A neutral key for the screen; never the person. */
  reference: string;
  locale: TimedSummaryLocale;
  /** What this buyer may order now, with the names to show. */
  authorized: readonly (TimedPair & {
    productId: string;
    name: string;
    /** Needed whenever the beneficiary is not the buyer. */
    beneficiaryName?: string;
  })[];
};

export type TimedQuoteLine = TimedPair & {
  id: string;
  productId: string;
  kind: string;
  term: string;
  market: string;
  currency: string;
  amountMinor: number;
  revision: number;
  rightsRevision: number;
  enabled: boolean;
  bundle: unknown;
  originalMinor: number;
  bundleDiscountMinor: number;
  couponDiscountMinor: number;
  finalMinor: number;
  renewalMinor: number | null;
  afterCouponMinor: number | null;
};
export type TimedQuote = {
  ok: true;
  lines: readonly TimedQuoteLine[];
  originalMinor: number;
  bundleDiscountMinor: number;
  couponDiscountMinor: number;
  totalMinor: number;
  /** `payments` counts this payment too: 3 covers this one and the next two. */
  coupon: { payments: number } | null;
};

export type TimedSummaryInput = {
  person: string;
  orderId: string;
  initial: readonly TimedPair[];
  now: number | Date;
  result: { status: string; excludedItems: readonly TimedPair[]; bundleChanged: boolean };
  saved: {
    person: string;
    orderId: string;
    quote: TimedQuote;
    state: string;
    expiresAt: number | Date;
    originalItems: readonly TimedPair[];
    excludedItems: readonly TimedPair[];
    bundleChanged: boolean;
  } | null;
};

/** One line of the review; the shape ChosenOffer shows. */
export type TimedOfferItem = {
  /** "timed-" and the line's place in the buyer's own list; it says nothing about anyone. */
  id: string;
  name: string;
  beneficiaryName?: string;
  durationText: string;
  dateText: string;
  priceText: string;
  priceBeforeText?: string;
  bundleDiscountText?: string;
  couponDiscountText?: string;
};
export type TimedOffer = {
  status: "exempt" | "review";
  reference: string;
  items: TimedOfferItem[];
  dueTodayText: string;
  excludedItems: [];
  bundleChanged: false;
};
export type TimedSummary = { kind: "unavailable" } | { kind: "offer"; offer: TimedOffer };

type Term = "month" | "year";
type Copy = {
  duration: Record<Term, string>;
  per: Record<Term, string>;
  start: string;
  exempt: string;
  /** Renewing at one price from the next payment on. */
  renew: (price: string, per: string) => string;
  /** The coupon covered this payment only. */
  couponOnce: (price: string, per: string) => string;
  /** The coupon also covers `next` payments after this one. */
  couponMore: (reduced: string, full: string, per: string, next: number, count: string) => string;
};
const copy: Record<TimedSummaryLocale, Copy> = {
  "ar-EG": {
    duration: { month: "شهر واحد", year: "سنة واحدة" },
    per: { month: "للشهر", year: "للسنة" },
    start: "بيبدأ من يوم التفعيل، أو بعد ما الرصيد الحالي يخلص.",
    exempt: "الإعفاء ده من غير تجديد.",
    renew: (price, per) => `لو اخترت التجديد: ${price} ${per}.`,
    couponOnce: (price, per) => `خصم الكوبون للدفعة دي بس. لو اخترت التجديد: ${price} ${per}.`,
    couponMore: (reduced, full, per, next, count) =>
      `لو اخترت التجديد: ${reduced} ${per} في ${
        next === 1 ? "الدفعة الجاية" : next === 2 ? "الدفعتين الجايين" : `الـ${count} دفعات الجاية`
      }، وبعد كده ${full} ${per} لما خصم الكوبون يخلص.`,
  },
  "ar-MSA": {
    duration: { month: "شهر واحد", year: "سنة واحدة" },
    per: { month: "شهريًا", year: "سنويًا" },
    start: "يبدأ من يوم التفعيل، أو بعد انتهاء الرصيد الحالي.",
    exempt: "هذا الإعفاء بلا تجديد.",
    renew: (price, per) => `إن اخترت التجديد: ${price} ${per}.`,
    couponOnce: (price, per) => `خصم الكوبون لهذه الدفعة فقط. إن اخترت التجديد: ${price} ${per}.`,
    couponMore: (reduced, full, per, next, count) =>
      `إن اخترت التجديد: ${reduced} ${per} في ${
        next === 1
          ? "الدفعة التالية"
          : next === 2
            ? "الدفعتين التاليتين"
            : `الدفعات الـ${count} التالية`
      }، ثم ${full} ${per} بعد انتهاء خصم الكوبون.`,
  },
  "ar-Gulf": {
    duration: { month: "شهر واحد", year: "سنة وحدة" },
    per: { month: "للشهر", year: "للسنة" },
    start: "يبدأ من يوم التفعيل، أو بعد ما يخلص الرصيد الحالي.",
    exempt: "هالإعفاء بدون تجديد.",
    renew: (price, per) => `لو اخترت التجديد: ${price} ${per}.`,
    couponOnce: (price, per) => `خصم الكوبون لهالدفعة بس. لو اخترت التجديد: ${price} ${per}.`,
    couponMore: (reduced, full, per, next, count) =>
      `لو اخترت التجديد: ${reduced} ${per} في ${
        next === 1 ? "الدفعة الجاية" : next === 2 ? "الدفعتين الجايات" : `الـ${count} دفعات الجاية`
      }، وبعدها ${full} ${per} لما يخلص خصم الكوبون.`,
  },
  en: {
    duration: { month: "One month", year: "One year" },
    per: { month: "per month", year: "per year" },
    start: "Starts on the day of activation, or when the current balance ends.",
    exempt: "This exemption does not renew.",
    renew: (price, per) => `If you choose to renew: ${price} ${per}.`,
    couponOnce: (price, per) =>
      `The coupon discount is for this payment only. If you choose to renew: ${price} ${per}.`,
    couponMore: (reduced, full, per, next, count) =>
      `If you choose to renew: ${reduced} ${per} for ${
        next === 1 ? "the next payment" : `the next ${count} payments`
      }, then ${full} ${per} once the coupon discount ends.`,
  },
};

const UNAVAILABLE: TimedSummary = Object.freeze({ kind: "unavailable" });
const isKey = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && !/[\s\0]/u.test(value);
const isText = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";
const isAmount = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const pairKey = (pair: TimedPair) => JSON.stringify([pair.beneficiaryId, pair.itemId]);

/** The pairs as a set of keys, or nothing when one is unsound or comes twice. */
function pairSet(pairs: unknown): Set<string> | null {
  if (!Array.isArray(pairs)) return null;
  const keys = new Set<string>();
  for (const pair of pairs as unknown[]) {
    const row = pair as TimedPair | null;
    if (typeof row !== "object" || row === null) return null;
    if (!isKey(row.itemId) || !isKey(row.beneficiaryId)) return null;
    keys.add(pairKey(row));
  }
  return keys.size === pairs.length ? keys : null;
}
const isSameSet = (a: Set<string>, b: Set<string> | null) =>
  b !== null && a.size === b.size && [...a].every((key) => b.has(key));
const isEmptyList = (value: unknown) => Array.isArray(value) && value.length === 0;
/** A moment as milliseconds, or NaN. */
const momentOf = (value: unknown) =>
  value instanceof Date ? value.getTime() : Number.isSafeInteger(value) ? Number(value) : NaN;

/** Minor units as a text with the currency's code and two decimals; no rounding happens. */
function money(minor: number, currency: string, lang: string): string {
  const whole = BigInt(minor) / 100n;
  const cents = new Intl.NumberFormat(lang, { minimumIntegerDigits: 2, useGrouping: false }).format(
    BigInt(minor) % 100n,
  );
  return new Intl.NumberFormat(lang, {
    style: "currency",
    currency,
    currencyDisplay: "code",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
    .formatToParts(whole)
    .map((part) => (part.type === "fraction" ? cents : part.value))
    .join("");
}

export function timedSummary(ctx: TimedSummaryContext, input: TimedSummaryInput): TimedSummary {
  try {
    return summarize(ctx, input);
  } catch {
    // A damaged part that could not even be read: nothing is shown.
    return UNAVAILABLE;
  }
}

function summarize(ctx: TimedSummaryContext, input: TimedSummaryInput): TimedSummary {
  if (!ctx || !input) return UNAVAILABLE;
  const text = Object.hasOwn(copy, ctx.locale) ? copy[ctx.locale] : undefined;
  const saved = input.saved;
  if (!text || !saved || !isKey(ctx.person) || !isText(ctx.orderId)) return UNAVAILABLE;
  // The same buyer and the same order everywhere, and a key that does not name the buyer.
  if (input.person !== ctx.person || saved.person !== ctx.person) return UNAVAILABLE;
  if (input.orderId !== ctx.orderId || saved.orderId !== ctx.orderId) return UNAVAILABLE;
  if (!isText(ctx.reference) || ctx.reference === ctx.person) return UNAVAILABLE;

  // Offered, still open, and nothing left out or regrouped since the buyer chose.
  const now = momentOf(input.now);
  const expiresAt = momentOf(saved.expiresAt);
  if (saved.state !== "offered" || input.result?.status !== "offered") return UNAVAILABLE;
  if (Number.isNaN(now) || Number.isNaN(expiresAt) || expiresAt <= now) return UNAVAILABLE;
  if (!isEmptyList(input.result.excludedItems) || !isEmptyList(saved.excludedItems)) {
    return UNAVAILABLE;
  }
  if (input.result.bundleChanged !== false || saved.bundleChanged !== false) return UNAVAILABLE;

  // The same pairs as asked for, as allowed now and as saved; one product once per beneficiary.
  const initial = pairSet(input.initial);
  if (!initial || initial.size === 0) return UNAVAILABLE;
  if (!isSameSet(initial, pairSet(ctx.authorized))) return UNAVAILABLE;
  if (!isSameSet(initial, pairSet(saved.originalItems))) return UNAVAILABLE;
  const allowed = new Map(ctx.authorized.map((row) => [pairKey(row), row]));
  const products = new Set(
    ctx.authorized.map((row) => JSON.stringify([row.beneficiaryId, row.productId])),
  );
  if (products.size !== ctx.authorized.length) return UNAVAILABLE;

  const quote = saved.quote;
  if (!quote || quote.ok !== true || !Array.isArray(quote.lines)) return UNAVAILABLE;
  if (quote.lines.length !== initial.size) return UNAVAILABLE;
  const lines = new Map<string, TimedQuoteLine>();
  for (const line of quote.lines) {
    if (typeof line !== "object" || line === null) return UNAVAILABLE;
    if (!isKey(line.itemId) || !isKey(line.beneficiaryId)) return UNAVAILABLE;
    lines.set(pairKey(line), line);
  }
  if (!isSameSet(initial, new Set(lines.keys())) || lines.size !== quote.lines.length) {
    return UNAVAILABLE;
  }

  // Timed items of one kind: tracks for the same month or year, or one monthly assistant.
  const [first] = quote.lines;
  const { kind, term, currency, market } = first;
  const isTracks = kind === "track" && (term === "month" || term === "year");
  const isAssistant = kind === "assistant" && term === "month" && quote.lines.length === 1;
  if (!isTracks && !isAssistant) return UNAVAILABLE;
  const shownTerm: Term = term === "year" ? "year" : "month";
  if (!((market === "EG" && currency === "EGP") || (market === "INTL" && currency === "USD"))) {
    return UNAVAILABLE;
  }
  const coupon = quote.coupon;
  const payments = coupon === null ? 1 : coupon?.payments;
  if (!Number.isSafeInteger(payments) || payments < 1) return UNAVAILABLE;
  if (!isAmount(quote.totalMinor)) return UNAVAILABLE;
  const isExempt = quote.totalMinor === 0;

  // The quote has to agree with itself; a line that does not add up is not shown.
  const sums = { original: 0, bundle: 0, coupon: 0, final: 0 };
  for (const line of quote.lines) {
    const row = allowed.get(pairKey(line));
    if (!row || row.productId !== line.productId || !isKey(line.productId)) return UNAVAILABLE;
    if (!isText(row.name)) return UNAVAILABLE;
    if (line.beneficiaryId !== ctx.person && !isText(row.beneficiaryName)) return UNAVAILABLE;
    if (line.kind !== kind || line.term !== term) return UNAVAILABLE;
    if (line.currency !== currency || line.market !== market) return UNAVAILABLE;
    if (line.enabled !== true) return UNAVAILABLE;
    const { originalMinor, bundleDiscountMinor, couponDiscountMinor, finalMinor } = line;
    if (![originalMinor, bundleDiscountMinor, couponDiscountMinor, finalMinor].every(isAmount)) {
      return UNAVAILABLE;
    }
    if (originalMinor === 0 || line.amountMinor !== originalMinor) return UNAVAILABLE;
    const afterBundle = originalMinor - bundleDiscountMinor;
    if (afterBundle <= 0 || finalMinor !== afterBundle - couponDiscountMinor) return UNAVAILABLE;
    if (coupon === null && couponDiscountMinor !== 0) return UNAVAILABLE;
    if (isExempt) {
      // An exemption carries no renewal price at all.
      if (line.renewalMinor !== null || line.afterCouponMinor !== null) return UNAVAILABLE;
    } else {
      if (finalMinor === 0) return UNAVAILABLE;
      if (line.afterCouponMinor !== afterBundle) return UNAVAILABLE;
      if (line.renewalMinor !== (payments > 1 ? finalMinor : afterBundle)) return UNAVAILABLE;
    }
    sums.original += originalMinor;
    sums.bundle += bundleDiscountMinor;
    sums.coupon += couponDiscountMinor;
    sums.final += finalMinor;
  }
  if (
    sums.original !== quote.originalMinor ||
    sums.bundle !== quote.bundleDiscountMinor ||
    sums.coupon !== quote.couponDiscountMinor ||
    sums.final !== quote.totalMinor
  ) {
    return UNAVAILABLE;
  }

  const lang = ctx.locale === "en" ? "en-US" : "ar-EG";
  const show = (minor: number) => money(minor, currency, lang);
  const per = text.per[shownTerm];
  const items = input.initial.map((pair, index): TimedOfferItem => {
    const line = lines.get(pairKey(pair))!;
    const row = allowed.get(pairKey(pair))!;
    const afterBundle = line.originalMinor - line.bundleDiscountMinor;
    const next = payments - 1;
    const renewal = isExempt
      ? text.exempt
      : line.couponDiscountMinor === 0
        ? text.renew(show(afterBundle), per)
        : next === 0
          ? text.couponOnce(show(afterBundle), per)
          : text.couponMore(
              show(line.finalMinor),
              show(afterBundle),
              per,
              next,
              new Intl.NumberFormat(lang).format(next),
            );
    return {
      id: `timed-${index}`,
      name: row.name.trim(),
      ...(isText(row.beneficiaryName) ? { beneficiaryName: row.beneficiaryName.trim() } : {}),
      durationText: text.duration[shownTerm],
      // The start is the beneficiary's own, after activation; no date is made up for it.
      dateText: `${text.start} ${renewal}`,
      priceText: show(line.finalMinor),
      ...(line.finalMinor !== line.originalMinor
        ? { priceBeforeText: show(line.originalMinor) }
        : {}),
      ...(line.bundleDiscountMinor > 0
        ? { bundleDiscountText: show(line.bundleDiscountMinor) }
        : {}),
      ...(line.couponDiscountMinor > 0
        ? { couponDiscountText: show(line.couponDiscountMinor) }
        : {}),
    };
  });

  return {
    kind: "offer",
    offer: {
      status: isExempt ? "exempt" : "review",
      reference: ctx.reference,
      items,
      dueTodayText: show(quote.totalMinor),
      excludedItems: [],
      bundleChanged: false,
    },
  };
}
