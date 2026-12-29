import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RECEIPT_LIMIT } from "@/lib/commerce/receipts";
import { LocaleProvider } from "@/lib/locale/locale-context";
import { LOCALE_META, SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import { TransferProofStep, type TransferProofResult } from "./TransferProofStep";

// Invented contexts and empty made-up files; no real learner, transfer, receipt or account.
const result: TransferProofResult = {
  contextKey: "ctx-a",
  method: "bank",
  status: "awaitingReceipt",
};
const words = {
  "ar-EG": {
    title: "إيصال التحويل",
    choose: "اختار صورة الإيصال",
    hint: "PNG أو JPEG أو PDF، لحد ٥ ميجابايت.",
    chosen: "الملف المختار:",
    send: "ابعت الإيصال",
    unusable: "الملف ده ما ينفعش. اختار PNG أو JPEG أو PDF لحد ٥ ميجابايت.",
    sending: "بنبعت الإيصال.",
    unconfirmed: "مش متأكدين إن الإيصال وصل. ما تبعتوش تاني، وما تحوّلش تاني.",
    check: "راجع حالة الإيصال",
    refused: "الملف اللي اتبعت ما اتقبلش. اختار PNG أو JPEG أو PDF لحد ٥ ميجابايت.",
    notReplaced: "ما قدرناش نبدّل الإيصال.",
    previousStored: "الإيصال السابق لسه محفوظ.",
    awaiting: "مستنيين ترفع صورة إيصال التحويل.",
    review: "في انتظار مراجعة التحويل",
    clearer: "محتاجين صورة أوضح لإيصال نفس التحويل.",
  },
  "ar-MSA": {
    title: "إيصال التحويل",
    choose: "اختر صورة الإيصال",
    hint: "PNG أو JPEG أو PDF، حتى ٥ ميجابايت.",
    chosen: "الملف المختار:",
    send: "أرسل الإيصال",
    unusable: "هذا الملف غير مناسب. اختر PNG أو JPEG أو PDF حتى ٥ ميجابايت.",
    sending: "جارٍ إرسال الإيصال.",
    unconfirmed: "لم نتأكد من وصول الإيصال. لا ترسله مرة أخرى، ولا تحوّل مرة أخرى.",
    check: "راجع حالة الإيصال",
    refused: "لم يُقبل الملف المرسل. اختر PNG أو JPEG أو PDF حتى ٥ ميجابايت.",
    notReplaced: "تعذّر استبدال الإيصال.",
    previousStored: "الإيصال السابق ما زال محفوظًا.",
    awaiting: "ننتظر رفع صورة إيصال التحويل.",
    review: "في انتظار مراجعة التحويل",
    clearer: "نحتاج صورة أوضح لإيصال التحويل نفسه.",
  },
  "ar-Gulf": {
    title: "إيصال التحويل",
    choose: "اختر صورة الإيصال",
    hint: "PNG أو JPEG أو PDF، لين ٥ ميجابايت.",
    chosen: "الملف المختار:",
    send: "ارسل الإيصال",
    unusable: "هذا الملف ما ينفع. اختر PNG أو JPEG أو PDF لين ٥ ميجابايت.",
    sending: "نرسل الإيصال.",
    unconfirmed: "مو متأكدين إن الإيصال وصل. لا ترسله مرة ثانية، ولا تحوّل مرة ثانية.",
    check: "راجع حالة الإيصال",
    refused: "الملف المرسل ما انقبل. اختر PNG أو JPEG أو PDF لين ٥ ميجابايت.",
    notReplaced: "ما قدرنا نبدّل الإيصال.",
    previousStored: "الإيصال السابق للحين محفوظ.",
    awaiting: "ننتظر ترفع صورة إيصال التحويل.",
    review: "في انتظار مراجعة التحويل",
    clearer: "نحتاج صورة أوضح لإيصال نفس التحويل.",
  },
  en: {
    title: "Transfer receipt",
    choose: "Choose the receipt picture",
    hint: "PNG, JPEG or PDF, up to 5 MB.",
    chosen: "Chosen file:",
    send: "Send the receipt",
    unusable: "This file cannot be used. Choose a PNG, JPEG or PDF up to 5 MB.",
    sending: "Sending the receipt.",
    unconfirmed:
      "We are not sure the receipt arrived. Do not send it again, and do not transfer again.",
    check: "Check the receipt status",
    refused: "The file that was sent was not accepted. Choose a PNG, JPEG or PDF up to 5 MB.",
    notReplaced: "We could not replace the receipt.",
    previousStored: "The earlier receipt is still stored.",
    awaiting: "We are waiting for you to upload the transfer receipt.",
    review: "Awaiting transfer review",
    clearer: "We need a clearer picture of the receipt for the same transfer.",
  },
} satisfies Record<SupportedLocale, object>;

/** A made-up file of a given size and label; its bytes are zeros and are never read. */
const made = (name = "made-up.png", type = "image/png", size = 64) =>
  new File([new Uint8Array(size)], name, { type });

type Setup = { locale?: SupportedLocale; contextKey?: unknown; result?: unknown };
function show(setup: Setup = {}) {
  const onSubmit = vi.fn<(file: File) => void>();
  const onCheck = vi.fn<() => void>();
  const page = (now: Setup) => (
    <LocaleProvider effectiveLocale={now.locale ?? "en"}>
      <TransferProofStep
        contextKey={("contextKey" in now ? now.contextKey : "ctx-a") as string}
        result={("result" in now ? now.result : result) as TransferProofResult}
        onSubmit={onSubmit}
        onCheck={onCheck}
      />
    </LocaleProvider>
  );
  const view = render(page(setup));
  return {
    onSubmit,
    onCheck,
    container: view.container,
    again: (next: Setup) => view.rerender(page({ ...setup, ...next })),
  };
}
const input = (container: HTMLElement) =>
  container.querySelector("input[type='file']") as HTMLInputElement;
const choose = (container: HTMLElement, file: File | null) =>
  fireEvent.change(input(container), { target: { files: file ? [file] : [] } });
const asking = ["awaitingReceipt", "clearerReceipt", "invalidFile", "replacementFailed"] as const;
const notAsking = ["inReview", "uploading", "uploadUnconfirmed"] as const;

afterEach(cleanup);

describe.each(SUPPORTED_LOCALES)("TransferProofStep in %s", (locale) => {
  const text = words[locale];
  const send = () => screen.getByRole("button", { name: text.send });

  it("words the wait for a receipt with the transfer's own card, and asks for a file", () => {
    const { container } = show({ locale });
    expect(container.firstElementChild).toHaveAttribute("dir", LOCALE_META[locale].dir);
    expect(container.textContent).toContain(text.awaiting);
    expect(screen.getByLabelText(text.choose)).toBe(input(container));
    expect(input(container)).toHaveAttribute("accept", "image/png,image/jpeg,application/pdf");
    expect(input(container)).toHaveAccessibleDescription(text.hint);
    expect(send()).toHaveAttribute("aria-disabled", "true");
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });

  it("hands the chosen file to the parent once, and says it is being sent", () => {
    const { container, onSubmit, onCheck } = show({ locale });
    fireEvent.click(send());
    expect(onSubmit).not.toHaveBeenCalled();
    const file = made();
    choose(container, file);
    expect(container.textContent).toContain(`${text.chosen} made-up.png`);
    expect(send()).toHaveAttribute("aria-disabled", "false");
    fireEvent.click(send());
    fireEvent.click(send());
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith(file);
    expect(send()).toHaveAttribute("aria-disabled", "true");
    expect(container.textContent).toContain(text.sending);
    expect(onCheck).not.toHaveBeenCalled();
  });

  it("refuses a file of another kind or size on the spot, without sending it", () => {
    const { container, onSubmit } = show({ locale });
    for (const bad of [
      made("made-up.gif", "image/gif"),
      made("made-up.txt", "text/plain"),
      made("made-up", ""),
      made("made-up.png", "image/png", 7),
      made("made-up.pdf", "application/pdf", RECEIPT_LIMIT + 1),
    ]) {
      choose(container, bad);
      expect(container.textContent).toContain(text.unusable);
      expect(container.textContent).not.toContain(text.chosen);
      fireEvent.click(send());
    }
    expect(onSubmit).not.toHaveBeenCalled();
    choose(container, made("made-up.pdf", "application/pdf", RECEIPT_LIMIT));
    expect(container.textContent).not.toContain(text.unusable);
    fireEvent.click(send());
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("shows the review card alone while the receipt is looked at", () => {
    const { container } = show({
      locale,
      result: { ...result, status: "inReview", termsHeld: true },
    });
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent(text.review);
    expect(input(container)).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("asks for a clearer picture of the same transfer, with the picker", () => {
    const { container } = show({ locale, result: { ...result, status: "clearerReceipt" } });
    expect(container.textContent).toContain(text.clearer);
    expect(input(container)).not.toBeNull();
  });

  it("says the receipt is being sent, with nothing to choose or press", () => {
    const { container } = show({ locale, result: { ...result, status: "uploading" } });
    expect(screen.getByRole("region", { name: text.title })).toBeVisible();
    expect(screen.getByRole("status").textContent).toBe(text.sending);
    expect(input(container)).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("offers only a check of the receipt's status when the send is in doubt", () => {
    const { container, onCheck, onSubmit } = show({
      locale,
      result: { ...result, status: "uploadUnconfirmed" },
    });
    expect(screen.getByRole("status").textContent).toBe(text.unconfirmed);
    expect(input(container)).toBeNull();
    expect(screen.getAllByRole("button")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: text.check }));
    expect(onCheck.mock.calls).toEqual([[]]);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(container.textContent).toBe(text.title + text.unconfirmed + text.check);
  });

  it("says the sent file was not accepted and lets another be chosen", () => {
    const { container, onSubmit } = show({ locale, result: { ...result, status: "invalidFile" } });
    expect(screen.getAllByRole("status")[0].textContent).toBe(text.refused);
    choose(container, made("made-up.jpg", "image/jpeg"));
    fireEvent.click(send());
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("says the earlier receipt is still stored only on the parent's word", () => {
    const failed = { ...result, status: "replacementFailed" } as const;
    const { container, again } = show({ locale, result: { ...failed, previousStored: true } });
    expect(screen.getAllByRole("status")[0].textContent).toBe(
      text.notReplaced + text.previousStored,
    );
    expect(input(container)).not.toBeNull();
    for (const previousStored of [false, undefined, null, "true", 1]) {
      again({ result: { ...failed, previousStored } });
      expect(screen.getAllByRole("status")[0].textContent).toBe(text.notReplaced);
    }
    for (const status of ["uploading", "uploadUnconfirmed", "invalidFile", "awaitingReceipt"]) {
      again({ result: { ...result, status, previousStored: true } });
      expect(container.textContent).not.toContain(text.previousStored);
    }
  });

  it.each([...asking, ...notAsking])("never says a payment was made in '%s'", (status) => {
    const { container } = show({ locale, result: { ...result, status } });
    const shown = container.textContent ?? "";
    expect(shown).not.toMatch(/payment received|paid|approved|is active|pay now/i);
    expect(shown).not.toMatch(/تم الدفع|اتدفع|دفعت|استلمنا التحويل|وصل التحويل|تم التفعيل|ادفع/);
    expect(container.querySelector("a, form, img")).toBeNull();
  });
});

describe("TransferProofStep", () => {
  const send = () => screen.getByRole("button", { name: words.en.send });

  it.each<[string, Setup]>([
    ["no answer", { result: null }],
    ["a missing answer", { result: undefined }],
    ["an answer that is a text", { result: "uploading" }],
    ["an answer for another context", { result: { ...result, contextKey: "ctx-b" } }],
    ["an answer without a context", { result: { method: "bank", status: "uploading" } }],
    ["an empty context", { contextKey: "", result: { ...result, contextKey: "" } }],
    ["a context that is no text", { contextKey: 7, result: { ...result, contextKey: 7 } }],
    ["no method", { result: { ...result, method: undefined } }],
    ["a method it does not know", { result: { ...result, method: "card" } }],
    ["no state", { result: { ...result, status: undefined } }],
    ["a state it does not know", { result: { ...result, status: "paid" } }],
    ["a state of approval", { result: { ...result, status: "approved" } }],
    ["a state from the list's own parts", { result: { ...result, status: "length" } }],
    ["a state that is no text", { result: { ...result, status: 1 } }],
  ])("shows nothing for %s", (_, setup) => {
    const { container, onSubmit, onCheck } = show(setup);
    expect(container).toBeEmptyDOMElement();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(onCheck).not.toHaveBeenCalled();
  });

  it("drops the chosen file and its name when the context changes", () => {
    const { container, again, onSubmit } = show();
    choose(container, made("first-choice.png"));
    expect(container.textContent).toContain("first-choice.png");
    again({ contextKey: "ctx-b" });
    expect(container).toBeEmptyDOMElement();
    again({ contextKey: "ctx-b", result: { ...result, contextKey: "ctx-b" } });
    expect(container.textContent).not.toContain("first-choice.png");
    expect(send()).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(send());
    expect(onSubmit).not.toHaveBeenCalled();
    expect(input(container).files?.length ?? 0).toBe(0);
  });

  it("drops the chosen file when the state changes, even back to the same one", () => {
    const { container, again, onSubmit } = show();
    choose(container, made("first-choice.png"));
    again({ result: { ...result, status: "uploading" } });
    again({ result });
    expect(container.textContent).not.toContain("first-choice.png");
    fireEvent.click(send());
    again({ result: { ...result, status: "invalidFile" } });
    expect(container.textContent).not.toContain("first-choice.png");
    fireEvent.click(send());
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("lets the learner choose again after a send that changed nothing", () => {
    const { container, onSubmit } = show();
    choose(container, made("first-choice.png"));
    fireEvent.click(send());
    const second = made("second-choice.pdf", "application/pdf");
    choose(container, second);
    expect(send()).toHaveAttribute("aria-disabled", "false");
    fireEvent.click(send());
    expect(onSubmit).toHaveBeenLastCalledWith(second);
    expect(onSubmit).toHaveBeenCalledTimes(2);
  });

  it("clears the choice when the learner cancels the file dialog", () => {
    const { container, onSubmit } = show();
    choose(container, made());
    choose(container, null);
    expect(container.textContent).not.toContain(words.en.chosen);
    fireEvent.click(send());
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("reads nothing from the file: only its label and size are looked at", () => {
    const file = made();
    const readers = (["arrayBuffer", "text", "stream", "slice"] as const).filter(
      (reader) => typeof file[reader] === "function",
    );
    expect(readers.length).toBeGreaterThan(0);
    const spies = readers.map((reader) => vi.spyOn(file, reader));
    const { container, onSubmit } = show();
    choose(container, file);
    fireEvent.click(send());
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith(file);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });

  it("passes the held-terms word through to the review card only", () => {
    const { container } = show({ result: { ...result, status: "inReview", termsHeld: true } });
    expect(container.textContent).toContain("are held until we review the transfer");
  });

  it("lets long file names wrap on a narrow screen and sets no fixed width", () => {
    const { container } = show();
    choose(container, made(`${"long-made-up-name-".repeat(12)}.png`));
    expect(container.querySelector("bdi")).toHaveTextContent(/long-made-up-name-/);
    expect(
      container.querySelector(".whitespace-nowrap, .truncate, [class*='w-['], [class*='min-w-[']"),
    ).toBeNull();
    expect(send().className).toContain("min-h-11");
  });
});
