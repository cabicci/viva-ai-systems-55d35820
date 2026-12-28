import type { SupportedLocale } from "@/lib/locale/types";

export type CheckoutFeedbackMessages = {
  /** Shown beside the coupon field; never says why a code cannot be used. */
  coupon: { checking: string; unavailable: string; connectionError: string };
  /** Only `reviewWithAccess` may speak about the lesson. */
  review: { reviewWithAccess: string; reviewUnconfirmed: string };
  /** For a learner coming back to buy a month; amounts and dates are shown by the caller. */
  returnFlow: {
    ended: string;
    /** The time of an earlier order is over; another offer can be reviewed. */
    replace: string;
    /** The new offer takes the earlier one's place only once the learner agrees. */
    replacement: string;
    stopRequired: string;
    /** Button labels. */
    reviewPrice: string;
    reviewReplacement: string;
    stopRenewal: string;
    startsAtActivation: string;
    /** Label only; the date sits beside it. */
    expectedEnd: string;
  };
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
      reviewUnconfirmed: "طلبك تحت المراجعة.",
    },
    returnFlow: {
      ended: "شهرك في الباقة انتهى.",
      replace: "مهلة طلبك السابق انتهت، وتقدر تراجع عرض بديل.",
      replacement: "العرض الجديد هيحل محل السابق بعد موافقتك بس. راجع السعر المعروض قبل ما توافق.",
      stopRequired: "التجديد التلقائي لسه شغال. لازم توقفه الأول قبل ما تشتري شهر مستقل.",
      reviewPrice: "اعرض السعر العادي",
      reviewReplacement: "راجع العرض البديل",
      stopRenewal: "وقّف التجديد التلقائي",
      startsAtActivation: "شهر كامل يبدأ وقت التفعيل",
      expectedEnd: "يوم النهاية المتوقع",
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
      reviewUnconfirmed: "طلبك قيد المراجعة.",
    },
    returnFlow: {
      ended: "انتهى شهرك في الباقة.",
      replace: "انتهت مهلة طلبك السابق، ويمكنك مراجعة عرض بديل.",
      replacement: "يحل العرض الجديد محل السابق بعد موافقتك فقط. راجع السعر المعروض قبل الموافقة.",
      stopRequired: "التجديد التلقائي ما زال نشطًا. يجب إيقافه أولًا قبل شراء شهر مستقل.",
      reviewPrice: "عرض السعر العادي",
      reviewReplacement: "مراجعة العرض البديل",
      stopRenewal: "إيقاف التجديد التلقائي",
      startsAtActivation: "شهر كامل يبدأ وقت التفعيل",
      expectedEnd: "يوم النهاية المتوقع",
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
      reviewUnconfirmed: "طلبك تحت المراجعة.",
    },
    returnFlow: {
      ended: "شهرك في الباقة خلص.",
      replace: "مهلة طلبك السابق خلصت، وتقدر تراجع عرض بديل.",
      replacement: "العرض الجديد يحل محل السابق بعد موافقتك فقط. راجع السعر المعروض قبل ما توافق.",
      stopRequired: "التجديد التلقائي للحين شغال. لازم توقفه أول قبل ما تشتري شهر مستقل.",
      reviewPrice: "اعرض السعر العادي",
      reviewReplacement: "راجع العرض البديل",
      stopRenewal: "وقّف التجديد التلقائي",
      startsAtActivation: "شهر كامل يبدأ وقت التفعيل",
      expectedEnd: "يوم النهاية المتوقع",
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
      reviewUnconfirmed: "Your order is under review.",
    },
    returnFlow: {
      ended: "Your month on this plan has ended.",
      replace: "The time for your earlier order has ended, and you can review another offer.",
      replacement:
        "The new offer replaces the earlier one only after you agree. Review the price shown before you agree.",
      stopRequired:
        "Automatic renewal is still on. You need to stop it before you buy a separate month.",
      reviewPrice: "Show the regular price",
      reviewReplacement: "Review the other offer",
      stopRenewal: "Stop automatic renewal",
      startsAtActivation: "A full month that starts at activation",
      expectedEnd: "Expected end day",
    },
  },
};
