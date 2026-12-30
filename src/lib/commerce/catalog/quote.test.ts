import { describe, expect, it } from "vitest";
import { priceSelection, type Catalog, type Item, type Selection } from "./quote";

const ctx = {
  person: "p",
  authorizedBeneficiaries: ["p", "q"],
  nowMs: 5,
  market: "EG",
  currency: "EGP",
};
const row = (itemId: string, beneficiaryId = "p") => ({ itemId, beneficiaryId });
function catalog(): Catalog {
  const item = (
    id: string,
    amountMinor: number,
    kind: Item["kind"] = "track",
    term: Item["term"] = "month",
  ): Item => ({
    id,
    amountMinor,
    productId: id,
    kind,
    term,
    revision: 1,
    rightsRevision: 3,
    enabled: true,
    market: "EG",
    currency: "EGP",
  });
  return {
    items: [
      item("a", 20000),
      item("b", 30000),
      item("c", 10000),
      item("x", 10000, "course", "permanent"),
      item("y", 15000, "course", "permanent"),
      item("bot", 5000, "assistant"),
      item("year", 180000, "track", "year"),
    ],
    bundles: [
      { id: "tracks", eligibleIds: ["a", "b"], bps: 2000, revision: 1 },
      { id: "courses", eligibleIds: ["x", "y"], bps: 1000, revision: 1 },
    ],
    coupons: [
      {
        id: "coupon",
        code: "TEN",
        startsAtMs: 5,
        endsAtMs: 6,
        revision: 1,
        eligibleIds: ["a", "b"],
        person: null,
        bps: 1000,
      },
    ],
  };
}
const pair = { lines: [row("a"), row("b")] };
const withCode = { ...pair, code: "TEN" };
function quote(c: Catalog, choice: Selection) {
  const result = priceSelection(c, choice, ctx);
  if (!result.ok) throw new Error(result.reason);
  return result;
}
describe("server catalog quotes", () => {
  const cases = [
    ["A+B / single learner", pair, 50000, 10000, 0, 40000, [16000, 24000], [16000, 24000]],
    ["A+B / first coupon", withCode, 50000, 10000, 4000, 36000, [14400, 21600], [16000, 24000]],
    ["A+B / repeat coupon", withCode, 50000, 10000, 4000, 36000, [14400, 21600], [14400, 21600]],
    ["A+B / exempt", withCode, 50000, 10000, 40000, 0, [0, 0], [null, null]],
    [
      "A+B / different learners",
      { lines: [row("a"), row("b", "q")] },
      50000,
      0,
      0,
      50000,
      [20000, 30000],
      [20000, 30000],
    ],
    [
      "A+A / different learners",
      { lines: [row("a"), row("a", "q")] },
      40000,
      0,
      0,
      40000,
      [20000, 20000],
      [20000, 20000],
    ],
    [
      "A+B and sibling A",
      { lines: [...pair.lines, row("a", "q")] },
      70000,
      10000,
      0,
      60000,
      [16000, 24000, 20000],
      [16000, 24000, 20000],
    ],
    [
      "permanent courses",
      { lines: [row("x"), row("y")] },
      25000,
      2500,
      0,
      22500,
      [9000, 13500],
      [null, null],
    ],
    ["assistant", { lines: [row("bot")] }, 5000, 0, 0, 5000, [5000], [5000]],
    ["annual", { lines: [row("year")] }, 180000, 0, 0, 180000, [180000], [180000]],
  ] as const;
  for (const [label, choice, original, bundle, coupon, due, paid, renewal] of cases) {
    it(label, () => {
      const c = catalog();
      if (label === "A+B / repeat coupon") c.coupons[0]!.payments = 3;
      if (label === "A+B / exempt") c.coupons[0]!.bps = 10000;
      const input = { ...choice, lines: [...choice.lines] };
      const result = quote(c, input);
      expect([
        result.originalMinor,
        result.bundleDiscountMinor,
        result.couponDiscountMinor,
        result.totalMinor,
      ]).toEqual([original, bundle, coupon, due]);
      expect(result.lines.map((line) => line.finalMinor)).toEqual(paid);
      expect(result.lines.map((line) => line.renewalMinor)).toEqual(renewal);
      expect(new Set(result.lines.map((line) => line.id)).size).toBe(input.lines.length);
      expect(quote(c, { ...input, lines: input.lines.reverse() })).toEqual(result);
    });
  }

  it("retains the list price after a finite coupon and freezes the accepted revisions", () => {
    const c = catalog();
    c.coupons[0]!.payments = 3;
    const q = quote(c, withCode);
    c.items[0]!.amountMinor = 999;
    c.bundles[0]!.eligibleIds.pop();
    c.coupons[0]!.payments = 1;
    expect(q.lines[0]!.bundle?.eligibleIds).toEqual(["a", "b"]);
    expect(q.lines[0]!.originalMinor).toBe(20000);
    expect(q.coupon?.payments).toBe(3);
    expect(q.lines.map((l) => l.afterCouponMinor)).toEqual([16000, 24000]);
  });
  it("applies a family-wide coupon only after computing each beneficiary discount", () => {
    const q = quote(catalog(), { code: "TEN", lines: [row("a", "q"), ...pair.lines] });
    expect(q.lines.map((l) => l.finalMinor)).toEqual([14400, 21600, 18000]);
    expect(q.totalMinor).toBe(54000);
    expect(q.lines[2]!.bundle).toBeNull();
  });
  it("keeps eligible savings separate from an extra non-participating track", () => {
    expect(quote(catalog(), { lines: [...pair.lines, row("c")] }).totalMinor).toBe(50000);
  });
  it("uses largest remainders and stable ties, including half units", () => {
    const c = catalog();
    c.items.forEach((item) => {
      item.amountMinor = 100;
    });
    c.bundles[0]!.eligibleIds.push("c");
    c.bundles[0]!.bps = 3333;
    const q = quote(c, { lines: [row("c"), row("b"), row("a")] });
    expect(q.lines.map((l) => l.bundleDiscountMinor)).toEqual([34, 33, 33]);
    c.bundles[0]!.bps = 25;
    expect(quote(c, pair).bundleDiscountMinor).toBe(1);
  });
  it("preserves totals across small and large values and never rewards a sibling by reordering", () => {
    const c = catalog();
    for (const a of [11, 101, 999, 4000000000000000]) {
      for (const b of [13, 100, 309, 4000000000000001]) {
        c.items[0]!.amountMinor = a;
        c.items[1]!.amountMinor = b;
        const q = quote(c, withCode);
        expect(q.lines.reduce((s, l) => s + l.finalMinor, 0)).toBe(q.totalMinor);
        expect(q.totalMinor + q.bundleDiscountMinor + q.couponDiscountMinor).toBe(a + b);
        expect(quote(c, { ...withCode, lines: [...pair.lines].reverse() })).toEqual(q);
      }
    }
  });
  it("rejects price injection, repeated rights, unauthorized beneficiaries and mixed offers", () => {
    const c = catalog();
    c.items.push({ ...c.items[0]!, id: "other" });
    for (const lines of [
      [row("a"), row("other")],
      [row("a"), row("a")],
      [row("a", "r")],
      [row("bot"), row("a")],
      [row("a"), row("year")],
      [row("x"), row("b")],
      [{ ...row("b"), amountMinor: 1 }],
      [],
    ]) {
      expect(priceSelection(c, { lines }, ctx).ok).toBe(false);
    }
  });
  it("fails closed on conflicts, unavailable items, unsafe totals and wrong markets", () => {
    const c = catalog();
    c.bundles.push({ ...c.bundles[0]!, id: "also", eligibleIds: ["a", "b", "c"] });
    expect(priceSelection(c, pair, ctx)).toEqual({ ok: false, reason: "ambiguous_bundle" });
    for (const edit of [
      { enabled: false },
      { market: "INTL" },
      { currency: "USD" },
      { amountMinor: 0 },
      { amountMinor: 1.25 },
      { amountMinor: Number.MAX_SAFE_INTEGER },
    ]) {
      const bad = catalog();
      Object.assign(bad.items[0]!, edit);
      expect(priceSelection(bad, pair, ctx).ok).toBe(false);
    }
  });
  it("rejects a personal code for someone else, extra codes and invalid coupon periods", () => {
    const c = catalog();
    c.coupons[0]!.person = "p";
    expect(quote(c, withCode).totalMinor).toBe(36000);
    expect(priceSelection(c, { code: "TEN", lines: [row("a", "q")] }, ctx).ok).toBe(false);
    expect(priceSelection(c, withCode, { ...ctx, nowMs: 6 }).ok).toBe(false);
    const extra = { ...withCode, secondCode: "MORE" };
    expect(priceSelection(c, extra, ctx).ok).toBe(false);
    for (const payments of [0, -1, 1.2, Infinity]) {
      c.coupons[0]!.payments = payments;
      expect(priceSelection(c, withCode, ctx).ok).toBe(false);
    }
  });
  it("does not silently turn a one-unit price into a full exemption", () => {
    const c = catalog();
    c.items[0]!.amountMinor = 1;
    c.coupons[0]!.bps = 9999;
    expect(priceSelection(c, { code: "TEN", lines: [row("a")] }, ctx).ok).toBe(false);
  });
});
