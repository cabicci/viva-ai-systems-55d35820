import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LocaleProvider } from "@/lib/locale/locale-context";
import { LOCALE_META, SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import { TransferReviewSummary, type TransferReviewSummaryResult } from "./TransferReviewSummary";

// Made-up samples for the test only: no real order, amount, time, name or account.
const result: TransferReviewSummaryResult = {
  contextKey: "ctx-a",
  method: "bank",
  orderText: "TEST-ORDER-00",
  amountText: "00 SAMPLE",
  receiptTimeText: "SAMPLE DAY, 00:00 (SAMPLE ZONE)",
  cutoffText: "OTHER DAY, 00:00 (SAMPLE ZONE)",
  reviewState: "needsMatch",
  originalTermsHeld: false,
};
const words = {
  "ar-EG": {
    title: "ملخص مراجعة التحويل",
    order: "مرجع الطلب",
    amount: "قيمة الطلب",
    method: "طريقة التحويل",
    bank: "تحويل بنكي",
    instapay: "إنستاباي",
    receiptTime: "وقت استلام الإيصال",
    arrivalTime: "وقت وصول المبلغ",
    arrivalUnknown: "وقت وصول المبلغ لسه مش مؤكّد",
    cutoff: "آخر ميعاد لرفع الإيصال",
    state: "موقف المراجعة",
    needsMatch: "محتاج مطابقة",
    ambiguous: "المطابقة مش واضحة",
    matched: "الحركة مطابقة، ولسه محتاجة اعتماد",
    pictureAlone: "صورة الإيصال لوحدها مش إثبات إن الفلوس وصلت.",
    match: "طابق المبلغ والعملة والحركة الفريدة في الحساب قبل أي قرار.",
    termsHeld: "السعر والخصم الأصليين محفوظين للمراجعة دي.",
    periodStart: "مدة الاشتراك ما بتتحسبش من وقت الإيصال ولا من وقت وصول المبلغ.",
  },
  "ar-MSA": {
    title: "ملخص مراجعة التحويل",
    order: "مرجع الطلب",
    amount: "قيمة الطلب",
    method: "طريقة التحويل",
    bank: "تحويل بنكي",
    instapay: "إنستاباي",
    receiptTime: "وقت استلام الإيصال",
    arrivalTime: "وقت وصول المبلغ",
    arrivalUnknown: "وقت وصول المبلغ غير مؤكد بعد",
    cutoff: "آخر موعد لرفع الإيصال",
    state: "حالة المراجعة",
    needsMatch: "بحاجة إلى مطابقة",
    ambiguous: "المطابقة غير واضحة",
    matched: "الحركة مطابقة، وما زالت بحاجة إلى اعتماد",
    pictureAlone: "صورة الإيصال وحدها لا تثبت وصول المال.",
    match: "طابق المبلغ والعملة والحركة الفريدة في الحساب قبل أي قرار.",
    termsHeld: "السعر والخصم الأصليان محفوظان لهذه المراجعة.",
    periodStart: "مدة الاشتراك لا تُحسب من وقت الإيصال ولا من وقت وصول المبلغ.",
  },
  "ar-Gulf": {
    title: "ملخص مراجعة التحويل",
    order: "مرجع الطلب",
    amount: "قيمة الطلب",
    method: "طريقة التحويل",
    bank: "تحويل بنكي",
    instapay: "إنستاباي",
    receiptTime: "وقت استلام الإيصال",
    arrivalTime: "وقت وصول المبلغ",
    arrivalUnknown: "وقت وصول المبلغ للحين مو مؤكد",
    cutoff: "آخر موعد لرفع الإيصال",
    state: "حالة المراجعة",
    needsMatch: "يحتاج مطابقة",
    ambiguous: "المطابقة مو واضحة",
    matched: "الحركة مطابقة، وللحين تحتاج اعتماد",
    pictureAlone: "صورة الإيصال لحالها ما تثبت إن المبلغ وصل.",
    match: "طابق المبلغ والعملة والحركة الفريدة في الحساب قبل أي قرار.",
    termsHeld: "السعر والخصم الأصليين محفوظين لهذه المراجعة.",
    periodStart: "مدة الاشتراك ما تنحسب من وقت الإيصال ولا من وقت وصول المبلغ.",
  },
  en: {
    title: "Transfer review summary",
    order: "Order reference",
    amount: "Order amount",
    method: "Transfer method",
    bank: "Bank transfer",
    instapay: "InstaPay",
    receiptTime: "Receipt received at",
    arrivalTime: "Money arrived at",
    arrivalUnknown: "The time the money arrived is not confirmed yet",
    cutoff: "Upload the receipt by",
    state: "Review state",
    needsMatch: "Needs matching",
    ambiguous: "Match unclear",
    matched: "The entry matches and still needs approval",
    pictureAlone: "The receipt picture alone does not prove the money arrived.",
    match:
      "Match the amount, the currency and the unique entry in the account before any decision.",
    termsHeld: "The original price and discount are held for this review.",
    periodStart:
      "The subscription period is not counted from the receipt time or from the time the money arrived.",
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
      <TransferReviewSummary
        contextKey={("contextKey" in now ? now.contextKey : "ctx-a") as string}
        result={("result" in now ? now.result : result) as TransferReviewSummaryResult}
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

describe.each(SUPPORTED_LOCALES)("TransferReviewSummary in %s", (locale) => {
  const text = words[locale];

  it("shows every value under its label, as it came, with the standing reminder", () => {
    const { container } = show({ locale });
    const region = screen.getByRole("region", { name: text.title });
    expect(region).toHaveAttribute("dir", LOCALE_META[locale].dir);
    expect(screen.getAllByRole("term").map((term) => term.textContent)).toEqual([
      text.order,
      text.amount,
      text.method,
      text.receiptTime,
      text.arrivalTime,
      text.cutoff,
      text.state,
    ]);
    expect(under(text.order).textContent).toBe(result.orderText);
    expect(under(text.amount).textContent).toBe(result.amountText);
    expect(under(text.method).textContent).toBe(text.bank);
    expect(under(text.receiptTime).textContent).toBe(result.receiptTimeText);
    expect(under(text.cutoff).textContent).toBe(result.cutoffText);
    expect(under(text.state).textContent).toBe(text.needsMatch);
    expect(screen.getByRole("note").textContent).toBe(
      text.pictureAlone + text.match + text.periodStart,
    );
    expect(container.textContent).not.toContain(text.termsHeld);
  });

  it.each(["needsMatch", "ambiguous", "matched"] as const)(
    "words the '%s' state as given, and always keeps the reminder",
    (reviewState) => {
      show({ locale, result: { ...result, reviewState, method: "instapay" } });
      expect(under(text.state).textContent).toBe(text[reviewState]);
      expect(under(text.method).textContent).toBe(text.instapay);
      expect(screen.getByRole("note").textContent).toBe(
        text.pictureAlone + text.match + text.periodStart,
      );
    },
  );

  it("confirms the original price and discount are held only on a clear yes", () => {
    const { container, again } = show({ locale, result: { ...result, originalTermsHeld: true } });
    expect(screen.getByText(text.termsHeld)).toBeInTheDocument();
    again({ result: { ...result, originalTermsHeld: false, reviewState: "matched" } });
    expect(container.textContent).not.toContain(text.termsHeld);
  });

  it("claims no activation or approval, and names no zone or account of its own", () => {
    const own = Object.values(text).join(" ");
    expect(own).not.toMatch(
      /[0-9٠-٩@]|القاهرة|Cairo|توقيت|approved|activated|is active|اتفعّل|مفعّل|تم التفعيل|تم الاعتماد|موافق|IBAN|EGP|USD/i,
    );
  });

  it("keeps digits apart from the Arabic around them", () => {
    show({ locale });
    for (const label of [text.order, text.amount, text.receiptTime, text.cutoff, text.state]) {
      expect(under(label).tagName).toBe("BDI");
      expect(under(label).className).toContain("[unicode-bidi:isolate]");
    }
    expect(under(text.order)).toHaveAttribute("dir", "ltr");
    expect(under(text.amount)).not.toHaveAttribute("dir");
    expect(under(text.receiptTime)).not.toHaveAttribute("dir");
  });

  it.each(["EGP", "USD"])(
    "shows a real formatter's %s amount and times, marks kept",
    (currency) => {
      const amountText = new Intl.NumberFormat(tags[locale], {
        style: "currency",
        currency,
      }).format(0);
      const time = (hour: number) =>
        new Intl.DateTimeFormat(tags[locale], {
          timeZone: "Africa/Cairo",
          dateStyle: "medium",
          timeStyle: "short",
        }).format(new Date(Date.UTC(2000, 0, 1, hour, 0)));
      const given = { ...result, amountText, receiptTimeText: time(8), cutoffText: time(10) };
      show({ locale, result: given });
      expect(under(text.amount).textContent).toBe(amountText);
      expect(under(text.receiptTime).textContent).toBe(given.receiptTimeText);
      expect(under(text.cutoff).textContent).toBe(given.cutoffText);
      expect(/[\u200e\u200f]/.test(amountText + given.cutoffText)).toBe(locale !== "en");
    },
  );
});

describe("TransferReviewSummary", () => {
  it("offers nothing to press, open, type or approve", () => {
    const { container } = show({ result: { ...result, originalTermsHeld: true } });
    expect(container.querySelector("a, button, form, input, textarea, select, img")).toBeNull();
    expect(container.querySelector("[onclick], [contenteditable], [tabindex], [href]")).toBeNull();
  });

  it.each<[string, Setup]>([
    ["no answer", { result: null }],
    ["a missing answer", { result: undefined }],
    ["an answer that is a text", { result: "matched" }],
    ["an answer for another context", { result: { ...result, contextKey: "ctx-b" } }],
    ["an answer without a context", { result: { ...result, contextKey: undefined } }],
    ["an empty context", { contextKey: " ", result: { ...result, contextKey: " " } }],
    ["a context that is no text", { contextKey: 7, result: { ...result, contextKey: 7 } }],
    ["no way", { result: { ...result, method: undefined } }],
    ["a card", { result: { ...result, method: "card" } }],
    ["a way from the copy's own parts", { result: { ...result, method: "toString" } }],
    ["no state", { result: { ...result, reviewState: undefined } }],
    ["a state it does not know", { result: { ...result, reviewState: "approved" } }],
    ["a state from the copy's own parts", { result: { ...result, reviewState: "constructor" } }],
    ["no word on the terms", { result: { ...result, originalTermsHeld: undefined } }],
    ["a word on the terms that is a text", { result: { ...result, originalTermsHeld: "true" } }],
    ["a word on the terms that is a number", { result: { ...result, originalTermsHeld: 1 } }],
    ["no order reference", { result: { ...result, orderText: undefined } }],
    ["a blank order reference", { result: { ...result, orderText: " " } }],
    ["an order reference with a mark", { result: { ...result, orderText: "\u200fTEST" } }],
    ["no amount", { result: { ...result, amountText: null } }],
    ["an amount that is a number", { result: { ...result, amountText: 0 } }],
    ["an amount of marks only", { result: { ...result, amountText: "\u200f" } }],
    ["an amount turned around", { result: { ...result, amountText: "00\u202e SAMPLE" } }],
    ["no receipt time", { result: { ...result, receiptTimeText: undefined } }],
    ["a receipt time that is a date", { result: { ...result, receiptTimeText: new Date(0) } }],
    ["a receipt time with a line break", { result: { ...result, receiptTimeText: "A\nB" } }],
    ["no last moment", { result: { ...result, cutoffText: "" } }],
    ["a last moment with an isolate mark", { result: { ...result, cutoffText: "\u2067A\u2069" } }],
    ["a last moment too long to be one", { result: { ...result, cutoffText: "A".repeat(201) } }],
  ])("shows nothing at all for %s", (_, setup) => {
    const { container } = show(setup);
    expect(container).toBeEmptyDOMElement();
  });

  it("drops everything as soon as the context changes", () => {
    const { container, again } = show();
    again({ contextKey: "ctx-b" });
    expect(container).toBeEmptyDOMElement();
    again({ contextKey: "ctx-b", result: { ...result, contextKey: "ctx-b", orderText: "TEST-B" } });
    expect(container.textContent).toContain("TEST-B");
    expect(container.textContent).not.toContain(result.orderText);
  });

  it("lets long values wrap, with no fixed width or cut", () => {
    const { container } = show({ result: { ...result, orderText: "TEST".repeat(20) } });
    expect(under(words.en.order).className).toContain("break-all");
    expect(
      container.querySelector(".truncate, .whitespace-nowrap, [class*='w-['], .overflow-hidden"),
    ).toBeNull();
  });
});

describe.each(SUPPORTED_LOCALES)("TransferReviewSummary on matching and times, in %s", (locale) => {
  const text = words[locale];

  it("words a matched entry as still needing approval, and no other state mentions approval", () => {
    show({ locale, result: { ...result, reviewState: "matched" } });
    expect(under(text.state).textContent).toBe(text.matched);
    expect(text.matched).toMatch(
      /محتاجة اعتماد|بحاجة إلى اعتماد|تحتاج اعتماد|still needs approval/,
    );
    expect(`${text.needsMatch} ${text.ambiguous}`).not.toMatch(/اعتماد|approv/i);
  });

  it("says the money's arrival is not confirmed when the server gives no time for it", () => {
    show({ locale });
    expect(under(text.arrivalTime).textContent).toBe(text.arrivalUnknown);
    expect(under(text.receiptTime).textContent).toBe(result.receiptTimeText);
  });

  it("shows the arrival time as given, apart from the receipt's", () => {
    show({ locale, result: { ...result, arrivalTimeText: "\u200fARRIVAL DAY\u200f, 00:00" } });
    expect(under(text.arrivalTime).textContent).toBe("\u200fARRIVAL DAY\u200f, 00:00");
    expect(under(text.receiptTime).textContent).toBe(result.receiptTimeText);
    expect(under(text.arrivalTime)).not.toHaveAttribute("dir");
  });

  it("says what the subscription period is not counted from, and promises no start", () => {
    show({ locale, result: { ...result, reviewState: "matched", arrivalTimeText: "ARRIVAL DAY" } });
    expect(screen.getByRole("note").textContent).toContain(text.periodStart);
    expect(text.periodStart).toMatch(/وقت الإيصال|the receipt time/);
    expect(text.periodStart).toMatch(/وقت وصول المبلغ|the money arrived/);
    // With an earlier balance the start may differ, so no start is named at all.
    expect(text.periodStart).not.toMatch(/تبدأ|بتبدأ|التفعيل|starts|activation/i);
    expect(`${text.periodStart} ${text.arrivalUnknown}`).not.toMatch(/[0-9٠-٩]/);
  });
});

describe("TransferReviewSummary arrival time", () => {
  it.each<[string, unknown]>([
    ["left out", undefined],
    ["null", null],
    ["empty", ""],
    ["blank", "   "],
  ])("is not confirmed when %s, whatever the state and the other times", (_, arrivalTimeText) => {
    for (const reviewState of ["needsMatch", "ambiguous", "matched"] as const) {
      show({ result: { ...result, reviewState, arrivalTimeText } });
      expect(under(words.en.arrivalTime).textContent).toBe(words.en.arrivalUnknown);
      expect(under(words.en.state).textContent).toBe(words.en[reviewState]);
      cleanup();
    }
  });

  it.each<[string, unknown]>([
    ["a number", 0],
    ["a date", new Date(0)],
    ["a yes", true],
    ["marks only", "\u200f\u200e"],
    ["turned around", "A\u202eB"],
    ["with a line break", "A\nB"],
    ["too long to be a time", "A".repeat(201)],
  ])("hides the whole summary when it is given as %s", (_, arrivalTimeText) => {
    const { container } = show({ result: { ...result, arrivalTimeText } });
    expect(container).toBeEmptyDOMElement();
  });

  it("still offers nothing to press", () => {
    const { container } = show({ result: { ...result, arrivalTimeText: "ARRIVAL DAY" } });
    expect(container.querySelector("a, button, form, input, select, textarea")).toBeNull();
  });
});
