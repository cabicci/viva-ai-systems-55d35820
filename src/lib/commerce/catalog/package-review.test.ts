// @vitest-environment node
import { randomUUID } from "node:crypto";
import { it, expect } from "vitest";
import { packagePrice, type PackageDraft } from "./package-editor";
import { selectPackages } from "./package-selection";
import { emptyPolicy, type PackagePolicy } from "./package-rates";
import { packageReview } from "./package-review";
const person = randomUUID(),
  a = randomUUID(),
  b = randomUUID();
const ctx = {
  person,
  market: "EG",
  currency: "EGP",
  authorizedBeneficiaries: [person, a, b],
  nowMs: 20,
};
function offer(lines: PackageDraft["lines"], amount: string, courses: string[] = []) {
  return {
    packageId: randomUUID(),
    revision: 2,
    draft: {
      name: "Hidden edition",
      description: "Internal",
      lines,
      courses,
      prices: [packagePrice("EGP", "month", amount)],
      rights: { videos: true, reviews: false, monthlyQuestions: 0 },
    },
  };
}
const first = offer(["academic"], "200"),
  second = offer(["technical"], "300");
const kidA = offer([], "120", ["curriculum:kids:A"]),
  kidB = offer([], "150", ["curriculum:kids:B"]);
const offers = [first, second, kidA, kidB];
const pick = (row: typeof first, beneficiaryId = person) => ({
  beneficiaryId,
  packageId: row.packageId,
  revision: 2,
  term: "month" as const,
});
const bundle: PackagePolicy["rules"][number] = {
  id: randomUUID(),
  revision: 5,
  market: "EG",
  term: "month",
  packageIds: offers.map((o) => o.packageId),
  startsAtMs: 10,
  endsAtMs: 30,
  bps: 2000,
  kind: "bundle",
  code: null,
  person: null,
  payments: 1,
};
const coupon: typeof bundle = {
  ...bundle,
  id: randomUUID(),
  kind: "coupon",
  person,
  code: "PRIVATE",
  bps: 1000,
};
it("exports only reviewed figures in input order without the coupon, rule or private delivery fields", () => {
  const result = selectPackages(
    offers,
    [pick(second), pick(first)],
    ctx,
    { ...emptyPolicy, rules: [bundle, coupon] },
    { group: "track/month/EG/", code: "PRIVATE" },
  );
  expect(packageReview(result)).toEqual({
    ok: true,
    alreadyOwned: [],
    paths: [],
    currency: "EGP",
    totalMinor: 36000,
    groups: [
      {
        key: "track/month/EG/",
        kind: "track",
        term: "month",
        first: 0,
        applied: true,
        totalMinor: 36000,
        lines: [
          {
            index: 0,
            originalMinor: 30000,
            bundleDiscountMinor: 6000,
            couponDiscountMinor: 2400,
            finalMinor: 21600,
            renewalMinor: 24000,
            afterCouponMinor: 24000,
          },
          {
            index: 1,
            originalMinor: 20000,
            bundleDiscountMinor: 4000,
            couponDiscountMinor: 1600,
            finalMinor: 14400,
            renewalMinor: 16000,
            afterCouponMinor: 16000,
          },
        ],
      },
    ],
  });
});
it("does not create a bundle across two children and attributes each amount to the original row", () => {
  const result = packageReview(
    selectPackages(offers, [pick(kidA, b), pick(kidB, a)], ctx, {
      ...emptyPolicy,
      rules: [bundle],
    }),
  );
  expect(result).toMatchObject({
    ok: true,
    totalMinor: 27000,
    groups: [
      {
        lines: [
          { index: 0, finalMinor: 12000, bundleDiscountMinor: 0 },
          { index: 1, finalMinor: 15000, bundleDiscountMinor: 0 },
        ],
      },
    ],
  });
});
it("never discloses why a private or expired code did not apply", () => {
  for (const rule of [
    { ...coupon, person: b },
    {
      ...coupon,
      kind: "invitation" as const,
      person: b,
      bps: 10000,
      packageIds: [first.packageId],
    },
    { ...coupon, endsAtMs: 20 },
  ]) {
    const result = selectPackages(
      offers,
      [pick(first)],
      ctx,
      { ...emptyPolicy, rules: [rule] },
      { group: "track/month/EG/", code: "PRIVATE" },
    );
    expect(packageReview(result)).toEqual({ ok: false, reason: "invalid_coupon" });
  }
});
