import { describe, expect, it, vi } from "vitest";
import {
  readCourseDecision,
  type CourseDecisionLocale,
  type CourseDecisionSession,
} from "./course-decision.server";

// Invented buyer and reference; no real account, order or time.
const session: CourseDecisionSession = { authenticatedBuyer: "buyer-a", locale: "en" };
const reference = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const moment = "2031-03-04T05:06:07.000Z";
const failed = { status: "failed" };
const reader = (answer: unknown) => vi.fn(async (..._: [string, string]) => answer);
const textOf = (lang: string, at = moment) =>
  `${new Intl.DateTimeFormat(lang, {
    dateStyle: "medium",
    timeStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(at))} UTC`;

describe("readCourseDecision", () => {
  it.each([
    "unconfirmed",
    "hidden",
    "none",
    "active",
    "pending",
    "accepted",
    "expired",
    "cancelled",
  ])("gives back the lone status %s, after one read for the session's buyer", async (status) => {
    const read = reader({ status });
    expect(await readCourseDecision(session, read, reference)).toEqual({ status });
    expect(read).toHaveBeenCalledExactlyOnceWith("buyer-a", reference);
  });

  it.each([
    ["en", "en-US"],
    ["ar-EG", "ar-EG"],
    ["ar-MSA", "ar-EG"],
    ["ar-Gulf", "ar-EG"],
  ] as const)("turns a waiting order's time into a ready UTC text in %s", async (locale, lang) => {
    const read = reader({ status: "waiting", expiresAt: moment });
    const decision = await readCourseDecision({ ...session, locale }, read, reference);
    expect(decision).toEqual({ status: "waiting", expiresText: textOf(lang) });
    expect(Object.keys(decision)).toEqual(["status", "expiresText"]);
    const { expiresText } = decision as { expiresText: string };
    expect(expiresText.endsWith(" UTC")).toBe(true);
    // The hour of the answer itself, not of the machine's own zone.
    expect(expiresText).toMatch(locale === "en" ? /Mar 4, 2031.*5:06:07/ : /٢٠٣١.*٥:٠٦:٠٧/);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("gives a waiting order back as waiting when its time has passed: nothing is worked out", async () => {
    const past = "2001-02-03T04:05:06.007Z";
    const read = reader({ status: "waiting", expiresAt: past });
    expect(await readCourseDecision(session, read, reference)).toEqual({
      status: "waiting",
      expiresText: textOf("en-US", past),
    });
  });

  it.each([
    ["no buyer", { ...session, authenticatedBuyer: "" }],
    ["a buyer with a space", { ...session, authenticatedBuyer: "buyer a" }],
    ["a buyer with a space around it", { ...session, authenticatedBuyer: " buyer-a" }],
    ["a buyer with a line break", { ...session, authenticatedBuyer: "buyer-a\n" }],
    ["a buyer that is no text", { ...session, authenticatedBuyer: 7 }],
    ["no locale", { ...session, locale: undefined }],
    ["an unknown locale", { ...session, locale: "fr" }],
    ["a locale in another case", { ...session, locale: "AR-EG" }],
    ["a locale from the object's own parts", { ...session, locale: "toString" }],
    ["no session", undefined],
  ])("reads nothing for %s", async (_, bad) => {
    const read = reader({ status: "active" });
    expect(await readCourseDecision(bad as never, read, reference)).toEqual(failed);
    expect(read).not.toHaveBeenCalled();
  });

  it.each([
    ["upper case", reference.toUpperCase()],
    ["another version", "0a1b2c3d-4e5f-1a6b-8c7d-9e0f1a2b3c4d"],
    ["another variant", "0a1b2c3d-4e5f-4a6b-7c7d-9e0f1a2b3c4d"],
    ["text before it", `x${reference}`],
    ["text after it", `${reference}\n`],
    ["a space around it", ` ${reference}`],
    ["no dashes", reference.replaceAll("-", "")],
    ["braces", `{${reference}}`],
    ["nothing", ""],
    ["no text", 5],
  ])("reads nothing for a reference with %s", async (_, bad) => {
    const read = reader({ status: "active" });
    expect(await readCourseDecision(session, read, bad as never)).toEqual(failed);
    expect(read).not.toHaveBeenCalled();
  });

  it.each([
    ["another field beside the status", { status: "active", amount: "x" }],
    ["'none' with another field", { status: "none", reason: "x" }],
    ["'none' with an expiry", { status: "none", expiresAt: moment }],
    ["a status in another case", { status: "Active" }],
    ["a status with a space", { status: "active " }],
    ["an unknown status", { status: "paid" }],
    ["the status 'failed' itself", { status: "failed" }],
    ["a status from the object's own parts", { status: "constructor" }],
    ["a status that is no text", { status: ["active"] }],
    ["no status", {}],
    ["a status under another name", { Status: "active" }],
    ["nothing", undefined],
    ["null", null],
    ["a text", "active"],
    ["a list", [{ status: "active" }]],
    ["a list that carries a status", Object.assign([], { status: "active" })],
    [
      "an object of a class",
      new (class {
        status = "active";
      })(),
    ],
    [
      "a computed status",
      {
        get status() {
          return "active";
        },
      },
    ],
    ["a hidden extra field", Object.defineProperty({ status: "active" }, "x", { value: 1 })],
    ["a symbol-named extra field", { status: "active", [Symbol("x")]: 1 }],
    ["waiting without a time", { status: "waiting" }],
    ["waiting with a time and more", { status: "waiting", expiresAt: moment, order: "x" }],
    ["waiting with a ready text instead", { status: "waiting", expiresText: "x" }],
    ["a time without milliseconds", { status: "waiting", expiresAt: "2031-03-04T05:06:07Z" }],
    ["a time with an offset", { status: "waiting", expiresAt: "2031-03-04T05:06:07.000+00:00" }],
    ["a time in lower case", { status: "waiting", expiresAt: "2031-03-04t05:06:07.000z" }],
    ["a day that does not exist", { status: "waiting", expiresAt: "2031-02-30T05:06:07.000Z" }],
    ["an hour that does not exist", { status: "waiting", expiresAt: "2031-03-04T24:00:00.000Z" }],
    ["a month that does not exist", { status: "waiting", expiresAt: "2031-13-04T05:06:07.000Z" }],
    ["a time with a space after it", { status: "waiting", expiresAt: `${moment} ` }],
    ["a time as a number", { status: "waiting", expiresAt: 1930000000000 }],
    ["a time as a date", { status: "waiting", expiresAt: new Date(moment) }],
    ["a plain status with a time", { status: "pending", expiresAt: moment }],
  ])("answers only 'failed' for %s", async (_, answer) => {
    const read = reader(answer);
    const decision = await readCourseDecision(session, read, reference);
    expect(decision).toEqual(failed);
    expect(Object.keys(decision)).toEqual(["status"]);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("answers 'failed' when the reader rejects, and does not read again", async () => {
    const read = vi.fn(async () => Promise.reject(new Error("lost")));
    expect(await readCourseDecision(session, read, reference)).toEqual(failed);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("answers 'failed' when the reader throws before it returns a promise", async () => {
    const read = vi.fn(() => {
      throw new Error("broken");
    });
    await expect(readCourseDecision(session, read as never, reference)).resolves.toEqual(failed);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("answers 'failed' without a reader", async () => {
    expect(await readCourseDecision(session, undefined as never, reference)).toEqual(failed);
  });

  it("passes on nothing but the status, and a new object each time", async () => {
    const answer = Object.freeze({ status: "accepted" });
    const first = await readCourseDecision(session, reader(answer), reference);
    expect(first).not.toBe(answer);
    expect(JSON.stringify(first)).toBe('{"status":"accepted"}');
    const locales: CourseDecisionLocale[] = ["ar-EG", "ar-MSA", "ar-Gulf", "en"];
    for (const locale of locales) {
      const waiting = await readCourseDecision(
        { ...session, locale },
        reader({ status: "waiting", expiresAt: moment }),
        reference,
      );
      expect(JSON.stringify(waiting)).not.toContain(moment);
      expect(JSON.stringify(waiting)).not.toContain("expiresAt");
    }
  });
});
