import type { SupportedLocale } from "./locale/types";

type BoundaryCopy = {
  notFoundTitle: string;
  notFoundBody: string;
  notFoundHome: string;
  errorTitle: string;
  errorBody: string;
  retry: string;
  home: string;
};

// Static copy: boundaries must render even if the dictionary path fails.
export const BOUNDARY_COPY: Record<SupportedLocale, BoundaryCopy> = {
  "ar-EG": {
    notFoundTitle: "الصفحة مش موجودة",
    notFoundBody: "الصفحة اللي بتدوّر عليها مش موجودة أو اتنقلت.",
    notFoundHome: "ارجع للرئيسية",
    errorTitle: "الصفحة دي ما اتحملتش",
    errorBody: "حصل خطأ من عندنا. جرّب تعيد المحاولة أو ارجع للرئيسية.",
    retry: "إعادة المحاولة",
    home: "الرئيسية",
  },
  "ar-MSA": {
    notFoundTitle: "الصفحة غير موجودة",
    notFoundBody: "الصفحة التي تبحث عنها غير موجودة أو نُقلت.",
    notFoundHome: "العودة إلى الرئيسية",
    errorTitle: "تعذّر تحميل هذه الصفحة",
    errorBody: "حدث خطأ من جهتنا. أعد المحاولة أو عُد إلى الرئيسية.",
    retry: "إعادة المحاولة",
    home: "الرئيسية",
  },
  "ar-Gulf": {
    notFoundTitle: "الصفحة مو موجودة",
    notFoundBody: "الصفحة اللي تدوّر عليها مو موجودة أو انتقلت.",
    notFoundHome: "ارجع للرئيسية",
    errorTitle: "ما قدرنا نحمّل هالصفحة",
    errorBody: "صار خطأ من عندنا. جرّب مرة ثانية أو ارجع للرئيسية.",
    retry: "إعادة المحاولة",
    home: "الرئيسية",
  },
  en: {
    notFoundTitle: "Page not found",
    notFoundBody: "The page you're looking for doesn't exist or has moved.",
    notFoundHome: "Back to home",
    errorTitle: "This page didn't load",
    errorBody: "Something went wrong on our end. Try again or go back to the home page.",
    retry: "Try again",
    home: "Home",
  },
};
