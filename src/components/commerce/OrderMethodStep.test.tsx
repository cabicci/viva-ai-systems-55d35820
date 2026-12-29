import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "@/lib/locale/locale-context";
import { LOCALE_META, SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import type { OrderMethodChoiceResult } from "./OrderMethodChoice";
import { OrderMethodStep, type OrderTransferMethod } from "./OrderMethodStep";

// Invented contexts and a made-up time; no real learner, order, account or amount.
const result: OrderMethodChoiceResult = {
  contextKey: "ctx-a",
  methods: ["card", "bank", "instapay"],
};
const UNTIL = "SAMPLE DAY, 00:00";
const words = {
  "ar-EG": {
    card: "كارت ائتمان أو خصم",
    bank: "تحويل بنكي",
    instapay: "إنستاباي",
    until: "آخر ميعاد لرفع الإيصال (بتوقيت القاهرة)",
    noUntil: "ميعاد رفع الإيصال مش ظاهر دلوقتي، فمش هينفع تبدأ التحويل.",
    start: "اعرض بيانات التحويل",
    starting: "بنجهّز بيانات التحويل…",
  },
  "ar-MSA": {
    card: "بطاقة ائتمان أو خصم",
    bank: "تحويل بنكي",
    instapay: "إنستاباي",
    until: "آخر موعد لرفع الإيصال (بتوقيت القاهرة)",
    noUntil: "موعد رفع الإيصال غير متاح الآن، لذلك لا يمكن بدء التحويل.",
    start: "اعرض بيانات التحويل",
    starting: "جارٍ تجهيز بيانات التحويل…",
  },
  "ar-Gulf": {
    card: "بطاقة ائتمان أو خصم",
    bank: "تحويل بنكي",
    instapay: "إنستاباي",
    until: "آخر موعد لرفع الإيصال (بتوقيت القاهرة)",
    noUntil: "موعد رفع الإيصال مو متاح الحين، فما تقدر تبدأ التحويل.",
    start: "اعرض بيانات التحويل",
    starting: "جاري تجهيز بيانات التحويل…",
  },
  en: {
    card: "Credit or debit card",
    bank: "Bank transfer",
    instapay: "InstaPay",
    until: "Upload the receipt by (Cairo time)",
    noUntil: "The receipt deadline is not available now, so the transfer cannot be started.",
    start: "Show the transfer details",
    starting: "Getting the transfer details…",
  },
} satisfies Record<SupportedLocale, object>;

type Setup = {
  locale?: SupportedLocale;
  contextKey?: unknown;
  result?: unknown;
  disabled?: unknown;
  paymentUntilText?: unknown;
  card?: boolean;
};
function show(setup: Setup = {}) {
  const onStart = vi.fn<(method: OrderTransferMethod) => void>();
  const onCard = vi.fn();
  const page = (now: Setup) => (
    <LocaleProvider effectiveLocale={now.locale ?? "en"}>
      <OrderMethodStep
        contextKey={("contextKey" in now ? now.contextKey : "ctx-a") as string}
        result={("result" in now ? now.result : result) as OrderMethodChoiceResult}
        disabled={("disabled" in now ? now.disabled : false) as boolean}
        paymentUntilText={("paymentUntilText" in now ? now.paymentUntilText : UNTIL) as string}
        onStart={onStart}
      >
        {now.card === false ? undefined : (
          <div data-testid="card-screen">
            <button type="button" onClick={onCard}>
              card screen button
            </button>
          </div>
        )}
      </OrderMethodStep>
    </LocaleProvider>
  );
  const view = render(page(setup));
  return {
    onStart,
    onCard,
    container: view.container,
    again: (next: Setup) => view.rerender(page({ ...setup, ...next })),
  };
}
const pick = (name: string) => fireEvent.click(screen.getByRole("radio", { name }));
const picked = () =>
  (screen.queryAllByRole("radio") as HTMLInputElement[])
    .filter((radio) => radio.checked)
    .map((radio) => radio.value);
const cardScreen = () => screen.queryByTestId("card-screen");

afterEach(cleanup);

describe.each(SUPPORTED_LOCALES)("OrderMethodStep in %s", (locale) => {
  const text = words[locale];
  const startButton = () => screen.queryByRole("button", { name: text.start });

  it("starts with no pick, no button, no card screen and nothing asked", () => {
    const { container, onStart } = show({ locale });
    expect(container.firstElementChild).toHaveAttribute("dir", LOCALE_META[locale].dir);
    expect(screen.getAllByRole("radio")).toHaveLength(3);
    expect(picked()).toEqual([]);
    expect(startButton()).toBeNull();
    expect(cardScreen()).toBeNull();
    expect(container.textContent).not.toContain(UNTIL);
    expect(onStart).not.toHaveBeenCalled();
  });

  it.each(["bank", "instapay"] as const)(
    "shows the receipt deadline and one button for '%s'",
    (method) => {
      const { onStart } = show({ locale });
      pick(text[method]);
      expect(screen.getByText(text.until)).toBeInTheDocument();
      expect(screen.getByText(UNTIL).tagName).toBe("BDI");
      expect(screen.getAllByRole("button")).toHaveLength(1);
      expect(startButton()).toHaveAccessibleDescription(`${text.until} ${UNTIL}`);
      expect(cardScreen()).toBeNull();
      expect(onStart).not.toHaveBeenCalled();
      fireEvent.click(startButton()!);
      fireEvent.click(startButton()!);
      expect(onStart.mock.calls).toEqual([[method]]);
      expect(startButton()).toHaveAttribute("aria-disabled", "true");
      expect(screen.getByText(text.starting)).toHaveAttribute("role", "status");
    },
  );

  it("does not let the way change or the ask repeat after the press", () => {
    const { onStart } = show({ locale });
    pick(text.bank);
    fireEvent.click(startButton()!);
    for (const radio of screen.getAllByRole("radio")) {
      expect(radio).toHaveAttribute("aria-disabled", "true");
    }
    pick(text.instapay);
    pick(text.card);
    expect(picked()).toEqual(["bank"]);
    expect(cardScreen()).toBeNull();
    fireEvent.click(startButton()!);
    expect(onStart).toHaveBeenCalledTimes(1);
  });

  it("shows the card screen only after the card is picked, and asks nothing", () => {
    const { onStart, onCard } = show({ locale });
    pick(text.card);
    expect(cardScreen()).toBeInTheDocument();
    expect(startButton()).toBeNull();
    expect(screen.queryByText(text.until)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "card screen button" }));
    expect(onCard).toHaveBeenCalledTimes(1);
    pick(text.bank);
    expect(cardScreen()).toBeNull();
    expect(startButton()).toBeInTheDocument();
    expect(onStart).not.toHaveBeenCalled();
  });

  it.each<[string, unknown]>([
    ["missing", undefined],
    ["empty", ""],
    ["blank", "  "],
    ["no text", 7],
    ["direction marks only", "\u200f\u200e"],
    ["turned around", "SAMPLE\u202e DAY"],
  ])("does not let a transfer start when the deadline is %s", (_, paymentUntilText) => {
    const { onStart, container } = show({ locale, paymentUntilText });
    pick(text.bank);
    expect(startButton()).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(text.noUntil);
    expect(container.textContent).not.toContain("SAMPLE");
    expect(onStart).not.toHaveBeenCalled();
  });

  it("shows no transfer details, amount or number of its own", () => {
    const { container } = show({ locale });
    pick(text.instapay);
    fireEvent.click(startButton()!);
    const own = (container.textContent ?? "").replace(UNTIL, "");
    expect(own).not.toMatch(/[0-9٠-٩@]|ctx-a|EGP|USD|جنيه|دولار|IBAN|Stripe/i);
    expect(container.querySelector("a, form, img, input:not([type='radio'])")).toBeNull();
  });
});

describe("OrderMethodStep", () => {
  const text = words.en;
  const startButton = () => screen.queryByRole("button", { name: text.start });

  it("keeps a formatter's own direction marks in the deadline", () => {
    const until = "\u200fSAMPLE\u200f DAY";
    show({ paymentUntilText: until });
    pick(text.bank);
    expect(screen.getByText(until, { normalizer: (shown) => shown })).toBeInTheDocument();
    expect(startButton()).toBeInTheDocument();
  });

  it.each<[string, Setup]>([
    ["no list", { result: null }],
    ["a list for another context", { result: { ...result, contextKey: "ctx-b" } }],
    ["an empty context", { contextKey: "", result: { ...result, contextKey: "" } }],
    ["no ways", { result: { ...result, methods: [] } }],
    ["a way it does not know", { result: { ...result, methods: ["card", "wallet"] } }],
    ["a repeated way", { result: { ...result, methods: ["bank", "bank"] } }],
  ])("shows nothing at all for %s", (_, setup) => {
    const { container } = show(setup);
    expect(container).toBeEmptyDOMElement();
  });

  it.each<[string, Setup, Setup]>([
    [
      "the context changes",
      { contextKey: "ctx-b" },
      { result: { ...result, contextKey: "ctx-b" } },
    ],
    ["the list changes", { result: { ...result, methods: ["bank", "card"] } }, {}],
    [
      "the list stops holding",
      { result: { ...result, methods: ["bank", "wallet"] } },
      { result: { ...result, methods: ["instapay", "card"] } },
    ],
  ])("hides the button and the card and forgets the pick when %s", (_, change, settle) => {
    const { again, onStart } = show();
    pick(text.bank);
    again(change);
    expect(startButton()).toBeNull();
    again({ ...change, ...settle });
    expect(picked()).toEqual([]);
    expect(startButton()).toBeNull();
    pick(text.card);
    expect(cardScreen()).toBeInTheDocument();
    again({});
    expect(cardScreen()).toBeNull();
    expect(picked()).toEqual([]);
    expect(onStart).not.toHaveBeenCalled();
  });

  it("opens again only when the parent moves to a new context after the press", () => {
    const { again, onStart } = show();
    pick(text.bank);
    fireEvent.click(startButton()!);
    again({ disabled: true });
    again({ disabled: false });
    fireEvent.click(startButton()!);
    pick(text.instapay);
    expect(picked()).toEqual(["bank"]);
    expect(onStart).toHaveBeenCalledTimes(1);
    again({ contextKey: "ctx-b", result: { ...result, contextKey: "ctx-b" } });
    expect(picked()).toEqual([]);
    pick(text.instapay);
    fireEvent.click(startButton()!);
    expect(onStart.mock.calls).toEqual([["bank"], ["instapay"]]);
  });

  it("keeps the same pick when the parent hands in an equal list again", () => {
    const { again } = show();
    pick(text.bank);
    again({ result: { contextKey: "ctx-a", methods: ["card", "bank", "instapay"] } });
    expect(picked()).toEqual(["bank"]);
    expect(startButton()).toBeInTheDocument();
  });

  it.each<[string, unknown]>([
    ["held", true],
    ["given no clear no", undefined],
  ])("holds the choice, the button and the card screen while %s", (_, disabled) => {
    const { again, onStart, onCard } = show();
    pick(text.card);
    again({ disabled });
    const group = cardScreen()!.parentElement as HTMLFieldSetElement;
    expect(group.tagName).toBe("FIELDSET");
    expect(group).toBeDisabled();
    expect(group).toHaveAttribute("inert");
    expect(group).toHaveAttribute("aria-disabled", "true");
    const inner = screen.getByText("card screen button");
    expect(inner).toBeDisabled();
    // The browser keeps clicks and the keyboard away from a held group; here its state is read.
    expect(onCard).not.toHaveBeenCalled();
    pick(text.bank);
    expect(picked()).toEqual(["card"]);
    again({ disabled: false });
    expect(group).not.toBeDisabled();
    expect(group).not.toHaveAttribute("inert");
    pick(text.bank);
    again({ disabled });
    expect(startButton()).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(startButton()!);
    expect(onStart).not.toHaveBeenCalled();
  });

  it("shows no card screen when none is handed in, or the card is not offered", () => {
    const { again } = show({ card: false });
    pick(text.card);
    expect(document.querySelector("fieldset fieldset, div > fieldset + fieldset")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    again({ card: true, result: { ...result, methods: ["bank", "instapay"] } });
    expect(screen.queryByRole("radio", { name: text.card })).toBeNull();
    pick(text.bank);
    expect(cardScreen()).toBeNull();
  });

  it("gives a touch-sized button that may wrap", () => {
    show();
    pick(text.bank);
    expect(startButton()!.className).toContain("min-h-11");
    expect(startButton()!.className).toContain("whitespace-normal");
    expect(startButton()).toHaveAttribute("type", "button");
  });
});
