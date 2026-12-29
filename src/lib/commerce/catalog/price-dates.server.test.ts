import { describe, expect, it } from "vitest";
import { priceDates, type PriceDatesPeriod } from "./price-dates.server";

// Invented moments only. Cairo is two hours ahead of UTC in winter and three in summer.
const timed = (startsAt: unknown, endsAt: unknown): PriceDatesPeriod =>
  ({ status: "timed", startsAt, endsAt }) as PriceDatesPeriod;
const winter = timed("2027-01-10T08:30:00Z", "2027-02-10T08:30:00Z");
/** The same result without the direction marks Intl may put around Arabic parts. */
const readable = <T>(value: T): T =>
  JSON.parse(
    JSON.stringify(value)
      .replace(/[\u200e\u200f\u061c]/g, "")
      .replace(/[\u00a0\u202f]/g, " "),
  ) as T;
const dates = (...args: Parameters<typeof priceDates>) => readable(priceDates(...args));

describe("priceDates", () => {
  it.each([
    [
      "ar-EG",
      "لو فعّلت دلوقتي: من ١٠ يناير ٢٠٢٧، ١٠:٣٠ ص لحد ١٠ فبراير ٢٠٢٧، ١٠:٣٠ ص (توقيت القاهرة).",
      "التجديد اختياري ومش بيحصل من غير موافقتك. لو اخترته، بيبقى عند نهاية المدة دي.",
    ],
    [
      "ar-MSA",
      "إن فعّلت الآن: من ١٠ يناير ٢٠٢٧، ١٠:٣٠ ص حتى ١٠ فبراير ٢٠٢٧، ١٠:٣٠ ص (توقيت القاهرة).",
      "التجديد اختياري ولا يتم دون موافقتك. إن اخترته، يكون عند نهاية هذه المدة.",
    ],
    [
      "ar-Gulf",
      "لو فعّلت الحين: من ١٠ يناير ٢٠٢٧، ١٠:٣٠ ص لين ١٠ فبراير ٢٠٢٧، ١٠:٣٠ ص (توقيت القاهرة).",
      "التجديد اختياري وما يصير بدون موافقتك. لو اخترته، يكون عند نهاية هالمدة.",
    ],
    [
      "en",
      "If activated now: from 10 January 2027, 10:30 am until 10 February 2027, 10:30 am (Cairo time).",
      "Renewal is optional and never happens without your consent. If you choose it, it is at the end of this period.",
    ],
  ] as const)(
    "writes a timed period's start and end in Cairo's time in %s",
    (locale, accessText, renewalText) => {
      expect(dates(locale, winter)).toEqual({ accessText, renewalText });
    },
  );

  it("reads the database's own form, with six fraction digits and a numeric zone", () => {
    const period = timed("2027-01-10 08:30:05.054123+00", "2027-02-10T10:30:05.999999+02:00");
    expect(dates("en", period)).toEqual(dates("en", winter));
  });

  it("shows the same moment whatever zone it was written in", () => {
    const period = timed("2027-01-10T03:30:00-05:00", "2027-02-10T14:00:00+0530");
    expect(dates("en", period)).toEqual(dates("en", winter));
  });

  it("shows an end at Cairo's midnight as that day's first moment, never the day before", () => {
    const period = timed("2027-01-01T22:00:00Z", "2027-01-31T22:00:00Z");
    expect(dates("en", period)!.accessText).toBe(
      "If activated now: from 2 January 2027, 12:00 am until 1 February 2027, 12:00 am (Cairo time).",
    );
    expect(dates("ar-EG", period)!.accessText).toContain("لحد ١ فبراير ٢٠٢٧، ١٢:٠٠ ص");
  });

  it("follows Cairo's summer time", () => {
    const period = timed("2027-07-10T08:30:00Z", "2027-08-10T08:30:00Z");
    expect(dates("en", period)!.accessText).toContain(
      "10 July 2027, 11:30 am until 10 August 2027, 11:30 am",
    );
  });

  it.each([
    [
      "ar-EG",
      "لو فعّلت دلوقتي: من ١٠ يناير ٢٠٢٧، ١٠:٣٠ ص (توقيت القاهرة)، ومفيش نهاية محددة.",
      "التجديد اختياري، ومفيش ميعاد تجديد محدد.",
    ],
    [
      "ar-MSA",
      "إن فعّلت الآن: من ١٠ يناير ٢٠٢٧، ١٠:٣٠ ص (توقيت القاهرة)، ولا نهاية محددة.",
      "التجديد اختياري، ولا موعد محددًا له.",
    ],
    [
      "ar-Gulf",
      "لو فعّلت الحين: من ١٠ يناير ٢٠٢٧، ١٠:٣٠ ص (توقيت القاهرة)، وما فيه نهاية محددة.",
      "التجديد اختياري، وما له موعد محدد.",
    ],
    [
      "en",
      "If activated now: from 10 January 2027, 10:30 am (Cairo time), with no set end.",
      "Renewal is optional, and no renewal date is set.",
    ],
  ] as const)(
    "gives no end and no renewal date for an open period in %s",
    (locale, accessText, renewalText) => {
      expect(dates(locale, timed(winter.startsAt, null))).toEqual({ accessText, renewalText });
    },
  );

  it.each([
    [
      "ar-EG",
      "بيبدأ بعد الفترة المجانية: ١٠ يناير ٢٠٢٧، ١٠:٣٠ ص (توقيت القاهرة).",
      "بيبدأ بعد ما الفترة المجانية تخلص.",
      "بيبدأ بعد ما الفترة المجانية والرصيد السابق يخلصوا.",
      "التجديد اختياري، وميعاده بيتحدد بعد البداية.",
    ],
    [
      "ar-MSA",
      "يبدأ بعد الفترة المجانية: ١٠ يناير ٢٠٢٧، ١٠:٣٠ ص (توقيت القاهرة).",
      "يبدأ بعد انتهاء الفترة المجانية.",
      "يبدأ بعد انتهاء الفترة المجانية والرصيد السابق.",
      "التجديد اختياري، ويتحدد موعده بعد البداية.",
    ],
    [
      "ar-Gulf",
      "يبدأ بعد الفترة المجانية: ١٠ يناير ٢٠٢٧، ١٠:٣٠ ص (توقيت القاهرة).",
      "يبدأ بعد ما تخلص الفترة المجانية.",
      "يبدأ بعد ما تخلص الفترة المجانية والرصيد السابق.",
      "التجديد اختياري، وموعده يتحدد بعد البداية.",
    ],
    [
      "en",
      "Starts after the free period: 10 January 2027, 10:30 am (Cairo time).",
      "Starts after the free period ends.",
      "Starts after the free period and the earlier balance end.",
      "Renewal is optional; its date is set after the start.",
    ],
  ] as const)(
    "describes a paused start in %s, with a date only when one is set",
    (locale, at, plain, balance, renewalText) => {
      const { startsAt, endsAt } = winter;
      expect(dates(locale, { status: "paused", startsAt, endsAt: null })).toEqual({
        accessText: at,
        renewalText,
      });
      expect(dates(locale, { status: "paused", startsAt: null, endsAt: null })).toEqual({
        accessText: plain,
        renewalText,
      });
      expect(dates(locale, { status: "paused_balance", startsAt: null, endsAt: null })).toEqual({
        accessText: balance,
        renewalText,
      });
      // A paused period shows its start only, and one behind a balance shows no date at all.
      expect(dates(locale, { status: "paused", startsAt, endsAt })).toEqual({
        accessText: at,
        renewalText,
      });
      expect(dates(locale, { status: "paused_balance", startsAt, endsAt })).toEqual({
        accessText: balance,
        renewalText,
      });
    },
  );

  it("never mentions a length, and keeps every text short", () => {
    for (const locale of ["ar-EG", "ar-MSA", "ar-Gulf", "en"] as const) {
      const shown = dates(locale, winter)!;
      expect(shown.accessText.length).toBeLessThan(110);
      expect(shown.renewalText.length).toBeLessThan(115);
      expect(`${shown.accessText} ${shown.renewalText}`).not.toMatch(
        /\b(31|30) (days|يوم)|month\b|شهر /,
      );
    }
  });

  it.each<[string, unknown, unknown]>([
    ["a period under review", "en", { ...winter, status: "review" }],
    ["an unknown status", "en", { ...winter, status: "active" }],
    ["an unknown locale", "fr", winter],
    ["a locale from the object's own parts", "toString", winter],
    ["no period", "en", null],
    ["a period that is a text", "en", "timed"],
    ["a timed period without a start", "en", timed(null, winter.endsAt)],
    ["a timed period without any moment", "en", timed(null, null)],
    ["a start that is not set at all", "en", timed(undefined, winter.endsAt)],
    ["an end that is not set at all", "en", timed(winter.startsAt, undefined)],
    ["an end before the start", "en", timed(winter.endsAt, winter.startsAt)],
    ["an end at the start", "en", timed(winter.startsAt, winter.startsAt)],
    ["a moment without a zone", "en", timed("2027-01-10T08:30:00", winter.endsAt)],
    ["a date without a time", "en", timed("2027-01-10", winter.endsAt)],
    ["a year alone", "en", timed("2027", winter.endsAt)],
    ["a number", "en", timed(1800000000000, winter.endsAt)],
    ["a date object", "en", timed(new Date(0), winter.endsAt)],
    ["a day the month does not have", "en", timed("2027-02-30T08:30:00Z", "2027-03-30T08:30:00Z")],
    ["a thirteenth month", "en", timed("2027-13-01T08:30:00Z", null)],
    ["a twenty-fifth hour", "en", timed("2027-01-10T25:00:00Z", null)],
    ["a zone that does not exist", "en", timed("2027-01-10T08:30:00+19:00", null)],
    ["a moment with words around it", "en", timed(" 2027-01-10T08:30:00Z", null)],
    ["a zone by name", "en", timed("2027-01-10T08:30:00 Africa/Cairo", null)],
    [
      "a paused period with a damaged start",
      "en",
      { status: "paused", startsAt: "soon", endsAt: null },
    ],
    [
      "a paused period with a damaged end",
      "en",
      { status: "paused", startsAt: null, endsAt: "later" },
    ],
    [
      "a balance period with a damaged moment",
      "en",
      { status: "paused_balance", startsAt: "soon", endsAt: null },
    ],
    [
      "a paused period that ends before it starts",
      "en",
      { status: "paused", startsAt: winter.endsAt, endsAt: winter.startsAt },
    ],
  ])("is null for %s", (_, locale, period) => {
    expect(priceDates(locale as never, period as never)).toBeNull();
  });
});
