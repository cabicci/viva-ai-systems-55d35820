import { randomUUID } from "node:crypto";
import { describe, it, expect } from "vitest";
import { packagePrice, type PackageDraft } from "./package-editor";
import {
  confirmedTerms,
  personalTitle,
  orderPathTitles,
  selectPackages,
  type PackageChoice,
} from "./package-selection";
import { emptyPolicy } from "./package-rates";
import { COURSE_AREAS } from "@/lib/course-system/contract";
const who = randomUUID(),
  sibling = randomUUID(),
  child2 = randomUUID(),
  child3 = randomUUID();
const ctx = {
  person: who,
  authorizedBeneficiaries: [who, sibling, child2, child3],
  nowMs: 1234,
  market: "EG",
  currency: "EGP",
};
const period = [packagePrice("EGP", "month", "200"), packagePrice("EGP", "year", "1750")];
const one = [packagePrice("EGP", "permanent", "60")];
function offer(
  lines: PackageDraft["lines"],
  courses: string[] = [],
  prices = period,
  monthlyQuestions = 10,
) {
  return {
    packageId: randomUUID(),
    revision: 2,
    draft: {
      name: "باقة",
      description: "تجربة",
      lines,
      courses,
      prices,
      rights: { monthlyQuestions },
    },
  };
}
const tracks = COURSE_AREAS.map((a) => offer([a]));
const joint = offer(["technical", "ai"]);
const ai = offer(["ai"]);
const first = offer([], ["curriculum:academic:AC-FUTURE"], one, 0);
const second = offer([], ["curriculum:technical:TECH-NEW"], one, 0);
const assistant = offer([], [], [packagePrice("EGP", "month", "10")], 30);
const kids = tracks.find((t) => t.draft.lines[0] === "kids")!;
const childCourse = offer([], ["curriculum:kids:K1"], one, 0);
const annual = offer([], ["curriculum:academic:AC-BOOK"]);
const catalog = [...tracks, childCourse, joint, ai, first, second, assistant, annual];
function pick(
  o: ReturnType<typeof offer>,
  term: PackageChoice["term"] = "month",
  beneficiaryId: string = who,
): PackageChoice {
  return { packageId: o.packageId, revision: o.revision, term, beneficiaryId };
}
function success(...choices: PackageChoice[]) {
  const result = selectPackages(catalog, choices, ctx);
  if (!result.ok) throw new Error(result.reason);
  return result;
}
describe("selection from active package editions", () => {
  it.each(tracks)(
    "uses the supplied monthly and annual prices independently for $draft.lines",
    (o) => {
      expect(success(pick(o)).totalMinor).toBe(20000);
      expect(success(pick(o, "year")).totalMinor).toBe(175000);
    },
  );
  it("keeps monthly assistance separate from content or a sibling’s quota", () => {
    const result = success(pick(assistant), pick(ai), pick(assistant, "month", sibling));
    expect(result.groups).toHaveLength(3);
    expect(result.totalMinor).toBe(22000);
    expect(
      result.groups
        .filter((g) => g.selections[0].item.kind === "assistant")
        .map((g) => g.selections[0].draft.rights),
    ).toEqual([assistant.draft.rights, assistant.draft.rights]);
    expect(selectPackages(catalog, [pick(assistant, "year")], ctx).ok).toBe(false);
  });
  it("distinguishes one multi-track product from two individually priced tracks", () => {
    const a = success(pick(joint));
    const b = success(pick(ai), pick(tracks.find((o) => o.draft.lines[0] === "technical")!));
    expect(a.totalMinor).toBe(20000);
    expect(a.groups[0].quote.lines).toHaveLength(1);
    expect(b.totalMinor).toBe(40000);
    expect(b.groups[0].quote.lines).toHaveLength(2);
  });
  it.each([
    ["month", 20000],
    ["year", 175000],
  ] as const)("quotes and renews one %s family line for three children", (term, amount) => {
    const choice = pick(kids, term);
    const result = success(choice);
    expect(result.groups.map((g) => g.key)).toEqual([`track/${term}/EG/family`]);
    expect(result.totalMinor).toBe(amount);
    expect(confirmedTerms(result)).toMatchObject([{ ...choice, final: amount, renewal: amount }]);
    for (const child of [sibling, child2, child3]) {
      expect(selectPackages(catalog, [pick(kids, term, child)], ctx)).toEqual({
        ok: false,
        reason: "invalid_beneficiary",
        indices: [0],
      });
    }
    expect(selectPackages(catalog, [choice, pick(kids)], ctx)).toEqual({
      ok: false,
      reason: "duplicate_product",
      indices: [0, 1],
    });
  });
  it("rejects a second family plan, mixed coverage and a current family entitlement", () => {
    const another = offer(["kids"]);
    const choices = [pick(kids), pick(another, "year")];
    expect(selectPackages([...catalog, another], choices, ctx)).toEqual({
      ok: false,
      reason: "duplicate_product",
      indices: [0, 1],
    });
    const perChild = [pick(kids, "month", sibling), pick(kids, "month", child2)];
    expect(selectPackages(catalog, perChild, ctx)).toEqual({
      ok: false,
      reason: "invalid_beneficiary",
      indices: [0],
    });
    for (const mixed of [
      offer(["kids"], childCourse.draft.courses),
      offer(["kids"], first.draft.courses),
      offer(["kids", "ai"]),
    ]) {
      expect(selectPackages([mixed], [pick(mixed)], ctx).ok).toBe(false);
    }
    const policy = { ...emptyPolicy, familyActive: true };
    expect(selectPackages(catalog, [pick(ai), pick(kids)], ctx, policy)).toEqual({
      ok: false,
      reason: "already_owned",
      indices: [1],
    });
    expect(selectPackages(catalog, [pick(ai)], ctx, policy)).toMatchObject({ ok: true });
  });
  it("charges separately for an individual course or a standalone assistant for two children", () => {
    const course = success(...[sibling, child2].map((id) => pick(childCourse, "permanent", id)));
    expect(confirmedTerms(course).map((l) => l.beneficiaryId)).toEqual([sibling, child2]);
    expect(course.totalMinor).toBe(12000);
    const help = success(...[sibling, child2].map((id) => pick(assistant, "month", id)));
    expect(help.groups).toHaveLength(2);
    expect(help.totalMinor).toBe(2000);
  });
  it("keeps personal names out of prices, avoids charging for repeated courses, and groups per learner", () => {
    const single = success(pick(first, "permanent"), pick(first, "permanent"));
    expect(single.paths).toEqual([]);
    expect(single.totalMinor).toBe(6000);
    expect(single.groups[0].quote.lines[0].renewalMinor).toBeNull();
    const cart = success(
      pick(first, "permanent"),
      pick(second, "permanent"),
      pick(childCourse, "permanent", child2),
      pick(ai),
      pick(annual, "year"),
    );
    expect(cart.groups).toHaveLength(3);
    expect(cart.totalMinor).toBe(213000);
    expect(cart.paths).toEqual([
      { beneficiaryId: who, courses: [first.draft.courses[0], second.draft.courses[0]] },
    ]);
    expect(personalTitle("   ", "ar-EG")).toBe("مساري الخاص");
    expect(personalTitle("  خطتي  ", "ar-EG")).toBe("خطتي");
    const title = { beneficiaryId: who, label: "  خطتي  " };
    expect(orderPathTitles.parse(undefined)).toEqual([]);
    expect(orderPathTitles.parse([title])).toEqual([{ ...title, label: "خطتي" }]);
    expect(
      orderPathTitles.safeParse([title, { ...title, beneficiaryId: who.toUpperCase() }]).success,
    ).toBe(false);
    expect(orderPathTitles.safeParse([{ ...title, amount: 0 }]).success).toBe(false);
    expect(orderPathTitles.safeParse([{ ...title, label: "x".repeat(49) }]).success).toBe(false);
    expect(() => personalTitle("z".repeat(49), "en")).toThrow();
  });
  it("rejects stale prices, tampering, unauthorized recipients, duplicates and overlapping packages", () => {
    const other = offer([], first.draft.courses, one, 0);
    for (const choices of [
      [{ ...pick(ai), amountMinor: 1 }],
      [{ ...pick(ai), revision: 1 }],
      [pick(ai, "year", randomUUID())],
      [pick(ai), pick(joint)],
      [pick(second, "permanent"), pick(joint)],
      [pick(joint), pick(second, "permanent")],
      [pick(first, "permanent"), pick(other, "permanent")],
      [pick(ai), pick(ai, "year")],
    ])
      expect(selectPackages([...catalog, other], choices, ctx).ok).toBe(false);
    expect(
      selectPackages(catalog, [pick(ai)], { ...ctx, market: "INTL", currency: "USD" }).ok,
    ).toBe(false);
  });
});

it("explains precisely which rows to change without sharing any other learner's records", () => {
  const check = (choices: PackageChoice[]) => selectPackages(catalog, choices, ctx);
  expect(check([pick(ai), pick(kids, "month", child2)])).toEqual({
    ok: false,
    reason: "invalid_beneficiary",
    indices: [1],
  });
  expect(check([pick(ai, "month", sibling)])).toEqual({
    ok: false,
    reason: "invalid_beneficiary",
    indices: [0],
  });
  expect(check([pick(kids), pick(assistant), pick(childCourse, "permanent", sibling)])).toEqual({
    ok: false,
    reason: "duplicate_product",
    indices: [0, 2],
  });
  expect(check([pick(childCourse, "permanent", sibling), pick(kids)])).toEqual({
    ok: false,
    reason: "duplicate_product",
    indices: [0, 1],
  });
  expect(check([pick(assistant), { ...pick(kids), revision: 1 }])).toEqual({
    ok: false,
    reason: "offer_changed",
    indices: [1],
  });
  expect(check([pick(kids), pick(assistant, "year")])).toEqual({
    ok: false,
    reason: "unavailable_item",
    indices: [1],
  });
});
