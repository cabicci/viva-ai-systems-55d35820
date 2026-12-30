import { randomUUID } from "node:crypto";
import { describe, it, expect } from "vitest";
import { packagePrice, type PackageDraft } from "./package-editor";
import { personalTitle, selectPackages, type PackageChoice } from "./package-selection";
import { COURSE_AREAS } from "@/lib/course-system/contract";
const who = randomUUID(),
  sibling = randomUUID();
const ctx = {
  person: who,
  authorizedBeneficiaries: [who, sibling],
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
      rights: { videos: lines.length + courses.length > 0, reviews: false, monthlyQuestions },
    },
  };
}
const tracks = COURSE_AREAS.map((a) => offer([a]));
const joint = offer(["technical", "ai"]);
const ai = offer(["ai"]);
const first = offer([], ["curriculum:academic:AC-FUTURE"], one, 0);
const second = offer([], ["curriculum:technical:TECH-NEW"], one, 0);
const assistant = offer([], [], [packagePrice("EGP", "month", "10")], 30);
const catalog = [...tracks, joint, ai, first, second, assistant];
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
    const b = success(pick(tracks[0]), pick(tracks[1]));
    expect(a.totalMinor).toBe(20000);
    expect(a.groups[0].quote.lines).toHaveLength(1);
    expect(b.totalMinor).toBe(40000);
    expect(b.groups[0].quote.lines).toHaveLength(2);
    expect(success(pick(ai), pick(ai, "month", sibling)).totalMinor).toBe(40000);
  });
  it("keeps personal names out of prices, avoids charging for repeated courses, and groups per learner", () => {
    const single = success(pick(first, "permanent"), pick(first, "permanent"));
    expect(single.paths).toEqual([]);
    expect(single.totalMinor).toBe(6000);
    expect(single.groups[0].quote.lines[0].renewalMinor).toBeNull();
    const cart = success(
      pick(first, "permanent"),
      pick(second, "permanent"),
      pick(second, "permanent", sibling),
      pick(ai),
      pick(tracks.find((t) => t.draft.lines[0] === "kids")!, "year"),
    );
    expect(cart.groups).toHaveLength(3);
    expect(cart.totalMinor).toBe(213000);
    expect(cart.paths).toEqual([
      { beneficiaryId: who, courses: [first.draft.courses[0], second.draft.courses[0]] },
    ]);
    expect(personalTitle("   ", "ar-EG")).toBe("مساري الخاص");
    expect(personalTitle("  خطتي  ", "ar-EG")).toBe("خطتي");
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
