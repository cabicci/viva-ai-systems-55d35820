import type { SupportedLocale } from "@/lib/locale/types";

const arabic = {
  show: "إظهار كلمة المرور",
  hide: "إخفاء كلمة المرور",
  showNew: "إظهار كلمة المرور الجديدة",
  hideNew: "إخفاء كلمة المرور الجديدة",
  showConfirm: "إظهار تأكيد كلمة المرور",
  hideConfirm: "إخفاء تأكيد كلمة المرور",
};

export const passwordCopy = {
  "ar-EG": arabic,
  "ar-MSA": arabic,
  "ar-Gulf": arabic,
  en: {
    show: "Show password",
    hide: "Hide password",
    showNew: "Show new password",
    hideNew: "Hide new password",
    showConfirm: "Show password confirmation",
    hideConfirm: "Hide password confirmation",
  },
} satisfies Record<SupportedLocale, typeof arabic>;
