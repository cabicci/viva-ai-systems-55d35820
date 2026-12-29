import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "@/lib/locale/locale-context";
import { LOCALE_META, SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import { OpenCourseOrders, type OpenCourseOrder } from "./OpenCourseOrders";

const words = {
  "ar-EG": {
    title: "طلباتك السابقة",
    loading: "بنجيب طلباتك، استنى لحظة.",
    failed: "معرفناش نعرض طلباتك دلوقتي. جرّب تاني بعد شوية.",
    empty: "مفيش طلبات مستنية منك حاجة.",
    accepted: "طلب مقبول",
    pending: "طلب بنراجعه",
    until: "مهلة الطلب لحد",
    open: "افتح الطلب",
    opening: "بنفتح الطلب، استنى لحظة.",
    openFailed: "الطلب ما اتفتحش. تقدر تجرّب تاني.",
    hidden: "عندك طلب بنراجعه ومش هنقدر نعرض تفاصيله هنا.",
    help: "تواصل معانا",
    second: "الطلب رقم 2",
  },
  "ar-MSA": {
    title: "طلباتك السابقة",
    loading: "نجلب طلباتك، يُرجى الانتظار.",
    failed: "تعذّر عرض طلباتك الآن. حاول مرة أخرى بعد قليل.",
    empty: "لا توجد طلبات تنتظر منك شيئًا.",
    accepted: "طلب مقبول",
    pending: "طلب قيد المراجعة",
    until: "مهلة الطلب حتى",
    open: "افتح الطلب",
    opening: "نفتح الطلب، يُرجى الانتظار.",
    openFailed: "لم يُفتح الطلب. يمكنك المحاولة مرة أخرى.",
    hidden: "لديك طلب قيد المراجعة ولا يمكن عرض تفاصيله هنا.",
    help: "تواصل معنا",
    second: "الطلب رقم 2",
  },
  "ar-Gulf": {
    title: "طلباتك السابقة",
    loading: "نجيب طلباتك، انتظر لحظة.",
    failed: "ما قدرنا نعرض طلباتك الحين. جرّب مرة ثانية بعد شوي.",
    empty: "ما فيه طلبات تنتظر منك شي.",
    accepted: "طلب مقبول",
    pending: "طلب نراجعه",
    until: "مهلة الطلب لين",
    open: "افتح الطلب",
    opening: "نفتح الطلب، انتظر لحظة.",
    openFailed: "الطلب ما انفتح. تقدر تجرّب مرة ثانية.",
    hidden: "عندك طلب نراجعه وما نقدر نعرض تفاصيله هنا.",
    help: "تواصل معنا",
    second: "الطلب رقم 2",
  },
  en: {
    title: "Your earlier orders",
    loading: "Getting your orders, one moment.",
    failed: "We could not show your orders now. Try again in a little while.",
    empty: "No order is waiting for you.",
    accepted: "Accepted order",
    pending: "Order under review",
    until: "Order held until",
    open: "Open the order",
    opening: "Opening the order, one moment.",
    openFailed: "The order did not open. You can try again.",
    hidden: "You have an order under review, and its details cannot be shown here.",
    help: "Contact us",
    second: "Order 2",
  },
} as const;

// Invented references and ready texts; nothing here is a real order, time or amount.
const first: OpenCourseOrder = {
  reference: "ref-first",
  status: "accepted",
  acceptedAtText: "Time one",
  paymentUntilText: "Until one",
  amountText: "Amount one",
};
const second: OpenCourseOrder = {
  reference: "ref-second",
  status: "pending",
  acceptedAtText: "Time two",
  paymentUntilText: "Until two",
  amountText: "Amount two",
};
const notice = { status: "pending" } as const;
const readOf = (readNumber: number, orders: unknown = [first, second], more = {}) => ({
  kind: "orders",
  sessionKey: "session-a",
  context: "family-a",
  readNumber,
  orders,
  ...more,
});

type Setup = {
  locale?: SupportedLocale;
  sessionKey?: string;
  context?: string;
  readNumber?: number;
  read?: unknown;
  help?: boolean;
};
function show(setup: Setup = {}) {
  const onOpen = vi.fn<(reference: string) => Promise<void>>(async () => {});
  const onHelp = vi.fn<() => void>();
  const page = (now: Setup) => (
    <LocaleProvider effectiveLocale={now.locale ?? "en"}>
      <OpenCourseOrders
        sessionKey={now.sessionKey ?? "session-a"}
        context={now.context ?? "family-a"}
        readNumber={now.readNumber ?? 1}
        read={now.read as never}
        onOpen={onOpen}
        onHelp={now.help === false ? undefined : onHelp}
      />
    </LocaleProvider>
  );
  let last = setup;
  const view = render(page(setup));
  return {
    onOpen,
    onHelp,
    container: view.container,
    again: (next: Setup) => {
      last = { ...last, ...next };
      view.rerender(page(last));
    },
  };
}
function hold(spy: ReturnType<typeof vi.fn<(reference: string) => Promise<void>>>) {
  let settle: () => void = () => {};
  let fail: (reason: Error) => void = () => {};
  spy.mockImplementationOnce(
    () =>
      new Promise<void>((resolve, reject) => {
        settle = resolve;
        fail = reject;
      }),
  );
  return {
    answer: () => act(async () => settle()),
    reject: () => act(async () => fail(new Error("lost"))),
  };
}
const openButtons = () => screen.queryAllByRole("button", { name: words.en.open });
const press = async (button: HTMLElement) => {
  await act(async () => {
    fireEvent.click(button);
  });
};
/** The only thing on screen besides the title. */
const only = (container: HTMLElement, locale: SupportedLocale = "en") =>
  container.textContent?.replace(words[locale].title, "");

afterEach(cleanup);

describe("OpenCourseOrders", () => {
  it.each(SUPPORTED_LOCALES)("lists the orders of the newest read in %s", (locale) => {
    const text = words[locale];
    const { container, onOpen } = show({ locale, read: readOf(1, [first, second, notice]) });
    const section = screen.getByRole("region", { name: text.title });
    expect(section).toHaveAttribute("dir", LOCALE_META[locale].dir);
    const items = within(screen.getByRole("list")).getAllByRole("listitem");
    expect(items).toHaveLength(2);

    expect(items[0]).toHaveTextContent(text.accepted);
    expect(items[0]).toHaveTextContent("Time one");
    expect(items[0]).toHaveTextContent(`${text.until}: Until one`);
    expect(items[0]).toHaveTextContent("Amount one");
    // An order under review shows no payment time.
    expect(items[1]).toHaveTextContent(text.pending);
    expect(items[1]).toHaveTextContent("Time two");
    expect(items[1]).toHaveTextContent("Amount two");
    expect(items[1]).not.toHaveTextContent(text.until);
    expect(container.textContent).not.toContain("Until two");
    // The time is how long the order is held, not a promise that paying is still possible.
    expect(container.textContent).not.toMatch(/الدفع متاح|Payment is open/);
    expect(container.textContent?.split(text.until)).toHaveLength(2);
    for (const value of ["Time one", "Until one", "Amount one", "Time two", "Amount two"]) {
      expect(screen.getByText(value).tagName).toBe("BDI");
    }

    // One "open" step per order, named by what is shown about it; the notice has none.
    const buttons = screen.getAllByRole("button", { name: text.open });
    expect(buttons).toHaveLength(2);
    expect(buttons[0]).toHaveAccessibleDescription(/Time one.*Until one.*Amount one/);
    expect(buttons[1]).toHaveAccessibleDescription(/Time two.*Amount two/);
    expect(screen.getByText(text.hidden)).toBeInTheDocument();
    expect(screen.getAllByRole("button")).toHaveLength(3);
    expect(screen.getByRole("button", { name: text.help })).toBeInTheDocument();

    // The reference is nowhere on the page, and nothing was chosen for the learner.
    expect(container.innerHTML).not.toMatch(/ref-first|ref-second|session-a|family-a/);
    expect(container.textContent).not.toMatch(/pay\b|ادفع/i);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("hands back only the reference of the order the learner opens", async () => {
    const { onOpen } = show({ read: readOf(1) });
    await press(openButtons()[1]);
    expect(onOpen).toHaveBeenCalledExactlyOnceWith("ref-second");
  });

  it("opens with the keyboard as a plain button", () => {
    show({ read: readOf(1) });
    const button = openButtons()[0];
    expect(button.tagName).toBe("BUTTON");
    expect(button).toHaveAttribute("type", "button");
    expect(button).not.toBeDisabled();
    button.focus();
    expect(button).toHaveFocus();
    expect(button.className).toContain("min-h-11");
  });

  it("takes one choice at a time, however fast the presses come", async () => {
    const { onOpen } = show({ read: readOf(1) });
    const held = hold(onOpen);
    const [one, two] = openButtons();
    await act(async () => {
      fireEvent.click(one);
      fireEvent.click(one);
      fireEvent.click(two);
    });
    expect(onOpen).toHaveBeenCalledExactlyOnceWith("ref-first");
    expect(screen.getByText(words.en.opening)).toHaveAttribute("role", "status");
    for (const button of openButtons()) expect(button).toHaveAttribute("aria-disabled", "true");
    await press(two);
    expect(onOpen).toHaveBeenCalledTimes(1);

    // Opened: it stays chosen until the parent moves on or reads again.
    await held.answer();
    expect(screen.queryByText(words.en.opening)).toBeNull();
    await press(two);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("lets the learner choose again after an order did not open", async () => {
    const { onOpen } = show({ read: readOf(1) });
    const held = hold(onOpen);
    await press(openButtons()[0]);
    await held.reject();
    expect(screen.getByText(words.en.openFailed)).toBeInTheDocument();
    for (const button of openButtons()) expect(button).toHaveAttribute("aria-disabled", "false");
    await press(openButtons()[1]);
    expect(onOpen).toHaveBeenCalledTimes(2);
    expect(onOpen).toHaveBeenLastCalledWith("ref-second");
    expect(screen.queryByText(words.en.openFailed)).toBeNull();
  });

  it.each(SUPPORTED_LOCALES)("tells loading, a failed read and no orders apart in %s", (locale) => {
    const text = words[locale];
    const { again, container } = show({ locale });
    expect(only(container, locale)).toBe(text.loading);
    expect(screen.getByText(text.loading)).toHaveAttribute("role", "status");
    expect(screen.queryByRole("button")).toBeNull();

    again({
      read: { kind: "failed", sessionKey: "session-a", context: "family-a", readNumber: 1 },
    });
    expect(only(container, locale)).toBe(text.failed);
    expect(screen.getByRole("alert")).toHaveTextContent(text.failed);
    expect(screen.queryByRole("button")).toBeNull();

    again({ read: readOf(1, []) });
    expect(only(container, locale)).toBe(text.empty);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(new Set([text.loading, text.failed, text.empty]).size).toBe(3);
  });

  it("shows the general notice alone, with help as its only step", async () => {
    const { container, onHelp, onOpen, again } = show({ read: readOf(1, [notice]) });
    expect(only(container)).toBe(words.en.hidden + words.en.help);
    expect(screen.queryByRole("list")).toBeNull();
    expect(openButtons()).toHaveLength(0);
    await press(screen.getByRole("button", { name: words.en.help }));
    expect(onHelp).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();

    again({ help: false });
    expect(only(container)).toBe(words.en.hidden);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it.each([
    ["an order without a reference", [{ ...first, reference: " " }, second]],
    ["the same reference twice", [first, { ...second, reference: "ref-first" }]],
    ["the same order twice", [first, first]],
    ["an order without its time", [{ ...first, acceptedAtText: "" }]],
    ["an order without its amount", [first, { ...second, amountText: undefined }]],
    ["an accepted order without a payment time", [{ ...first, paymentUntilText: " " }]],
    ["an unknown status", [{ ...first, status: "paid" }]],
    ["no status", [{ ...first, status: undefined }]],
    ["an entry that is no order", [first, null]],
    ["a general notice before an order", [notice, first]],
    ["two general notices", [first, notice, notice]],
    ["a notice of another status", [first, { status: "accepted" }]],
    ["no list", null],
    ["a list that is no list", { 0: first }],
  ])("shows a failed read, and nothing to open, for %s", (_, orders) => {
    const { container, onOpen } = show({ read: readOf(1, orders) });
    expect(only(container)).toBe(words.en.failed);
    expect(screen.queryByRole("button")).toBeNull();
    expect(container.textContent).not.toMatch(/Time one|Amount one/);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("shows a failed read for an unknown kind, never an empty list", () => {
    const { container } = show({ read: readOf(1, [], { kind: "list" }) });
    expect(only(container)).toBe(words.en.failed);
  });

  it("takes an order under review without a payment time", () => {
    show({ read: readOf(1, [{ ...second, paymentUntilText: undefined }]) });
    expect(openButtons()).toHaveLength(1);
  });

  it.each([
    ["another session", { sessionKey: "session-b" }],
    ["another family", { context: "family-b" }],
    ["an older read", { readNumber: 1 }],
    ["a read that was never made", { readNumber: 3 }],
    ["a damaged read number", { readNumber: "2" }],
    ["no read number", { readNumber: undefined }],
  ])("keeps loading on a read for %s", (_, more) => {
    const { container } = show({ readNumber: 2, read: readOf(2, [first], more) });
    expect(only(container)).toBe(words.en.loading);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("hides the list as soon as a newer read starts: an old order cannot be chosen", async () => {
    const { again, container, onOpen } = show({ read: readOf(1) });
    const old = openButtons()[0];
    again({ readNumber: 2 });
    // The old read is still handed over.
    expect(only(container)).toBe(words.en.loading);
    expect(old).not.toBeInTheDocument();
    await press(old);
    expect(onOpen).not.toHaveBeenCalled();

    again({ read: readOf(2, [second]) });
    expect(container.textContent).not.toMatch(/Time one|Amount one/);
    await press(openButtons()[0]);
    expect(onOpen).toHaveBeenCalledExactlyOnceWith("ref-second");
  });

  it("shows nothing when the read number goes back or is damaged", () => {
    const { again, container } = show({ readNumber: 2, read: readOf(2) });
    expect(openButtons()).toHaveLength(2);
    again({ readNumber: 1, read: readOf(1) });
    expect(only(container)).toBe(words.en.loading);
    again({ readNumber: Number.NaN, read: readOf(2) });
    expect(only(container)).toBe(words.en.loading);
    again({ readNumber: 2 });
    expect(openButtons()).toHaveLength(2);
  });

  it("frees the choice for a newer read, and ignores the old answer", async () => {
    const { again, onOpen } = show({ read: readOf(1) });
    const held = hold(onOpen);
    await press(openButtons()[0]);
    again({ readNumber: 2, read: readOf(2) });
    expect(screen.queryByText(words.en.opening)).toBeNull();
    for (const button of openButtons()) expect(button).toHaveAttribute("aria-disabled", "false");
    await held.reject();
    expect(screen.queryByText(words.en.openFailed)).toBeNull();
    await press(openButtons()[1]);
    expect(onOpen).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["the account", { sessionKey: "session-b" }, { sessionKey: "session-a" }],
    ["the family", { context: "family-b" }, { context: "family-a" }],
  ])("hides the list at once when %s changes, even after it changes back", (_, away, back) => {
    const { again, container } = show({ readNumber: 3, read: readOf(3) });
    expect(openButtons()).toHaveLength(2);
    again(away);
    expect(only(container)).toBe(words.en.loading);
    again(back);
    expect(only(container)).toBe(words.en.loading);
    expect(container.textContent).not.toMatch(/Time one|Amount one/);
    // Only a read made after the change brings a list back.
    again({ readNumber: 4, read: readOf(4, [second]) });
    expect(openButtons()).toHaveLength(1);
    expect(container.textContent).not.toMatch(/Time one/);
  });

  it("ignores the answer of a choice made before the account changed", async () => {
    const { again, onOpen, container } = show({ read: readOf(1) });
    const held = hold(onOpen);
    await press(openButtons()[0]);
    again({ sessionKey: "session-b" });
    await held.reject();
    expect(only(container)).toBe(words.en.loading);
  });

  it.each(SUPPORTED_LOCALES)("gives orders that read the same a plain position in %s", (locale) => {
    const twin = { ...first, reference: "ref-twin" };
    const other = { ...first, reference: "ref-other", amountText: "Amount three" };
    const { container, onOpen } = show({ locale, read: readOf(1, [first, other, twin]) });
    const items = screen.getAllByRole("listitem");
    expect(items[0]).toHaveTextContent(words[locale].second.replace("2", "1"));
    expect(items[2]).toHaveTextContent(words[locale].second);
    // An order that differs in what is shown needs no position.
    expect(items[1]).not.toHaveTextContent(/\d/);
    expect(container.innerHTML).not.toMatch(/ref-/);
    fireEvent.click(screen.getAllByRole("button", { name: words[locale].open })[2]);
    expect(onOpen).toHaveBeenCalledExactlyOnceWith("ref-twin");
  });

  it("shows no position when the orders differ only in status", () => {
    const { container } = show({
      read: readOf(1, [first, { ...first, reference: "ref-b", status: "pending" }]),
    });
    expect(container.textContent).not.toMatch(/Order \d/);
  });
});
