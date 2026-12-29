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
    awaitingReceipt: "مستنيين ترفع صورة إيصال التحويل.",
    inReview: "الإيصال وصل.لسه مفيش حاجة اتفعّلت، ومش محتاج تدفع تاني.",
    clearerReceipt: "محتاجين صورة أوضح لإيصال نفس التحويل.ما تحوّلش تاني.",
  },
  "ar-MSA": {
    title: "حالة التحويل",
    reviewTitle: "في انتظار مراجعة التحويل",
    bank: "الطريقة: تحويل بنكي",
    instapay: "الطريقة: إنستاباي",
    awaitingReceipt: "ننتظر رفع صورة إيصال التحويل.",
    inReview: "وصل الإيصال.لم يُفعَّل شيء بعد، ولا حاجة إلى دفع آخر.",
    clearerReceipt: "نحتاج صورة أوضح لإيصال التحويل نفسه.لا تحوّل مرة أخرى.",
  },
  "ar-Gulf": {
    title: "حالة التحويل",
    reviewTitle: "في انتظار مراجعة التحويل",
    bank: "الطريقة: تحويل بنكي",
    instapay: "الطريقة: إنستاباي",
    awaitingReceipt: "ننتظر ترفع صورة إيصال التحويل.",
    inReview: "وصل الإيصال.للحين ما تفعّل شي، وما تحتاج تدفع مرة ثانية.",
    clearerReceipt: "نحتاج صورة أوضح لإيصال نفس التحويل.لا تحوّل مرة ثانية.",
  },
  en: {
    title: "Transfer status",
    reviewTitle: "Awaiting transfer review",
    bank: "Method: Bank transfer",
    instapay: "Method: InstaPay",
    awaitingReceipt: "We are waiting for you to upload the transfer receipt.",
    inReview: "The receipt arrived.Nothing is activated yet, and you do not need to pay again.",
    clearerReceipt:
      "We need a clearer picture of the receipt for the same transfer.Do not make another transfer.",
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
      /Nothing is activated yet|مفيش حاجة اتفعّلت|لم يُفعَّل شيء بعد|ما تفعّل شي/,
    );
    for (const status of ["awaitingReceipt", "clearerReceipt"] as const) {
      again({ result: { ...result, status } });
      expect(heading.textContent).toBe(text.title);
    }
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
