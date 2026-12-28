import { describe, expect, it } from "vitest";
import { SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import { checkoutFeedbackCopy } from "./CheckoutFeedbackCopy";

/** What each message has to say, in the words of its own language. */
const wording: Record<
  SupportedLocale,
  {
    couponName: string;
    wait: string;
    correct: string;
    retry: string;
    underReview: string;
    lesson: string;
    continueLesson: string;
  }
> = {
  "ar-EG": {
    couponName: "كود الخصم",
    wait: "استنى",
    correct: "صحّحه",
    retry: "جرّب تتأكد منه تاني",
    underReview: "طلبك تحت المراجعة",
    lesson: "درس",
    continueLesson: "تقدر تكمّل درسك",
  },
  "ar-MSA": {
    couponName: "رمز الخصم",
    wait: "الانتظار",
    correct: "صحّحه",
    retry: "أعد محاولة التحقق منه",
    underReview: "طلبك قيد المراجعة",
    lesson: "درس",
    continueLesson: "يمكنك متابعة درسك",
  },
  "ar-Gulf": {
    couponName: "كود الخصم",
    wait: "انتظر",
    correct: "صحّحه",
    retry: "جرّب تتأكد منه مرة ثانية",
    underReview: "طلبك تحت المراجعة",
    lesson: "درس",
    continueLesson: "تقدر تكمل درسك",
  },
  en: {
    couponName: "coupon code",
    wait: "one moment",
    correct: "correct it",
    retry: "Try checking it again",
    underReview: "Your order is under review",
    lesson: "lesson",
    continueLesson: "you can continue your lesson",
  },
};

/** Payment, refusal or a reason: no message here may claim any of them. */
const forbiddenClaims =
  /دفع|سداد|تحصيل|خصمنا|اتخصم|فلوس|مبلغ|بطاق|رفض|مرفوض|منتهي|انتهى|انتهت|صلاحي|رصيد|مؤهل|شراء|اشتر|\bpa(?:y|id|yment)|charg|refund|declin|reject|refus|expir|balance|eligib|\bbuy|purchase|\bcard\b/i;

it("covers exactly the supported locales", () => {
  expect(Object.keys(checkoutFeedbackCopy).sort()).toEqual([...SUPPORTED_LOCALES].sort());
});

describe.each(SUPPORTED_LOCALES)("checkoutFeedbackCopy in %s", (locale) => {
  const { coupon, review } = checkoutFeedbackCopy[locale];
  const words = wording[locale];
  const all = [...Object.values(coupon), ...Object.values(review)];

  it("has every message, short, plain and different from the others", () => {
    expect(Object.keys(coupon)).toEqual(["checking", "unavailable", "connectionError"]);
    expect(Object.keys(review)).toEqual(["reviewWithAccess", "reviewUnconfirmed"]);
    expect(new Set(all).size).toBe(all.length);
    for (const message of all) {
      expect(message).toBe(message.trim());
      expect(message.length).toBeGreaterThan(0);
      expect(message.length).toBeLessThanOrEqual(90);
      expect(message).not.toMatch(/\p{Extended_Pictographic}/u);
      expect(message).not.toMatch(/\p{Number}/u);
      expect(/\p{Script=Arabic}/u.test(message)).toBe(locale !== "en");
    }
  });

  it("makes no claim about payment, refusal or a reason", () => {
    for (const message of all) expect(message).not.toMatch(forbiddenClaims);
  });

  it("tells waiting, correcting and retrying apart for the coupon", () => {
    for (const message of Object.values(coupon)) {
      expect(message).toContain(words.couponName);
      expect(message).not.toContain(words.lesson);
    }
    const holding = (text: string) =>
      Object.entries(coupon).flatMap(([key, message]) => (message.includes(text) ? [key] : []));
    expect(holding(words.wait)).toEqual(["checking"]);
    expect(holding(words.correct)).toEqual(["unavailable"]);
    expect(holding(words.retry)).toEqual(["connectionError"]);
  });

  it("speaks about the lesson only when access is confirmed", () => {
    expect(review.reviewWithAccess).toContain(words.underReview);
    expect(review.reviewWithAccess).toContain(words.continueLesson);
    expect(review.reviewUnconfirmed).toContain(words.underReview);
    expect(review.reviewUnconfirmed).not.toContain(words.lesson);
  });
});
