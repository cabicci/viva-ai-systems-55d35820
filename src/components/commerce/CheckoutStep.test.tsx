import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createRef, type ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LOCALE_META, SUPPORTED_LOCALES } from "@/lib/locale/types";
import { CheckoutStep } from "./CheckoutStep";

const arabic = {
  name: "إتمام الدفع — Pro",
  description: "راجع اختيارك، ثم اختر وسيلة الدفع.",
  close: "العودة إلى الباقات",
};
/** The wording every existing checkout relies on. */
const standard = {
  "ar-EG": arabic,
  "ar-MSA": arabic,
  "ar-Gulf": arabic,
  en: {
    name: "Complete checkout — Pro",
    description: "Review your selection, then choose a payment method.",
    close: "Back to packages",
  },
};

const onOpenChange = vi.fn();
const show = (more: Partial<ComponentProps<typeof CheckoutStep>> = {}) =>
  render(
    <CheckoutStep
      title="Pro"
      open
      onOpenChange={onOpenChange}
      busy={false}
      disabled={false}
      locale="en"
      trigger="Buy"
      {...more}
    >
      <p>methods</p>
    </CheckoutStep>,
  );
const dialog = () => screen.getByRole("dialog");

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe.each(SUPPORTED_LOCALES)("checkout step in %s", (locale) => {
  it("keeps the checkout wording when no other is given", () => {
    show({ locale, summary: "summary", error: "error" });
    const { name, description, close } = standard[locale];
    expect(dialog()).toHaveAccessibleName(name);
    expect(dialog()).toHaveAccessibleDescription(description);
    expect(dialog()).toHaveAttribute("dir", LOCALE_META[locale].dir);
    expect(within(dialog()).getByRole("button", { name: close })).toBeEnabled();
    expect(within(dialog()).getByRole("alert")).toHaveTextContent("error");
    expect(dialog().textContent).toBe(`${name}${description}summarymethodserror${close}`);
  });

  it("says only what it is given in a step before paying", () => {
    show({ locale, wording: { description: "Look first", closeLabel: "Go back" } });
    expect(dialog()).toHaveAccessibleName("Pro");
    expect(dialog()).toHaveAccessibleDescription("Look first");
    expect(dialog().textContent).toBe("ProLook firstmethodsGo back");
    expect(dialog()).toHaveAttribute("dir", LOCALE_META[locale].dir);
  });
});

const wording = { description: "Look first", closeLabel: "Go back" };
describe.each([
  ["the checkout wording", undefined, "Back to packages"],
  ["its own wording", wording, "Go back"],
])("behaviour with %s", (_, given, close) => {
  it("opens from its trigger", () => {
    show({ open: false, wording: given });
    fireEvent.click(screen.getByRole("button", { name: "Buy" }));
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("closes unless it is busy", () => {
    const { unmount } = show({ wording: given });
    fireEvent.click(within(dialog()).getByRole("button", { name: close }));
    fireEvent.keyDown(dialog(), { key: "Escape" });
    expect(onOpenChange.mock.calls).toEqual([[false], [false]]);
    unmount();
    onOpenChange.mockClear();
    show({ wording: given, busy: true });
    expect(within(dialog()).getByRole("button", { name: close })).toBeDisabled();
    fireEvent.keyDown(dialog(), { key: "Escape" });
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("gives the focus back to the button that opened it", async () => {
    const returnFocusRef = createRef<HTMLButtonElement>();
    const page = (open: boolean) => (
      <>
        <button ref={returnFocusRef}>opener</button>
        <CheckoutStep
          title="Pro"
          open={open}
          onOpenChange={onOpenChange}
          busy={false}
          disabled={false}
          locale="en"
          trigger={null}
          hideTrigger
          returnFocusRef={returnFocusRef}
          wording={given}
        >
          <button>inside</button>
        </CheckoutStep>
      </>
    );
    const { rerender } = render(page(true));
    expect(dialog()).toContainElement(document.activeElement as HTMLElement);
    rerender(page(false));
    await vi.waitFor(() => expect(screen.getByText("opener")).toHaveFocus());
  });
});
