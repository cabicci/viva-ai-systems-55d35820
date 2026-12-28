import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider, useLocale } from "@/lib/locale/locale-context";
import { LOCALE_META, SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import { OrderResponse, type OrderResponseStatus } from "./OrderResponse";

const statuses = [
  "accepted",
  "active",
  "pending",
  "busy",
  "unavailable",
  "expired",
  "review",
] as const;
const actions = {
  accepted: "pay",
  active: "learn",
  pending: "check",
  busy: "check",
  unavailable: "choose",
  expired: "choose",
  review: "check",
} as const;

/** Title and text of each status, then the buttons and the three passing messages. */
const words = {
  "ar-EG": {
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
    expect(status().textContent).toBe(text[name].join(""));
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
    expect(region).toHaveTextContent(words.en[name][0]);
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
