import { render, screen, within, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { afterEach, it, expect } from "vitest";
import { MonthHost } from "./MonthHost";

afterEach(cleanup);
it("walks the main month, keeps the paid period, switches language and resets", async () => {
  document.documentElement.dir = "rtl";
  document.documentElement.lang = "ar-EG";
  render(<MonthHost />);
  for (const en of [false, true]) {
    if (en) fireEvent.click(screen.getByRole("button", {name: "English"}));
    const dir = en ? "ltr" : "rtl";
    expect(document.documentElement.lang).toBe(en ? "en" : "ar-EG");
    expect(document.documentElement.dir).toBe(dir);
    const root = screen.getByRole("main").querySelector("article")!;
    const card = within(root);
    const pick = card.getByRole("button",{name:en ? "Choose one month" : "اختار الشهر"});
    expect(root.textContent).not.toContain("2027");
    fireEvent.click(pick);
    const dialog = await screen.findByRole("dialog");
    expect(dialog.getAttribute("dir")).toBe(dir);
    expect(dialog.textContent).toContain("2027");
    expect(dialog.textContent).toContain("100");
    expect(within(dialog).getByRole("region").parentElement).toBe(dialog);
    fireEvent.click(within(dialog).getByRole("button",{name:en ? /Agree and make/ : /موافق، ادفع/}));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(card.getByRole("button",{name:en ? "Continue the same payment" : "كمّل نفس عملية الدفع"})).toBeDefined());
    function noAccess() {
      expect(root.textContent).not.toContain("2027");
      expect(card.queryByRole("button",{name:en ? /sample lesson/ : /افتح الدرس/})).toBeNull();
      expect(screen.queryByRole("dialog")).toBeNull();
    }
    noAccess();
    fireEvent.click(card.getByRole("button",{name:en ? "Continue the same payment" : "كمّل نفس عملية الدفع"}));
    noAccess();
    fireEvent.click(card.getByRole("button",{name:en ? /Simulate verification/ : /اكتمال التحقق/}));
    const period = card.getByRole("region",{name:en ? "Your subscription period" : "مدة اشتراكك"});
    const dates = period.textContent;
    expect(dates).toContain(en ? "28 February 2027" : "28 فبراير 2027");
    const open = card.getByRole("button",{name:en ? "Open the sample lesson" : "افتح الدرس التجريبي"});
    fireEvent.click(open);
    expect(open.getAttribute("aria-expanded")).toBe("true");
    expect(document.getElementById(open.getAttribute("aria-controls")!)?.hidden).toBe(false);
    fireEvent.click(card.getByRole("button",{name:en ? /Send the same/ : /ابعت نفس/}));
    expect(card.getByRole("status").textContent).toContain(en ? "unchanged" : "زي ما هي");
    expect(card.getByRole("region",{name:en ? "Your subscription period" : "مدة اشتراكك"}).textContent).toBe(dates);
  }
});
