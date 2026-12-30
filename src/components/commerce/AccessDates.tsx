import { useEffect, useReducer, type ReactNode } from "react";
import type { Entitlement } from "@/lib/commerce/contracts";
import { accessState, commerceCopy } from "@/lib/commerce/copy";
import type { SupportedLocale } from "@/lib/locale/types";

const labels = {
  "ar-EG": {
    scheduled: "مدة اشتراكك لسه ما بدأتش.",
    start: "بداية الاشتراك",
    end: "نهاية الاشتراك",
    cairo: "كل المواعيد بتوقيت القاهرة.",
  },
  "ar-MSA": {
    scheduled: "لم تبدأ مدة اشتراكك بعد.",
    start: "بداية الاشتراك",
    end: "نهاية الاشتراك",
    cairo: "جميع المواعيد بتوقيت القاهرة.",
  },
  "ar-Gulf": {
    scheduled: "مدة اشتراكك ما بدأت للحين.",
    start: "بداية الاشتراك",
    end: "نهاية الاشتراك",
    cairo: "كل المواعيد بتوقيت القاهرة.",
  },
  en: {
    scheduled: "Your subscription has not started yet.",
    start: "Subscription starts",
    end: "Subscription ends",
    cairo: "All dates and times are in Cairo time.",
  },
};

export function AccessDates({
  access,
  locale,
  renewal,
}: {
  access: Entitlement;
  locale: SupportedLocale;
  renewal?: { interval: "month" | "year"; content: ReactNode };
}) {
  const text = labels[locale];
  const state = accessState(access);
  const start = new Date(access.starts_at);
  const end = new Date(access.ends_at);
  const [, refreshLabel] = useReducer((tick: number) => tick + 1, 0);
  const deadline =
    state === "scheduled" ? start.getTime() : state === "active" ? end.getTime() : null;
  const valid = !!access.starts_at && !!access.ends_at && start < end;

  // The clock only refreshes the display. Access stays server-controlled.
  useEffect(() => {
    if (!valid || deadline === null) return;
    const target = deadline;
    let timer: number;
    function schedule() {
      // A calendar month can exceed the browser's maximum timeout.
      const delay = Math.min(2_147_483_647, Math.max(0, target - Date.now()));
      timer = window.setTimeout(() => {
        if (Date.now() < target) schedule();
        else refreshLabel();
      }, delay);
    }
    schedule();
    return () => window.clearTimeout(timer);
  }, [deadline, valid]);

  if (state === "revoked") return <p>{commerceCopy(locale).revoked}</p>;
  if (!valid) return null;

  function boundary(value: Date) {
    const timeZone = "Africa/Cairo";
    // ar-MSA and ar-Gulf are site identifiers, not date formatting locales.
    const language = locale === "en" ? "en" : "ar-EG";
    return (
      <time dateTime={value.toISOString()} className="font-medium">
        <bdi>{value.toLocaleDateString(language, { timeZone })}</bdi>{" "}
        <bdi>{value.toLocaleTimeString(language, { timeZone })}</bdi>
      </time>
    );
  }

  return (
    <div className="space-y-1 rounded-lg bg-muted/30 p-3 text-start text-sm">
      <p>{state === "scheduled" ? text.scheduled : commerceCopy(locale)[state]}</p>
      <p className="text-muted-foreground">{text.cairo}</p>
      <p>
        {text.start}: {boundary(start)}
      </p>
      <p>
        {text.end}: {boundary(end)}
      </p>
      {renewal &&
        (state === "expired" || (state === "active" && renewal.interval === "month")) &&
        renewal.content}
    </div>
  );
}
