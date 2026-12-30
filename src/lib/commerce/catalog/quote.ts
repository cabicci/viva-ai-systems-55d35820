/**
 * Server-side calculation on an active, versioned catalog, in minor units.
 * The caller resolves payer and permitted beneficiaries under the order lock,
 * removes already-owned permanent courses, and revalidates at acceptance.
 * A quote reserves nothing. A renewal price is never consent to charge.
 */
export type Item = {
  id: string;
  productId: string;
  kind: "track" | "course" | "assistant";
  term: "month" | "year" | "permanent";
  market: string;
  currency: string;
  amountMinor: number;
  revision: number;
  rightsRevision: number;
  enabled: boolean;
};
export type Rule = { id: string; revision: number; bps: number; eligibleIds: string[] };
export type Coupon = Rule & {
  code: string;
  startsAtMs: number;
  endsAtMs: number;
  person: string | null;
  payments?: number;
};
export type Catalog = { items: Item[]; bundles: Rule[]; coupons: Coupon[] };
export type Selection = { lines: { itemId: string; beneficiaryId: string }[]; code?: string };
export type Context = {
  person: string;
  authorizedBeneficiaries: readonly string[];
  market: string;
  currency: string;
  nowMs: number;
};
export type QuoteLine = Item & {
  /** Stable line id, distinct from the item id when siblings buy the same item. */
  itemId: string;
  beneficiaryId: string;
  bundle: Rule | null;
  originalMinor: number;
  bundleDiscountMinor: number;
  couponDiscountMinor: number;
  finalMinor: number;
  renewalMinor: number | null;
  afterCouponMinor: number | null;
};
export type Quote = {
  ok: true;
  lines: QuoteLine[];
  originalMinor: number;
  bundleDiscountMinor: number;
  couponDiscountMinor: number;
  totalMinor: number;
  coupon: Coupon | null;
};
type Reason =
  | "invalid_context"
  | "invalid_selection"
  | "invalid_catalog"
  | "invalid_beneficiary"
  | "unavailable_item"
  | "duplicate_product"
  | "incompatible_items"
  | "invalid_total"
  | "invalid_bundle"
  | "ambiguous_bundle"
  | "invalid_coupon";
export type PriceResult = Quote | { ok: false; reason: Reason };

const full = 10_000;

function key(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && !/[\s\0]/u.test(value);
}

function positive(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

function available(item: Item, ctx: Context): boolean {
  return (
    item.enabled === true &&
    key(item.productId) &&
    item.market === ctx.market &&
    item.currency === ctx.currency &&
    positive(item.amountMinor) &&
    positive(item.revision) &&
    positive(item.rightsRevision) &&
    ((item.kind === "track" && (item.term === "month" || item.term === "year")) ||
      (item.kind === "course" && item.term === "permanent") ||
      (item.kind === "assistant" && item.term === "month"))
  );
}

function validRule(rule: Rule): boolean {
  return (
    key(rule.id) &&
    positive(rule.revision) &&
    positive(rule.bps) &&
    rule.bps <= full &&
    Array.isArray(rule.eligibleIds) &&
    Array.from(rule.eligibleIds).every(key) &&
    new Set(rule.eligibleIds).size === rule.eligibleIds.length
  );
}

function snapshot<T extends Rule>(rule: T): T {
  return { ...rule, eligibleIds: [...rule.eligibleIds].sort() };
}

// Round the discount once (half up), then apportion its integer units by largest
// remainder. Index ties use stable beneficiary/product order, never the buyer's input order.
function distribute(weights: number[], subtotal: number, bps: number) {
  const base = BigInt(subtotal);
  const target = (base * BigInt(bps) + 5_000n) / 10_000n;
  const shares = weights.map((weight, index) => {
    // Use the unrounded percentage. Rescaling by the rounded group total can
    // charge an extra unit even to a line whose exact discount is an integer.
    const numerator = BigInt(weight) * BigInt(bps);
    return { index, units: Number(numerator / 10_000n), remainder: numerator % 10_000n };
  });
  const units = shares.map((row) => row.units);
  const extra = Number(target) - units.reduce((sum, value) => sum + value, 0);
  shares.sort((a, b) =>
    a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1,
  );
  for (const row of shares.slice(0, extra)) units[row.index] = row.units + 1;
  return { total: Number(target), units };
}

function priceBundles(lines: QuoteLine[], rules: Rule[]): Reason | null {
  const groups = new Map<string, QuoteLine[]>();
  for (const line of lines) {
    const group = groups.get(line.beneficiaryId) ?? [];
    group.push(line);
    groups.set(line.beneficiaryId, group);
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    for (const rule of rules) {
      if (!rule || !Array.isArray(rule.eligibleIds)) return "invalid_bundle";
      const eligible = group.filter((line) => rule.eligibleIds.includes(line.itemId));
      if (eligible.length < 2) continue;
      if (
        !validRule(rule) ||
        rule.bps === full ||
        rules.filter((r) => r?.id === rule.id).length !== 1
      )
        return "invalid_bundle";
      if (eligible.some((line) => line.bundle)) return "ambiguous_bundle";
      const weights = eligible.map((line) => line.amountMinor);
      const discount = distribute(
        weights,
        weights.reduce((sum, n) => sum + n, 0),
        rule.bps,
      );
      for (const [index, line] of eligible.entries()) {
        line.bundle = snapshot(rule);
        line.bundleDiscountMinor = discount.units[index]!;
        if (line.bundleDiscountMinor >= line.originalMinor) return "invalid_total";
      }
    }
  }
  return null;
}

function applicableCoupon(coupons: Coupon[], code: string, lines: QuoteLine[], ctx: Context) {
  const matches = coupons.filter((c) => c?.code === code);
  const match = matches[0];
  if (
    matches.length !== 1 ||
    !match ||
    !validRule(match) ||
    coupons.filter((c) => c?.id === match.id).length !== 1 ||
    (match.person !== null &&
      (match.person !== ctx.person || lines.some((line) => line.beneficiaryId !== match.person))) ||
    !lines.every((line) => match.eligibleIds.includes(line.itemId)) ||
    !Number.isSafeInteger(match.startsAtMs) ||
    !Number.isSafeInteger(match.endsAtMs) ||
    ctx.nowMs < match.startsAtMs ||
    ctx.nowMs >= match.endsAtMs
  )
    return null;
  const payments = match.payments === undefined ? 1 : match.payments;
  if (
    !positive(payments) ||
    (payments > 1 && (match.bps === full || lines[0]!.term === "permanent"))
  )
    return null;
  return snapshot({ ...match, payments });
}

export function priceSelection(catalog: Catalog, selection: Selection, ctx: Context): PriceResult {
  if (
    !ctx ||
    !key(ctx.person) ||
    !Number.isSafeInteger(ctx.nowMs) ||
    !Array.isArray(ctx.authorizedBeneficiaries) ||
    !(
      (ctx.market === "EG" && ctx.currency === "EGP") ||
      (ctx.market === "INTL" && ctx.currency === "USD")
    )
  ) {
    return { ok: false, reason: "invalid_context" };
  }
  if (
    !selection ||
    !Array.isArray(selection.lines) ||
    !selection.lines.length ||
    Object.keys(selection).some((field) => field !== "lines" && field !== "code") ||
    (selection.code !== undefined && !key(selection.code))
  ) {
    return { ok: false, reason: "invalid_selection" };
  }
  if (
    !catalog ||
    !Array.isArray(catalog.items) ||
    !Array.isArray(catalog.bundles) ||
    !Array.isArray(catalog.coupons)
  )
    return { ok: false, reason: "invalid_catalog" };

  const lines: QuoteLine[] = [];
  const products = new Set<string>();
  let originalMinor = 0;
  for (const row of selection.lines) {
    if (
      !row ||
      !key(row.itemId) ||
      !key(row.beneficiaryId) ||
      Object.keys(row).some((k) => k !== "itemId" && k !== "beneficiaryId")
    ) {
      return { ok: false, reason: "invalid_selection" };
    }
    const { itemId, beneficiaryId } = row;
    if (!ctx.authorizedBeneficiaries.includes(beneficiaryId)) {
      return { ok: false, reason: "invalid_beneficiary" };
    }
    const matches = catalog.items.filter((item) => item?.id === itemId);
    const item = matches[0];
    if (matches.length !== 1 || !item || !available(item, ctx)) {
      return { ok: false, reason: "unavailable_item" };
    }
    const id = JSON.stringify([beneficiaryId, item.productId]);
    if (products.has(id)) return { ok: false, reason: "duplicate_product" };
    const first = lines[0];
    if (
      first &&
      (first.kind !== item.kind || first.term !== item.term || item.kind === "assistant")
    ) {
      return { ok: false, reason: "incompatible_items" };
    }
    originalMinor += item.amountMinor;
    if (!positive(originalMinor)) return { ok: false, reason: "invalid_total" };
    products.add(id);
    lines.push({
      ...item,
      id,
      itemId,
      beneficiaryId,
      bundle: null,
      originalMinor: item.amountMinor,
      bundleDiscountMinor: 0,
      couponDiscountMinor: 0,
      finalMinor: item.amountMinor,
      renewalMinor: null,
      afterCouponMinor: null,
    });
  }
  lines.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const issue = priceBundles(lines, catalog.bundles);
  if (issue) return { ok: false, reason: issue };
  const coupon =
    selection.code === undefined
      ? null
      : applicableCoupon(catalog.coupons, selection.code, lines, ctx);
  if (selection.code !== undefined && !coupon) return { ok: false, reason: "invalid_coupon" };

  const balances = lines.map((line) => line.originalMinor - line.bundleDiscountMinor);
  const subtotal = balances.reduce((sum, n) => sum + n, 0);
  const applied = distribute(balances, subtotal, coupon?.bps ?? 0);
  const totalMinor = subtotal - applied.total;
  for (const [i, line] of lines.entries()) {
    line.couponDiscountMinor = applied.units[i]!;
    line.finalMinor = balances[i]! - line.couponDiscountMinor;
    if (line.finalMinor === 0 && coupon?.bps !== full)
      return { ok: false, reason: "invalid_total" };
    if (line.term !== "permanent" && totalMinor > 0) {
      line.afterCouponMinor = balances[i]!;
      line.renewalMinor = coupon && coupon.payments > 1 ? line.finalMinor : balances[i]!;
    }
  }
  return {
    ok: true,
    lines,
    originalMinor,
    bundleDiscountMinor: originalMinor - subtotal,
    couponDiscountMinor: applied.total,
    totalMinor,
    coupon,
  };
}
