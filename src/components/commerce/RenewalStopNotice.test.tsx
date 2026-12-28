import type { ComponentProps } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { RenewalStopNotice } from "./RenewalStopNotice";

afterEach(cleanup);

const texts = [
  {
    locale: "ar-EG",
    savedText: "وقف التجديد اتحفظ",
    lessonText: "الدرس هيفضل مفتوح لحد",
    paymentText: "فيه عملية دفع سابقة لسه نتيجتها مش محسومة",
    untilLabel: "15 مارس",
  },
  {
    locale: "ar-MSA",
    savedText: "تم حفظ إيقاف التجديد",
    lessonText: "يبقى الدرس مفتوحًا حتى",
    paymentText: "توجد عملية دفع سابقة لم تُحسم نتيجتها بعد",
    untilLabel: "15 مارس",
  },
  {
    locale: "ar-Gulf",
    savedText: "انحفظ إيقاف التجديد",
    lessonText: "الدرس يظل مفتوح لين",
    paymentText: "فيه عملية دفع سابقة ما انحسمت نتيجتها",
    // A label in the other direction, to prove that it stays isolated.
    untilLabel: "March 15",
  },
  {
    locale: "en",
    savedText: "Your renewal stop is saved",
    lessonText: "Your lesson stays open until",
    paymentText: "An earlier payment is still unresolved",
    untilLabel: "15 مارس",
  },
];

type Props = ComponentProps<typeof RenewalStopNotice>;

function show(overrides: Partial<Props> = {}, copy = texts[0]) {
  const { savedText, lessonText, paymentText, untilLabel } = copy;
  return render(
    <RenewalStopNotice
      stopSaved
      mayHaveCharged={false}
      lesson={{ open: true, review: false }}
      {...{ savedText, lessonText, paymentText, untilLabel }}
      {...overrides}
    />,
  );
}

const lines = () =>
  Array.from(screen.getByRole("status").querySelectorAll("p"), (line) => line.textContent);

describe("RenewalStopNotice", () => {
  it.each(texts)("shows all three texts with their directions in $locale", (copy) => {
    show({ mayHaveCharged: true }, copy);

    const notice = screen.getByRole("status");
    expect(lines()).toEqual([
      copy.savedText,
      `${copy.lessonText} ${copy.untilLabel}`,
      copy.paymentText,
    ]);
    expect(notice.getAttribute("dir")).toBe("auto");
    for (const line of notice.querySelectorAll("p")) expect(line.getAttribute("dir")).toBe("auto");
    expect(notice.querySelector("bdi")?.textContent).toBe(copy.untilLabel);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it.each([
    { mayHaveCharged: true, open: true, review: false },
    { mayHaveCharged: true, open: false, review: true },
    { mayHaveCharged: false, open: true, review: false },
    { mayHaveCharged: false, open: false, review: false },
  ])(
    "shows nothing until the stop is saved: charged=$mayHaveCharged open=$open review=$review",
    ({ mayHaveCharged, open, review }) => {
      const { container } = show({ stopSaved: false, mayHaveCharged, lesson: { open, review } });
      expect(container.childElementCount).toBe(0);
    },
  );

  describe.each([{ mayHaveCharged: false }, { mayHaveCharged: true }])(
    "with mayHaveCharged=$mayHaveCharged",
    ({ mayHaveCharged }) => {
      const { savedText, lessonText, paymentText, untilLabel } = texts[0];
      const payment = mayHaveCharged ? [paymentText] : [];

      it("adds the lesson text for an open lesson with a date", () => {
        show({ mayHaveCharged });
        expect(lines()).toEqual([savedText, `${lessonText} ${untilLabel}`, ...payment]);
      });

      it.each([
        { reason: "closed", lesson: { open: false, review: false }, label: untilLabel },
        { reason: "under review", lesson: { open: true, review: true }, label: untilLabel },
        { reason: "closed under review", lesson: { open: false, review: true }, label: untilLabel },
        { reason: "without a date", lesson: { open: true, review: false }, label: undefined },
        { reason: "with an empty date", lesson: { open: true, review: false }, label: "" },
        { reason: "with a blank date", lesson: { open: true, review: false }, label: "  " },
      ])("leaves the lesson text out when it is $reason", ({ lesson, label }) => {
        show({ mayHaveCharged, lesson, untilLabel: label });
        expect(lines()).toEqual([savedText, ...payment]);
      });
    },
  );
});
