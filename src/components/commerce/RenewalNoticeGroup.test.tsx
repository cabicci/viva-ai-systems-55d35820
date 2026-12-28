import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  RenewalNoticeGroup,
  type RenewalNoticeSnapshot,
  type RenewalNoticeTexts,
} from "./RenewalNoticeGroup";

afterEach(cleanup);

const UNTIL_MS = Date.UTC(2030, 2, 15);

const copies: { locale: string; date: string; texts: RenewalNoticeTexts }[] = [
  {
    locale: "ar-EG",
    date: "15 مارس",
    texts: {
      stop: {
        savedText: "وقف التجديد اتحفظ",
        lessonText: "الدرس هيفضل مفتوح لحد",
        paymentText: "فيه عملية دفع سابقة لسه نتيجتها مش محسومة",
      },
      consent: {
        changedText: "راجع شروط التجديد الجديدة",
        missingText: "مطلوب موافقتك على التجديد",
      },
      attention: {
        payment: "بنتأكد من الدفع",
        waiting: "التجديد لسه مستني",
        stopHint: "تقدر توقف التجديد قبل ما يبدأ",
        review: "التجديد تحت المراجعة",
        ended: "اتفاق التجديد السابق انتهى",
      },
    },
  },
  {
    locale: "ar-MSA",
    date: "15 مارس",
    texts: {
      stop: {
        savedText: "تم حفظ إيقاف التجديد",
        lessonText: "يبقى الدرس مفتوحًا حتى",
        paymentText: "توجد عملية دفع سابقة لم تُحسم نتيجتها بعد",
      },
      consent: {
        changedText: "يُرجى مراجعة شروط التجديد الجديدة",
        missingText: "موافقتك على التجديد مطلوبة",
      },
      attention: {
        payment: "نتحقق من عملية الدفع",
        waiting: "التجديد في الانتظار",
        stopHint: "يمكنك إيقاف التجديد قبل أن يبدأ",
        review: "التجديد قيد المراجعة",
        ended: "انتهى اتفاق التجديد السابق",
      },
    },
  },
  {
    locale: "ar-Gulf",
    date: "15 مارس",
    texts: {
      stop: {
        savedText: "انحفظ إيقاف التجديد",
        lessonText: "الدرس يظل مفتوح لين",
        paymentText: "فيه عملية دفع سابقة ما انحسمت نتيجتها",
      },
      consent: {
        changedText: "راجع شروط التجديد الجديدة لو سمحت",
        missingText: "نحتاج موافقتك على التجديد",
      },
      attention: {
        payment: "قاعدين نتأكد من الدفع",
        waiting: "التجديد للحين في الانتظار",
        stopHint: "تقدر توقف التجديد قبل لا يبدأ",
        review: "التجديد تحت المراجعة الحين",
        ended: "اتفاق التجديد السابق خلص",
      },
    },
  },
  {
    locale: "en",
    date: "March 15",
    texts: {
      stop: {
        savedText: "Your renewal stop is saved",
        lessonText: "Your lesson stays open until",
        paymentText: "An earlier payment is still unresolved",
      },
      consent: {
        changedText: "Review the new renewal terms",
        missingText: "Your consent to renewal is required",
      },
      attention: {
        payment: "We are checking your payment",
        waiting: "Your renewal is waiting",
        stopHint: "You can stop the renewal before it starts",
        review: "Your renewal is under review",
        ended: "Your earlier renewal agreement has ended",
      },
    },
  },
];

type Renewal = RenewalNoticeSnapshot["renewal"];
type Lesson = RenewalNoticeSnapshot["lesson"];

const openLesson: Lesson = { open: true, review: false, untilMs: UNTIL_MS };

function show(
  copy: (typeof copies)[number],
  renewal: Partial<Renewal> & { state: string },
  lesson: Lesson = openLesson,
) {
  const formatUntil = vi.fn((_untilMs: number) => copy.date);
  const { container } = render(
    <RenewalNoticeGroup
      snapshot={{ lesson, renewal: { stopSaved: false, mayHaveCharged: false, ...renewal } }}
      texts={copy.texts}
      formatUntil={formatUntil}
    />,
  );
  return { container, formatUntil };
}

/** Every line that is shown, after checking there is one notice at most and each direction. */
function shownLines(container: HTMLElement) {
  const notices = screen.queryAllByRole("status");
  expect(notices.length).toBeLessThanOrEqual(1);
  expect(container.childElementCount).toBe(notices.length);
  expect(screen.queryByRole("button")).toBeNull();
  if (notices.length === 0) return [];
  const [notice] = notices;
  expect(notice.getAttribute("dir")).toBe("auto");
  const lines = Array.from(notice.querySelectorAll("p"));
  for (const line of lines) expect(line.getAttribute("dir")).toBe("auto");
  return lines.length > 0 ? lines.map((line) => line.textContent) : [notice.textContent];
}

const unsaved: {
  name: string;
  renewal: Partial<Renewal> & { state: string };
  shows: (texts: RenewalNoticeTexts) => string[];
}[] = [
  { name: "pending", renewal: { state: "pending" }, shows: (t) => [t.attention.waiting] },
  {
    name: "pending that can be stopped",
    renewal: { state: "pending", canStopReservation: true },
    shows: (t) => [t.attention.waiting, t.attention.stopHint],
  },
  {
    name: "pending after a possible charge",
    renewal: { state: "pending", canStopReservation: true, mayHaveCharged: true },
    shows: (t) => [t.attention.payment],
  },
  { name: "review", renewal: { state: "review" }, shows: (t) => [t.attention.review] },
  {
    name: "review after a possible charge",
    renewal: { state: "review", mayHaveCharged: true },
    shows: (t) => [t.attention.review, t.attention.payment],
  },
  { name: "ended", renewal: { state: "ended" }, shows: (t) => [t.attention.ended] },
  {
    name: "ended after a possible charge",
    renewal: { state: "ended", mayHaveCharged: true },
    shows: (t) => [t.attention.ended, t.attention.payment],
  },
  {
    name: "changed terms",
    renewal: { state: "needs_consent", consentIssue: "changed" },
    shows: (t) => [t.consent.changedText],
  },
  {
    name: "missing consent",
    renewal: { state: "needs_consent", consentIssue: "missing" },
    shows: (t) => [t.consent.missingText],
  },
  {
    name: "changed terms after a possible charge",
    renewal: { state: "needs_consent", consentIssue: "changed", mayHaveCharged: true },
    shows: (t) => [t.attention.payment],
  },
  {
    name: "missing consent after a possible charge",
    renewal: { state: "needs_consent", consentIssue: "missing", mayHaveCharged: true },
    shows: (t) => [t.attention.payment],
  },
  {
    name: "needs consent without a reason",
    renewal: { state: "needs_consent" },
    shows: (t) => [t.attention.review],
  },
  {
    name: "needs consent with an unknown reason",
    renewal: { state: "needs_consent", consentIssue: "other" as unknown as "changed" },
    shows: (t) => [t.attention.review],
  },
  {
    name: "needs consent without a reason after a possible charge",
    renewal: { state: "needs_consent", consentIssue: null, mayHaveCharged: true },
    shows: (t) => [t.attention.payment],
  },
  { name: "on", renewal: { state: "on", canStopReservation: true }, shows: () => [] },
  { name: "none", renewal: { state: "none" }, shows: () => [] },
  {
    name: "on after a possible charge",
    renewal: { state: "on", canStopReservation: true, mayHaveCharged: true },
    shows: (t) => [t.attention.payment],
  },
  {
    name: "none after a possible charge",
    renewal: { state: "none", mayHaveCharged: true },
    shows: (t) => [t.attention.payment],
  },
  {
    name: "stopped without a saved stop",
    renewal: { state: "stopped", canStopReservation: true },
    shows: (t) => [t.attention.review],
  },
  {
    name: "stopped without a saved stop after a possible charge",
    renewal: { state: "stopped", mayHaveCharged: true },
    shows: (t) => [t.attention.review, t.attention.payment],
  },
  {
    name: "an unknown state",
    renewal: { state: "something_new", consentIssue: "changed" },
    shows: (t) => [t.attention.review],
  },
  {
    name: "an unknown state after a possible charge",
    renewal: { state: "something_new", mayHaveCharged: true },
    shows: (t) => [t.attention.review, t.attention.payment],
  },
];

const allStates = [
  "pending",
  "review",
  "ended",
  "needs_consent",
  "on",
  "none",
  "stopped",
  "something_new",
];

describe("RenewalNoticeGroup", () => {
  describe.each(copies)("in $locale", (copy) => {
    const { stop } = copy.texts;

    it.each(unsaved)("shows the right texts for $name", ({ renewal, shows }) => {
      const { container, formatUntil } = show(copy, renewal);
      expect(shownLines(container)).toEqual(shows(copy.texts));
      expect(formatUntil).not.toHaveBeenCalled();
    });

    it.each(allStates)("puts a saved stop first in the state %s", (state) => {
      const { container, formatUntil } = show(copy, {
        state,
        stopSaved: true,
        mayHaveCharged: true,
        consentIssue: "changed",
        canStopReservation: true,
      });
      expect(shownLines(container)).toEqual([
        stop.savedText,
        `${stop.lessonText} ${copy.date}`,
        stop.paymentText,
      ]);
      expect(container.querySelector("bdi")?.textContent).toBe(copy.date);
      expect(formatUntil.mock.calls).toEqual([[UNTIL_MS]]);
    });

    it("leaves the payment text out of a saved stop when no charge is possible", () => {
      const { container } = show(copy, { state: "stopped", stopSaved: true });
      expect(shownLines(container)).toEqual([stop.savedText, `${stop.lessonText} ${copy.date}`]);
    });
  });

  describe.each([false, true])("a saved stop with mayHaveCharged=%s", (mayHaveCharged) => {
    const copy = copies[0];
    const { stop } = copy.texts;
    const expected = mayHaveCharged ? [stop.savedText, stop.paymentText] : [stop.savedText];

    it.each([undefined, null, Number.NaN, Infinity, -Infinity, 0, -1, 8.64e15 + 1])(
      "never formats or shows the date %s",
      (untilMs) => {
        const { container, formatUntil } = show(
          copy,
          { state: "stopped", stopSaved: true, mayHaveCharged },
          { ...openLesson, untilMs },
        );
        expect(shownLines(container)).toEqual(expected);
        expect(formatUntil).not.toHaveBeenCalled();
      },
    );

    it.each([
      { open: false, review: false },
      { open: true, review: true },
      { open: false, review: true },
    ])("shows no date for a lesson with open=$open and review=$review", (lesson) => {
      const { container } = show(
        copy,
        { state: "stopped", stopSaved: true, mayHaveCharged },
        { ...lesson, untilMs: UNTIL_MS },
      );
      expect(shownLines(container)).toEqual(expected);
    });
  });
});
