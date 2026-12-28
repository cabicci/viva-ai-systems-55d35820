import type { ComponentProps } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { RenewalAttentionNotice } from "./RenewalAttentionNotice";

afterEach(cleanup);

type Props = ComponentProps<typeof RenewalAttentionNotice>;
type TextKey = keyof Props["texts"];

const copies: { locale: string; texts: Props["texts"] }[] = [
  {
    locale: "ar-EG",
    texts: {
      payment: "بنتأكد من الدفع",
      waiting: "التجديد لسه مستني",
      stopHint: "تقدر توقف التجديد قبل ما يبدأ",
      review: "التجديد تحت المراجعة",
      ended: "اتفاق التجديد السابق انتهى",
    },
  },
  {
    locale: "ar-MSA",
    texts: {
      payment: "نتحقق من عملية الدفع",
      waiting: "التجديد في الانتظار",
      stopHint: "يمكنك إيقاف التجديد قبل أن يبدأ",
      review: "التجديد قيد المراجعة",
      ended: "انتهى اتفاق التجديد السابق",
    },
  },
  {
    locale: "ar-Gulf",
    texts: {
      payment: "قاعدين نتأكد من الدفع",
      waiting: "التجديد للحين في الانتظار",
      stopHint: "تقدر توقف التجديد قبل لا يبدأ",
      review: "التجديد تحت المراجعة الحين",
      ended: "اتفاق التجديد السابق خلص",
    },
  },
  {
    locale: "en",
    texts: {
      payment: "We are checking your payment",
      waiting: "Your renewal is waiting",
      stopHint: "You can stop the renewal before it starts",
      review: "Your renewal is under review",
      ended: "Your earlier renewal agreement has ended",
    },
  },
];

const shownCases: (Pick<Props, "state" | "mayHaveCharged" | "canStopReservation"> & {
  shows: TextKey[];
})[] = [
  { state: "pending", mayHaveCharged: true, canStopReservation: true, shows: ["payment"] },
  { state: "pending", mayHaveCharged: true, canStopReservation: false, shows: ["payment"] },
  { state: "pending", mayHaveCharged: true, canStopReservation: undefined, shows: ["payment"] },
  {
    state: "pending",
    mayHaveCharged: false,
    canStopReservation: true,
    shows: ["waiting", "stopHint"],
  },
  { state: "pending", mayHaveCharged: false, canStopReservation: false, shows: ["waiting"] },
  { state: "pending", mayHaveCharged: false, canStopReservation: undefined, shows: ["waiting"] },
  { state: "review", mayHaveCharged: false, canStopReservation: true, shows: ["review"] },
  { state: "review", mayHaveCharged: true, canStopReservation: true, shows: ["review", "payment"] },
  { state: "ended", mayHaveCharged: false, canStopReservation: true, shows: ["ended"] },
  { state: "ended", mayHaveCharged: true, canStopReservation: true, shows: ["ended", "payment"] },
];

describe("RenewalAttentionNotice", () => {
  describe.each(copies)("in $locale", ({ texts }) => {
    it.each(shownCases)(
      "shows only $shows for $state, charged=$mayHaveCharged, canStop=$canStopReservation",
      ({ shows, ...props }) => {
        render(<RenewalAttentionNotice {...props} stopSaved={false} texts={texts} />);

        const notice = screen.getByRole("status");
        const lines = Array.from(notice.querySelectorAll("p"));
        expect(notice.textContent).toBe(shows.map((key) => texts[key]).join(""));
        expect(lines.map((line) => line.textContent)).toEqual(shows.map((key) => texts[key]));
        expect(notice.getAttribute("dir")).toBe("auto");
        for (const line of lines) expect(line.getAttribute("dir")).toBe("auto");
        expect(screen.queryByRole("button")).toBeNull();
      },
    );
  });

  it.each(shownCases)(
    "is hidden once the stop is saved: $state, charged=$mayHaveCharged, canStop=$canStopReservation",
    ({ state, mayHaveCharged, canStopReservation }) => {
      const { container } = render(
        <RenewalAttentionNotice
          {...{ state, mayHaveCharged, canStopReservation }}
          stopSaved
          texts={copies[0].texts}
        />,
      );
      expect(container.childElementCount).toBe(0);
    },
  );

  it.each(["needs_consent", "active", "payment", "toString", ""])(
    "shows nothing for the state '%s', even after a possible charge",
    (state) => {
      const { container } = render(
        <RenewalAttentionNotice
          state={state}
          stopSaved={false}
          mayHaveCharged
          canStopReservation
          texts={copies[0].texts}
        />,
      );
      expect(container.childElementCount).toBe(0);
    },
  );
});
