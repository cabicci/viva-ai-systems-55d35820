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
    choose: "اختار ملف الإيصال",
    none: "لسه ما اخترتش ملف.",
    closed: "مهلة رفع الإيصال للطلب ده انتهت.",
    closedAsk: "حوّلت فعلًا؟",
    notTransferred: "ما حوّلتش",
    transferredHelp: "حوّلت فعلًا، محتاج مساعدة",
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
    choose: "اختر ملف الإيصال",
    none: "لم تختر ملفًا بعد.",
    closed: "انتهت مهلة رفع الإيصال لهذا الطلب.",
    closedAsk: "هل حوّلت بالفعل؟",
    notTransferred: "لم أحوّل",
    transferredHelp: "حوّلت بالفعل وأحتاج مساعدة",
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
    choose: "اختر ملف الإيصال",
    none: "للحين ما اخترت ملف.",
    closed: "مهلة رفع الإيصال لهذا الطلب انتهت.",
    closedAsk: "حوّلت فعلًا؟",
    notTransferred: "ما حوّلت",
    transferredHelp: "حوّلت فعلًا، أحتاج مساعدة",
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
    choose: "Choose the receipt file",
    none: "No file chosen yet.",
    closed: "The time to upload the receipt for this order has ended.",
    closedAsk: "Did you make the transfer?",
    notTransferred: "I did not transfer",
    transferredHelp: "I did transfer and need help",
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

type Setup = {
  locale?: SupportedLocale;
  contextKey?: unknown;
  result?: unknown;
  /** Which of the two optional answers the parent offers; both by default. */
  offers?: readonly ("leave" | "help")[];
  /** Whether the parent offers a change of way; not by default. */
  change?: boolean;
  compact?: unknown;
};
function show(setup: Setup = {}) {
  const onSubmit = vi.fn<(file: File) => void>();
  const onCheck = vi.fn<() => void>();
  const onLeave = vi.fn<() => void>();
  const onHelp = vi.fn<() => void>();
  const onChangeMethod = vi.fn<() => void>();
  const page = (now: Setup) => (
    <LocaleProvider effectiveLocale={now.locale ?? "en"}>
      <TransferProofStep
        contextKey={("contextKey" in now ? now.contextKey : "ctx-a") as string}
        result={("result" in now ? now.result : result) as TransferProofResult}
        onSubmit={onSubmit}
        onCheck={onCheck}
        onLeave={(now.offers ?? ["leave", "help"]).includes("leave") ? onLeave : undefined}
        onHelp={(now.offers ?? ["leave", "help"]).includes("help") ? onHelp : undefined}
        onChangeMethod={now.change ? onChangeMethod : undefined}
        compact={now.compact as boolean}
      />
    </LocaleProvider>
  );
  const view = render(page(setup));
  return {
    onSubmit,
    onCheck,
    onLeave,
    onHelp,
    onChangeMethod,
    container: view.container,
    again: (next: Setup) => view.rerender(page({ ...setup, ...next })),
  };
}
const input = (container: HTMLElement) =>
  container.querySelector("input[type='file']") as HTMLInputElement;
const choose = (container: HTMLElement, file: File | null) =>
  fireEvent.change(input(container), { target: { files: file ? [file] : [] } });
const asking = ["awaitingReceipt", "clearerReceipt", "invalidFile", "replacementFailed"] as const;
const notAsking = ["inReview", "uploading", "uploadUnconfirmed", "receiptWindowClosed"] as const;

afterEach(cleanup);

describe.each(SUPPORTED_LOCALES)("TransferProofStep in %s", (locale) => {
  const text = words[locale];
  const send = () => screen.getByRole("button", { name: text.send });

  const pick = () => screen.getByRole("button", { name: text.choose });

  it("words the wait for a receipt with the transfer's own card, and asks for a file", () => {
    const { container } = show({ locale });
    expect(container.firstElementChild).toHaveAttribute("dir", LOCALE_META[locale].dir);
    expect(container.textContent).toContain(text.awaiting);
    expect(input(container)).toHaveAttribute("accept", "image/png,image/jpeg,application/pdf");
    expect(pick()).toHaveAccessibleDescription(`${text.hint} ${text.none}`);
    expect(pick()).toHaveAttribute("aria-disabled", "false");
    expect(send()).toHaveAttribute("aria-disabled", "true");
    expect(screen.getAllByRole("button")).toHaveLength(2);
  });

  it("opens the file dialog from a button in the learner's language, not the browser's", () => {
    const { container } = show({ locale });
    // The browser's own control, with its own words, is out of sight and out of the tab order.
    expect(input(container)).not.toBeVisible();
    expect(input(container)).toHaveAttribute("hidden");
    expect(input(container)).toHaveAttribute("tabindex", "-1");
    expect(screen.queryByLabelText(/./, { selector: "input" })).toBeNull();
    const open = vi.spyOn(input(container), "click");
    expect(pick().tagName).toBe("BUTTON");
    expect(pick()).not.toHaveAttribute("tabindex", "-1");
    expect(pick().className).toContain("min-h-11");
    fireEvent.click(pick());
    expect(open).toHaveBeenCalledTimes(1);
    choose(container, made("made-up.jpg", "image/jpeg"));
    expect(pick()).toHaveAccessibleDescription(`${text.hint} ${text.chosen} made-up.jpg`);
  });

  it("holds the choice and the send after the first press until the parent changes the state", () => {
    const { container, onSubmit, again } = show({ locale });
    const first = made("first-choice.png");
    choose(container, first);
    fireEvent.click(send());
    const open = vi.spyOn(input(container), "click");
    expect(pick()).toHaveAttribute("aria-disabled", "true");
    expect(send()).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(pick());
    expect(open).not.toHaveBeenCalled();
    // Even a file pushed into the hidden control changes nothing now.
    choose(container, made("second-choice.pdf", "application/pdf"));
    expect(container.textContent).toContain("first-choice.png");
    expect(container.textContent).not.toContain("second-choice.pdf");
    fireEvent.click(send());
    again({ locale, result });
    fireEvent.click(send());
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith(first);
    expect(container.textContent).toContain(text.sending);
    again({ result: { ...result, status: "invalidFile" } });
    expect(pick()).toHaveAttribute("aria-disabled", "false");
    expect(container.textContent).toContain(text.none);
  });

  it("says the time for the receipt has ended, with no upload and no payment", () => {
    const { container, onLeave, onHelp, onSubmit, onCheck } = show({
      locale,
      result: { ...result, status: "receiptWindowClosed" },
    });
    expect(screen.getByRole("region", { name: text.title })).toBeVisible();
    expect(screen.getByRole("status").textContent).toBe(text.closed);
    expect(input(container)).toBeNull();
    expect(screen.getByRole("group", { name: text.closedAsk })).toBeVisible();
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual([
      text.notTransferred,
      text.transferredHelp,
    ]);
    expect(container.textContent).toBe(
      text.title + text.closed + text.closedAsk + text.notTransferred + text.transferredHelp,
    );
    fireEvent.click(screen.getByRole("button", { name: text.notTransferred }));
    expect(onLeave.mock.calls).toEqual([[]]);
    expect(onHelp).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: text.transferredHelp }));
    expect(onHelp.mock.calls).toEqual([[]]);
    expect(onLeave).toHaveBeenCalledTimes(1);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(onCheck).not.toHaveBeenCalled();
  });

  it("does not ask the learner who made no transfer to pay or transfer now", () => {
    const { container } = show({ locale, result: { ...result, status: "receiptWindowClosed" } });
    const shown = container.textContent ?? "";
    expect(shown).not.toMatch(/pay|transfer now|transfer again|new order|start again/i);
    expect(shown).not.toMatch(/ادفع|تدفع|حوّل تاني|حوّل الآن|حوّل دلوقتي|طلب جديد|من جديد|ابدأ/);
    expect(shown).not.toMatch(/[0-9٠-٩]/);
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

  it.each<[string, Setup["offers"], string[]]>([
    ["only leaving", ["leave"], [words.en.notTransferred]],
    ["only help", ["help"], [words.en.transferredHelp]],
    ["neither", [], []],
  ])("offers what the parent gave after the time ended: %s", (_, offers, names) => {
    const { container } = show({ offers, result: { ...result, status: "receiptWindowClosed" } });
    expect(screen.queryAllByRole("button").map((button) => button.textContent)).toEqual(names);
    expect(container.textContent).toContain(words.en.closed);
    expect(screen.queryByRole("group") !== null).toBe(names.length > 0);
  });

  it("takes the size limit in its texts from the receipts' own limit", () => {
    const megabytes = String(RECEIPT_LIMIT / 1048576);
    const { container } = show();
    expect(words.en.hint).toContain(`up to ${megabytes} MB`);
    expect(container.textContent).toContain(words.en.hint);
    choose(container, made("made-up.gif", "image/gif"));
    expect(container.textContent).toContain(`up to ${megabytes} MB`);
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

const changeWords = {
  "ar-EG": {
    changeMethod: "ما حوّلتش وعايز أغيّر الطريقة",
    ifTransferred: "لو حوّلت فعلًا، ارفع إيصال نفس التحويل من هنا، وما تحوّلش تاني.",
  },
  "ar-MSA": {
    changeMethod: "لم أحوّل وأريد تغيير الطريقة",
    ifTransferred: "إذا كنت قد حوّلت بالفعل، فارفع إيصال التحويل نفسه من هنا، ولا تحوّل مرة أخرى.",
  },
  "ar-Gulf": {
    changeMethod: "ما حوّلت وأبي أغيّر الطريقة",
    ifTransferred: "لو حوّلت فعلًا، ارفع إيصال نفس التحويل من هنا، ولا تحوّل مرة ثانية.",
  },
  en: {
    changeMethod: "I did not transfer and want to change the payment method",
    ifTransferred:
      "If you did transfer, upload the receipt of that same transfer here, and do not transfer again.",
  },
} satisfies Record<SupportedLocale, object>;

describe.each(SUPPORTED_LOCALES)("TransferProofStep change of way in %s", (locale) => {
  const text = changeWords[locale];
  const change = () => screen.queryByRole("button", { name: text.changeMethod });

  it("offers it while a first receipt is awaited, and tells one who transferred what to do", () => {
    const { onChangeMethod, onSubmit, onLeave } = show({ locale, change: true });
    expect(change()).toHaveAccessibleDescription(text.ifTransferred);
    expect(change()).toHaveAttribute("aria-disabled", "false");
    expect(change()!.className).toContain("min-h-11");
    expect(change()!.className).toContain("whitespace-normal");
    expect(screen.getAllByRole("button")).toHaveLength(3);
    for (const told of [onChangeMethod, onSubmit, onLeave]) expect(told).not.toHaveBeenCalled();
  });

  it("asks the parent once, and changes or sends nothing itself", () => {
    const { onChangeMethod, onSubmit, onLeave, onHelp, onCheck } = show({ locale, change: true });
    fireEvent.click(change()!);
    fireEvent.click(change()!);
    expect(onChangeMethod).toHaveBeenCalledTimes(1);
    expect(onChangeMethod).toHaveBeenCalledWith();
    expect(change()).toHaveAttribute("aria-disabled", "true");
    for (const told of [onSubmit, onLeave, onHelp, onCheck]) expect(told).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: words[locale].choose })).toHaveAttribute(
      "aria-disabled",
      "false",
    );
  });

  it("goes away once a file is chosen, and the receipt can still be sent", () => {
    const { container, onChangeMethod, onSubmit } = show({ locale, change: true });
    const file = made("sample.png", "image/png");
    choose(container, file);
    expect(change()).toBeNull();
    expect(container.textContent).not.toContain(text.ifTransferred);
    fireEvent.click(screen.getByRole("button", { name: words[locale].send }));
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith(file);
    expect(change()).toBeNull();
    expect(onChangeMethod).not.toHaveBeenCalled();
  });

  it("says nothing of paying, and promises no money back", () => {
    expect(`${text.changeMethod} ${text.ifTransferred}`).not.toMatch(
      /[0-9٠-٩]|refund|money back|pay now|استرداد|استرجاع|ادفع/i,
    );
    expect(text.ifTransferred).toMatch(/نفس التحويل|التحويل نفسه|that same transfer/);
  });
});

describe("TransferProofStep change of way", () => {
  const text = changeWords.en;
  const change = () => screen.queryByRole("button", { name: text.changeMethod });

  it("is not there unless the parent offers it", () => {
    const { container } = show();
    expect(change()).toBeNull();
    expect(container.textContent).not.toContain(text.ifTransferred);
  });

  it.each([...asking.filter((status) => status !== "awaitingReceipt"), ...notAsking])(
    "is not offered in the '%s' state",
    (status) => {
      const { container } = show({ change: true, result: { ...result, status } });
      expect(change()).toBeNull();
      expect(container.textContent).not.toContain(text.ifTransferred);
    },
  );

  it.each<[string, Setup]>([
    ["an answer for another context", { result: { ...result, contextKey: "ctx-b" } }],
    ["a context that changed under it", { contextKey: "ctx-b" }],
    ["a way it does not know", { result: { ...result, method: "card" } }],
  ])("is not offered for %s", (_, setup) => {
    const { container } = show({ change: true, ...setup });
    expect(container).toBeEmptyDOMElement();
  });

  it("comes back when the chosen file is taken away or was not usable", () => {
    const { container, onChangeMethod } = show({ change: true });
    choose(container, made("sample.pdf", "application/pdf"));
    expect(change()).toBeNull();
    choose(container, null);
    expect(change()).toBeInTheDocument();
    choose(container, made("sample.txt", "text/plain"));
    expect(change()).toBeInTheDocument();
    expect(onChangeMethod).not.toHaveBeenCalled();
  });

  it("forgets the press when the context or the state changes", () => {
    const { again, onChangeMethod } = show({ change: true });
    fireEvent.click(change()!);
    again({ result: { ...result, status: "clearerReceipt" } });
    expect(change()).toBeNull();
    again({ result });
    expect(change()).toHaveAttribute("aria-disabled", "false");
    fireEvent.click(change()!);
    again({ contextKey: "ctx-b", result: { ...result, contextKey: "ctx-b" } });
    expect(change()).toHaveAttribute("aria-disabled", "false");
    expect(onChangeMethod).toHaveBeenCalledTimes(2);
  });

  it("keeps the answers for an ended time as they were", () => {
    const { onLeave, onChangeMethod } = show({
      change: true,
      result: { ...result, status: "receiptWindowClosed" },
    });
    fireEvent.click(screen.getByRole("button", { name: words.en.notTransferred }));
    expect(onLeave).toHaveBeenCalledTimes(1);
    expect(onChangeMethod).not.toHaveBeenCalled();
  });
});

const retryWords = {
  "ar-EG":
    "ما قدرناش نحفظ الإيصال. ارفع نفس الملف تاني عشان يفضل وقت الرفع الأول محفوظ. لو الملف مش معاك، اطلب مساعدة. ما تحوّلش تاني.",
  "ar-MSA":
    "تعذّر حفظ الإيصال. ارفع الملف نفسه مرة أخرى ليبقى وقت الرفع الأول محفوظًا. إذا لم يكن الملف معك فاطلب المساعدة. لا تحوّل مرة أخرى.",
  "ar-Gulf":
    "ما قدرنا نحفظ الإيصال. ارفع نفس الملف مرة ثانية عشان يبقى وقت الرفع الأول محفوظ. لو الملف مو معك، اطلب مساعدة. لا تحوّل مرة ثانية.",
  en: "We could not save the receipt. Upload the same file again so the first upload time is kept. If you do not have the file, ask for help. Do not transfer again.",
} satisfies Record<SupportedLocale, string>;
const retry = { ...result, status: "retrySameFile" } as TransferProofResult;

describe.each(SUPPORTED_LOCALES)(
  "TransferProofStep asking for the same file again, in %s",
  (locale) => {
    const text = words[locale];

    it("says the save failed and offers the file choice and its one send, nothing else", () => {
      const { container, onSubmit, onLeave, onHelp, onChangeMethod } = show({
        locale,
        change: true,
        result: retry,
      });
      expect(screen.getByRole("heading", { level: 2, name: text.title })).toBeInTheDocument();
      expect(container.textContent).toContain(retryWords[locale]);
      expect(screen.getAllByRole("button").map((each) => each.textContent)).toEqual([
        text.choose,
        text.send,
      ]);
      const file = made();
      choose(container, file);
      fireEvent.click(screen.getByRole("button", { name: text.send }));
      fireEvent.click(screen.getByRole("button", { name: text.send }));
      expect(onSubmit).toHaveBeenCalledExactlyOnceWith(file);
      for (const told of [onLeave, onHelp, onChangeMethod]) expect(told).not.toHaveBeenCalled();
    });

    it("asks for no payment and assumes nothing about the price or a discount", () => {
      expect(retryWords[locale]).not.toMatch(
        /[0-9٠-٩]|ادفع|الدفع|pay|خصم|discount|السعر|price|استرداد|refund/i,
      );
      expect(retryWords[locale]).toMatch(/ما تحوّلش تاني|لا تحوّل مرة|Do not transfer again/);
    });

    it("calls the file a receipt, not a picture, and sends one who cannot repeat it to help", () => {
      expect(retryWords[locale]).toMatch(/نحفظ الإيصال|حفظ الإيصال|save the receipt/);
      expect(retryWords[locale]).not.toMatch(/صورة|picture|image|photo/i);
      expect(retryWords[locale]).toMatch(/اطلب مساعدة|فاطلب المساعدة|ask for help/);
      expect(retryWords[locale]).toMatch(
        /الملف مش معاك|لم يكن الملف معك|الملف مو معك|do not have the file/,
      );
      // No word that another copy would be taken, or that any time would be changed.
      expect(retryWords[locale]).not.toMatch(
        /ملف تاني مختلف|نسخة|another copy|different file|هنعدّل|will be changed/i,
      );
    });
  },
);

describe("TransferProofStep asking for the same file again", () => {
  it("starts the keyboard on the file choice when the focus was lost with the screen before", () => {
    const { container, again } = show();
    choose(container, made());
    const send = screen.getByRole("button", { name: words.en.send });
    send.focus();
    fireEvent.click(send);
    again({ result: { ...result, status: "uploading" } });
    again({ result: retry });
    expect(screen.getByRole("button", { name: words.en.choose })).toHaveFocus();
    expect(screen.getByRole("button", { name: words.en.send })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(container.textContent).toContain(words.en.none);
  });

  it("does not take the focus from where the learner is", () => {
    const outside = document.createElement("button");
    document.body.append(outside);
    outside.focus();
    show({ result: retry });
    expect(outside).toHaveFocus();
    outside.remove();
  });

  it("takes no focus in the other states that ask for a file", () => {
    for (const status of asking) {
      const { container } = show({ result: { ...result, status } });
      expect(document.body).toHaveFocus();
      expect(container).not.toBeEmptyDOMElement();
      cleanup();
    }
  });

  it("shows nothing for another context", () => {
    const { container } = show({ contextKey: "ctx-b", result: retry });
    expect(container).toBeEmptyDOMElement();
  });
});

describe("TransferProofStep under compact instructions", () => {
  const change = () => screen.queryByRole("button", { name: changeWords.en.changeMethod });

  it("leaves out the line the instructions already say, and keeps the button", () => {
    const { container, onChangeMethod } = show({ change: true, compact: true });
    expect(container.textContent).not.toContain(changeWords.en.ifTransferred);
    expect(change()).not.toHaveAttribute("aria-describedby");
    fireEvent.click(change()!);
    expect(onChangeMethod).toHaveBeenCalledTimes(1);
  });

  it.each<[string, unknown]>([
    ["left out", undefined],
    ["a clear no", false],
    ["a text, not a yes", "true"],
  ])("keeps the line when compact is %s", (_, compact) => {
    const { container } = show({ change: true, compact });
    expect(container.textContent).toContain(changeWords.en.ifTransferred);
    expect(change()).toHaveAccessibleDescription(changeWords.en.ifTransferred);
  });

  it("changes nothing else in the step", () => {
    const { container } = show({ compact: true });
    expect(container.textContent).toContain(words.en.awaiting);
    expect(screen.getAllByRole("button")).toHaveLength(2);
  });
});

const mismatchWords = {
  "ar-EG":
    "الملف اللي وصل مختلف عن الأول. ارفع نفس الملف الأصلي. لو الملف مش معاك، اطلب مساعدة. ما تحوّلش تاني.",
  "ar-MSA":
    "الملف الذي وصل مختلف عن الأول. ارفع الملف الأصلي نفسه. إذا لم يكن الملف معك فاطلب المساعدة. لا تحوّل مرة أخرى.",
  "ar-Gulf":
    "الملف اللي وصل مختلف عن الأول. ارفع نفس الملف الأصلي. لو الملف مو معك، اطلب مساعدة. لا تحوّل مرة ثانية.",
  en: "The file that arrived is different from the first one. Upload the same original file. If you do not have the file, ask for help. Do not transfer again.",
} satisfies Record<SupportedLocale, string>;
const mismatched = { ...retry, originalFileMismatch: true } as TransferProofResult;

describe.each(SUPPORTED_LOCALES)(
  "TransferProofStep told the file was a different one, in %s",
  (locale) => {
    const text = words[locale];
    const firstLine = (whole: string) => whole.slice(0, whole.indexOf(".") + 1);

    it("says so in place of the failed-save line, and says the shared guidance once", () => {
      const { container } = show({ locale, change: true, result: mismatched });
      const shown = container.textContent ?? "";
      expect(shown).toContain(mismatchWords[locale]);
      expect(shown).not.toContain(firstLine(retryWords[locale]));
      expect(shown.split(firstLine(mismatchWords[locale]))).toHaveLength(2);
      expect(shown.split(/ما تحوّلش تاني|لا تحوّل مرة|Do not transfer again/)).toHaveLength(2);
      expect(shown.split(/اطلب مساعدة|فاطلب المساعدة|ask for help/)).toHaveLength(2);
      expect(screen.getAllByRole("status")[0]).toHaveTextContent(mismatchWords[locale]);
    });

    it("still offers only the file choice and its one send", () => {
      const { container, onSubmit, onLeave, onHelp, onChangeMethod } = show({
        locale,
        change: true,
        result: mismatched,
      });
      expect(screen.getAllByRole("button").map((each) => each.textContent)).toEqual([
        text.choose,
        text.send,
      ]);
      const file = made();
      choose(container, file);
      fireEvent.click(screen.getByRole("button", { name: text.send }));
      expect(onSubmit).toHaveBeenCalledExactlyOnceWith(file);
      for (const told of [onLeave, onHelp, onChangeMethod]) expect(told).not.toHaveBeenCalled();
    });

    it("promises nothing about times, proof, price or another copy", () => {
      expect(mismatchWords[locale]).not.toMatch(
        /[0-9٠-٩]|وقت|time|خصم|discount|السعر|price|ادفع|pay|نسخة|another copy|هنقبل|accept/i,
      );
    });
  },
);

describe("TransferProofStep told the file was a different one", () => {
  it.each<[string, unknown]>([
    ["left out", undefined],
    ["a clear no", false],
    ["a text, not a yes", "true"],
    ["a number", 1],
  ])("keeps the failed-save line when the word is %s", (_, originalFileMismatch) => {
    const { container } = show({ result: { ...retry, originalFileMismatch } });
    expect(container.textContent).toContain(retryWords.en);
    expect(container.textContent).not.toContain("different from the first one");
  });

  it("works nothing out from the chosen file's name", () => {
    const { container } = show({ result: retry });
    choose(container, made("another-name.pdf", "application/pdf"));
    expect(container.textContent).toContain(retryWords.en);
    expect(container.textContent).not.toContain("different from the first one");
  });

  it.each([...asking, ...notAsking])("ignores the word in the '%s' state", (status) => {
    const { container } = show({ result: { ...result, status, originalFileMismatch: true } });
    expect(container.textContent).not.toContain("different from the first one");
    expect(container).not.toBeEmptyDOMElement();
  });

  it("shows nothing for another context", () => {
    const { container } = show({ contextKey: "ctx-b", result: mismatched });
    expect(container).toBeEmptyDOMElement();
  });

  it("opens the file choice again when the word arrives after a send", () => {
    const { container, again, onSubmit } = show({ result: retry });
    choose(container, made());
    const send = screen.getByRole("button", { name: words.en.send });
    send.focus();
    fireEvent.click(send);
    again({ result: mismatched });
    expect(container.textContent).toContain(mismatchWords.en);
    expect(container.textContent).toContain(words.en.none);
    expect(screen.getByRole("button", { name: words.en.choose })).toHaveFocus();
    choose(container, made());
    fireEvent.click(screen.getByRole("button", { name: words.en.send }));
    expect(onSubmit).toHaveBeenCalledTimes(2);
  });
});
