import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "@/lib/locale/locale-context";
import { LOCALE_META, SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import {
  OrderMethodChoice,
  type OrderMethod,
  type OrderMethodChoiceResult,
} from "./OrderMethodChoice";

// Invented contexts; no real learner, order, account, gateway or price.
const result: OrderMethodChoiceResult = {
  contextKey: "ctx-a",
  methods: ["card", "bank", "instapay"],
};
const words = {
  "ar-EG": {
    legend: "اختار وسيلة الدفع",
    hint: "الاختيار لوحده مش بيبدأ أي دفع.",
    card: "كارت ائتمان أو خصم",
    bank: "تحويل بنكي",
    instapay: "إنستاباي",
    afterPayment: "الطلب بيتفعّل بعد تأكيد الدفع.",
    afterCheck: "الطلب بيتفعّل بعد ما الإدارة تتحقق من التحويل. صورة الإيصال لوحدها مش بتفعّله.",
  },
  "ar-MSA": {
    legend: "اختر وسيلة الدفع",
    hint: "الاختيار وحده لا يبدأ أي دفع.",
    card: "بطاقة ائتمان أو خصم",
    bank: "تحويل بنكي",
    instapay: "إنستاباي",
    afterPayment: "يُفعَّل الطلب بعد تأكيد الدفع.",
    afterCheck: "يُفعَّل الطلب بعد تحقق الإدارة من التحويل. صورة الإيصال وحدها لا تفعّله.",
  },
  "ar-Gulf": {
    legend: "اختر وسيلة الدفع",
    hint: "الاختيار لحاله ما يبدأ أي دفع.",
    card: "بطاقة ائتمان أو خصم",
    bank: "تحويل بنكي",
    instapay: "إنستاباي",
    afterPayment: "الطلب يتفعّل بعد تأكيد الدفع.",
    afterCheck: "الطلب يتفعّل بعد ما الإدارة تتحقق من التحويل. صورة الإيصال لحالها ما تفعّله.",
  },
  en: {
    legend: "Choose a payment method",
    hint: "Choosing alone does not start any payment.",
    card: "Credit or debit card",
    bank: "Bank transfer",
    instapay: "InstaPay",
    afterPayment: "The order is activated after the payment is confirmed.",
    afterCheck:
      "The order is activated after our team verifies the transfer. The receipt picture alone does not activate it.",
  },
} satisfies Record<SupportedLocale, object>;
const all = ["card", "bank", "instapay"] as const;

type Setup = {
  locale?: SupportedLocale;
  contextKey?: unknown;
  result?: unknown;
  disabled?: unknown;
};
function show(setup: Setup = {}) {
  const onChoose = vi.fn<(method: OrderMethod) => void>();
  const page = (now: Setup) => (
    <LocaleProvider effectiveLocale={now.locale ?? "en"}>
      <OrderMethodChoice
        contextKey={("contextKey" in now ? now.contextKey : "ctx-a") as string}
        result={("result" in now ? now.result : result) as OrderMethodChoiceResult}
        disabled={("disabled" in now ? now.disabled : false) as boolean}
        onChoose={onChoose}
      />
    </LocaleProvider>
  );
  const view = render(page(setup));
  return {
    onChoose,
    container: view.container,
    again: (next: Setup) => view.rerender(page({ ...setup, ...next })),
  };
}
const radios = () => screen.queryAllByRole("radio") as HTMLInputElement[];
const picked = () =>
  radios()
    .filter((radio) => radio.checked)
    .map((radio) => radio.value);

afterEach(cleanup);

describe.each(SUPPORTED_LOCALES)("OrderMethodChoice in %s", (locale) => {
  const text = words[locale];

  it("offers the owner's ways as radios, in the owner's order, with none picked", () => {
    const { container, onChoose } = show({ locale });
    const group = screen.getByRole("group", { name: text.legend });
    expect(group).toHaveAttribute("dir", LOCALE_META[locale].dir);
    expect(group).toHaveAccessibleDescription(text.hint);
    expect(radios().map((radio) => radio.value)).toEqual([...all]);
    expect(picked()).toEqual([]);
    expect(onChoose).not.toHaveBeenCalled();
    expect(container.textContent).toBe(
      text.legend +
        text.hint +
        text.card +
        text.afterPayment +
        text.bank +
        text.afterCheck +
        text.instapay +
        text.afterCheck,
    );
  });

  it.each(all)("names '%s' and says when its order is activated", (method) => {
    show({ locale });
    const radio = screen.getByRole("radio", { name: text[method] });
    expect(radio).toHaveAccessibleDescription(
      method === "card" ? text.afterPayment : text.afterCheck,
    );
  });

  it("tells the parent the pick, once, and starts or continues nothing", () => {
    const { onChoose, container } = show({ locale });
    fireEvent.click(screen.getByRole("radio", { name: text.bank }));
    expect(picked()).toEqual(["bank"]);
    fireEvent.click(screen.getByRole("radio", { name: text.bank }));
    fireEvent.click(screen.getByRole("radio", { name: text.card }));
    expect(picked()).toEqual(["card"]);
    expect(onChoose.mock.calls).toEqual([["bank"], ["card"]]);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
    expect(container.querySelector("a, form, button, img, input:not([type='radio'])")).toBeNull();
  });

  it("says a transfer is activated after a check, and that a receipt alone is not enough", () => {
    const { container } = show({ locale, result: { ...result, methods: ["instapay"] } });
    expect(container.textContent).toContain(text.afterCheck);
    expect(container.textContent).not.toContain(text.afterPayment);
    expect(text.afterCheck).toMatch(
      /alone does not activate|لوحدها مش بتفعّله|وحدها لا تفعّله|لحالها ما تفعّله/,
    );
  });

  it("shows no account number, gateway, price or order", () => {
    const { container } = show({ locale });
    const shown = container.textContent ?? "";
    expect(shown).not.toMatch(/[0-9٠-٩]|ctx-a|Stripe|Paymob|IBAN|EGP|USD|جنيه|دولار|ريال/i);
  });
});

describe("OrderMethodChoice", () => {
  const radio = (name: string) => screen.getByRole("radio", { name });

  it.each<[string, readonly OrderMethod[]]>([
    ["one way", ["bank"]],
    ["two ways in the owner's order", ["instapay", "card"]],
  ])("offers only what the owner offers: %s", (_, methods) => {
    show({ result: { ...result, methods } });
    expect(radios().map((option) => option.value)).toEqual([...methods]);
    expect(picked()).toEqual([]);
  });

  it.each<[string, Setup]>([
    ["no list", { result: null }],
    ["a missing list", { result: undefined }],
    ["a list that is a text", { result: "card" }],
    ["a list for another context", { result: { ...result, contextKey: "ctx-b" } }],
    ["a list without a context", { result: { methods: ["card"] } }],
    ["an empty context", { contextKey: "", result: { ...result, contextKey: "" } }],
    ["a context that is no text", { contextKey: 7, result: { ...result, contextKey: 7 } }],
    ["no ways", { result: { contextKey: "ctx-a" } }],
    ["an empty list of ways", { result: { ...result, methods: [] } }],
    ["ways that are no list", { result: { ...result, methods: "card" } }],
    ["a way it does not know", { result: { ...result, methods: ["card", "wallet"] } }],
    ["a way from the list's own parts", { result: { ...result, methods: ["length"] } }],
    ["a way that is no text", { result: { ...result, methods: ["card", 2] } }],
    ["a repeated way", { result: { ...result, methods: ["card", "bank", "card"] } }],
  ])("offers nothing for %s", (_, setup) => {
    const { container, onChoose } = show(setup);
    expect(container).toBeEmptyDOMElement();
    expect(onChoose).not.toHaveBeenCalled();
  });

  it("forgets the pick when the context changes, and picks nothing for the new one", () => {
    const { container, again, onChoose } = show();
    fireEvent.click(radio(words.en.bank));
    again({ contextKey: "ctx-b" });
    expect(container).toBeEmptyDOMElement();
    again({ contextKey: "ctx-b", result: { ...result, contextKey: "ctx-b" } });
    expect(picked()).toEqual([]);
    again({ contextKey: "ctx-a", result });
    expect(picked()).toEqual([]);
    expect(onChoose.mock.calls).toEqual([["bank"]]);
  });

  it("forgets the pick when the owner's list changes, even if the way is still offered", () => {
    const { again } = show();
    fireEvent.click(radio(words.en.bank));
    again({ result: { ...result, methods: ["bank", "instapay"] } });
    expect(picked()).toEqual([]);
    fireEvent.click(radio(words.en.instapay));
    again({ result: { ...result, methods: ["bank"] } });
    expect(picked()).toEqual([]);
  });

  it.each<[string, unknown]>([
    ["held", true],
    ["given no clear no", undefined],
  ])("keeps the choice as it is while %s", (_, disabled) => {
    const { again, onChoose } = show();
    fireEvent.click(radio(words.en.card));
    again({ disabled });
    for (const option of radios()) expect(option).toHaveAttribute("aria-disabled", "true");
    for (const option of radios()) expect(option).not.toBeDisabled();
    fireEvent.click(radio(words.en.bank));
    expect(picked()).toEqual(["card"]);
    expect(onChoose.mock.calls).toEqual([["card"]]);
    again({ disabled: false });
    fireEvent.click(radio(words.en.bank));
    expect(picked()).toEqual(["bank"]);
    expect(onChoose).toHaveBeenCalledTimes(2);
  });

  it("picks nothing while held from the start", () => {
    const { onChoose } = show({ disabled: true });
    fireEvent.click(radio(words.en.card));
    expect(picked()).toEqual([]);
    expect(onChoose).not.toHaveBeenCalled();
  });

  it("puts the radios in one group, so the arrow keys move between them", () => {
    show();
    expect(new Set(radios().map((option) => option.name)).size).toBe(1);
    expect(radios()[0].name).not.toBe("");
  });

  it("gives each way a touch-sized row that may wrap, with no fixed width", () => {
    const { container } = show();
    for (const row of container.querySelectorAll("label")) {
      expect(row.className).toContain("min-h-11");
      expect(row.className).toContain("min-w-0");
    }
    expect(
      container.querySelector(".whitespace-nowrap, .truncate, [class*='w-['], [class*='min-w-[']"),
    ).toBeNull();
  });
});
