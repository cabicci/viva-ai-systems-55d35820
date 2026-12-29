import type { SupportedLocale } from "@/lib/locale/types";
const phrases = {
  market: ["سوق الأسعار", "سوق الأسعار", "سوق الأسعار", "Price market"],
  egypt: ["مصر — جنيه مصري", "مصر — جنيه مصري", "مصر — جنيه مصري", "Egypt — EGP"],
  international: [
    "خارج مصر — دولار",
    "خارج مصر — دولار",
    "خارج مصر — دولار",
    "Outside Egypt — USD",
  ],
  activation: [
    "مدة الباقة بتبدأ من ساعة التفعيل، مش من إنشاء العرض.",
    "تبدأ مدة الباقة من لحظة التفعيل، لا من إنشاء العرض.",
    "مدة الباقة تبدأ من وقت التفعيل، مو إنشاء العرض.",
    "Package duration starts at activation, not when the offer is created.",
  ],
  code: ["كود الكوبون", "رمز الكوبون", "كود الكوبون", "Coupon code"],
  phone: [
    "رقم الموبايل بكود الدولة",
    "رقم الهاتف مع رمز الدولة",
    "رقم الجوال مع رمز الدولة",
    "Phone number with country code",
  ],
  phoneHint: [
    "اكتبه بالشكل ده: +201012345678. هنستخدمه لمنع تكرار الكوبون. مش هنبعت رمز تأكيد دلوقتي.",
    "مثال: +201012345678. يُستخدم لمنع تكرار الكوبون؛ لن يُرسل رمز تأكيد حاليًا.",
    "مثال: +201012345678. نستخدمه لمنع تكرار الكوبون؛ ما نرسل رمز تأكيد الحين.",
    "Example: +201012345678. Used to prevent repeat redemption; no verification code is sent yet.",
  ],
  phoneError: [
    "اكتب رقم صحيح بكود الدولة.",
    "أدخل رقمًا صحيحًا مع رمز الدولة.",
    "اكتب رقم صحيح مع رمز الدولة.",
    "Enter a valid phone number with country code.",
  ],
  usedError: [
    "الكوبون اتستخدم قبل كده أو له طلب قائم بنفس الحساب أو الإيميل أو الموبايل.",
    "استُخدم الكوبون أو يوجد طلب قائم بنفس الحساب أو البريد أو الهاتف.",
    "الكوبون مستخدم أو له طلب قائم بنفس الحساب أو الإيميل أو الجوال.",
    "This coupon was used or has a pending order for this account, email or phone.",
  ],
  priceChanged: [
    "السعر اتغيّر. حدّث الصفحة وراجع العرض تاني.",
    "تغير السعر. حدّث الصفحة وراجع العرض مجددًا.",
    "السعر تغيّر. حدّث الصفحة وراجع العرض ثانية.",
    "The price changed. Refresh and review the offer again.",
  ],
  methodError: [
    "مفيش وسيلة دفع مفعلة بالعملة دي للدعوة المدفوعة.",
    "لا توجد وسيلة دفع مفعلة بهذه العملة للدعوة المدفوعة.",
    "ما فيه وسيلة دفع مفعّلة بهالعملة للدعوة المدفوعة.",
    "No payment method is enabled for this paid invitation's currency.",
  ],
  invalidOffer: [
    "الكوبون مش متاح للاختيار ده، أو انتهى، أو وصل لحد الاستخدام.",
    "الكوبون غير متاح لهذا الاختيار، أو انتهت صلاحيته أو استخداماته.",
    "الكوبون مو متاح لهالاختيار، أو انتهى وقته أو استخداماته.",
    "This coupon is unavailable for this selection, expired or fully used.",
  ],
  unknownResult: [
    "مش قادرين نتأكد من النتيجة. راجع حالة الطلب قبل ما تكرره.",
    "تعذّر التأكد من النتيجة. راجع حالة الطلب قبل تكراره.",
    "ما قدرنا نتأكد من النتيجة. راجع حالة الطلب قبل ما تكرّره.",
    "We couldn’t confirm the result. Check the request status before trying again.",
  ],
  retryError: [
    "الطلب محفوظ ببيانات مختلفة. حدّث الصفحة قبل المحاولة تاني.",
    "الطلب محفوظ ببيانات مختلفة. حدّث الصفحة قبل إعادة المحاولة.",
    "الطلب محفوظ ببيانات مختلفة. حدّث الصفحة قبل المحاولة ثانية.",
    "This request was already saved with different details. Refresh before retrying.",
  ],
} as const;
export function offerCopy(locale: SupportedLocale) {
  const index = ["ar-EG", "ar-MSA", "ar-Gulf", "en"].indexOf(locale);
  return Object.fromEntries(
    Object.entries(phrases).map(([key, values]) => [key, values[index]]),
  ) as Record<keyof typeof phrases, string>;
}
export function offerError(error: unknown, locale: SupportedLocale, fallback: string) {
  const message = error instanceof Error ? error.message : String(error),
    w = offerCopy(locale);
  if (message === "COMMERCE_UNAVAILABLE") return w.unknownResult;
  if (/COMMERCE_PHONE_REQUIRED/.test(message)) return w.phoneError;
  if (/COMMERCE_OFFER_ALREADY_USED|COMMERCE_OFFER_LIMIT/.test(message)) return w.usedError;
  if (/COMMERCE_PRICE_CHANGED/.test(message)) return w.priceChanged;
  if (/COMMERCE_METHOD_UNAVAILABLE/.test(message)) return w.methodError;
  if (/COMMERCE_RETRY_CONFLICT/.test(message)) return w.retryError;
  if (/COMMERCE_OFFER_INELIGIBLE|COMMERCE_INVITATION_EXPIRED/.test(message)) return w.invalidOffer;
  return fallback;
}
