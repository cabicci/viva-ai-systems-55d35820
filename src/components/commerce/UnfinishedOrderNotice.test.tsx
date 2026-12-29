import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "@/lib/locale/locale-context";
import { LOCALE_META, SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import { UnfinishedOrderNotice, type UnfinishedOrderNoticeResult } from "./UnfinishedOrderNotice";

// Invented contexts; no real learner, order, product or provider.
const result: UnfinishedOrderNoticeResult = { contextKey: "ctx-a", status: "ownOpen" };
const words = {
  "ar-EG": {
    title: "عندك طلب لسه ما خلصش",
    line: "راجع حالة طلبك الأول قبل ما تدفع.",
    review: "شوف حالة الطلب",
    opening: "بنفتح حالة الطلب…",
  },
  "ar-MSA": {
    title: "لديك طلب لم يكتمل بعد",
    line: "راجع حالة طلبك الأول قبل أن تدفع.",
    review: "اعرض حالة الطلب",
    opening: "جارٍ فتح حالة الطلب…",
  },
  "ar-Gulf": {
    title: "عندك طلب للحين ما خلص",
    line: "راجع حالة طلبك الأول قبل ما تدفع.",
    review: "شوف حالة الطلب",
    opening: "جاري فتح حالة الطلب…",
  },
  en: {
    title: "You have an order that is not finished yet",
    line: "Check the status of your first order before you pay.",
    review: "See the order status",
    opening: "Opening the order status…",
  },
} satisfies Record<SupportedLocale, object>;

type Setup = { locale?: SupportedLocale; contextKey?: unknown; result?: unknown };
function show(setup: Setup = {}) {
  const onReview = vi.fn<() => void>();
  const page = (now: Setup) => (
    <LocaleProvider effectiveLocale={now.locale ?? "en"}>
      <UnfinishedOrderNotice
        contextKey={("contextKey" in now ? now.contextKey : "ctx-a") as string}
        result={("result" in now ? now.result : result) as UnfinishedOrderNoticeResult}
        onReview={onReview}
      />
    </LocaleProvider>
  );
  const view = render(page(setup));
  return {
    onReview,
    container: view.container,
    again: (next: Setup) => view.rerender(page({ ...setup, ...next })),
  };
}

afterEach(cleanup);

describe.each(SUPPORTED_LOCALES)("UnfinishedOrderNotice in %s", (locale) => {
  const text = words[locale];
  const button = () => screen.getByRole("button", { name: text.review });

  it("says there is an unfinished order and to check it before paying, with one button", () => {
    const { container, onReview } = show({ locale });
    const region = screen.getByRole("region", { name: text.title });
    expect(region).toHaveAttribute("dir", LOCALE_META[locale].dir);
    expect(screen.getByRole("heading", { level: 2, name: text.title })).toBeInTheDocument();
    expect(container.textContent).toBe(text.title + text.line + text.review);
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(button()).toHaveAccessibleDescription(text.line);
    expect(button()).toHaveAttribute("aria-disabled", "false");
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    expect(onReview).not.toHaveBeenCalled();
  });

  it("asks the parent once, says it is opening, and takes no second press", () => {
    const { onReview } = show({ locale });
    button().focus();
    fireEvent.click(button());
    fireEvent.click(button());
    fireEvent.click(button());
    expect(onReview).toHaveBeenCalledTimes(1);
    expect(onReview).toHaveBeenCalledWith();
    expect(button()).toHaveAttribute("aria-disabled", "true");
    expect(button()).not.toBeDisabled();
    expect(button()).toHaveFocus();
    expect(screen.getByRole("status")).toHaveTextContent(text.opening);
  });

  it("shows no number, name, provider or link, and starts no payment", () => {
    const { container } = show({ locale });
    fireEvent.click(button());
    expect(container.textContent).not.toMatch(
      /[0-9٠-٩@]|ctx-a|Stripe|InstaPay|إنستاباي|EGP|USD|جنيه/i,
    );
    expect(container.querySelector("a, form, input, img, [href]")).toBeNull();
  });

  it("gives a touch-sized button that may wrap", () => {
    show({ locale });
    expect(button().className).toContain("min-h-11");
    expect(button().className).toContain("whitespace-normal");
    expect(button().className).toContain("focus-visible:ring-2");
    expect(button()).toHaveAttribute("type", "button");
  });
});

describe("UnfinishedOrderNotice", () => {
  const button = () => screen.queryByRole("button", { name: words.en.review });

  it.each<[string, Setup]>([
    ["no answer", { result: null }],
    ["a missing answer", { result: undefined }],
    ["an answer that is a text", { result: "ownOpen" }],
    ["an answer that is a list", { result: ["ctx-a", "ownOpen"] }],
    ["an answer for another context", { result: { ...result, contextKey: "ctx-b" } }],
    ["an answer without a context", { result: { status: "ownOpen" } }],
    ["an empty context", { contextKey: "", result: { ...result, contextKey: "" } }],
    ["a blank context", { contextKey: " ", result: { ...result, contextKey: " " } }],
    ["a context that is no text", { contextKey: 7, result: { ...result, contextKey: 7 } }],
    ["no status", { result: { contextKey: "ctx-a" } }],
    ["another person's open order", { result: { ...result, status: "otherOpen" } }],
    ["a finished order", { result: { ...result, status: "closed" } }],
    ["a status that is a yes", { result: { ...result, status: true } }],
    ["an order number beside the answer", { result: { ...result, orderText: "TEST-ORDER" } }],
    ["a name beside the answer", { result: { ...result, name: "SAMPLE NAME" } }],
    ["an empty part beside the answer", { result: { ...result, extra: undefined } }],
  ])("shows nothing at all for %s", (_, setup) => {
    const { container, onReview } = show(setup);
    expect(container).toBeEmptyDOMElement();
    expect(onReview).not.toHaveBeenCalled();
  });

  it("allows one press for each context, and forgets the press when the context changes", () => {
    const { again, container, onReview } = show();
    fireEvent.click(button()!);
    again({ contextKey: "ctx-b" });
    expect(container).toBeEmptyDOMElement();
    again({ contextKey: "ctx-b", result: { contextKey: "ctx-b", status: "ownOpen" } });
    expect(button()).toHaveAttribute("aria-disabled", "false");
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    fireEvent.click(button()!);
    fireEvent.click(button()!);
    expect(onReview).toHaveBeenCalledTimes(2);
  });

  it("stays held when the parent hands in an equal answer again", () => {
    const { again, onReview } = show();
    fireEvent.click(button()!);
    again({ result: { contextKey: "ctx-a", status: "ownOpen" } });
    fireEvent.click(button()!);
    expect(button()).toHaveAttribute("aria-disabled", "true");
    expect(onReview).toHaveBeenCalledTimes(1);
  });
});
