import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LocaleProvider } from "@/lib/locale/locale-context";
import { LOCALE_META, SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import { TransferInstructions, type TransferInstructionsResult } from "./TransferInstructions";

// Made-up samples for the test only: no value here can be used as a real account, name or amount.
const result: TransferInstructionsResult = {
  contextKey: "ctx-a",
  method: "bank",
  amountText: "00 SAMPLE",
  destination: "TEST-NOT-AN-ACCOUNT-00",
  recipient: "اسم تجريبي SAMPLE",
  paymentUntilText: "SAMPLE DAY, 00:00",
};
const words = {
  "ar-EG": {
    bank: "تعليمات التحويل البنكي",
    instapay: "تعليمات التحويل بإنستاباي",
    amount: "المبلغ",
    destination: "حوّل على",
    recipient: "اسم المستفيد",
    until: "آخر ميعاد لرفع الإيصال",
    receipt: "بعد التحويل ارفع إيصال نفس التحويل من هنا.",
    already: "لو حوّلت قبل كده، ارفع إيصال نفس التحويل من هنا.",
    once: "حوّل مرة واحدة بس. ما تحوّلش تاني للطلب ده.",
  },
  "ar-MSA": {
    bank: "تعليمات التحويل البنكي",
    instapay: "تعليمات التحويل عبر إنستاباي",
    amount: "المبلغ",
    destination: "حوّل إلى",
    recipient: "اسم المستفيد",
    until: "آخر موعد لرفع الإيصال",
    receipt: "بعد التحويل ارفع إيصال التحويل نفسه من هنا.",
    already: "إذا كنت قد حوّلت من قبل، فارفع إيصال التحويل نفسه من هنا.",
    once: "حوّل مرة واحدة فقط. لا تحوّل مرة أخرى لهذا الطلب.",
  },
  "ar-Gulf": {
    bank: "تعليمات التحويل البنكي",
    instapay: "تعليمات التحويل بإنستاباي",
    amount: "المبلغ",
    destination: "حوّل على",
    recipient: "اسم المستفيد",
    until: "آخر موعد لرفع الإيصال",
    receipt: "بعد التحويل ارفع إيصال نفس التحويل من هنا.",
    already: "لو حوّلت من قبل، ارفع إيصال نفس التحويل من هنا.",
    once: "حوّل مرة وحدة بس. لا تحوّل مرة ثانية لهذا الطلب.",
  },
  en: {
    bank: "Bank transfer instructions",
    instapay: "InstaPay transfer instructions",
    amount: "Amount",
    destination: "Transfer to",
    recipient: "Recipient name",
    until: "Upload the receipt by",
    receipt: "After you transfer, upload the receipt of this same transfer here.",
    already: "If you already transferred, upload the receipt of that same transfer here.",
    once: "Transfer once only. Do not transfer again for this order.",
  },
} satisfies Record<SupportedLocale, object>;

// The formatter language each site language would most likely use; the choice is the parent's.
const tags: Record<SupportedLocale, string> = {
  "ar-EG": "ar-EG",
  "ar-MSA": "ar",
  "ar-Gulf": "ar-SA",
  en: "en",
};

type Setup = { locale?: SupportedLocale; contextKey?: unknown; result?: unknown };
function show(setup: Setup = {}) {
  const page = (now: Setup) => (
    <LocaleProvider effectiveLocale={now.locale ?? "en"}>
      <TransferInstructions
        contextKey={("contextKey" in now ? now.contextKey : "ctx-a") as string}
        result={("result" in now ? now.result : result) as TransferInstructionsResult}
      />
    </LocaleProvider>
  );
  const view = render(page(setup));
  return {
    container: view.container,
    again: (next: Setup) => view.rerender(page({ ...setup, ...next })),
  };
}
/** The value shown under a label. */
const under = (label: string) => {
  const row = screen.getByText(label).closest("div") as HTMLElement;
  return within(row).getByRole("definition").querySelector("bdi") as HTMLElement;
};

afterEach(cleanup);

describe.each(SUPPORTED_LOCALES)("TransferInstructions in %s", (locale) => {
  const text = words[locale];

  it.each(["bank", "instapay"] as const)(
    "shows the '%s' transfer as the server gave it",
    (method) => {
      const { container } = show({ locale, result: { ...result, method } });
      const region = screen.getByRole("region", { name: text[method] });
      expect(region).toHaveAttribute("dir", LOCALE_META[locale].dir);
      expect(screen.getByRole("heading", { level: 2, name: text[method] })).toBeInTheDocument();
      expect(container.textContent).toBe(
        text[method] +
          text.amount +
          result.amountText +
          text.destination +
          result.destination +
          text.recipient +
          result.recipient +
          text.until +
          result.paymentUntilText +
          text.receipt +
          text.already +
          text.once,
      );
    },
  );

  it("puts each value under its own label", () => {
    show({ locale });
    expect(screen.getAllByRole("term").map((term) => term.textContent)).toEqual([
      text.amount,
      text.destination,
      text.recipient,
      text.until,
    ]);
    expect(under(text.until)).toHaveTextContent(result.paymentUntilText);
    expect(under(text.amount)).toHaveTextContent(result.amountText);
    expect(under(text.destination)).toHaveTextContent(result.destination);
    expect(under(text.recipient)).toHaveTextContent(result.recipient);
  });

  it("keeps digits apart from the Arabic around them", () => {
    show({ locale });
    for (const label of [text.amount, text.destination, text.recipient, text.until]) {
      expect(under(label).tagName).toBe("BDI");
      expect(under(label).className).toContain("[unicode-bidi:isolate]");
    }
    expect(under(text.destination)).toHaveAttribute("dir", "ltr");
    expect(under(text.amount)).not.toHaveAttribute("dir");
    expect(under(text.recipient)).not.toHaveAttribute("dir");
    expect(under(text.until)).not.toHaveAttribute("dir");
  });

  it("names the last moment to upload the receipt without a time zone of its own, and asks for no second transfer", () => {
    show({ locale });
    // The value from the server carries its own time zone; the label does not repeat it.
    expect(text.until).not.toMatch(/القاهرة|Cairo|توقيت|time\)/);
    expect(text.until).toMatch(/لرفع الإيصال|Upload the receipt/);
    expect(screen.getByText(text.already)).toBeInTheDocument();
    expect(text.already).toMatch(/نفس التحويل|التحويل نفسه|that same transfer/);
    expect(text.already).not.toMatch(/حوّل تاني|حوّل مرة|transfer again|another transfer/i);
  });

  it.each(["EGP", "USD"])(
    "shows a real formatter's %s amount and Cairo time, marks kept",
    (currency) => {
      const amountText = new Intl.NumberFormat(tags[locale], {
        style: "currency",
        currency,
      }).format(0);
      const paymentUntilText = new Intl.DateTimeFormat(tags[locale], {
        timeZone: "Africa/Cairo",
        dateStyle: "medium",
        timeStyle: "short",
      }).format(new Date(Date.UTC(2000, 0, 1, 10, 0)));
      const { container } = show({ locale, result: { ...result, amountText, paymentUntilText } });
      expect(under(text.amount).textContent).toBe(amountText);
      expect(under(text.until).textContent).toBe(paymentUntilText);
      expect(container.textContent).toContain(amountText);
      // What this formatter really gives: Arabic carries the right-to-left mark, English none.
      expect(/[\u200e\u200f]/.test(amountText + paymentUntilText)).toBe(locale !== "en");
      // Noon in Cairo for ten o'clock universal time on that winter day.
      expect(paymentUntilText).toMatch(/12:00|١٢:٠٠/);
    },
  );

  it("says how to hand in the receipt of the same transfer, and not to transfer again", () => {
    show({ locale });
    expect(screen.getByText(text.receipt)).toBeInTheDocument();
    expect(screen.getByText(text.once)).toBeInTheDocument();
  });

  it("writes no account, number or amount of its own", () => {
    const blank = Object.values(text).join(" ");
    expect(blank).not.toMatch(/[0-9٠-٩@]|EGP|USD|جنيه|دولار|ريال|IBAN/i);
  });
});

describe("TransferInstructions", () => {
  it("offers nothing to press, type, copy or pay with", () => {
    const { container } = show();
    expect(container.querySelector("a, button, form, input, textarea, select, img")).toBeNull();
    expect(container.querySelector("[onclick], [contenteditable], [tabindex]")).toBeNull();
  });

  it.each<[string, Setup]>([
    ["no answer", { result: null }],
    ["a missing answer", { result: undefined }],
    ["an answer that is a text", { result: "bank" }],
    ["an answer for another context", { result: { ...result, contextKey: "ctx-b" } }],
    ["an answer without a context", { result: { ...result, contextKey: undefined } }],
    ["an empty context", { contextKey: " ", result: { ...result, contextKey: " " } }],
    ["a context that is no text", { contextKey: 7, result: { ...result, contextKey: 7 } }],
    ["no way", { result: { ...result, method: undefined } }],
    ["a card", { result: { ...result, method: "card" } }],
    ["a way it does not know", { result: { ...result, method: "toString" } }],
    ["no amount", { result: { ...result, amountText: undefined } }],
    ["a blank amount", { result: { ...result, amountText: "  " } }],
    ["an amount that is a number", { result: { ...result, amountText: 0 } }],
    ["no destination", { result: { ...result, destination: undefined } }],
    ["an empty destination", { result: { ...result, destination: "" } }],
    ["a destination that is no text", { result: { ...result, destination: ["TEST"] } }],
    ["no recipient", { result: { ...result, recipient: null } }],
    ["a blank recipient", { result: { ...result, recipient: " " } }],
    [
      "a destination that turns the reading direction around",
      { result: { ...result, destination: "TEST\u202eTON" } },
    ],
    [
      "a recipient with an unseen direction mark",
      { result: { ...result, recipient: "SAMPLE\u200f" } },
    ],
    ["no last moment", { result: { ...result, paymentUntilText: undefined } }],
    ["a blank last moment", { result: { ...result, paymentUntilText: " " } }],
    [
      "a last moment that is a date, not a text",
      { result: { ...result, paymentUntilText: new Date(0) } },
    ],
    ["a last moment of marks only", { result: { ...result, paymentUntilText: "\u200f\u200e" } }],
    ["an amount of marks only", { result: { ...result, amountText: "\u200f" } }],
    [
      "an amount that turns the reading direction around",
      { result: { ...result, amountText: "00\u202e SAMPLE" } },
    ],
    [
      "a last moment with an isolate mark",
      { result: { ...result, paymentUntilText: "\u2067SAMPLE\u2069" } },
    ],
    ["a destination with a formatter's mark", { result: { ...result, destination: "\u200eTEST" } }],
    ["an amount with a line break", { result: { ...result, amountText: "00\nSAMPLE" } }],
    ["a destination too long to be one", { result: { ...result, destination: "T".repeat(201) } }],
  ])("shows no data at all for %s", (_, setup) => {
    const { container } = show(setup);
    expect(container).toBeEmptyDOMElement();
  });

  it("drops the data as soon as the context changes, and shows the new answer only", () => {
    const { container, again } = show();
    again({ contextKey: "ctx-b" });
    expect(container).toBeEmptyDOMElement();
    const next = { ...result, contextKey: "ctx-b", destination: "TEST-OTHER-SAMPLE" };
    again({ contextKey: "ctx-b", result: next });
    expect(container.textContent).toContain("TEST-OTHER-SAMPLE");
    expect(container.textContent).not.toContain(result.destination);
  });

  it("shows a long destination whole, letting it break anywhere", () => {
    const long = "TEST".repeat(12) + "0".repeat(40);
    const { container } = show({ locale: "ar-EG", result: { ...result, destination: long } });
    const value = under(words["ar-EG"].destination);
    expect(value).toHaveTextContent(long);
    expect(value.className).toContain("break-all");
    expect(value.className).toContain("min-w-0");
    expect(
      container.querySelector(".truncate, .whitespace-nowrap, [class*='w-['], .overflow-hidden"),
    ).toBeNull();
  });
});

const compactWords = {
  "ar-EG": "حوّل مرة واحدة بس. لو حوّلت، ارفع الإيصال هنا.",
  "ar-MSA": "حوّل مرة واحدة فقط. إذا حوّلت، فارفع الإيصال هنا.",
  "ar-Gulf": "حوّل مرة وحدة بس. لو حوّلت، ارفع الإيصال هنا.",
  en: "Transfer once only. If you transferred, upload the receipt here.",
} satisfies Record<SupportedLocale, string>;

describe.each(SUPPORTED_LOCALES)("TransferInstructions with the upload below, in %s", (locale) => {
  const text = words[locale];
  const page = (compact: unknown) => (
    <LocaleProvider effectiveLocale={locale}>
      <TransferInstructions contextKey="ctx-a" result={result} compact={compact as boolean} />
    </LocaleProvider>
  );

  it("says one warning in place of the three closing lines, and keeps every value", () => {
    const { container } = render(page(true));
    expect(container.textContent).toBe(
      text.bank +
        text.amount +
        result.amountText +
        text.destination +
        result.destination +
        text.recipient +
        result.recipient +
        text.until +
        result.paymentUntilText +
        compactWords[locale],
    );
    expect(screen.getAllByRole("term")).toHaveLength(4);
    expect(compactWords[locale]).not.toMatch(/[0-9٠-٩]/);
  });

  it.each<[string, unknown]>([
    ["left out", undefined],
    ["a clear no", false],
    ["a text, not a yes", "true"],
  ])("keeps the three lines when compact is %s", (_, compact) => {
    const { container } = render(page(compact));
    expect(container.textContent).toContain(text.receipt + text.already + text.once);
    expect(container.textContent).not.toContain(compactWords[locale]);
  });

  it("still shows nothing for another context", () => {
    const { container } = render(
      <LocaleProvider effectiveLocale={locale}>
        <TransferInstructions contextKey="ctx-b" result={result} compact />
      </LocaleProvider>,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
