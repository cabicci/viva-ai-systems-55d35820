import { randomUUID } from "node:crypto";
import { it, expect } from "vitest";
import { selectPackages, confirmedTerms, type PackageChoice } from "./package-selection";
import { emptyPolicy, currentCoverage, type PackagePolicy } from "./package-rates";
import { packagePrice, type PackageDraft } from "./package-editor";

const user = randomUUID(),
  other = randomUUID();
const ctx = {
  person: user,
  authorizedBeneficiaries: [user, other],
  market: "EG",
  currency: "EGP",
  nowMs: 100,
};
function offer(
  lines: PackageDraft["lines"],
  courses: string[] = [],
  value = "200",
  term: PackageChoice["term"] = courses.length ? "permanent" : "month",
) {
  const draft: PackageDraft = {
    name: "مثال",
    description: "تجربة",
    lines,
    courses,
    prices: [packagePrice("EGP", term, value)],
    rights: { videos: true, reviews: true, monthlyQuestions: 0 },
  };
  return { packageId: randomUUID(), revision: 2, draft };
}
const a = offer(["ai"]),
  b = offer(["technical"], [], "300"),
  joint = offer(["ai", "technical"]),
  c = offer(["academic"]);
const first = offer([], ["curriculum:technical:P"]),
  second = offer([], ["curriculum:academic:Q"]);
const all = offer([], ["curriculum:technical:P", "curriculum:academic:Q"]);
const child = offer([], ["curriculum:kids:K1"], "200", "month");
const family = offer(["kids"]);
const items = [child, family, a, b, c, first, second, joint, all];
const line = (o: ReturnType<typeof offer>, beneficiaryId: string = user): PackageChoice => ({
  packageId: o.packageId,
  revision: o.revision,
  term: o.draft.prices[0].term,
  beneficiaryId,
});
const group = "track/month/EG/";
const bundle: PackagePolicy["rules"][number] = {
  id: randomUUID(),
  revision: 1,
  term: "month",
  market: "EG",
  startsAtMs: 100,
  endsAtMs: 300,
  bps: 2000,
  code: null,
  kind: "bundle",
  person: null,
  packageIds: [a.packageId, b.packageId, child.packageId],
  payments: 1,
};
const coupon = { ...bundle, id: randomUUID(), kind: "coupon" as const, code: "TEN", bps: 1000 };
const policy = { ...emptyPolicy, rules: [bundle, coupon] };
it("keeps a bundle valid across a price edition and attributes each line to the right learner", () => {
  const revised = { ...b, revision: 4 };
  const result = selectPackages(
    items.map((t) => (t === b ? revised : t)),
    [line(revised), line(a), line(child, other)],
    ctx,
    policy,
    { code: "ten", group },
  );
  if (!result.ok) throw new Error(result.reason);
  const proof = confirmedTerms(result);
  expect(proof.map((x) => x.final)).toEqual([21600, 14400, 18000]);
  expect(proof[0].bundle).toEqual({ id: bundle.id, revision: 1 });
  expect(proof[0].revision).toBe(4);
  expect(proof[2].bundle).toBeNull();
  expect(result.totalMinor).toBe(54000);
});
it("counts a prepared product once and respects the end of the offer", () => {
  const rules = [{ ...bundle, packageIds: [joint.packageId, c.packageId] }];
  for (const [choices, nowMs, expected] of [
    [[line(joint)], 100, 20000],
    [[line(joint), line(c)], 299, 32000],
    [[line(joint), line(c)], 300, 40000],
  ] as const) {
    const q = selectPackages(items, choices, { ...ctx, nowMs }, { ...emptyPolicy, rules });
    expect(q).toMatchObject({ ok: true, totalMinor: expected });
  }
  expect(
    selectPackages(items, [line(a), line(b)], ctx, {
      ...emptyPolicy,
      rules: [bundle, { ...bundle, id: randomUUID() }],
    }),
  ).toEqual({ ok: false, reason: "ambiguous_bundle" });
});
it("removes owned singles before checking eligibility, never estimates the remainder of a fixed package", () => {
  const p: PackagePolicy = {
    ...emptyPolicy,
    owned: [{ beneficiaryId: user, course: "curriculum:technical:P" }],
    rules: [{ ...bundle, term: "permanent", packageIds: [first.packageId, second.packageId] }],
  };
  expect(selectPackages(items, [line(first), line(second)], ctx, p)).toMatchObject({
    ok: true,
    totalMinor: 20000,
    alreadyOwned: [line(first)],
  });
  expect(
    selectPackages(items, [line(first, other), line(second, other)], { ...ctx, person: other }, p),
  ).toMatchObject({
    ok: true,
    totalMinor: 32000,
  });
  expect(selectPackages(items, [line(all)], ctx, p)).toEqual({
    ok: false,
    reason: "partly_owned_package",
    indices: [0],
  });
  expect(selectPackages(items, [line(first)], ctx, p)).toEqual({
    ok: false,
    reason: "already_owned",
    indices: [0],
  });
});
it("applies one code to the chosen group only and will not mix an invitation with other choices", () => {
  const pair = [line(a), line(first)];
  expect(selectPackages(items, pair, ctx, policy, { code: "TEN", group })).toMatchObject({
    ok: true,
    totalMinor: 38000,
  });
  const personal = {
    ...coupon,
    packageIds: [a.packageId],
    bps: 10000,
    person: user,
    kind: "invitation" as const,
  };
  const restricted = { ...emptyPolicy, rules: [personal] };
  expect(selectPackages(items, pair, ctx, restricted, { code: "TEN", group })).toEqual({
    ok: false,
    reason: "invitation_only",
  });
  expect(
    selectPackages(
      items,
      [line(child, other)],
      ctx,
      { ...restricted, rules: [{ ...personal, packageIds: [child.packageId] }] },
      { code: "TEN", group },
    ),
  ).toEqual({
    ok: false,
    reason: "invalid_coupon",
  });
  expect(
    selectPackages(items, [line(a)], { ...ctx, nowMs: 300 }, restricted, { code: "TEN", group }),
  ).toEqual({ ok: false, reason: "invalid_coupon" });
});
it("combines free access for the platform, one track and one course without losing or doubling a day", () => {
  const course = first.draft.courses[0];
  const windows = [
    { targets: ["platform"], startsAtMs: 90, endsAtMs: 120 },
    { targets: ["line:technical"], startsAtMs: 115, endsAtMs: 160 },
    { targets: [course], startsAtMs: 160, endsAtMs: 170 },
    { targets: [course], startsAtMs: 171, endsAtMs: 180 },
  ];
  expect(currentCoverage(windows, ["line:ai", "line:technical", course], 100)).toEqual([
    { target: "line:ai", throughMs: 120 },
    { target: "line:technical", throughMs: 160 },
    { target: course, throughMs: 170 },
  ]);
  expect(currentCoverage(windows, [course], 170)).toEqual([]);
  expect(
    currentCoverage(
      [{ targets: ["ai"], startsAtMs: 90, endsAtMs: 120 }],
      ["line:ai", "line:kids"],
      100,
    ),
  ).toEqual([{ target: "line:ai", throughMs: 120 }]);
});

it("does not let an annual invitation suppress a monthly coupon with the same printed code", () => {
  const annual = {
    ...coupon,
    id: randomUUID(),
    term: "year" as const,
    kind: "invitation" as const,
    packageIds: [a.packageId],
    person: user,
    bps: 10000,
  };
  const sale = { ...emptyPolicy, rules: [annual, coupon] };
  expect(
    selectPackages(items, [line(a), line(b)], ctx, sale, { code: "TEN", group }),
  ).toMatchObject({ ok: true, totalMinor: 45000 });
});

it("never grants a bundle discount across parent and child even if both plans are eligible", () => {
  const result = selectPackages(items, [line(a), line(child, other)], ctx, policy);
  expect(result).toMatchObject({ ok: true, totalMinor: 40000 });
  if (result.ok) expect(result.groups[0].quote.bundleDiscountMinor).toBe(0);
});

it("keeps the guardian's own bundle separate and applies a family coupon exactly once", () => {
  const packageIds = [a.packageId, b.packageId, family.packageId];
  const rules = [
    { ...bundle, packageIds },
    { ...coupon, packageIds, payments: 2 },
  ];
  const result = selectPackages(
    items,
    [line(family), line(a), line(b)],
    ctx,
    { ...emptyPolicy, rules },
    { group: group + "family", code: "TEN" },
  );
  if (!result.ok) throw new Error(result.reason);
  expect(result.groups.map((g) => g.key)).toEqual([group, group + "family"]);
  expect(confirmedTerms(result)).toMatchObject([
    { ...line(a), bundleOff: 4000, couponOff: 0, final: 16000 },
    { ...line(b), bundleOff: 6000, couponOff: 0, final: 24000 },
    {
      ...line(family),
      bundleOff: 0,
      couponOff: 2000,
      final: 18000,
      renewal: 18000,
      afterCoupon: 20000,
    },
  ]);
  expect(result.totalMinor).toBe(58000);
});
