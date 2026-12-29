import { describe, expect, it } from "vitest";
import { SUPPORTED_LOCALES } from "@/lib/locale/types";
import { pricingRecheckCopy } from "./PricingRecheckCopy";

const states = ["changed", "used", "held"] as const;
const all = SUPPORTED_LOCALES.flatMap((locale) =>
  states.map((state) => [locale, state, pricingRecheckCopy[locale][state]] as const),
);

describe("pricingRecheckCopy", () => {
  it("has the four languages and only the three states in each", () => {
    expect(Object.keys(pricingRecheckCopy).sort()).toEqual([...SUPPORTED_LOCALES].sort());
    for (const locale of SUPPORTED_LOCALES) {
      expect(Object.keys(pricingRecheckCopy[locale]).sort()).toEqual([...states].sort());
    }
  });

  it.each(all)("%s %s is one short, finished message", (_locale, _state, text) => {
    expect(text.trim()).toBe(text);
    expect(text.length).toBeGreaterThan(20);
    expect(text.length).toBeLessThanOrEqual(140);
    expect(text).toMatch(/\.$/);
    // No amount, date, code or placeholder: those are the caller's to show.
    expect(text).not.toMatch(/[0-9٠-٩{}<>]/);
  });

  it("says twelve different things", () => {
    expect(new Set(all.map(([, , text]) => text)).size).toBe(12);
  });

  it.each(all)(
    "%s %s claims no payment, reservation or final decision",
    (_locale, _state, text) => {
      expect(text).not.toMatch(
        /paid|payment|charged|reserved|booked|refus|reject|invalid|expired/i,
      );
      expect(text).not.toMatch(/دفع|مدفوع|خصمنا|سحب|محجوز|حجز|مرفوض|رفض|غير صالح|مش صالح|منتهي/);
    },
  );

  it.each(all)("%s %s speaks of no one but the buyer", (_locale, _state, text) => {
    expect(text).not.toMatch(/someone|another (person|account|user|buyer)|somebody|other people/i);
    expect(text).not.toMatch(/شخص|حساب تاني|حساب آخر|حساب ثاني|مستخدم|غيرك|حد تاني|أحد/);
  });

  it("ties a used or held code to the buyer's own earlier use", () => {
    expect(pricingRecheckCopy.en.used).toContain("You already used");
    expect(pricingRecheckCopy.en.held).toContain("of yours");
    expect(pricingRecheckCopy["ar-EG"].used).toContain("استخدمته");
    expect(pricingRecheckCopy["ar-EG"].held).toContain("ليك");
    expect(pricingRecheckCopy["ar-MSA"].used).toContain("استخدمت");
    expect(pricingRecheckCopy["ar-MSA"].held).toContain("لك");
    expect(pricingRecheckCopy["ar-Gulf"].used).toContain("استخدمته");
    expect(pricingRecheckCopy["ar-Gulf"].held).toContain("لك");
  });

  it("asks for a second look at the price without naming a cause", () => {
    expect(pricingRecheckCopy.en.changed).toContain("Review the current price");
    for (const locale of SUPPORTED_LOCALES) {
      const text = pricingRecheckCopy[locale].changed;
      if (locale !== "en") expect(text).toContain("راجع السعر الحالي");
      expect(text).not.toMatch(
        /choice|learner|changed|time|اختيار|المستفيد|تغيّر|اتغير|المدة|المهلة/i,
      );
    }
  });

  it("speaks of an activated order when used, not of a subscription only", () => {
    expect(pricingRecheckCopy.en.used).toMatch(/order that was activated.*continue without/i);
    expect(pricingRecheckCopy["ar-EG"].used).toMatch(/طلب اتفعّل.*كمّل من غير/);
    expect(pricingRecheckCopy["ar-MSA"].used).toMatch(/طلب تم تفعيله.*أكمل بدون/);
    expect(pricingRecheckCopy["ar-Gulf"].used).toMatch(/طلب تفعّل.*كمّل بدون/);
    for (const locale of SUPPORTED_LOCALES) {
      expect(pricingRecheckCopy[locale].used).not.toMatch(/subscription|اشتراك/i);
    }
  });

  it("only asks to check the earlier order when held, and suggests no other step", () => {
    expect(pricingRecheckCopy.en.held).toContain("Check that order's status first");
    expect(pricingRecheckCopy["ar-EG"].held).toContain("اتأكد من حالة الطلب ده الأول");
    expect(pricingRecheckCopy["ar-MSA"].held).toContain("تأكد من حالة ذلك الطلب أولًا");
    expect(pricingRecheckCopy["ar-Gulf"].held).toContain("تأكد من حالة ذاك الطلب أول");
    for (const locale of SUPPORTED_LOCALES) {
      expect(pricingRecheckCopy[locale].held).not.toMatch(
        /continue|without|another|buy|order again|كمّل|أكمل|من غير|بدون|تاني|ثاني|آخر|اشتر/i,
      );
    }
  });
});
