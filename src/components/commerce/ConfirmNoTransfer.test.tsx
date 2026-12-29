import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "@/lib/locale/locale-context";
import { LOCALE_META, SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import { ConfirmNoTransfer, type ConfirmNoTransferResult } from "./ConfirmNoTransfer";

// Invented contexts; no real learner, order, account or amount.
const result: ConfirmNoTransferResult = { contextKey: "ctx-a", method: "bank" };
const words = {
  "ar-EG": {
    title: "تأكيد إنك ما حوّلتش",
    bank: "لو أكدت، محاولة التحويل البنكي للطلب ده هتتقفل، ومش هينفع ترفع عليها إيصال.",
    instapay: "لو أكدت، محاولة التحويل بإنستاباي للطلب ده هتتقفل، ومش هينفع ترفع عليها إيصال.",
    notActivated: "الطلب مش هيتفعّل من المحاولة دي.",
    ifTransferred: "لو حوّلت فعلًا، ما تأكدش. اطلب مساعدة.",
    back: "رجوع",
    help: "حوّلت فعلًا، محتاج مساعدة",
    confirm: "أيوه، ما حوّلتش. اقفل المحاولة",
    closing: "بنقفل المحاولة…",
  },
  "ar-MSA": {
    title: "تأكيد أنك لم تحوّل",
    bank: "إذا أكدت، ستُغلق محاولة التحويل البنكي لهذا الطلب، ولن يمكن رفع إيصال عليها.",
    instapay: "إذا أكدت، ستُغلق محاولة التحويل عبر إنستاباي لهذا الطلب، ولن يمكن رفع إيصال عليها.",
    notActivated: "لن يُفعَّل الطلب من هذه المحاولة.",
    ifTransferred: "إذا كنت قد حوّلت بالفعل فلا تؤكد، واطلب المساعدة.",
    back: "رجوع",
    help: "حوّلت بالفعل وأحتاج مساعدة",
    confirm: "نعم، لم أحوّل. أغلق المحاولة",
    closing: "جارٍ إغلاق المحاولة…",
  },
  "ar-Gulf": {
    title: "تأكيد إنك ما حوّلت",
    bank: "لو أكدت، محاولة التحويل البنكي لهذا الطلب بتتقفل، وما تقدر ترفع عليها إيصال.",
    instapay: "لو أكدت، محاولة التحويل بإنستاباي لهذا الطلب بتتقفل، وما تقدر ترفع عليها إيصال.",
    notActivated: "الطلب ما راح يتفعّل من هذه المحاولة.",
    ifTransferred: "لو حوّلت فعلًا، لا تأكد. اطلب مساعدة.",
    back: "رجوع",
    help: "حوّلت فعلًا، أحتاج مساعدة",
    confirm: "إي، ما حوّلت. اقفل المحاولة",
    closing: "جاري قفل المحاولة…",
  },
  en: {
    title: "Confirm you did not transfer",
    bank: "If you confirm, the bank transfer attempt for this order will be closed, and no receipt can be uploaded to it.",
    instapay:
      "If you confirm, the InstaPay transfer attempt for this order will be closed, and no receipt can be uploaded to it.",
    notActivated: "The order will not be activated from this attempt.",
    ifTransferred: "If you did transfer, do not confirm. Ask for help instead.",
    back: "Back",
    help: "I did transfer and need help",
    confirm: "Yes, I did not transfer. Close the attempt",
    closing: "Closing the attempt…",
  },
} satisfies Record<SupportedLocale, object>;

type Setup = { locale?: SupportedLocale; contextKey?: unknown; result?: unknown; busy?: unknown };
function show(setup: Setup = {}) {
  const onConfirm = vi.fn();
  const onBack = vi.fn();
  const onHelp = vi.fn();
  const page = (now: Setup) => (
    <LocaleProvider effectiveLocale={now.locale ?? "en"}>
      <ConfirmNoTransfer
        contextKey={("contextKey" in now ? now.contextKey : "ctx-a") as string}
        result={("result" in now ? now.result : result) as ConfirmNoTransferResult}
        busy={("busy" in now ? now.busy : false) as boolean}
        onConfirm={onConfirm}
        onBack={onBack}
        onHelp={onHelp}
      />
    </LocaleProvider>
  );
  const view = render(page(setup));
  return {
    onConfirm,
    onBack,
    onHelp,
    container: view.container,
    again: (next: Setup) => view.rerender(page({ ...setup, ...next })),
  };
}
const button = (name: string) => screen.getByRole("button", { name });

afterEach(cleanup);

describe.each(SUPPORTED_LOCALES)("ConfirmNoTransfer in %s", (locale) => {
  const text = words[locale];

  it.each(["bank", "instapay"] as const)("says what ending a '%s' attempt does", (method) => {
    const { container } = show({ locale, result: { ...result, method } });
    const region = screen.getByRole("region", { name: text.title });
    expect(region).toHaveAttribute("dir", LOCALE_META[locale].dir);
    expect(screen.getByRole("heading", { level: 2, name: text.title })).toBeInTheDocument();
    expect(container.textContent).toBe(
      text.title +
        text[method] +
        text.notActivated +
        text.ifTransferred +
        text.back +
        text.help +
        text.confirm,
    );
  });

  it("starts with the keyboard on the way back, which comes first", () => {
    show({ locale });
    expect(button(text.back)).toHaveFocus();
    expect(screen.getAllByRole("button").map((each) => each.textContent)).toEqual([
      text.back,
      text.help,
      text.confirm,
    ]);
  });

  it("ties the confirm button to what it does and to the way to help", () => {
    show({ locale });
    expect(button(text.confirm)).toHaveAccessibleDescription(
      `${text.bank} ${text.notActivated} ${text.ifTransferred}`,
    );
    expect(button(text.help)).toHaveAccessibleDescription(text.ifTransferred);
  });

  it("ends the attempt on one press, once, and says it is closing", () => {
    const { onConfirm, onBack, onHelp } = show({ locale });
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    fireEvent.click(button(text.confirm));
    fireEvent.click(button(text.confirm));
    fireEvent.click(button(text.back));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith();
    expect(onBack).not.toHaveBeenCalled();
    expect(onHelp).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent(text.closing);
    expect(button(text.confirm)).toHaveAttribute("aria-disabled", "true");
    expect(button(text.back)).toHaveAttribute("aria-disabled", "true");
  });

  it("promises no money back, starts no payment and shows no number", () => {
    const { container } = show({ locale });
    const shown = `${container.textContent}${text.closing}`;
    expect(shown).not.toMatch(
      /[0-9٠-٩]|ctx-a|refund|money back|pay |payment|استرداد|استرجاع|فلوسك|أموالك|ادفع|الدفع|مفعّل|activated now/i,
    );
    expect(container.querySelector("a, form, input, img")).toBeNull();
  });
});

describe("ConfirmNoTransfer", () => {
  const text = words.en;

  it.each<[string, Setup]>([
    ["no answer", { result: null }],
    ["a missing answer", { result: undefined }],
    ["an answer that is a text", { result: "bank" }],
    ["an answer for another context", { result: { ...result, contextKey: "ctx-b" } }],
    ["an answer without a context", { result: { method: "bank" } }],
    ["an empty context", { contextKey: " ", result: { ...result, contextKey: " " } }],
    ["a context that is no text", { contextKey: 7, result: { ...result, contextKey: 7 } }],
    ["no way", { result: { contextKey: "ctx-a" } }],
    ["a card", { result: { ...result, method: "card" } }],
    ["a way it does not know", { result: { ...result, method: "wallet" } }],
    ["a way from the copy's own parts", { result: { ...result, method: "toString" } }],
    ["a way that is no text", { result: { ...result, method: 1 } }],
  ])("shows nothing for %s", (_, setup) => {
    const { container, onConfirm, onBack, onHelp } = show(setup);
    expect(container).toBeEmptyDOMElement();
    for (const told of [onConfirm, onBack, onHelp]) expect(told).not.toHaveBeenCalled();
  });

  it("goes back on the back button and calls nothing else", () => {
    const { onConfirm, onBack, onHelp } = show();
    fireEvent.click(button(text.back));
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onHelp).not.toHaveBeenCalled();
  });

  it("asks for help without ending the attempt, even while closing", () => {
    const { onConfirm, onHelp, again } = show();
    fireEvent.click(button(text.help));
    again({ busy: true });
    expect(button(text.help)).not.toHaveAttribute("aria-disabled");
    fireEvent.click(button(text.help));
    expect(onHelp).toHaveBeenCalledTimes(2);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it.each<[string, unknown]>([
    ["busy", true],
    ["given no clear no", undefined],
  ])("holds confirm and back while %s, without dropping the focus", (_, busy) => {
    const { onConfirm, onBack } = show({ busy });
    expect(screen.getByRole("status")).toHaveTextContent(text.closing);
    for (const name of [text.confirm, text.back]) {
      expect(button(name)).toHaveAttribute("aria-disabled", "true");
      expect(button(name)).not.toBeDisabled();
      fireEvent.click(button(name));
    }
    expect(button(text.back)).toHaveFocus();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onBack).not.toHaveBeenCalled();
  });

  it("stays held after the press until the parent has been busy and is done", () => {
    const { onConfirm, onBack, again } = show();
    fireEvent.click(button(text.confirm));
    again({ busy: false });
    fireEvent.click(button(text.confirm));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    again({ busy: true });
    fireEvent.click(button(text.confirm));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    again({ busy: false });
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    fireEvent.click(button(text.back));
    expect(onBack).toHaveBeenCalledTimes(1);
    fireEvent.click(button(text.confirm));
    expect(onConfirm).toHaveBeenCalledTimes(2);
  });

  it("forgets the press when the context or the way changes", () => {
    const { onConfirm, again, container } = show();
    fireEvent.click(button(text.confirm));
    again({ contextKey: "ctx-b" });
    expect(container).toBeEmptyDOMElement();
    again({ contextKey: "ctx-b", result: { contextKey: "ctx-b", method: "bank" } });
    expect(button(text.confirm)).toHaveAttribute("aria-disabled", "false");
    expect(button(text.back)).toHaveFocus();
    fireEvent.click(button(text.confirm));
    again({ contextKey: "ctx-b", result: { contextKey: "ctx-b", method: "instapay" } });
    expect(button(text.confirm)).toHaveAttribute("aria-disabled", "false");
    expect(onConfirm).toHaveBeenCalledTimes(2);
  });

  it("does not pull the focus back on a later change of the same screen", () => {
    const { again } = show();
    button(text.help).focus();
    again({ busy: true });
    again({ busy: false });
    expect(button(text.help)).toHaveFocus();
  });

  it("gives touch-sized buttons that may wrap, with a visible focus ring", () => {
    const { container } = show();
    for (const each of screen.getAllByRole("button")) {
      expect(each.className).toContain("min-h-11");
      expect(each.className).toContain("whitespace-normal");
      expect(each.className).toContain("focus-visible:ring-2");
      expect(each).toHaveAttribute("type", "button");
    }
    expect(container.querySelector(".truncate, [class*='w-['], [class*='min-w-[']")).toBeNull();
  });
});
