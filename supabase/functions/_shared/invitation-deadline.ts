export function invitationDeadlineTime(
  accept_before: unknown,
  locale: "ar-EG" | "ar-MSA" | "ar-Gulf" | "en",
): string {
  if (typeof accept_before !== "string") return "";
  const match =
    /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(accept_before);
  if (!match) return "";
  const d = new Date(accept_before);
  if (!Number.isFinite(d.getTime())) return "";
  const day = new Date(`${match[1]}T00:00:00Z`);
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== match[1]) return "";
  const time = new Intl.DateTimeFormat(locale === "en" ? "en-GB" : "ar-EG", {
    timeZone: "Africa/Cairo",
    dateStyle: "long",
    timeStyle: "medium",
    hourCycle: "h23",
  }).format(d);
  const zone = locale === "en" ? " (Cairo time)" : " بتوقيت القاهرة";
  return time + zone;
}

export function invitationDeadlineText(
  value: unknown,
  locale: "ar-EG" | "ar-MSA" | "ar-Gulf" | "en",
): string {
  const time = invitationDeadlineTime(value, locale);
  if (!time) return "";
  return {
    "ar-EG": "اقبل الدعوة قبل " + time + ". مدة الدراسة بتبدأ كاملة من أول قبول.",
    "ar-MSA": "اقبل الدعوة قبل " + time + ". تبدأ مدة الدراسة كاملة عند أول قبول.",
    "ar-Gulf": "اقبل الدعوة قبل " + time + ". مدة الدراسة تبدأ كاملة من أول قبول.",
    en: "Accept before " + time + ". Your full study period starts when you first accept.",
  }[locale];
}
