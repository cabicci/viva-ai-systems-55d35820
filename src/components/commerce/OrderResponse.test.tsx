import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider, useLocale } from "@/lib/locale/locale-context";
import { LOCALE_META, SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import {
  OrderResponse,
  toOrderResponse,
  type OrderAttempt,
  type OrderReply,
  type OrderResponseStatus,
} from "./OrderResponse";

const statuses = [
  "accepted",
  "active",
  "pending",
  "busy",
  "unavailable",
  "expired",
  "review",
  "contact",
  "stale",
] as const;
const actions = {
  accepted: "pay",
  active: "learn",
  pending: "check",
  busy: "check",
  unavailable: "choose",
  expired: "choose",
  review: "check",
  contact: "contact",
  stale: "refresh",
} as const;

/** Title and text of each status, then the buttons and the three passing messages. */
const words = {
  "ar-EG": {
    contactStatus: ["مش قادرين نأكد حالة الطلب ده من هنا", "تواصل معانا قبل ما تبعت طلب جديد."],
    stale: ["العرض ده ما بقاش حديث", "راجع العرض الحديث قبل ما تكمّل."],
    contact: "تواصل معانا",
    refresh: "راجع العرض الحديث",
    accepted: ["طلبك اتقبل", "مستنيين إتمام الدفع عشان الطلب يتفعّل."],
    active: ["تم التفعيل", "تقدر تكمّل التعلّم."],
    pending: ["بنتحقق من طلبك", "لسه مفيش نتيجة مؤكدة. مش محتاج تبعت الطلب تاني."],
    busy: ["مش هينفع نكمّل الطلب دلوقتي", "شوف حالة الطلب بعد شوية."],
    unavailable: ["الاختيار ده مش متاح", "ارجع واختار من المتاح."],
    expired: ["الطلب ده انتهت صلاحيته", "ارجع لاختياراتك عشان تبدأ طلب جديد."],
    review: ["طلبك تحت المراجعة", "مش محتاج تبعت الطلب تاني."],
    pay: "كمّل الدفع",
    learn: "كمّل التعلّم",
    check: "شوف حالة الطلب",
    choose: "ارجع لاختياراتك",
    working: "لحظة واحدة.",
    payOpened: "خطوة الدفع اتفتحت. مش محتاج تفتحها تاني.",
    failed: "الخطوة دي ما تمتش. تقدر تجرّب تاني.",
  },
  "ar-MSA": {
    contactStatus: ["لا يمكننا تأكيد حالة هذا الطلب من هنا", "تواصل معنا قبل إرسال طلب جديد."],
    stale: ["لم يعد هذا العرض حديثًا", "راجع العرض الحديث قبل المتابعة."],
    contact: "تواصل معنا",
    refresh: "مراجعة العرض الحديث",
    accepted: ["قُبل طلبك", "ننتظر إتمام الدفع حتى يُفعَّل الطلب."],
    active: ["تم التفعيل", "يمكنك متابعة التعلّم."],
    pending: ["نتحقق من طلبك", "لا توجد نتيجة مؤكدة بعد. لا حاجة إلى إرسال الطلب مرة أخرى."],
    busy: ["لا يمكن إكمال الطلب الآن", "اطّلع على حالة الطلب بعد قليل."],
    unavailable: ["هذا الاختيار غير متاح", "عُد واختر من المتاح."],
    expired: ["انتهت صلاحية هذا الطلب", "عُد إلى اختياراتك لتبدأ طلبًا جديدًا."],
    review: ["طلبك قيد المراجعة", "لا حاجة إلى إرسال الطلب مرة أخرى."],
    pay: "إتمام الدفع",
    learn: "متابعة التعلّم",
    check: "عرض حالة الطلب",
    choose: "العودة إلى اختياراتك",
    working: "لحظة واحدة.",
    payOpened: "فُتحت خطوة الدفع. لا حاجة إلى فتحها مرة أخرى.",
    failed: "لم تتم هذه الخطوة. يمكنك المحاولة مرة أخرى.",
  },
  "ar-Gulf": {
    contactStatus: ["ما نقدر نأكد حالة هالطلب من هنا", "تواصل معنا قبل ما ترسل طلب جديد."],
    stale: ["هالعرض ما عاد حديث", "راجع العرض الحديث قبل ما تكمّل."],
    contact: "تواصل معنا",
    refresh: "راجع العرض الحديث",
    accepted: ["طلبك انقبل", "ننتظر إتمام الدفع عشان يتفعّل الطلب."],
    active: ["تم التفعيل", "تقدر تكمّل التعلّم."],
    pending: ["نتحقق من طلبك", "للحين ما فيه نتيجة مؤكدة. ما يحتاج ترسل الطلب مرة ثانية."],
    busy: ["ما نقدر نكمّل الطلب الحين", "شوف حالة الطلب بعد شوي."],
    unavailable: ["هالاختيار مو متاح", "ارجع واختر من المتاح."],
    expired: ["هالطلب انتهت صلاحيته", "ارجع لاختياراتك عشان تبدأ طلب جديد."],
    review: ["طلبك تحت المراجعة", "ما يحتاج ترسل الطلب مرة ثانية."],
    pay: "كمّل الدفع",
    learn: "كمّل التعلّم",
    check: "شوف حالة الطلب",
    choose: "ارجع لاختياراتك",
    working: "لحظة وحدة.",
    payOpened: "خطوة الدفع انفتحت. ما يحتاج تفتحها مرة ثانية.",
    failed: "هالخطوة ما تمت. تقدر تجرّب مرة ثانية.",
  },
  en: {
    contactStatus: [
      "We cannot confirm the status of this order here",
      "Contact us before you send a new order.",
    ],
    stale: ["This offer is no longer up to date", "Review the latest offer before you go on."],
    contact: "Contact us",
    refresh: "Review the latest offer",
    accepted: [
      "Your order was accepted",
      "It is waiting for the payment to be completed before it is activated.",
    ],
    active: ["Activated", "You can continue learning."],
    pending: [
      "We are checking your order",
      "There is no confirmed result yet. There is no need to send the order again.",
    ],
    busy: ["This order cannot be completed right now", "Check the order status a little later."],
    unavailable: ["This choice is not available", "Go back and choose from what is available."],
    expired: ["This order has expired", "Go back to your choices to start a new order."],
    review: ["Your order is under review", "There is no need to send the order again."],
    pay: "Complete the payment",
    learn: "Continue learning",
    check: "Check the order status",
    choose: "Back to your choices",
    working: "One moment.",
    payOpened: "The payment step is open. There is no need to open it again.",
    failed: "That step did not go through. You can try again.",
  },
} as const;

/** Title and text of a status; "contact" is the name of a button too. */
const saidOf = (locale: SupportedLocale, name: OrderResponseStatus) =>
  words[locale][name === "contact" ? "contactStatus" : name];

let settle: { resolve: () => void; reject: () => void }[];
const onAction = vi.fn(
  (..._: unknown[]) =>
    new Promise<void>((resolve, reject) =>
      settle.push({ resolve, reject: () => reject(new Error("no")) }),
    ),
);

type Setup = {
  status?: OrderResponseStatus;
  order?: string;
  /** The order the answer belongs to; the current one unless said otherwise. */
  about?: string;
  locale?: SupportedLocale;
};
function Page({ status, order = "r1", about = order }: Setup) {
  const { dir } = useLocale();
  return (
    <main dir={dir}>
      <OrderResponse
        orderReference={order}
        response={status && { orderReference: about, status }}
        onAction={onAction}
      />
    </main>
  );
}
const view = (setup: Setup) => (
  <LocaleProvider effectiveLocale={setup.locale ?? "en"}>
    <Page {...setup} />
  </LocaleProvider>
);
const show = (setup: Setup) => {
  const { rerender } = render(view(setup));
  return (next: Setup) => rerender(view(next));
};
const status = () => screen.getByRole("status");
const button = () => screen.getByRole("button");
const expectBlocked = () => {
  expect(button()).toHaveAttribute("aria-disabled", "true");
  const calls = onAction.mock.calls.length;
  fireEvent.click(button());
  expect(onAction).toHaveBeenCalledTimes(calls);
};

beforeEach(() => {
  vi.clearAllMocks();
  settle = [];
});
afterEach(cleanup);

describe.each(SUPPORTED_LOCALES)("order response in %s", (locale) => {
  const text = words[locale];

  it.each(statuses)("shows %s with one fitting step", async (name) => {
    show({ status: name, locale });
    expect(status().textContent).toBe(saidOf(locale, name).join(""));
    expect(status().closest("[dir]")).toHaveAttribute("dir", LOCALE_META[locale].dir);
    expect(button()).toHaveAccessibleName(text[actions[name]]);
    expect(onAction).not.toHaveBeenCalled();
    fireEvent.click(button());
    expect(onAction).toHaveBeenCalledExactlyOnceWith(actions[name], "r1");
    expect(status()).toHaveTextContent(text.working);
    expectBlocked();

    await act(async () => settle[0].reject());
    expect(screen.getByRole("alert")).toHaveTextContent(text.failed);
    expect(status()).not.toHaveTextContent(text.working);
    fireEvent.click(button());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(onAction).toHaveBeenCalledTimes(2);
  });

  it("speaks of paying only once the order is accepted, and never of prices or dates", () => {
    const send = show({ locale });
    for (const name of statuses) {
      send({ status: name, locale });
      const page = screen.getByRole("main");
      const paying = /\bpay|دفع|ادفع/i;
      if (name === "accepted") expect(page).toHaveTextContent(paying);
      else expect(page).not.toHaveTextContent(paying);
      expect(page).not.toHaveTextContent(/[0-9٠-٩]|price|month|day|hour|سعر|شهر|يوم|ساعة/i);
    }
  });

  it("does not hint at anybody else when busy", () => {
    show({ status: "busy", locale });
    expect(screen.getByRole("main")).not.toHaveTextContent(
      /someone|another|other|person|account|family|child|حد |شخص|غيرك|آخر|تاني|ثاني|حساب|أسرة|طفل/i,
    );
  });

  it("promises no review to someone who has none on record", () => {
    show({ status: "contact", locale });
    expect(screen.getByRole("main")).not.toHaveTextContent(/review|مراجعة|راجع|soon|قريب/i);
  });

  it("opens the payment once", async () => {
    show({ status: "accepted", locale });
    fireEvent.click(button());
    await act(async () => settle[0].resolve());
    expect(status().textContent).toBe(text.accepted[0] + text.payOpened);
    expectBlocked();
  });
});

it("changes the language without losing what is under way", () => {
  const send = show({ status: "pending" });
  fireEvent.click(button());
  for (const locale of SUPPORTED_LOCALES) {
    send({ status: "pending", locale });
    const text = words[locale];
    expect(status().textContent).toBe(text.pending.join("") + text.working);
    expect(button()).toHaveAccessibleName(text.check);
    expectBlocked();
  }
});

it("announces an answer in a region that was there before it", () => {
  const send = show({});
  const region = status();
  expect(region).toBeEmptyDOMElement();
  expect(screen.queryByRole("button")).toBeNull();
  for (const name of statuses) {
    send({ status: name });
    expect(status()).toBe(region);
    expect(region).toHaveTextContent(saidOf("en", name)[0]);
  }
  send({});
  expect(status()).toBe(region);
  expect(region).toBeEmptyDOMElement();
});

describe("one press", () => {
  it("counts once for a double click in the same moment", () => {
    show({ status: "accepted" });
    const target = button();
    act(() => {
      target.click();
      target.click();
    });
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it("never reaches the step that the answer has just put in its place", async () => {
    const send = show({ status: "pending" });
    fireEvent.click(button(), { detail: 1 });
    await act(async () => settle[0].resolve());
    send({ status: "accepted" });
    // The second click of the double click, then a key that is still held down.
    fireEvent.click(button(), { detail: 2 });
    expect(fireEvent.keyDown(button(), { key: "Enter", repeat: true })).toBe(false);
    expect(onAction).toHaveBeenCalledTimes(1);
    // Moving on with a held Tab and a new press both work.
    expect(fireEvent.keyDown(button(), { key: "Tab", repeat: true })).toBe(true);
    expect(fireEvent.keyDown(button(), { key: "Enter" })).toBe(true);
    fireEvent.click(button(), { detail: 1 });
    expect(onAction).toHaveBeenLastCalledWith("pay", "r1");
  });

  it("can be followed by another check when the answer is the same", async () => {
    show({ status: "pending" });
    for (const calls of [1, 2]) {
      fireEvent.click(button());
      expect(onAction).toHaveBeenCalledTimes(calls);
      await act(async () => settle[calls - 1].resolve());
      expect(button()).toHaveAttribute("aria-disabled", "false");
    }
  });

  it("keeps the keyboard focus on the button through every change", async () => {
    const send = show({ status: "pending" });
    const target = button();
    target.focus();
    fireEvent.click(target);
    expect(target).toHaveFocus();
    send({ status: "active" });
    expect(button()).toBe(target);
    expect(target).toHaveFocus();
    expect(target).toHaveAttribute("aria-disabled", "false");
  });
});

describe("another order", () => {
  it("does not show an answer about an older order", () => {
    const send = show({ status: "accepted", order: "r1" });
    send({ status: "accepted", order: "r2", about: "r1" });
    expect(status()).toBeEmptyDOMElement();
    expect(screen.queryByRole("button")).toBeNull();
    send({ status: "pending", order: "r2" });
    expect(status()).toHaveTextContent(words.en.pending[0]);
    // The old answer comes again, late.
    send({ status: "active", order: "r2", about: "r1" });
    expect(status()).toBeEmptyDOMElement();
  });

  it("is not held up or told off by a step of the older one", async () => {
    const send = show({ status: "accepted", order: "r1" });
    fireEvent.click(button());
    send({ status: "accepted", order: "r2" });
    expect(status()).not.toHaveTextContent(words.en.working);
    await act(async () => settle[0].reject());
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(button());
    expect(onAction.mock.calls).toEqual([
      ["pay", "r1"],
      ["pay", "r2"],
    ]);
  });

  it("does not make the payment of the first one possible again", async () => {
    const send = show({ status: "accepted", order: "r1" });
    fireEvent.click(button());
    await act(async () => settle[0].resolve());
    send({ status: "pending", order: "r1" });
    send({ status: "accepted", order: "r2" });
    expect(button()).toHaveAttribute("aria-disabled", "false");
    send({ status: "accepted", order: "r1" });
    expect(status()).toHaveTextContent(words.en.payOpened);
    expectBlocked();
  });
});

describe("the server's replies", () => {
  const order: OrderAttempt = { orderReference: "r1", requestNumber: 1, paymentStarted: false };
  const paying = { ...order, paymentStarted: true };
  const reply = (outcome?: string, more: Partial<OrderReply> = {}): OrderReply => ({
    orderReference: "r1",
    requestNumber: 1,
    outcome,
    ...more,
  });
  const read = (attempt: OrderAttempt, ...replies: OrderReply[]) =>
    toOrderResponse(attempt, replies)?.status;

  it.each<[string, OrderReply, OrderResponseStatus]>([
    ["accepted", reply("accepted"), "accepted"],
    ["active", reply("active"), "active"],
    ["busy", reply("busy"), "busy"],
    ["unavailable", reply("unavailable"), "unavailable"],
    ["expired", reply("expired"), "expired"],
    ["a recorded review", reply("review", { reviewRecorded: true }), "review"],
    ["a review without a record", reply("review"), "contact"],
    ["a review denied a record", reply("review", { reviewRecorded: false }), "contact"],
    ["invalid", reply("invalid"), "unavailable"],
    ["stale", reply("stale"), "stale"],
    ["a broken connection", reply(), "pending"],
    ["an unknown word", reply("paid?"), "pending"],
    ["another spelling", reply("Active"), "pending"],
    ["a word every object knows", reply("constructor"), "pending"],
    ["a word of this screen only", reply("contact"), "pending"],
  ])("reads %s", (_, given, expected) => {
    expect(toOrderResponse(order, [given])).toEqual({ orderReference: "r1", status: expected });
  });

  it.each(["accepted", "busy", "unavailable", "expired", "stale", "invalid", "review", "?"])(
    "keeps a started payment pending after an unsettled %s",
    (outcome) => {
      expect(read(paying, reply(outcome))).toBe("pending");
      expect(read(paying, reply(outcome, { reviewRecorded: true, settled: false }))).toBe(
        "pending",
      );
    },
  );

  it("lets only a trusted end close a started payment, and never offers it again", () => {
    expect(read(paying)).toBe("pending");
    expect(read(paying, reply())).toBe("pending");
    expect(read(paying, reply("active"))).toBe("active");
    const settled = (outcome?: string) =>
      read(paying, reply(outcome, { settled: true, reviewRecorded: true }));
    expect(settled("expired")).toBe("expired");
    expect(settled("unavailable")).toBe("unavailable");
    expect(settled("stale")).toBe("stale");
    expect(settled("review")).toBe("review");
    expect(settled("accepted")).toBe("pending");
    expect(settled()).toBe("pending");
  });

  it("has nothing to show before the first reply", () => {
    expect(toOrderResponse(order, [])).toBeUndefined();
  });

  it("leaves out other orders, and requests this order never made", () => {
    const other = reply("active", { orderReference: "r0" });
    const future = reply("active", { requestNumber: 2 });
    expect(toOrderResponse(order, [other, future])).toBeUndefined();
    expect(read(order, reply("expired"), other, future)).toBe("expired");
    expect(read(paying, other)).toBe("pending");
  });

  it("follows the newest request, whatever order the replies come in", () => {
    const attempt = { ...order, requestNumber: 2 };
    const first = reply("accepted");
    const second = reply("expired", { requestNumber: 2 });
    expect(read(attempt, first, second)).toBe("expired");
    expect(read(attempt, second, first)).toBe("expired");
    expect(read(attempt, first, reply(undefined, { requestNumber: 2 }))).toBe("pending");
  });

  it.each(["accepted", "expired", "unavailable", "invalid", "stale", "busy", "review"])(
    "waits, whatever %s said before, while a newer request is out",
    (outcome) => {
      const attempt = { ...order, requestNumber: 3 };
      const first = reply("accepted");
      const second = reply(outcome, { requestNumber: 2, settled: true, reviewRecorded: true });
      for (const waiting of [attempt, { ...attempt, paymentStarted: true }]) {
        expect(read(waiting, second)).toBe("pending");
        expect(read(waiting, first, second)).toBe("pending");
        expect(read(waiting, second, first)).toBe("pending");
      }
      // Its own reply ends the wait.
      expect(read(attempt, first, second, reply("busy", { requestNumber: 3 }))).toBe("busy");
    },
  );

  it.each([0, -1, 0.5, 1.5, NaN, Infinity, "1" as unknown as number])(
    "takes nothing from a reply numbered %s, active included",
    (requestNumber) => {
      const attempt = { ...order, requestNumber: 2 };
      for (const outcome of ["active", "accepted", "expired"]) {
        const damaged = reply(outcome, { requestNumber, settled: true });
        expect(toOrderResponse(attempt, [damaged])).toBeUndefined();
        expect(read({ ...attempt, paymentStarted: true }, damaged)).toBe("pending");
        expect(read(attempt, damaged, reply("busy", { requestNumber: 2 }))).toBe("busy");
        // Nor when the order on screen has the same damaged number.
        expect(toOrderResponse({ ...order, requestNumber }, [damaged])).toBeUndefined();
      }
    },
  );

  it("reads a repeated reply once and trusts neither of two that disagree", () => {
    const same = reply("accepted");
    expect(read(order, same, { ...same }, same)).toBe("accepted");
    expect(read(order, same, reply("expired"))).toBe("pending");
    expect(read(order, reply("expired"), same)).toBe("pending");
    expect(read(order, same, reply())).toBe("pending");
  });

  it.each([undefined, "accepted", "expired", "unavailable", "stale", "busy", "review", "?"])(
    "waits when active and %s answer the same request, in either order",
    (outcome) => {
      const active = reply("active");
      const other = reply(outcome, { settled: true, reviewRecorded: true });
      for (const attempt of [order, paying]) {
        expect(read(attempt, active, other)).toBe("pending");
        expect(read(attempt, other, active)).toBe("pending");
        expect(read(attempt, active, other, active)).toBe("pending");
        // A clear answer to the next request settles it.
        const next = { ...attempt, requestNumber: 2 };
        expect(read(next, active, other)).toBe("pending");
        expect(read(next, active, other, reply("active", { requestNumber: 2 }))).toBe("active");
      }
    },
  );

  it("never goes back to paying after a request clearly said active", () => {
    const attempt = { ...paying, requestNumber: 2 };
    expect(read(attempt, reply("active"))).toBe("active");
    expect(read({ ...attempt, paymentStarted: false }, reply("active"))).toBe("active");
    for (const outcome of [undefined, "expired", "invalid", "stale", "accepted"]) {
      const later = reply(outcome, { requestNumber: 2, settled: true });
      expect(read(attempt, reply("active"), later)).toBe("active");
      expect(read(attempt, later, reply("active"))).toBe("active");
      // Not even when the later request brings two replies that disagree.
      expect(read(attempt, later, reply("busy", { requestNumber: 2 }), reply("active"))).toBe(
        "active",
      );
      // What one order reached says nothing about the next.
      expect(read({ ...attempt, orderReference: "r2" }, reply("active"), later)).toBe("pending");
    }
  });

  it("changes nothing it is given", () => {
    const replies = Object.freeze([
      Object.freeze(reply("expired", { requestNumber: 2 })),
      Object.freeze(reply("accepted")),
    ]);
    const attempt = Object.freeze({ ...order, requestNumber: 2 });
    expect(toOrderResponse(attempt, replies)).toEqual(toOrderResponse(attempt, replies));
  });

  it.each(SUPPORTED_LOCALES)("shows no way to pay while in doubt in %s", (locale) => {
    const text = words[locale];
    const send = (attempt: OrderAttempt, ...replies: OrderReply[]) => {
      cleanup();
      const response = toOrderResponse(attempt, replies);
      render(
        <LocaleProvider effectiveLocale={locale}>
          <OrderResponse
            orderReference={attempt.orderReference}
            response={response}
            onAction={onAction}
          />
        </LocaleProvider>,
      );
    };
    send(order, reply("accepted"));
    expect(button()).toHaveAccessibleName(text.pay);
    for (const doubt of [reply("accepted"), reply("expired"), reply("stale"), reply()]) {
      send(paying, doubt);
      expect(status()).toHaveTextContent(text.pending[0]);
      expect(button()).toHaveAccessibleName(text.check);
    }
    // An old answer offers no step while the newest request is out.
    for (const old of [reply("accepted"), reply("expired")]) {
      send({ ...order, requestNumber: 2 }, old);
      expect(status()).toHaveTextContent(text.pending[0]);
      expect(button()).toHaveAccessibleName(text.check);
    }
    // The next order starts clean, whatever became of this one.
    send({ ...order, orderReference: "r2" }, reply("active"));
    expect(screen.queryByRole("button")).toBeNull();
  });
});
