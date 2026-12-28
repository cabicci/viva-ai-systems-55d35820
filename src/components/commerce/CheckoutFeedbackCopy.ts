import type { SupportedLocale } from "@/lib/locale/types";

export type CheckoutFeedbackMessages = {
  /** Shown beside the coupon field; never says why a code cannot be used. */
  coupon: { checking: string; unavailable: string; connectionError: string };
  /** Only `reviewWithAccess` may speak about the lesson. */
  review: { reviewWithAccess: string; reviewUnconfirmed: string };
};

export const checkoutFeedbackCopy: Readonly<Record<SupportedLocale, CheckoutFeedbackMessages>> = {
  "ar-EG": {
    coupon: {
      checking: "بنتأكد من كود الخصم، استنى لحظة.",
      unavailable: "ماقدرناش نستخدم كود الخصم ده. راجعه وصحّحه لو محتاج.",
      connectionError: "حصلت مشكلة وإحنا بنتأكد من كود الخصم. جرّب تتأكد منه تاني.",
    },
    review: {
      reviewWithAccess: "طلبك تحت المراجعة، وتقدر تكمّل درسك دلوقتي.",
      reviewUnconfirmed: "طلبك تحت المراجعة، والمراجعة لسه ما خلصتش.",
    },
  },
  "ar-MSA": {
    coupon: {
      checking: "جارٍ التحقق من رمز الخصم، يُرجى الانتظار.",
      unavailable: "تعذّر استخدام رمز الخصم هذا. راجعه وصحّحه عند الحاجة.",
      connectionError: "حدثت مشكلة أثناء التحقق من رمز الخصم. أعد محاولة التحقق منه.",
    },
    review: {
      reviewWithAccess: "طلبك قيد المراجعة، ويمكنك متابعة درسك الآن.",
      reviewUnconfirmed: "طلبك قيد المراجعة، ولم تكتمل المراجعة بعد.",
    },
  },
  "ar-Gulf": {
    coupon: {
      checking: "نتأكد من كود الخصم الحين، انتظر لحظة.",
      unavailable: "ما قدرنا نستخدم كود الخصم هذا. راجعه وصحّحه إذا يحتاج.",
      connectionError: "صارت مشكلة وإحنا نتأكد من كود الخصم. جرّب تتأكد منه مرة ثانية.",
    },
    review: {
      reviewWithAccess: "طلبك تحت المراجعة، وتقدر تكمل درسك الحين.",
      reviewUnconfirmed: "طلبك تحت المراجعة، وللحين ما خلصت المراجعة.",
    },
  },
  en: {
    coupon: {
      checking: "Checking your coupon code, one moment.",
      unavailable: "We could not use this coupon code. Check it and correct it if needed.",
      connectionError:
        "Something went wrong while checking your coupon code. Try checking it again.",
    },
    review: {
      reviewWithAccess: "Your order is under review, and you can continue your lesson now.",
      reviewUnconfirmed: "Your order is under review, and the review is not finished yet.",
    },
  },
};
