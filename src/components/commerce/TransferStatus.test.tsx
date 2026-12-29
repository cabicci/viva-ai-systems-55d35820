import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LocaleProvider } from "@/lib/locale/locale-context";
import { LOCALE_META, SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import { TransferStatus, type TransferStatusResult } from "./TransferStatus";

// Invented contexts; no real learner, transfer, account or amount.
const result: TransferStatusResult = {
  contextKey: "ctx-a",
  method: "bank",
  status: "awaitingReceipt",
};
const words = {
  "ar-EG": {
    title: "حالة التحويل",
    reviewTitle: "في انتظار مراجعة التحويل",
    bank: "الطريقة: تحويل بنكي",
    instapay: "الطريقة: إنستاباي",
    awaitingReceipt: "مستنيين ترفع إيصال التحويل.رفع الإيصال لوحده مش بيفعّل الطلب.",
    inReview: "الإيصال وصل.الطلب ده لسه ما اتفعّلش، ومش محتاج تدفع تاني.",
    termsHeld: "سعر الطلب وأي خصم عليه محفوظين لحد ما نراجع التحويل.",
    clearerReceipt: "محتاجين نسخة أوضح من إيصال نفس التحويل.ده مش طلب دفع جديد. ما تحوّلش تاني.",
  },
  "ar-MSA": {
    title: "حالة التحويل",
    reviewTitle: "في انتظار مراجعة التحويل",
    bank: "الطريقة: تحويل بنكي",
    instapay: "الطريقة: إنستاباي",
    awaitingReceipt: "ننتظر رفع إيصال التحويل.رفع الإيصال وحده لا يفعّل الطلب.",
    inReview: "وصل الإيصال.لم يُفعَّل هذا الطلب بعد، ولا حاجة إلى دفع آخر.",
    termsHeld: "سعر الطلب وأي خصم عليه محفوظان إلى أن نراجع التحويل.",
    clearerReceipt:
      "نحتاج نسخة أوضح من إيصال التحويل نفسه.هذا ليس طلب دفع جديد. لا تحوّل مرة أخرى.",
  },
  "ar-Gulf": {
    title: "حالة التحويل",
    reviewTitle: "في انتظار مراجعة التحويل",
    bank: "الطريقة: تحويل بنكي",
    instapay: "الطريقة: إنستاباي",
    awaitingReceipt: "ننتظر ترفع إيصال التحويل.رفع الإيصال لحاله ما يفعّل الطلب.",
    inReview: "وصل الإيصال.هذا الطلب للحين ما تفعّل، وما تحتاج تدفع مرة ثانية.",
    termsHeld: "سعر الطلب وأي خصم عليه محفوظين لين نراجع التحويل.",
    clearerReceipt: "نحتاج نسخة أوضح من إيصال نفس التحويل.هذا مو طلب دفع جديد. لا تحوّل مرة ثانية.",
  },
  en: {
    title: "Transfer status",
    reviewTitle: "Awaiting transfer review",
    bank: "Method: Bank transfer",
    instapay: "Method: InstaPay",
    awaitingReceipt:
      "We are waiting for you to upload the transfer receipt.Uploading the receipt alone does not activate the order.",
    inReview:
      "The receipt arrived.This order is not activated yet, and you do not need to pay again.",
    termsHeld:
      "The price of the order and any discount on it are held until we review the transfer.",
    clearerReceipt:
      "We need a clearer copy of the receipt for the same transfer.This is not a request for a new payment. Do not make another transfer.",
  },
} satisfies Record<SupportedLocale, object>;
const statuses = ["awaitingReceipt", "inReview", "clearerReceipt"] as const;
const methods = ["bank", "instapay"] as const;

type Setup = { locale?: SupportedLocale; contextKey?: unknown; result?: unknown };
function show(setup: Setup = {}) {
  const page = (now: Setup) => (
    <LocaleProvider effectiveLocale={now.locale ?? "en"}>
      <TransferStatus
        contextKey={("contextKey" in now ? now.contextKey : "ctx-a") as string}
        result={("result" in now ? now.result : result) as TransferStatusResult}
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

describe.each(SUPPORTED_LOCALES)("TransferStatus in %s", (locale) => {
  const text = words[locale];

  it.each(statuses.flatMap((status) => methods.map((method) => [status, method] as const)))(
    "words '%s' for a transfer by %s, and nothing else",
    (status, method) => {
      const { container } = show({ locale, result: { ...result, status, method } });
      const title = status === "inReview" ? text.reviewTitle : text.title;
      const card = screen.getByRole("region", { name: title });
      expect(card).toHaveAttribute("dir", LOCALE_META[locale].dir);
      expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent(title);
      expect(screen.getByRole("status").textContent).toBe(text[status]);
      expect(container.textContent).toBe(title + text[method] + text[status]);
    },
  );

  it.each(statuses)("shows no number, time, promise or reference for '%s'", (status) => {
    const { container } = show({ locale, result: { ...result, status } });
    const shown = container.textContent ?? "";
    expect(shown).not.toMatch(/[0-9٠-٩]/);
    expect(shown).not.toMatch(/ctx-a|hour|day|minute|soon|within|ساعة|يوم|دقيقة|قريب|خلال/i);
  });

  it.each(statuses)("never says a payment was made or anything is active for '%s'", (status) => {
    const { container } = show({ locale, result: { ...result, status } });
    const shown = container.textContent ?? "";
    expect(shown).not.toMatch(/payment received|paid|confirmed|is active|approved/i);
    expect(shown).not.toMatch(/تم الدفع|اتدفع|دفعت|استلمنا التحويل|وصل التحويل|تم التفعيل|اتأكد/);
  });

  it("asks for no other payment while the receipt is looked at or a clearer one is needed", () => {
    const { again } = show({ locale, result: { ...result, status: "inReview" } });
    expect(screen.getByRole("status").textContent).toMatch(
      /do not need to pay again|مش محتاج تدفع تاني|لا حاجة إلى دفع آخر|ما تحتاج تدفع مرة ثانية/,
    );
    again({ result: { ...result, status: "clearerReceipt" } });
    expect(screen.getByRole("status").textContent).toMatch(
      /Do not make another transfer|ما تحوّلش تاني|لا تحوّل مرة أخرى|لا تحوّل مرة ثانية/,
    );
    expect(screen.getByRole("status").textContent).toMatch(
      /same transfer|نفس التحويل|التحويل نفسه/,
    );
  });

  it("heads the review state with its own title and does not say it again underneath", () => {
    const { again } = show({ locale, result: { ...result, status: "inReview" } });
    const heading = screen.getByRole("heading", { level: 2 });
    expect(heading.textContent).toBe(text.reviewTitle);
    expect(screen.getAllByRole("heading")).toHaveLength(1);
    const explained = screen.getByRole("status").textContent ?? "";
    expect(explained).not.toContain(text.reviewTitle);
    expect(explained).not.toMatch(/review|مراجعة|نراجع/i);
    expect(explained).toMatch(/receipt arrived|الإيصال وصل|وصل الإيصال/);
    expect(explained).toMatch(
      /This order is not activated yet|الطلب ده لسه ما اتفعّلش|لم يُفعَّل هذا الطلب بعد|هذا الطلب للحين ما تفعّل/,
    );
    for (const status of ["awaitingReceipt", "clearerReceipt"] as const) {
      again({ result: { ...result, status } });
      expect(heading.textContent).toBe(text.title);
    }
  });

  it("says the price and discount are held only when the server says so, during review", () => {
    const reviewed = { ...result, status: "inReview" } as const;
    const { again, container } = show({ locale, result: { ...reviewed, termsHeld: true } });
    expect(screen.getByRole("status").textContent).toBe(text.inReview + text.termsHeld);
    expect(container.textContent).toBe(
      text.reviewTitle + text.bank + text.inReview + text.termsHeld,
    );
    for (const termsHeld of [false, undefined, null, "true", 1, {}]) {
      again({ result: { ...reviewed, termsHeld } });
      expect(screen.getByRole("status").textContent).toBe(text.inReview);
    }
    for (const status of ["awaitingReceipt", "clearerReceipt"] as const) {
      again({ result: { ...result, status, termsHeld: true } });
      expect(screen.getByRole("status").textContent).toBe(text[status]);
      expect(container.textContent).not.toContain(text.termsHeld);
    }
  });

  it("keeps the held line free of numbers, times and promises beyond the review", () => {
    show({ locale, result: { ...result, status: "inReview", termsHeld: true } });
    const shown = screen.getByRole("status").textContent ?? "";
    expect(shown).not.toMatch(/[0-9٠-٩%٪]|hour|day|always|guarantee|ساعة|يوم|دايمًا|دائمًا|مضمون/i);
    expect(shown).toMatch(
      /until we review the transfer|لحد ما نراجع التحويل|إلى أن نراجع التحويل|لين نراجع التحويل/,
    );
  });

  it("speaks of this order alone as not activated, and of nothing the learner already has", () => {
    show({ locale, result: { ...result, status: "inReview", termsHeld: true } });
    const shown = screen.getByRole("status").textContent ?? "";
    expect(shown).toMatch(
      /This order is not activated|الطلب ده لسه ما اتفعّلش|لم يُفعَّل هذا الطلب|هذا الطلب للحين ما تفعّل/,
    );
    expect(shown).not.toMatch(
      /Nothing is activated|مفيش حاجة اتفعّلت|لم يُفعَّل شيء|ما تفعّل شي|balance|رصيد|اشتراك/i,
    );
  });

  it("announces the title once when the state changes it, without saying it twice", () => {
    const { again, container } = show({ locale });
    const heading = screen.getByRole("heading", { level: 2 });
    expect(heading).toHaveAttribute("aria-live", "polite");
    expect(heading).toHaveAttribute("aria-atomic", "true");
    again({ result: { ...result, status: "inReview", termsHeld: true } });
    expect(heading.textContent).toBe(text.reviewTitle);
    expect((container.textContent ?? "").split(text.reviewTitle)).toHaveLength(2);
    expect(screen.getByRole("status")).not.toContainElement(heading);
    expect(container.querySelectorAll("[aria-live], [role='status']")).toHaveLength(2);
  });

  it("offers nothing to press, open or fill in", () => {
    const { container } = show({ locale, result: { ...result, status: "clearerReceipt" } });
    for (const role of ["button", "link", "textbox", "checkbox"])
      expect(screen.queryByRole(role)).toBeNull();
    expect(container.querySelector("input, a, form, button, img")).toBeNull();
  });
});

describe("TransferStatus", () => {
  it.each<[string, Setup]>([
    ["no answer", { result: null }],
    ["a missing answer", { result: undefined }],
    ["an answer that is a text", { result: "inReview" }],
    ["an answer for another context", { result: { ...result, contextKey: "ctx-b" } }],
    ["an answer without a context", { result: { method: "bank", status: "inReview" } }],
    ["an empty context", { contextKey: "", result: { ...result, contextKey: "" } }],
    ["a blank context", { contextKey: " ", result: { ...result, contextKey: " " } }],
    ["a context that is no text", { contextKey: 7, result: { ...result, contextKey: 7 } }],
    ["no method", { result: { ...result, method: undefined } }],
    ["a method it does not know", { result: { ...result, method: "card" } }],
    ["a method from the object's own parts", { result: { ...result, method: "toString" } }],
    ["no state", { result: { ...result, status: undefined } }],
    ["a state it does not know", { result: { ...result, status: "paid" } }],
    ["a state of approval", { result: { ...result, status: "approved" } }],
    ["a state from the object's own parts", { result: { ...result, status: "constructor" } }],
    ["a state that is no text", { result: { ...result, status: 1 } }],
  ])("shows nothing for %s", (_, setup) => {
    const { container } = show(setup);
    expect(container).toBeEmptyDOMElement();
  });

  it("hides at once when the context changes, and shows only an answer for the new one", () => {
    const { container, again } = show({ result: { ...result, status: "inReview" } });
    expect(screen.getByRole("status").textContent).toBe(words.en.inReview);
    again({ contextKey: "ctx-b" });
    expect(container).toBeEmptyDOMElement();
    again({
      contextKey: "ctx-b",
      result: { contextKey: "ctx-b", method: "instapay", status: "clearerReceipt" },
    });
    expect(container.textContent).toBe(
      words.en.title + words.en.instapay + words.en.clearerReceipt,
    );
  });

  it("ignores anything extra in the answer", () => {
    const { container } = show({
      result: { ...result, amount: "hidden-amount", account: "hidden-account", paid: true },
    });
    expect(container.textContent).toBe(words.en.title + words.en.bank + words.en.awaitingReceipt);
  });

  it("follows the language of the page", () => {
    const { container, again } = show({ locale: "ar-EG" });
    expect(container.textContent).toContain(words["ar-EG"].awaitingReceipt);
    again({ locale: "en" });
    expect(container.textContent).toBe(words.en.title + words.en.bank + words.en.awaitingReceipt);
  });

  it("lets long words wrap on a narrow screen and sets no fixed width", () => {
    const { container } = show();
    const card = container.querySelector("section");
    expect(card?.className).toContain("min-w-0");
    expect(card?.className).toContain("[overflow-wrap:anywhere]");
    expect(
      container.querySelector(".whitespace-nowrap, .truncate, [class*='w-['], [class*='min-w-[']"),
    ).toBeNull();
  });
});
