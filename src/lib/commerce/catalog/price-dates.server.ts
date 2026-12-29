/**
 * Says, in short texts for a phone, when access would start and end if activated now.
 *
 * The two moments come from the server and are only written out in Cairo's time; no length is
 * worked out, no day is taken off, and no renewal is assumed. The end is the very moment the
 * right ends, so it is shown with its hour. A timed period has both moments, a paused one may have
 * a start only, and one behind an earlier balance has none; anything else, or a review, is null.
 */

export type PriceDatesLocale = "ar-EG" | "ar-MSA" | "ar-Gulf" | "en";
export type PriceDatesPeriod = {
  status: "timed" | "paused" | "paused_balance" | "review";
  /** ISO moments with an explicit zone, as the database writes them; null when not set. */
  startsAt: string | null;
  endsAt: string | null;
};
export type PriceDates = { accessText: string; renewalText: string };

type Copy = {
  lang: string;
  moment: (date: string, time: string) => string;
  timed: (start: string, end: string) => string;
  pausedAt: (start: string) => string;
  paused: string;
  pausedBalance: string;
  renewAtEnd: string;
  renewLater: string;
};
const copy: Record<PriceDatesLocale, Copy> = {
  "ar-EG": {
    lang: "ar-EG",
    moment: (date, time) => `${date}، ${time}`,
    timed: (start, end) => `لو فعّلت دلوقتي: من ${start} لحد ${end} (توقيت القاهرة).`,
    pausedAt: (start) =>
      `لو فعّلت دلوقتي: بيبدأ ${start} (توقيت القاهرة). المدة بتقف طول الفترة المجانية، ومفيش ميعاد نهاية معروف.`,
    paused: "بيبدأ بعد ما الفترة المجانية تخلص.",
    pausedBalance: "بيبدأ بعد ما الفترة المجانية والرصيد السابق يخلصوا.",
    renewAtEnd: "التجديد اختياري ومش بيحصل من غير موافقتك. لو اخترته، بيبقى عند نهاية المدة دي.",
    renewLater: "التجديد اختياري، وميعاده بيتحدد بعد ما الفترة المجانية تخلص.",
  },
  "ar-MSA": {
    lang: "ar-EG",
    moment: (date, time) => `${date}، ${time}`,
    timed: (start, end) => `إن فعّلت الآن: من ${start} حتى ${end} (توقيت القاهرة).`,
    pausedAt: (start) =>
      `إن فعّلت الآن: يبدأ ${start} (توقيت القاهرة). تتوقف المدة طوال الفترة المجانية، ولا موعد نهاية معروفًا.`,
    paused: "يبدأ بعد انتهاء الفترة المجانية.",
    pausedBalance: "يبدأ بعد انتهاء الفترة المجانية والرصيد السابق.",
    renewAtEnd: "التجديد اختياري ولا يتم دون موافقتك. إن اخترته، يكون عند نهاية هذه المدة.",
    renewLater: "التجديد اختياري، ويتحدد موعده بعد انتهاء الفترة المجانية.",
  },
  "ar-Gulf": {
    lang: "ar-EG",
    moment: (date, time) => `${date}، ${time}`,
    timed: (start, end) => `لو فعّلت الحين: من ${start} لين ${end} (توقيت القاهرة).`,
    pausedAt: (start) =>
      `لو فعّلت الحين: يبدأ ${start} (توقيت القاهرة). المدة توقف طول الفترة المجانية، وما فيه موعد نهاية معروف.`,
    paused: "يبدأ بعد ما تخلص الفترة المجانية.",
    pausedBalance: "يبدأ بعد ما تخلص الفترة المجانية والرصيد السابق.",
    renewAtEnd: "التجديد اختياري وما يصير بدون موافقتك. لو اخترته، يكون عند نهاية هالمدة.",
    renewLater: "التجديد اختياري، وموعده يتحدد بعد ما تخلص الفترة المجانية.",
  },
  en: {
    lang: "en-GB",
    moment: (date, time) => `${date}, ${time}`,
    timed: (start, end) => `If activated now: from ${start} until ${end} (Cairo time).`,
    pausedAt: (start) =>
      `If activated now: starts ${start} (Cairo time). The period pauses during the free period, and its end is not known.`,
    paused: "Starts after the free period ends.",
    pausedBalance: "Starts after the free period and the earlier balance end.",
    renewAtEnd:
      "Renewal is optional and never happens without your consent. If you choose it, it is at the end of this period.",
    renewLater: "Renewal is optional; its date is set after the free period ends.",
  },
};

const ISO =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}(?::?\d{2})?)$/;

/** A moment in milliseconds from a text with a date, a time and an explicit zone; else NaN. */
function momentOf(value: string): number {
  const parts = ISO.exec(value);
  if (!parts) return NaN;
  const [year, month, day, hour, minute] = parts.slice(1, 6).map(Number);
  const second = Number(parts[6] ?? "0");
  const milli = Number((parts[7] ?? "").slice(0, 3).padEnd(3, "0"));
  const zone = parts[8];
  if (hour > 23 || minute > 59 || second > 59) return NaN;
  const local = Date.UTC(year, month - 1, day, hour, minute, second, milli);
  // A day the month does not have would roll over into the next one.
  const back = new Date(local);
  if (back.getUTCMonth() !== month - 1 || back.getUTCDate() !== day) return NaN;
  if (zone === "Z") return local;
  const zoneHours = Number(zone.slice(1, 3));
  const zoneMinutes = Number(zone.replace(":", "").slice(3) || "0");
  if (zoneHours > 14 || zoneMinutes > 59) return NaN;
  const shift = (zoneHours * 60 + zoneMinutes) * 60000;
  return zone.startsWith("-") ? local + shift : local - shift;
}

/** The moment as Cairo reads it: day, month's name and year, then the time to the minute. */
function cairo(moment: number, text: Copy): string {
  const parts = new Intl.DateTimeFormat(text.lang, {
    timeZone: "Africa/Cairo",
    calendar: "gregory",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(moment);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return text.moment(
    `${part("day")} ${part("month")} ${part("year")}`,
    `${part("hour")}:${part("minute")} ${part("dayPeriod")}`,
  );
}

export function priceDates(locale: PriceDatesLocale, period: PriceDatesPeriod): PriceDates | null {
  const text = Object.hasOwn(copy, locale) ? copy[locale] : undefined;
  if (!text || typeof period !== "object" || period === null) return null;
  const { status, startsAt, endsAt } = period;
  // Each moment is either not set or sound, whether or not it is shown.
  const moments: (number | null)[] = [];
  for (const value of [startsAt, endsAt]) {
    if (value === null) moments.push(null);
    else if (typeof value === "string" && !Number.isNaN(momentOf(value))) {
      moments.push(momentOf(value));
    } else return null;
  }
  const [start, end] = moments;
  if (start !== null && end !== null && end <= start) return null;

  if (status === "timed") {
    // A timed period is known from both ends.
    if (start === null || end === null) return null;
    return {
      accessText: text.timed(cairo(start, text), cairo(end, text)),
      renewalText: text.renewAtEnd,
    };
  }
  if (status === "paused") {
    // Paused by a free period that is still open: an end cannot be known.
    if (end !== null) return null;
    return {
      accessText: start === null ? text.paused : text.pausedAt(cairo(start, text)),
      renewalText: text.renewLater,
    };
  }
  if (status === "paused_balance") {
    // Behind an earlier balance as well: no moment can be known at all.
    if (start !== null || end !== null) return null;
    return { accessText: text.pausedBalance, renewalText: text.renewLater };
  }
  // Under review, or a state this does not know: nothing is promised.
  return null;
}
