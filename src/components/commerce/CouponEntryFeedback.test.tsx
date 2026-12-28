import type { ComponentProps } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { CouponEntryFeedback, type CouponEntryState } from "./CouponEntryFeedback";

afterEach(cleanup);

type Messages = ComponentProps<typeof CouponEntryFeedback>["messages"];

const copies: { locale: string; dir: "rtl" | "ltr"; label: string; messages: Messages }[] = [
  {
    locale: "ar-EG",
    dir: "rtl",
    label: "الكوبون",
    messages: {
      checking: "بنتأكد من الكوبون",
      unavailable: "الكوبون ده مش متاح",
      connectionError: "ماقدرناش نتأكد من الكوبون دلوقتي",
    },
  },
  {
    locale: "ar-MSA",
    dir: "rtl",
    label: "القسيمة",
    messages: {
      checking: "جارٍ التحقق من القسيمة",
      unavailable: "هذه القسيمة غير متاحة",
      connectionError: "تعذّر التحقق من القسيمة الآن",
    },
  },
  {
    locale: "ar-Gulf",
    dir: "rtl",
    label: "كود الخصم",
    messages: {
      checking: "قاعدين نتأكد من الكود",
      unavailable: "هالكود مو متاح",
      connectionError: "ما قدرنا نتأكد من الكود الحين",
    },
  },
  {
    locale: "en",
    dir: "ltr",
    label: "Coupon",
    messages: {
      checking: "Checking your coupon",
      unavailable: "This coupon is not available",
      connectionError: "We could not check your coupon right now",
    },
  },
];

function Field({ copy, state }: { copy: (typeof copies)[number]; state: CouponEntryState }) {
  return (
    <div dir={copy.dir}>
      <label htmlFor="coupon">{copy.label}</label>
      <input id="coupon" aria-describedby="coupon-feedback" />
      <CouponEntryFeedback id="coupon-feedback" state={state} messages={copy.messages} />
    </div>
  );
}

describe.each(copies)("CouponEntryFeedback in $locale", (copy) => {
  const { dir, label, messages } = copy;

  it.each(["checking", "unavailable", "connectionError"] as const)(
    "describes the field with only the %s message",
    (state) => {
      render(<Field copy={copy} state={state} />);

      const feedback = screen.getByRole("status");
      expect(feedback.textContent).toBe(messages[state]);
      expect(screen.getByLabelText(label)).toHaveAccessibleDescription(messages[state]);
      // Polite by its role, and never raised to an interrupting announcement.
      expect(feedback.getAttribute("aria-live")).toBeNull();
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.queryByRole("button")).toBeNull();
      // The direction comes from the surrounding form.
      expect(feedback.getAttribute("dir")).toBeNull();
      expect(feedback.closest("[dir]")?.getAttribute("dir")).toBe(dir);
    },
  );

  it("keeps one element while messages arrive, change and clear", () => {
    const { rerender } = render(<Field copy={copy} state="idle" />);
    const feedback = screen.getByRole("status");
    const field = screen.getByLabelText(label);
    expect(feedback).toBeEmptyDOMElement();
    expect(field).not.toHaveAccessibleDescription();

    for (const state of ["checking", "unavailable", "checking", "connectionError"] as const) {
      rerender(<Field copy={copy} state={state} />);
      expect(screen.getAllByRole("status")).toEqual([feedback]);
      expect(feedback.textContent).toBe(messages[state]);
      expect(field).toHaveAccessibleDescription(messages[state]);
    }

    rerender(<Field copy={copy} state="idle" />);
    expect(screen.getAllByRole("status")).toEqual([feedback]);
    expect(feedback).toBeEmptyDOMElement();
    expect(field).not.toHaveAccessibleDescription();
  });
});
