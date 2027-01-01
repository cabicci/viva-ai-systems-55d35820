import { CheckCircle2, Circle } from "lucide-react";

import type { SupportedLocale } from "@/lib/locale/types";
import { MIN_PASSWORD_LENGTH, passwordChecks } from "./password-policy";

const minAr = new Intl.NumberFormat("ar-EG").format(MIN_PASSWORD_LENGTH);

const arabic = {
  length: `${minAr} خانات على الأقل`,
  uppercase: "حرف إنجليزي كبير",
  lowercase: "حرف إنجليزي صغير",
  digit: "رقم",
  symbol: "رمز خاص",
  met: "متحقق",
  pending: "مطلوب",
};

const copy = {
  "ar-EG": arabic,
  "ar-MSA": { ...arabic, length: `${minAr} أحرف على الأقل` },
  "ar-Gulf": arabic,
  en: {
    length: `At least ${MIN_PASSWORD_LENGTH} characters`,
    uppercase: "One uppercase letter",
    lowercase: "One lowercase letter",
    digit: "One number",
    symbol: "One special character",
    met: "Met",
    pending: "Required",
  },
} satisfies Record<SupportedLocale, typeof arabic>;

const examples = {
  length: "",
  uppercase: "A–Z",
  lowercase: "a–z",
  digit: "0–9",
  symbol: "@ # !",
};

type Props = {
  id: string;
  locale: SupportedLocale;
  checks: ReturnType<typeof passwordChecks>;
};

export function PasswordRequirements({ id, locale, checks }: Props) {
  const labels = copy[locale];
  return (
    <ul id={id} className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm" aria-live="polite">
      {(Object.keys(examples) as Array<keyof typeof examples>).map((key) => {
        const met = checks[key];
        const Icon = met ? CheckCircle2 : Circle;
        return (
          <li
            key={key}
            className={`flex items-center gap-1.5 ${met ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground"}`}
          >
            <Icon className="size-4 shrink-0" aria-hidden="true" />
            <span>
              {labels[key]}
              {examples[key] && <bdi dir="ltr"> ({examples[key]})</bdi>}
              <span className="sr-only"> — {met ? labels.met : labels.pending}</span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
