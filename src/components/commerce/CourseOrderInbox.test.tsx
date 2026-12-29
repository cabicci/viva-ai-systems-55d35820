import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "@/lib/locale/locale-context";
import { SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import {
  CourseOrderInbox,
  type CourseOrderInboxLoad,
  type CourseOrderInboxLookup,
} from "./CourseOrderInbox";
import type { OpenCourseOrder } from "./OpenCourseOrders";

const words = {
  "ar-EG": {
    notOpened: "معرفناش نفتح الطلب ده. راجع طلباتك المتاحة.",
    opening: "بنفتح الطلب، استنى لحظة.",
    retry: "حاول تاني",
    open: "افتح الطلب",
    listFailed: "معرفناش نعرض طلباتك دلوقتي. جرّب تاني بعد شوية.",
  },
  "ar-MSA": {
    notOpened: "تعذّر فتح هذا الطلب. راجع طلباتك المتاحة.",
    opening: "نفتح الطلب، يُرجى الانتظار.",
    retry: "حاول مرة أخرى",
    open: "افتح الطلب",
    listFailed: "تعذّر عرض طلباتك الآن. حاول مرة أخرى بعد قليل.",
  },
  "ar-Gulf": {
    notOpened: "ما قدرنا نفتح هالطلب. راجع طلباتك المتاحة.",
    opening: "نفتح الطلب، انتظر لحظة.",
    retry: "جرّب مرة ثانية",
    open: "افتح الطلب",
    listFailed: "ما قدرنا نعرض طلباتك الحين. جرّب مرة ثانية بعد شوي.",
  },
  en: {
    notOpened: "We could not open this order. Check your available orders.",
    opening: "Opening the order, one moment.",
    retry: "Try again",
    open: "Open the order",
    listFailed: "We could not show your orders now. Try again in a little while.",
  },
} as const;
// Words of the list itself, in English.
const list = {
  loading: "Getting your orders, one moment.",
  empty: "No order is waiting for you.",
  hidden: "You have an order under review, and its details cannot be shown here.",
  help: "Contact us",
};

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
  paymentUntilText: "",
  amountText: "Amount two",
};
const ordersOf = (...orders: unknown[]) => ({ kind: "orders", orders }) as CourseOrderInboxLoad;
const found = (order: unknown) => ({ kind: "found", order }) as CourseOrderInboxLookup;

type Setup = { locale?: SupportedLocale; sessionKey?: string; context?: string };
function prepare() {
  const load = vi.fn<() => Promise<CourseOrderInboxLoad>>(async () => ordersOf(first, second));
  const lookup = vi.fn<(reference: string) => Promise<CourseOrderInboxLookup>>(async (reference) =>
    found(reference === "ref-first" ? first : second),
  );
  const onSelected = vi.fn<(order: OpenCourseOrder) => void | Promise<void>>();
  const onHelp = vi.fn<() => void>();
  const page = (now: Setup) => (
    <LocaleProvider effectiveLocale={now.locale ?? "en"}>
      <CourseOrderInbox
        sessionKey={now.sessionKey ?? "session-a"}
        context={now.context ?? "family-a"}
        load={load}
        lookup={lookup}
        onSelected={onSelected}
        onHelp={onHelp}
      />
    </LocaleProvider>
  );
  let last: Setup = {};
  let view: ReturnType<typeof render> | undefined;
  return {
    load,
    lookup,
    onSelected,
    onHelp,
    show: async (setup: Setup = {}) => {
      last = setup;
      await act(async () => {
        view = render(page(setup));
      });
      return view!.container;
    },
    again: async (next: Setup) => {
      last = { ...last, ...next };
      await act(async () => {
        view!.rerender(page(last));
      });
    },
  };
}
/** Makes the next call of a spy wait until it is answered here. */
function hold<A extends unknown[], R>(spy: ReturnType<typeof vi.fn<(...args: A) => Promise<R>>>) {
  let settle: (result: R) => void = () => {};
  let fail: (reason: Error) => void = () => {};
  spy.mockImplementationOnce(
    () =>
      new Promise<R>((resolve, reject) => {
        settle = resolve;
        fail = reject;
      }),
  );
  return {
    answer: (result: unknown) => act(async () => settle(result as R)),
    reject: () => act(async () => fail(new Error("lost"))),
  };
}
const openButtons = (locale: SupportedLocale = "en") =>
  screen.queryAllByRole("button", { name: words[locale].open });
const press = async (button: HTMLElement) => {
  await act(async () => {
    fireEvent.click(button);
  });
};

afterEach(cleanup);

describe("CourseOrderInbox", () => {
  it("reads the list once when the page opens, and chooses nothing by itself", async () => {
    const { show, load, lookup, onSelected } = prepare();
    const held = hold(load);
    const container = await show();
    expect(container).toHaveTextContent(list.loading);
    await held.answer(ordersOf(first, second));
    expect(openButtons()).toHaveLength(2);
    expect(load).toHaveBeenCalledTimes(1);
    expect(lookup).not.toHaveBeenCalled();
    expect(onSelected).not.toHaveBeenCalled();
    expect(container.innerHTML).not.toMatch(/ref-first|ref-second/);
  });

  it("reads no order for a list of one: the learner still has to open it", async () => {
    const { show, load, lookup, onSelected } = prepare();
    load.mockResolvedValueOnce(ordersOf(first));
    await show();
    expect(openButtons()).toHaveLength(1);
    expect(lookup).not.toHaveBeenCalled();
    expect(onSelected).not.toHaveBeenCalled();
  });

  it("hides the details at the press, reads that order once, and hands over the confirmed one", async () => {
    const { show, load, lookup, onSelected } = prepare();
    const container = await show();
    const held = hold(lookup);
    await press(openButtons()[0]);
    expect(container.textContent).toBe(words.en.opening);
    expect(screen.queryByRole("button")).toBeNull();
    expect(lookup).toHaveBeenCalledExactlyOnceWith("ref-first");
    expect(onSelected).not.toHaveBeenCalled();

    const confirmed = { ...first, amountText: "Amount now" };
    await held.answer(found(confirmed));
    // The order as the fresh read gave it, not as the list showed it.
    expect(onSelected).toHaveBeenCalledExactlyOnceWith(confirmed);
    expect(container.textContent).toBe("");
    expect(load).toHaveBeenCalledTimes(1);
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  it("opens an order under review whose payment time is empty", async () => {
    const { show, onSelected } = prepare();
    const container = await show();
    expect(container).not.toHaveTextContent("Order held until: Amount");
    expect(screen.getAllByRole("listitem")[1]).not.toHaveTextContent("Order held until");
    await press(openButtons()[1]);
    expect(onSelected).toHaveBeenCalledExactlyOnceWith(second);
  });

  it("takes one choice, however fast the presses come", async () => {
    const { show, lookup, onSelected } = prepare();
    await show();
    const held = hold(lookup);
    const [one, two] = openButtons();
    await act(async () => {
      fireEvent.click(one);
      fireEvent.click(one);
      fireEvent.click(two);
    });
    expect(lookup).toHaveBeenCalledExactlyOnceWith("ref-first");
    await held.answer(found(first));
    expect(onSelected).toHaveBeenCalledTimes(1);
  });

  it.each(SUPPORTED_LOCALES)(
    "says only that the order did not open, and reads the list once more, in %s",
    async (locale) => {
      const text = words[locale];
      const { show, load, lookup, onSelected } = prepare();
      const container = await show({ locale });
      lookup.mockResolvedValueOnce({ kind: "unconfirmed" });
      const refreshed = hold(load);
      await press(openButtons(locale)[0]);
      expect(load).toHaveBeenCalledTimes(2);
      expect(screen.getByRole("alert")).toHaveTextContent(text.notOpened);
      expect(openButtons(locale)).toHaveLength(0);

      // The same reference comes back: it is listed, not opened, and nothing says it ended.
      await refreshed.answer(ordersOf(first, second));
      expect(screen.getByRole("alert")).toHaveTextContent(text.notOpened);
      expect(openButtons(locale)).toHaveLength(2);
      expect(container.textContent).not.toMatch(/انته|ended|expired|not recorded|ما اتسجل/i);
      expect(lookup).toHaveBeenCalledTimes(1);
      expect(load).toHaveBeenCalledTimes(2);
      expect(onSelected).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["is lost", () => Promise.reject(new Error("lost"))],
    ["is not clear", async () => ({}) as never],
    ["is empty", async () => undefined as never],
    ["brings another order", async () => found(second)],
    ["brings no order", async () => found(undefined)],
    ["brings an order without a reference", async () => found({ ...first, reference: " " })],
  ])("does not hand anything over when the fresh read %s", async (_, answer) => {
    const { show, load, lookup, onSelected } = prepare();
    await show();
    lookup.mockImplementationOnce(answer);
    await press(openButtons()[0]);
    expect(onSelected).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(words.en.notOpened);
    expect(load).toHaveBeenCalledTimes(2);
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(openButtons()).toHaveLength(2);
  });

  it("lets the learner open again after an order did not open, by their own press", async () => {
    const { show, lookup, onSelected } = prepare();
    const container = await show();
    lookup.mockResolvedValueOnce({ kind: "unconfirmed" });
    await press(openButtons()[0]);
    await press(openButtons()[0]);
    expect(lookup).toHaveBeenCalledTimes(2);
    expect(onSelected).toHaveBeenCalledExactlyOnceWith(first);
    expect(container.textContent).toBe("");
  });

  it("shows the list's own failure, not the order message, when the refresh fails", async () => {
    const { show, load, lookup } = prepare();
    const container = await show();
    lookup.mockResolvedValueOnce({ kind: "unconfirmed" });
    load.mockResolvedValueOnce({ kind: "failed" });
    await press(openButtons()[0]);
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByRole("alert")).toHaveTextContent(words.en.listFailed);
    expect(container).not.toHaveTextContent(words.en.notOpened);
    // No reading again without the learner.
    expect(load).toHaveBeenCalledTimes(2);

    await press(screen.getByRole("button", { name: words.en.retry }));
    expect(load).toHaveBeenCalledTimes(3);
    expect(openButtons()).toHaveLength(2);
    expect(container).not.toHaveTextContent(words.en.notOpened);
    expect(screen.queryByRole("button", { name: words.en.retry })).toBeNull();
  });

  it.each(SUPPORTED_LOCALES)(
    "tells a failed list from an empty one, and retries only on a press, in %s",
    async (locale) => {
      const text = words[locale];
      const { show, load } = prepare();
      load.mockRejectedValueOnce(new Error("lost"));
      const container = await show({ locale });
      expect(screen.getByRole("alert")).toHaveTextContent(text.listFailed);
      expect(container).not.toHaveTextContent(text.notOpened);
      expect(load).toHaveBeenCalledTimes(1);

      const retry = screen.getByRole("button", { name: text.retry });
      const held = hold(load);
      await act(async () => {
        fireEvent.click(retry);
        fireEvent.click(retry);
      });
      expect(load).toHaveBeenCalledTimes(2);
      expect(screen.queryByRole("alert")).toBeNull();
      await held.answer(ordersOf());
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.queryByRole("button")).toBeNull();
      expect(container.textContent).not.toBe("");
      expect(load).toHaveBeenCalledTimes(2);
    },
  );

  it("shows an empty list as empty, with nothing to retry", async () => {
    const { show, load } = prepare();
    load.mockResolvedValueOnce(ordersOf());
    const container = await show();
    expect(container).toHaveTextContent(list.empty);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("passes the parent's own help to the notice of an order that cannot be shown", async () => {
    const { show, load, onHelp, lookup } = prepare();
    load.mockResolvedValueOnce(ordersOf(first, { status: "pending" }));
    const container = await show();
    expect(container).toHaveTextContent(list.hidden);
    expect(openButtons()).toHaveLength(1);
    await press(screen.getByRole("button", { name: list.help }));
    expect(onHelp).toHaveBeenCalledTimes(1);
    expect(lookup).not.toHaveBeenCalled();
  });

  it("counts an order the parent could not take as not opened, without handing it over twice", async () => {
    const { show, load, lookup, onSelected } = prepare();
    await show();
    onSelected.mockRejectedValueOnce(new Error("refused"));
    await press(openButtons()[0]);
    expect(onSelected).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert")).toHaveTextContent(words.en.notOpened);
    expect(load).toHaveBeenCalledTimes(2);
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(openButtons()).toHaveLength(2);
  });

  it("does the same when the parent throws", async () => {
    const { show, load, onSelected } = prepare();
    await show();
    onSelected.mockImplementationOnce(() => {
      throw new Error("refused");
    });
    await press(openButtons()[0]);
    expect(onSelected).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert")).toHaveTextContent(words.en.notOpened);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["the account", { sessionKey: "session-b" }, { sessionKey: "session-a" }],
    ["the family", { context: "family-b" }, { context: "family-a" }],
  ])(
    "gives the parent nothing from a read begun before %s changed, even after it comes back",
    async (_, away, back) => {
      const { show, again, load, lookup, onSelected } = prepare();
      const container = await show();
      const held = hold(lookup);
      await press(openButtons()[0]);

      const otherList = hold(load);
      await again(away);
      expect(container).toHaveTextContent(list.loading);
      expect(container).not.toHaveTextContent(words.en.opening);
      expect(load).toHaveBeenCalledTimes(2);
      const backList = hold(load);
      await again(back);
      expect(load).toHaveBeenCalledTimes(3);

      // The old answers arrive last, in the wrong order.
      await held.answer(found(first));
      expect(onSelected).not.toHaveBeenCalled();
      await otherList.answer(ordersOf(second));
      expect(container).toHaveTextContent(list.loading);
      expect(container).not.toHaveTextContent("Time two");
      expect(container).not.toHaveTextContent(words.en.notOpened);

      await backList.answer(ordersOf(first));
      expect(openButtons()).toHaveLength(1);
      expect(onSelected).not.toHaveBeenCalled();
      expect(load).toHaveBeenCalledTimes(3);
    },
  );

  it("drops a failed lookup of before the change without a message or another read", async () => {
    const { show, again, load, lookup, onSelected } = prepare();
    const container = await show();
    const held = hold(lookup);
    await press(openButtons()[0]);
    await again({ context: "family-b" });
    await held.reject();
    expect(container).not.toHaveTextContent(words.en.notOpened);
    expect(openButtons()).toHaveLength(2);
    expect(load).toHaveBeenCalledTimes(2);
    expect(onSelected).not.toHaveBeenCalled();
  });

  it("gives the parent nothing after it is taken away", async () => {
    const { show, lookup, onSelected } = prepare();
    await show();
    const held = hold(lookup);
    await press(openButtons()[0]);
    cleanup();
    await held.answer(found(first));
    expect(onSelected).not.toHaveBeenCalled();
  });
});
