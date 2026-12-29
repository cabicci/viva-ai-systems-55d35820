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
    expect(text.length).toBeLessThanOrEqual(120);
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

  it("says a change that was not saved gave way to a newer or different edit", () => {
    expect(selectionGuidance.en.stale).toMatch(/not saved.*newer or different/);
    expect(selectionGuidance["ar-EG"].stale).toMatch(/ما اتحفظش.*أحدث أو مختلف/);
    expect(selectionGuidance["ar-MSA"].stale).toMatch(/لم يُحفظ.*أحدث أو مختلف/);
    expect(selectionGuidance["ar-Gulf"].stale).toMatch(/ما انحفظ.*أحدث أو مختلف/);
  });

  it("says when a name is kept, and that the purchase is not affected", () => {
    expect(selectionGuidance.en.ineligible).toMatch(
      /at least two courses for one learner.*not affected/,
    );
    expect(selectionGuidance["ar-EG"].ineligible).toMatch(
      /منهجين على الأقل لنفس المستفيد.*الشراء مش متأثر/,
    );
    expect(selectionGuidance["ar-MSA"].ineligible).toMatch(
      /منهجان على الأقل لمستفيد واحد.*الشراء لا يتأثر/,
    );
    expect(selectionGuidance["ar-Gulf"].ineligible).toMatch(
      /منهجين على الأقل لنفس المستفيد.*الشراء ما يتأثر/,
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
