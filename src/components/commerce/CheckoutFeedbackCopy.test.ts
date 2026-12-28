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

/** What each return message has to say, in the words of its own language. */
const returnWording: Record<
  SupportedLocale,
  {
    reviewUnconfirmed: string;
    monthEnded: string;
    earlierOrder: string;
    otherOffer: string;
    onlyAfterAgreeing: string;
    priceShown: string;
    renewalOn: string;
    stopBeforeBuying: string;
    fullMonth: string;
    endDay: string;
  }
> = {
  "ar-EG": {
    reviewUnconfirmed: "طلبك تحت المراجعة.",
    monthEnded: "شهرك في الباقة انتهى",
    earlierOrder: "مهلة طلبك السابق انتهت",
    otherOffer: "عرض بديل",
    onlyAfterAgreeing: "بعد موافقتك بس",
    priceShown: "راجع السعر المعروض",
    renewalOn: "التجديد التلقائي لسه شغال",
    stopBeforeBuying: "لازم توقفه الأول قبل ما تشتري",
    fullMonth: "شهر كامل يبدأ وقت التفعيل",
    endDay: "يوم النهاية المتوقع",
  },
  "ar-MSA": {
    reviewUnconfirmed: "طلبك قيد المراجعة.",
    monthEnded: "انتهى شهرك في الباقة",
    earlierOrder: "انتهت مهلة طلبك السابق",
    otherOffer: "عرض بديل",
    onlyAfterAgreeing: "بعد موافقتك فقط",
    priceShown: "راجع السعر المعروض",
    renewalOn: "التجديد التلقائي ما زال نشطًا",
    stopBeforeBuying: "يجب إيقافه أولًا قبل شراء",
    fullMonth: "شهر كامل يبدأ وقت التفعيل",
    endDay: "يوم النهاية المتوقع",
  },
  "ar-Gulf": {
    reviewUnconfirmed: "طلبك تحت المراجعة.",
    monthEnded: "شهرك في الباقة خلص",
    earlierOrder: "مهلة طلبك السابق خلصت",
    otherOffer: "عرض بديل",
    onlyAfterAgreeing: "بعد موافقتك فقط",
    priceShown: "راجع السعر المعروض",
    renewalOn: "التجديد التلقائي للحين شغال",
    stopBeforeBuying: "لازم توقفه أول قبل ما تشتري",
    fullMonth: "شهر كامل يبدأ وقت التفعيل",
    endDay: "يوم النهاية المتوقع",
  },
  en: {
    reviewUnconfirmed: "Your order is under review.",
    monthEnded: "Your month on this plan has ended",
    earlierOrder: "The time for your earlier order has ended",
    otherOffer: "another offer",
    onlyAfterAgreeing: "only after you agree",
    priceShown: "Review the price shown",
    renewalOn: "Automatic renewal is still on",
    stopBeforeBuying: "You need to stop it before you buy",
    fullMonth: "A full month that starts at activation",
    endDay: "Expected end day",
  },
};

const returnKeys = [
  "ended",
  "replace",
  "replacement",
  "stopRequired",
  "reviewPrice",
  "reviewReplacement",
  "stopRenewal",
  "startsAtActivation",
  "expectedEnd",
];

/** Collection, a discount, a coupon, a cancelled order, or a promise of any kind. */
const forbiddenReturnClaims =
  /دفع|سداد|تحصيل|خصم|كوبون|فلوس|مبلغ|جنيه|ريال|دولار|بطاق|رفض|مرفوض|إلغاء|ألغ|اتلغ|ملغ|مضمون|نضمن|وعد|هيرجع|استرداد|فور|خلال|بكر|غد|\bpa(?:y|id|yment)|charg|refund|discount|coupon|cancel|declin|reject|refus|guarant|promise|amount|\bfree\b|immediately|within|tomorrow|[$€£]/i;

describe.each(SUPPORTED_LOCALES)("checkoutFeedbackCopy return flow in %s", (locale) => {
  const { coupon, review, returnFlow } = checkoutFeedbackCopy[locale];
  const words = returnWording[locale];
  const entries = Object.entries(returnFlow);
  const holding = (text: string) =>
    entries.flatMap(([key, message]) => (message.includes(text) ? [key] : []));

  it("has every message, short, plain and different from every other state", () => {
    expect(Object.keys(checkoutFeedbackCopy[locale])).toEqual(["coupon", "review", "returnFlow"]);
    expect(Object.keys(returnFlow)).toEqual(returnKeys);
    const everything = [coupon, review, returnFlow].flatMap((group) => Object.values(group));
    expect(everything).toHaveLength(14);
    expect(new Set(everything).size).toBe(everything.length);
    for (const [, message] of entries) {
      expect(message).toBe(message.trim());
      expect(message.length).toBeGreaterThan(0);
      expect(message.length).toBeLessThanOrEqual(110);
      expect(message).not.toMatch(/\p{Extended_Pictographic}/u);
      expect(message).not.toMatch(/\p{Number}/u);
      expect(/\p{Script=Arabic}/u.test(message)).toBe(locale !== "en");
    }
  });

  it("makes no claim about collection, a discount, a cancelled order or a promise", () => {
    for (const [, message] of entries) expect(message).not.toMatch(forbiddenReturnClaims);
  });

  it("keeps the unconfirmed review to one short sentence", () => {
    expect(review.reviewUnconfirmed).toBe(words.reviewUnconfirmed);
  });

  it("tells an ended month, an ended order and an active renewal apart", () => {
    expect(holding(words.monthEnded)).toEqual(["ended"]);
    expect(holding(words.earlierOrder)).toEqual(["replace"]);
    expect(returnFlow.replace).toContain(words.otherOffer);
    expect(holding(words.renewalOn)).toEqual(["stopRequired"]);
    expect(returnFlow.stopRequired).toContain(words.stopBeforeBuying);
  });

  it("ties the replacement to agreement and to reviewing the price shown", () => {
    expect(holding(words.onlyAfterAgreeing)).toEqual(["replacement"]);
    expect(holding(words.priceShown)).toEqual(["replacement"]);
  });

  it("keeps buttons and labels short, without a closing full stop", () => {
    const { reviewPrice, reviewReplacement, stopRenewal, startsAtActivation, expectedEnd } =
      returnFlow;
    for (const label of [reviewPrice, reviewReplacement, stopRenewal, expectedEnd])
      expect(label.length).toBeLessThanOrEqual(30);
    for (const label of [reviewPrice, reviewReplacement, stopRenewal, startsAtActivation])
      expect(label).not.toMatch(/[.،,:]/);
    expect(startsAtActivation).toBe(words.fullMonth);
    expect(expectedEnd).toBe(words.endDay);
  });
});
