import { describe, expect, it } from "vitest";
import { SUPPORTED_LOCALES } from "@/lib/locale/types";
import { selectionGuidance } from "./SelectionGuidance";

const states = ["invalid", "stale", "ineligible", "draft"] as const;
const all = SUPPORTED_LOCALES.flatMap((locale) =>
  states.map((state) => [locale, state, selectionGuidance[locale][state]] as const),
);

describe("selectionGuidance", () => {
  it("has the four languages and only the four messages in each", () => {
    expect(Object.keys(selectionGuidance).sort()).toEqual([...SUPPORTED_LOCALES].sort());
    for (const locale of SUPPORTED_LOCALES) {
      expect(Object.keys(selectionGuidance[locale]).sort()).toEqual([...states].sort());
    }
  });

  it.each(all)("%s %s is one short, finished message", (_locale, _state, text) => {
    expect(text.trim()).toBe(text);
    expect(text.length).toBeGreaterThan(20);
    expect(text.length).toBeLessThanOrEqual(140);
    expect(text).toMatch(/\.$/);
    expect(text).not.toMatch(/[{}<>]/);
  });

  it("says sixteen different things in the four languages", () => {
    expect(new Set(all.map(([, , text]) => text)).size).toBe(16);
  });

  it("gives the name's limit as a number only where the name is corrected", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const { invalid, ...others } = selectionGuidance[locale];
      expect(invalid).toContain(locale === "en" ? "48" : "٤٨");
      for (const text of Object.values(others)) expect(text).not.toMatch(/[0-9٠-٩]/);
    }
    expect(selectionGuidance.en.invalid).toContain("control characters");
    expect(selectionGuidance["ar-EG"].invalid).toContain("رموز تحكّم");
  });

  it("says a change was not saved and what to do, without claiming a stored name is on screen", () => {
    expect(selectionGuidance.en.stale).toBe(
      "This change was not saved. Change the name and review your choice again.",
    );
    expect(selectionGuidance["ar-EG"].stale).toBe(
      "التغيير ده ما اتحفظش. غيّر الاسم وراجع اختيارك تاني.",
    );
    expect(selectionGuidance["ar-MSA"].stale).toMatch(/لم يُحفظ.*غيّر الاسم وراجع اختيارك/);
    expect(selectionGuidance["ar-Gulf"].stale).toMatch(/ما انحفظ.*غيّر الاسم وراجع اختيارك/);
    for (const locale of SUPPORTED_LOCALES) {
      expect(selectionGuidance[locale].stale).not.toMatch(
        /current name|newer|الاسم الحالي|أحدث|المحفوظ/i,
      );
    }
  });

  it("keeps a name only when all that is left is one learner's, and leaves the purchase alone", () => {
    expect(selectionGuidance.en.ineligible).toMatch(
      /all that is left in the order is for one learner, with two courses or more.*not affected/,
    );
    expect(selectionGuidance["ar-EG"].ineligible).toMatch(
      /كل اللي فاضل في الطلب لمستفيد واحد وفيه منهجين على الأقل.*الشراء مش متأثر/,
    );
    expect(selectionGuidance["ar-MSA"].ineligible).toMatch(
      /كل ما بقي في الطلب لمستفيد واحد وفيه منهجان على الأقل.*الشراء لا يتأثر/,
    );
    expect(selectionGuidance["ar-Gulf"].ineligible).toMatch(
      /كل اللي باقي في الطلب لمستفيد واحد وفيه منهجين على الأقل.*الشراء ما يتأثر/,
    );
  });

  it("asks to apply or remove a typed code", () => {
    expect(selectionGuidance.en.draft).toMatch(/apply.*remove.*continue/i);
    expect(selectionGuidance["ar-EG"].draft).toMatch(/طبّق.*شيله.*تكمّل/);
    expect(selectionGuidance["ar-MSA"].draft).toMatch(/طبّق.*احذفه.*لتكمل/);
    expect(selectionGuidance["ar-Gulf"].draft).toMatch(/طبّق.*احذفه.*تكمّل/);
  });

  it.each(all)("%s %s names no person or order and claims no payment", (_locale, _state, text) => {
    expect(text).not.toMatch(/paid|payment|charged|reserved|refus|reject|your order|order number/i);
    expect(text).not.toMatch(/دفع|مدفوع|محجوز|مرفوض|رقم الطلب|طلبك|حساب/);
  });
});
