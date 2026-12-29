/**
 * Turns a quote the server already made into the texts of the price summary.
 *
 * Nothing is priced, dated, saved or agreed here: every amount is the quote's own, written out to
 * its smallest unit, and a date is shown only when the server sent its text. A quote that does
 * not fit the buyer's choice, or does not add up, gives null rather than a guess.
 */

export type PricePreviewLocale = "ar-EG" | "ar-MSA" | "ar-Gulf" | "en";
export type PricePreviewPair = { itemId: string; beneficiaryId: string };

/** One chosen item for one learner, left-out ones included, in the order to show. */
export type PricePreviewAuthorized = PricePreviewPair & {
  name: string;
  /** Left out when the learner is the buyer. */
  beneficiaryName?: string;
  /** The server's own text for the renewal date only, when it has one; never an access date. */
  dateText?: string;
  /** The server's own text for when a timed item is open; shown as a note under its name. */
  accessText?: string;
};

/** The least of a quote line that is read here. */
export type PricePreviewQuoteLine = {
  itemId: string;
  beneficiaryId: string;
  term: string;
  currency: string;
  originalMinor: number;
  bundleDiscountMinor: number;
  couponDiscountMinor: number;
  finalMinor: number;
  renewalMinor: number | null;
  afterCouponMinor: number | null;
};
/** The least of the server's approved quote that is read here. */
export type PricePreviewQuote = {
  ok: true;
  lines: readonly PricePreviewQuoteLine[];
  originalMinor: number;
  bundleDiscountMinor: number;
  couponDiscountMinor: number;
  totalMinor: number;
  /** `payments` counts this payment too: 3 covers this one and the next two. */
  coupon: { payments: number } | null;
};

export type PricePreviewInput = {
  locale: PricePreviewLocale;
  quote: PricePreviewQuote;
  authorized: readonly PricePreviewAuthorized[];
  excludedItems: readonly PricePreviewPair[];
  bundleChanged: boolean;
};

/** The same shape the renewal summary on screen takes for one item. */
export type PricePreviewItem = {
  id: string;
  name: string;
  priceText: string;
  dateText: string;
  status: "needsConsent" | "permanent";
};
export type PricePreview = { dueNowText: string; lines: string[]; items: PricePreviewItem[] };

type Term = "month" | "year";
type Copy = {
  lang: string;
  per: Record<Term, string>;
  label: (name: string, learner: string) => string;
  afterActivation: string;
  bundle: (amount: string) => string;
  bundleNow: (amount: string) => string;
  bundleGone: string;
  coupon: (amount: string) => string;
  excluded: (label: string) => string;
  exempt: (label: string) => string;
  /** The coupon also covers `next` payments after this one, then the price changes. */
  couponMore: (reduced: string, full: string, per: string, next: number, count: string) => string;
};
const copy: Record<PricePreviewLocale, Copy> = {
  "ar-EG": {
    lang: "ar-EG",
    per: { month: "للشهر", year: "للسنة" },
    label: (name, learner) => `${name} (${learner})`,
    afterActivation: "بيتحدد بعد التفعيل",
    bundle: (amount) => `خصم المجموعة: ${amount}`,
    bundleNow: (amount) => `خصم المجموعة محسوب من غير المناهج المملوكة بالفعل: ${amount}`,
    bundleGone: "بعد استبعاد المناهج المملوكة بالفعل، خصم المجموعة مش ساري على الطلب ده.",
    coupon: (amount) => `خصم الكوبون: ${amount}`,
    excluded: (label) => `${label}: مش ضمن الطلب ده ومش داخل في المبلغ.`,
    exempt: (label) => `${label}: إعفاء من غير تجديد.`,
    couponMore: (reduced, full, per, next, count) =>
      `${reduced} ${per} في ${
        next === 1 ? "الدفعة الجاية" : next === 2 ? "الدفعتين الجايين" : `الـ${count} دفعات الجاية`
      }، وبعد كده ${full} ${per} لما خصم الكوبون يخلص`,
  },
  "ar-MSA": {
    lang: "ar-EG",
    per: { month: "شهريًا", year: "سنويًا" },
    label: (name, learner) => `${name} (${learner})`,
    afterActivation: "يُحدَّد بعد التفعيل",
    bundle: (amount) => `خصم المجموعة: ${amount}`,
    bundleNow: (amount) => `خصم المجموعة محسوب بعد استبعاد المناهج المملوكة بالفعل: ${amount}`,
    bundleGone: "بعد استبعاد المناهج المملوكة بالفعل، لا يسري خصم المجموعة على هذا الطلب.",
    coupon: (amount) => `خصم الكوبون: ${amount}`,
    excluded: (label) => `${label}: ليس ضمن هذا الطلب ولا يدخل في المبلغ.`,
    exempt: (label) => `${label}: إعفاء بلا تجديد.`,
    couponMore: (reduced, full, per, next, count) =>
      `${reduced} ${per} في ${
        next === 1
          ? "الدفعة التالية"
          : next === 2
            ? "الدفعتين التاليتين"
            : `الدفعات الـ${count} التالية`
      }، ثم ${full} ${per} بعد انتهاء خصم الكوبون`,
  },
  "ar-Gulf": {
    lang: "ar-EG",
    per: { month: "للشهر", year: "للسنة" },
    label: (name, learner) => `${name} (${learner})`,
    afterActivation: "يتحدد بعد التفعيل",
    bundle: (amount) => `خصم المجموعة: ${amount}`,
    bundleNow: (amount) => `خصم المجموعة محسوب بدون المناهج المملوكة من قبل: ${amount}`,
    bundleGone: "بعد استبعاد المناهج المملوكة من قبل، خصم المجموعة ما يسري على هالطلب.",
    coupon: (amount) => `خصم الكوبون: ${amount}`,
    excluded: (label) => `${label}: مو ضمن هالطلب وما يدخل في المبلغ.`,
    exempt: (label) => `${label}: إعفاء بدون تجديد.`,
    couponMore: (reduced, full, per, next, count) =>
      `${reduced} ${per} في ${
        next === 1 ? "الدفعة الجاية" : next === 2 ? "الدفعتين الجايات" : `الـ${count} دفعات الجاية`
      }، وبعدها ${full} ${per} لما يخلص خصم الكوبون`,
  },
  en: {
    lang: "en-US",
    per: { month: "per month", year: "per year" },
    label: (name, learner) => `${name} (${learner})`,
    afterActivation: "Set after activation",
    bundle: (amount) => `Bundle discount: ${amount}`,
    bundleNow: (amount) => `Bundle discount, counted without the courses already owned: ${amount}`,
    bundleGone:
      "With the courses already owned left out, the bundle discount does not apply to this order.",
    coupon: (amount) => `Coupon discount: ${amount}`,
    excluded: (label) => `${label}: not part of this order and not in the amount.`,
    exempt: (label) => `${label}: an exemption that does not renew.`,
    couponMore: (reduced, full, per, next, count) =>
      `${reduced} ${per} for ${
        next === 1 ? "the next payment" : `the next ${count} payments`
      }, then ${full} ${per} once the coupon discount ends`,
  },
};

const isKey = (value: unknown): value is string => typeof value === "string" && value !== "";
const isText = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";
const isAmount = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const pairKey = (pair: PricePreviewPair) => JSON.stringify([pair.beneficiaryId, pair.itemId]);

/** The pairs' keys in order, or null when the list is unsound or names a pair twice. */
function keysOf(pairs: unknown): string[] | null {
  if (!Array.isArray(pairs)) return null;
  const keys: string[] = [];
  for (const pair of pairs as (PricePreviewPair | null)[]) {
    if (!pair || !isKey(pair.itemId) || !isKey(pair.beneficiaryId)) return null;
    const key = pairKey(pair);
    if (keys.includes(key)) return null;
    keys.push(key);
  }
  return keys;
}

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

export function pricePreview(input: PricePreviewInput): PricePreview | null {
  try {
    return preview(input);
  } catch {
    // A damaged part that could not even be read: nothing is shown.
    return null;
  }
}

function preview(input: PricePreviewInput): PricePreview | null {
  if (!input || typeof input.bundleChanged !== "boolean") return null;
  const text = Object.hasOwn(copy, input.locale) ? copy[input.locale] : undefined;
  const { quote, authorized } = input;
  if (!text || !quote || quote.ok !== true || !Array.isArray(quote.lines)) return null;

  // The choice, what was left out of it, and the quote's lines must be one and the same set.
  const chosen = keysOf(authorized);
  const excluded = keysOf(input.excludedItems);
  const lineKeys = keysOf(quote.lines);
  if (!chosen || !excluded || !lineKeys || lineKeys.length === 0) return null;
  if (excluded.some((key) => !chosen.includes(key))) return null;
  if (lineKeys.length !== chosen.length - excluded.length) return null;
  if (lineKeys.some((key) => !chosen.includes(key) || excluded.includes(key))) return null;

  const { coupon } = quote;
  if (coupon !== null && !(isAmount(coupon?.payments) && coupon.payments > 0)) return null;
  const totals = [
    quote.originalMinor,
    quote.bundleDiscountMinor,
    quote.couponDiscountMinor,
    quote.totalMinor,
  ];
  if (!totals.every(isAmount)) return null;

  // One currency, and every line adds up on its own and into the quote's totals.
  const currency = quote.lines[0].currency;
  if (currency !== "EGP" && currency !== "USD") return null;
  const sums = [0, 0, 0, 0];
  for (const line of quote.lines) {
    const parts = [
      line.originalMinor,
      line.bundleDiscountMinor,
      line.couponDiscountMinor,
      line.finalMinor,
    ];
    if (line.currency !== currency || !parts.every(isAmount)) return null;
    if (
      line.finalMinor !==
      line.originalMinor - line.bundleDiscountMinor - line.couponDiscountMinor
    ) {
      return null;
    }
    if (coupon === null && line.couponDiscountMinor !== 0) return null;
    const timed = line.term === "month" || line.term === "year";
    if (!timed && line.term !== "permanent") return null;
    // The server prices a renewal only for a timed item in a quote that is paid for.
    const renews = timed && quote.totalMinor > 0;
    for (const next of [line.renewalMinor, line.afterCouponMinor]) {
      if (renews ? !(isAmount(next) && next > 0) : next !== null) return null;
    }
    parts.forEach((part, index) => (sums[index] += part));
  }
  if (sums.some((sum, index) => sum !== totals[index])) return null;

  const show = (minor: number) => money(minor, currency, text.lang);
  const lines: string[] = [];
  if (input.bundleChanged) {
    lines.push(
      quote.bundleDiscountMinor > 0
        ? text.bundleNow(show(quote.bundleDiscountMinor))
        : text.bundleGone,
    );
  } else if (quote.bundleDiscountMinor > 0) {
    lines.push(text.bundle(show(quote.bundleDiscountMinor)));
  }
  if (quote.couponDiscountMinor > 0) lines.push(text.coupon(show(quote.couponDiscountMinor)));

  const items: PricePreviewItem[] = [];
  const notes: string[] = [];
  for (const [index, entry] of authorized.entries()) {
    if (!isText(entry.name)) return null;
    const { beneficiaryName, dateText, accessText } = entry;
    if (beneficiaryName !== undefined && !isText(beneficiaryName)) return null;
    if (dateText !== undefined && !isText(dateText)) return null;
    if (accessText !== undefined && !isText(accessText)) return null;
    const label = beneficiaryName ? text.label(entry.name, beneficiaryName) : entry.name;
    const line = quote.lines[lineKeys.indexOf(chosen[index])];
    // Access times belong to a timed item that is in the order; anywhere else they contradict it.
    if (accessText !== undefined && (!line || line.term === "permanent")) return null;
    if (!line) {
      notes.push(text.excluded(label));
      continue;
    }
    if (accessText !== undefined) notes.push(`${label}: ${accessText.trim()}`);
    const shown = {
      id: `preview-${index}`,
      name: label,
      dateText: dateText ?? text.afterActivation,
    };
    if (line.term === "permanent") {
      items.push({ ...shown, priceText: show(line.finalMinor), status: "permanent" });
    } else if (line.renewalMinor === null || line.afterCouponMinor === null) {
      // A timed exemption: no item, so no renewal is ever suggested for it.
      notes.push(text.exempt(label));
    } else {
      const per = text.per[line.term === "year" ? "year" : "month"];
      const next = (coupon?.payments ?? 1) - 1;
      const priceText =
        next > 0 && line.renewalMinor !== line.afterCouponMinor
          ? text.couponMore(
              show(line.renewalMinor),
              show(line.afterCouponMinor),
              per,
              next,
              new Intl.NumberFormat(text.lang).format(next),
            )
          : `${show(line.renewalMinor)} ${per}`;
      items.push({ ...shown, priceText, status: "needsConsent" });
    }
  }
  return { dueNowText: show(quote.totalMinor), lines: [...lines, ...notes], items };
}
