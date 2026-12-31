import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  missingPackageText,
  packageText,
  canSchedule,
  editCommand,
  editorStorageCommand,
  packageDraft,
  packagePrice,
} from "./package-editor";
const first = {
  name: "  باقة تجريبية  ",
  description: "وصف",
  lines: [],
  courses: [],
  prices: [],
  rights: { monthlyQuestions: 0 },
};
const full = {
  ...first,
  lines: ["ai", "technical"],
  prices: [
    packagePrice("EGP", "month", "١٠٫٥"),
    packagePrice("EGP", "year", "99.99"),
    packagePrice("USD", "year", "80"),
  ],
};
describe("admin authoring", () => {
  it("drops old lesson switches and only restores the database shape at the storage boundary", () => {
    const current = packageDraft.parse(full);
    expect(current.rights).toEqual({ monthlyQuestions: 0 });
    for (const videos of [true, false]) {
      for (const reviews of [true, false]) {
        const rights = { videos, reviews, monthlyQuestions: 0 };
        expect(packageDraft.parse({ ...full, rights })).toEqual(current);
        const save = {
          action: "save",
          packageId: randomUUID(),
          requestId: randomUUID(),
          expected: 0,
        };
        const stored = editorStorageCommand(
          editCommand.parse({ ...save, draft: { ...full, rights } }),
        );
        expect(stored).toMatchObject({
          draft: { rights: { videos: true, reviews: true, monthlyQuestions: 0 } },
        });
        const extra = {
          ...first,
          rights: { ...rights, monthlyQuestions: 10 },
          prices: [full.prices[0]],
        };
        expect(editorStorageCommand(editCommand.parse({ ...save, draft: extra }))).toMatchObject({
          draft: { rights: { videos: false, reviews: false, monthlyQuestions: 10 } },
        });
      }
    }
    for (const unknown of [{ videos: false }, { videos: 1, reviews: true }, { bonus: 50 }]) {
      expect(
        packageDraft.safeParse({ ...full, rights: { ...current.rights, ...unknown } }).success,
      ).toBe(false);
    }
  });
  it("saves just a name and description privately without publishing", () => {
    const saved = packageDraft.parse(first);
    expect(saved.name).toBe("باقة تجريبية");
    expect(canSchedule(saved)).toBe(false);
    for (const bad of [
      { name: " " },
      { description: " " },
      { published: true },
      { lines: ["unknown"] },
      { lines: ["ai", "ai"] },
      { courses: ["intro", "intro"] },
      { rights: { ...first.rights, monthlyQuestions: -1 } },
    ])
      expect(packageDraft.safeParse({ ...first, ...bad }).success).toBe(false);
  });
  it("keeps each language with its own revision and never guesses a missing translation", () => {
    const sourceLocale = "ar-EG";
    const translations = {
      en: { name: "Course", description: "A trial" },
      "ar-MSA": { name: "تجربة", description: "وصف" },
    };
    const saved = packageDraft.parse({ ...full, sourceLocale, translations });
    expect(packageText(saved, "ar-EG")?.name).toBe("باقة تجريبية");
    expect(packageText(saved, "en")).toEqual(translations.en);
    expect(missingPackageText(saved)).toEqual(["ar-Gulf"]);
    expect(packageText(saved, "ar-Gulf")).toBeUndefined();
    expect(packageText(packageDraft.parse(full), "en")).toBeUndefined();
    for (const extra of [
      { en: { name: "a".repeat(101), description: "x" } },
      { "ar-EG": translations.en },
      { fr: translations.en },
    ]) {
      expect(packageDraft.safeParse({ ...full, sourceLocale, translations: extra }).success).toBe(
        false,
      );
    }
  });
  it("uses independent amounts and refuses ambiguous prices", () => {
    const d = packageDraft.parse(full);
    expect(canSchedule(d)).toBe(true);
    expect(d.prices.map((p) => p.amountMinor)).toEqual([1050, 9999, 8000]);
    for (const bad of ["", "-1", "0", "1.234", "not a price"])
      expect(() => packagePrice("EGP", "year", bad)).toThrow();
    expect(
      packageDraft.safeParse({ ...full, prices: [...full.prices, full.prices[0]] }).success,
    ).toBe(false);
    expect(
      packageDraft.safeParse({ ...full, prices: [{ ...full.prices[0], market: "INTL" }] }).success,
    ).toBe(false);
  });
  it("separates permanent courses from recurring assistance", () => {
    const lifetime = packageDraft.parse({
      ...first,
      courses: ["ai:intro"],
      prices: [packagePrice("USD", "permanent", "2")],
    });
    expect(canSchedule(lifetime)).toBe(true);
    expect(canSchedule({ ...lifetime, lines: ["ai"] })).toBe(false);
    const rights = { ...first.rights, monthlyQuestions: 15 };
    expect(canSchedule({ ...lifetime, rights })).toBe(false);
    const assistant = packageDraft.parse({ ...first, rights, prices: [full.prices[0]] });
    expect(canSchedule(assistant)).toBe(true);
    expect(canSchedule({ ...assistant, prices: [full.prices[1]] })).toBe(false);
  });
  it("never trusts client-supplied approval content, actor or extra fields", () => {
    const schedule = {
      action: "schedule",
      requestId: randomUUID(),
      packageId: randomUUID(),
      expected: 1,
      effectiveAt: new Date().toISOString(),
    };
    expect(editCommand.parse(schedule)).toEqual(schedule);
    for (const change of [
      { draft: full },
      { actor: randomUUID() },
      { expected: -1 },
      { action: "activate" },
    ])
      expect(editCommand.safeParse({ ...schedule, ...change }).success).toBe(false);
  });
});
