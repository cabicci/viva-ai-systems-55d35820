import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LocaleProvider } from "@/lib/locale/locale-context";
import { LOCALE_META, SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import { TransferReturnNotice, type TransferReturnNoticeResult } from "./TransferReturnNotice";

// Invented contexts; no real learner, order, transfer or receipt.
const result: TransferReturnNoticeResult = { contextKey: "ctx-a", state: "returning" };
const words = {
  "ar-EG": {
    returning: "بنرجّع لك اختيار طريقة الدفع",
    review: "محتاجين نراجع التحويل قبل ما تغيّر طريقة الدفع",
    notReceived: "ما وصلناش إيصال. تقدر تختار الملف وتبعته تاني.",
  },
  "ar-MSA": {
    returning: "نعيد لك اختيار طريقة الدفع",
    review: "نحتاج إلى مراجعة التحويل قبل أن تغيّر طريقة الدفع",
    notReceived: "لم يصلنا إيصال. يمكنك اختيار الملف وإرساله مرة أخرى.",
  },
  "ar-Gulf": {
    returning: "نرجّع لك اختيار طريقة الدفع",
    review: "نحتاج نراجع التحويل قبل ما تغيّر طريقة الدفع",
    notReceived: "ما وصلنا إيصال. تقدر تختار الملف وترسله مرة ثانية.",
  },
  en: {
    returning: "We are taking you back to choosing a payment method",
    review: "We need to review the transfer before you change the payment method",
    notReceived: "We did not receive a receipt. You can choose the file and send it again.",
  },
} satisfies Record<SupportedLocale, object>;
const states = ["returning", "review", "notReceived"] as const;

type Setup = { locale?: SupportedLocale; contextKey?: unknown; result?: unknown };
function show(setup: Setup = {}) {
  const page = (now: Setup) => (
    <LocaleProvider effectiveLocale={now.locale ?? "en"}>
      <TransferReturnNotice
        contextKey={("contextKey" in now ? now.contextKey : "ctx-a") as string}
        result={("result" in now ? now.result : result) as TransferReturnNoticeResult}
      />
    </LocaleProvider>
  );
  const view = render(page(setup));
  return {
    container: view.container,
    again: (next: Setup) => view.rerender(page({ ...setup, ...next })),
  };
}

afterEach(cleanup);

describe.each(SUPPORTED_LOCALES)("TransferReturnNotice in %s", (locale) => {
  const text = words[locale];

  it.each(states)("says the '%s' line, and nothing else", (state) => {
    const { container } = show({ locale, result: { ...result, state } });
    const region = screen.getByRole("status");
    expect(region).toHaveAttribute("dir", LOCALE_META[locale].dir);
    expect(region).toHaveAttribute("aria-atomic", "true");
    expect(container.textContent).toBe(text[state]);
    expect(container.querySelector("a, button, form, input, img")).toBeNull();
  });

  it("hints at no money answer", () => {
    expect(Object.values(text).join(" ")).not.toMatch(
      /[0-9٠-٩]|refund|money|paid|charged|استرداد|استرجاع|فلوس|أموال|مبلغ|اتخصم|خصم|مدفوع/i,
    );
  });

  it("lets a line wrap on a narrow screen", () => {
    const { container } = show({ locale });
    const line = container.querySelector("p") as HTMLElement;
    expect(line.className).toContain("min-w-0");
    expect(line.className).toContain("[overflow-wrap:anywhere]");
    expect(container.querySelector(".truncate, .whitespace-nowrap, [class*='w-[']")).toBeNull();
  });
});

describe("TransferReturnNotice", () => {
  it.each<[string, Setup]>([
    ["no answer", { result: null }],
    ["a missing answer", { result: undefined }],
    ["an answer that is a text", { result: "review" }],
    ["an answer for another context", { result: { ...result, contextKey: "ctx-b" } }],
    ["an answer without a context", { result: { state: "review" } }],
    ["an empty context", { contextKey: " ", result: { ...result, contextKey: " " } }],
    ["a context that is no text", { contextKey: 7, result: { ...result, contextKey: 7 } }],
    ["no state", { result: { contextKey: "ctx-a" } }],
    ["a state it does not know", { result: { ...result, state: "refunded" } }],
    ["a state from the copy's own parts", { result: { ...result, state: "toString" } }],
    ["a state that is no text", { result: { ...result, state: 1 } }],
  ])("says nothing for %s, and keeps the empty live region", (_, setup) => {
    const { container } = show(setup);
    expect(container.textContent).toBe("");
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("keeps one live region as the line arrives, changes and leaves", () => {
    const { again, container } = show({ result: null });
    const region = screen.getByRole("status");
    again({ result });
    expect(screen.getByRole("status")).toBe(region);
    expect(region).toHaveTextContent(words.en.returning);
    again({ result: { ...result, state: "notReceived" } });
    expect(screen.getByRole("status")).toBe(region);
    expect(region).toHaveTextContent(words.en.notReceived);
    again({ contextKey: "ctx-b", result: { ...result, state: "notReceived" } });
    expect(screen.getByRole("status")).toBe(region);
    expect(container.textContent).toBe("");
  });
});
