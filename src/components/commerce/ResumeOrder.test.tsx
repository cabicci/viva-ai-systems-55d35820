import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "@/lib/locale/locale-context";
import { SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import { ResumeOrder, type ResumeOrderState } from "./ResumeOrder";

const buttons = {
  "ar-EG": { pay: "كمّل الدفع", check: "شوف حالة الطلب" },
  "ar-MSA": { pay: "إتمام الدفع", check: "عرض حالة الطلب" },
  "ar-Gulf": { pay: "كمّل الدفع", check: "شوف حالة الطلب" },
  en: { pay: "Complete the payment", check: "Check the order status" },
} as const;
const { pay, check } = buttons.en;
const learn = "Continue learning";
const choose = "Back to your choices";

const own = { orderReference: "r1", context: "f1" };
const reply = (outcome?: string, more: object = {}) => ({
  ...own,
  requestNumber: 1,
  outcome,
  ...more,
});
const permit = (id: string, more: object = {}) => ({ ...own, id, ...more });
const attempt = (permitId: string, failed: boolean, more: object = {}) => ({
  ...own,
  permitId,
  failed,
  ...more,
});
const base: ResumeOrderState = {
  ...own,
  requestNumber: 1,
  replies: [reply("accepted")],
  attempts: [],
  permit: permit("p1"),
};

let settle: { resolve: () => void; reject: () => void }[];
const onAction = vi.fn(
  (..._: unknown[]) =>
    new Promise<void>((resolve, reject) =>
      settle.push({ resolve, reject: () => reject(new Error("no")) }),
    ),
);
const view = (state?: ResumeOrderState, locale: SupportedLocale = "en") => (
  <LocaleProvider effectiveLocale={locale}>
    <ResumeOrder state={state} onAction={onAction} />
  </LocaleProvider>
);
/** Opens the page; whatever an earlier one kept in memory is gone. */
const load = (more: Partial<ResumeOrderState> = {}, locale?: SupportedLocale) => {
  cleanup();
  const { rerender } = render(view({ ...base, ...more }, locale));
  return (next: Partial<ResumeOrderState> = {}) => rerender(view({ ...base, ...next }, locale));
};
const button = () => screen.getByRole("button");
const expectStep = (name: string) => expect(button()).toHaveAccessibleName(name);
const press = () => fireEvent.click(button());
const finish = (how: "resolve" | "reject", call = 0) => act(async () => settle[call][how]());

beforeEach(() => {
  vi.clearAllMocks();
  settle = [];
});
afterEach(cleanup);

describe.each(SUPPORTED_LOCALES)("resume order in %s", (locale) => {
  const text = buttons[locale];

  it("offers paying with a permit, and only checking once an attempt has started", () => {
    load({}, locale);
    expectStep(text.pay);
    load({ attempts: [attempt("p1", false)] }, locale);
    expectStep(text.check);
    load({ permit: undefined }, locale);
    expectStep(text.check);
  });
});

it("hands over the order, the family and the permit, and opens nothing by itself", () => {
  load();
  expect(onAction).not.toHaveBeenCalled();
  press();
  expect(onAction).toHaveBeenCalledExactlyOnceWith("pay", { ...own, permitId: "p1" });
  load({ replies: [reply("active")], attempts: [attempt("p1", false)] });
  expectStep(learn);
  expect(onAction).toHaveBeenCalledTimes(1);
  press();
  expect(onAction).toHaveBeenLastCalledWith("learn", own);
});

it("shows nothing until the parent has a confirmed state, or a first reply", () => {
  const { rerender } = render(view());
  expect(screen.queryByRole("button")).toBeNull();
  rerender(view({ ...base, replies: [] }));
  expect(screen.getByRole("status")).toBeEmptyDOMElement();
  for (const blank of [{ orderReference: "" }, { context: "" }]) {
    const all = { ...own, ...blank };
    rerender(
      view({ ...base, ...all, replies: [reply("accepted", all)], permit: permit("p1", all) }),
    );
    expect(screen.queryByRole("button")).toBeNull();
  }
});

describe("one press", () => {
  it("asks once for a double click and for clicks while it opens", () => {
    load();
    const target = button();
    act(() => {
      target.click();
      target.click();
    });
    press();
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status")).toHaveTextContent("One moment.");
  });

  it.each(["resolve", "reject"] as const)(
    "uses the permit up, also when the step ends with a %s",
    async (how) => {
      const send = load();
      const target = button();
      target.focus();
      press();
      await finish(how);
      // Back from the payment window: nothing is known yet, so only checking is left.
      expectStep(check);
      expect(button()).toBe(target);
      expect(target).toHaveFocus();
      // The second half of a late double click does not check either.
      fireEvent.click(button(), { detail: 2 });
      expect(onAction).toHaveBeenCalledTimes(1);
      // The same permit again, a new request, a new reply: none of them brings paying back.
      send();
      expectStep(check);
      send({ requestNumber: 2, replies: [reply("accepted", { requestNumber: 2 })] });
      expectStep(check);
      send({ permit: undefined });
      send();
      expectStep(check);
    },
  );

  it("does not take a new permit before the server knows how the first attempt ended", async () => {
    const send = load();
    press();
    send({ permit: permit("p2") });
    expectStep(check);
    await finish("reject");
    expectStep(check);
    send({ permit: permit("p2"), attempts: [attempt("p1", false)] });
    expectStep(check);
    send({ permit: permit("p2"), attempts: [attempt("p1", true)] });
    expectStep(pay);
    press();
    expect(onAction).toHaveBeenLastCalledWith("pay", { ...own, permitId: "p2" });
    expect(onAction).toHaveBeenCalledTimes(2);
  });
});

describe("after a reload", () => {
  it.each([undefined, "accepted", "expired", "stale", "unavailable", "busy", "?"])(
    "never offers paying or choosing while an attempt is in doubt and the reply is %s",
    (outcome) => {
      const attempts = [attempt("p1", false)];
      for (const more of [{}, { permit: undefined }, { permit: permit("p2") }]) {
        load({ attempts, replies: [reply(outcome)], ...more });
        expectStep(check);
        load({ attempts, replies: [], ...more });
        expectStep(check);
        load({
          attempts,
          ...more,
          requestNumber: 2,
          replies: [reply("accepted"), reply(outcome, { requestNumber: 2 })],
        });
        expectStep(check);
      }
    },
  );

  it("allows another attempt for the same order only with a new permit after a sure failure", () => {
    const failed = [attempt("p1", true)];
    load({ attempts: failed });
    expectStep(check);
    load({ attempts: failed, permit: undefined });
    expectStep(check);
    load({ attempts: failed, permit: permit("") });
    expectStep(check);
    load({ attempts: failed, permit: permit("p2") });
    expectStep(pay);
    // One of two attempts is still in doubt, or the record contradicts itself.
    load({ attempts: [...failed, attempt("p2", false)], permit: permit("p3") });
    expectStep(check);
    load({ attempts: [...failed, attempt("p1", false)], permit: permit("p2") });
    expectStep(check);
    load({ attempts: [attempt("p1", "yes" as unknown as boolean)], permit: permit("p2") });
    expectStep(check);
  });

  it("goes back to the choices when the attempt surely failed and the order has expired", () => {
    load({ attempts: [attempt("p1", true)], replies: [reply("expired")] });
    expectStep(choose);
  });

  it("keeps an activation, and waits for the newest reply", () => {
    const attempts = [attempt("p1", false)];
    const active = reply("active");
    load({ attempts, requestNumber: 2, replies: [active, reply("expired", { requestNumber: 2 })] });
    expectStep(learn);
    load({ requestNumber: 2, replies: [reply("accepted")] });
    expectStep(check);
  });
});

describe("another family or order", () => {
  const f2 = { context: "f2" };
  const r2 = { orderReference: "r2" };

  it.each([
    ["family", f2],
    ["order", r2],
  ])("leaves out replies, permits and attempts of the previous %s, late ones too", (_, next) => {
    const send = load({ replies: [reply("active")] });
    expectStep(learn);
    send({ ...next, replies: [reply("active")] });
    expect(screen.queryByRole("button")).toBeNull();
    // The first reply of the new one, then the old one once more.
    const accepted = reply("accepted", next);
    send({ ...next, replies: [accepted, reply("active")] });
    expectStep(check);
    send({ ...next, replies: [accepted, reply("expired")], permit: permit("p1", next) });
    expectStep(pay);
    send({
      ...next,
      replies: [accepted],
      permit: permit("p1", next),
      attempts: [attempt("p1", false)],
    });
    expectStep(pay);
  });

  it("is not touched by a payment that the previous family started", async () => {
    const send = load();
    press();
    const mine = { ...f2, replies: [reply("accepted", f2)], permit: permit("p1", f2) };
    send(mine);
    expectStep(pay);
    expect(screen.getByRole("status")).not.toHaveTextContent("One moment.");
    await finish("resolve");
    expectStep(pay);
    press();
    expect(onAction).toHaveBeenLastCalledWith("pay", { ...own, ...f2, permitId: "p1" });
    // Back to the first family: its own attempt is still in doubt.
    send();
    expectStep(check);
  });
});

it("keeps nothing in the browser", async () => {
  const store = vi.spyOn(Storage.prototype, "setItem");
  load();
  press();
  await finish("resolve");
  expect(store).not.toHaveBeenCalled();
});

describe("too little time left to pay by card", () => {
  const words = {
    "ar-EG": {
      short: "الوقت المتبقي مش كفاية للدفع بالكارت.",
      until: "طلبك محفوظ لحد Until text",
      kept: "طلبك محفوظ لحد موعده.",
      notCharged: "ضغطة الدفع دي ما اتخصمش بسببها أي مبلغ.",
    },
    "ar-MSA": {
      short: "الوقت المتبقي لا يكفي للدفع بالبطاقة.",
      until: "طلبك محفوظ حتى Until text",
      kept: "طلبك محفوظ حتى موعده.",
      notCharged: "لم يُخصم أي مبلغ بسبب محاولة الدفع هذه.",
    },
    "ar-Gulf": {
      short: "الوقت الباقي ما يكفي للدفع بالبطاقة.",
      until: "طلبك محفوظ لين Until text",
      kept: "طلبك محفوظ لين موعده.",
      notCharged: "ما انخصم أي مبلغ بسبب محاولة الدفع هذي.",
    },
    en: {
      short: "The time left is not enough to pay by card.",
      until: "Your order is kept until Until text",
      kept: "Your order is kept until its deadline.",
      notCharged: "No amount was taken because of this payment attempt.",
    },
  } as const;
  const short = (more: object = {}) => ({ ...own, paymentUntilText: "Until text", ...more });
  const notice = () => screen.queryByRole("alert");
  const expectBlocked = (locale: SupportedLocale = "en") => {
    expect(notice()).toHaveTextContent(words[locale].short);
    expect(screen.queryByRole("button")).toBeNull();
  };

  it.each(SUPPORTED_LOCALES)(
    "stops the card and says until when the order is kept in %s",
    (locale) => {
      const text = words[locale];
      const send = load({ cardWindowShort: short() }, locale);
      expectBlocked(locale);
      expect(notice()).toHaveTextContent(text.until);
      expect(screen.getByText("Until text").tagName).toBe("BDI");
      expect(notice()).not.toHaveTextContent(text.notCharged);
      // No other way to pay and no longer deadline is promised.
      expect(document.body.textContent).not.toMatch(/تحويل|تمديد|transfer|extend/i);

      // Without a date: a plain sentence, and still no card.
      for (const paymentUntilText of ["", "  ", undefined as unknown as string]) {
        send({ cardWindowShort: short({ paymentUntilText }) });
        expectBlocked(locale);
        expect(notice()).toHaveTextContent(text.kept);
      }
      expect(onAction).not.toHaveBeenCalled();
    },
  );

  it("stays stopped with a new permit, with none, and with a new request", () => {
    const send = load({ cardWindowShort: short() });
    for (const more of [
      { permit: permit("p2") },
      { permit: undefined },
      { requestNumber: 2, replies: [reply("accepted", { requestNumber: 2 })] },
      { attempts: [attempt("p1", true)], permit: permit("p2") },
    ]) {
      send({ cardWindowShort: short(), ...more });
      expectBlocked();
    }
    // Missing the permit alone does not turn the sure finding into a wait.
    send({ cardWindowShort: short(), permit: undefined });
    expect(screen.queryByText("We are checking your order")).toBeNull();
    expect(onAction).not.toHaveBeenCalled();
  });

  it("sets aside only the press the server refused, and says no amount was taken for it", async () => {
    const send = load();
    press();
    await finish("reject");
    expectStep(check);
    send({ cardWindowShort: short({ refusedPermitId: "p1" }) });
    expectBlocked();
    expect(notice()).toHaveTextContent(words.en.notCharged);
    expect(screen.queryByText("We are checking your order")).toBeNull();
    // A new permit does not bring the card back.
    send({ cardWindowShort: short({ refusedPermitId: "p1" }), permit: permit("p2") });
    expectBlocked();
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it("says nothing about an amount when no press was made on this screen", () => {
    load({ cardWindowShort: short({ refusedPermitId: "p1" }) });
    expectBlocked();
    expect(notice()).not.toHaveTextContent(words.en.notCharged);
  });

  it("keeps waiting when the refused permit is not the one that was pressed", async () => {
    const send = load();
    press();
    await finish("resolve");
    for (const refusedPermitId of ["p2", "", undefined, 1 as unknown as string]) {
      send({ cardWindowShort: short({ refusedPermitId }) });
      expectStep(check);
      expect(notice()).toBeNull();
    }
    send({ cardWindowShort: short({ refusedPermitId: "p2" }), permit: permit("p2") });
    expectStep(check);
    expect(notice()).toBeNull();
  });

  it("never sets aside an attempt on record, even for the refused permit", async () => {
    const send = load({
      attempts: [attempt("p1", false)],
      cardWindowShort: short({ refusedPermitId: "p1" }),
    });
    expectStep(check);
    expect(notice()).toBeNull();
    // Pressed here and on record: still in doubt.
    const again = load();
    press();
    await finish("reject");
    again({ attempts: [attempt("p1", false)], cardWindowShort: short({ refusedPermitId: "p1" }) });
    expectStep(check);
    expect(notice()).toBeNull();
    // Once the server is sure that it failed, the short time is what is left to say.
    again({ attempts: [attempt("p1", true)], cardWindowShort: short({ refusedPermitId: "p1" }) });
    expectBlocked();
    expect(notice()).not.toHaveTextContent(words.en.notCharged);
    void send;
  });

  it("puts another attempt in doubt before the short time", () => {
    load({
      attempts: [attempt("p0", false)],
      permit: permit("p1"),
      cardWindowShort: short({ refusedPermitId: "p1" }),
    });
    expectStep(check);
    expect(notice()).toBeNull();
  });

  it.each([
    ["active", learn],
    ["expired", choose],
    ["unavailable", choose],
    ["stale", "Review the latest offer"],
    ["busy", check],
    [undefined, check],
  ])("lets the reply %s come first", (outcome, step) => {
    load({ replies: [reply(outcome)], cardWindowShort: short({ refusedPermitId: "p1" }) });
    expectStep(step);
    expect(notice()).toBeNull();
  });

  it("keeps an activation of an earlier request before the short time", () => {
    load({
      requestNumber: 2,
      replies: [reply("active"), reply("accepted", { requestNumber: 2 })],
      cardWindowShort: short(),
    });
    expectStep(learn);
    expect(notice()).toBeNull();
  });

  it.each([
    ["another order", { orderReference: "r2" }],
    ["another family", { context: "f2" }],
    ["no order", { orderReference: undefined }],
  ])("ignores a finding about %s", async (_, other) => {
    const send = load({ cardWindowShort: short(other) });
    expectStep(pay);
    expect(notice()).toBeNull();
    // Its refused permit sets nothing aside here either.
    press();
    await finish("reject");
    send({ cardWindowShort: short({ ...other, refusedPermitId: "p1" }) });
    expectStep(check);
    expect(notice()).toBeNull();
  });

  it("does not carry the finding over to another family's order", () => {
    const f2 = { context: "f2" };
    const send = load({ cardWindowShort: short() });
    expectBlocked();
    send({
      ...f2,
      replies: [reply("accepted", f2)],
      permit: permit("p1", f2),
      cardWindowShort: short(),
    });
    expectStep(pay);
    expect(notice()).toBeNull();
  });

  it("does not bring the card back on this screen when a later state leaves the finding out", () => {
    const send = load({ cardWindowShort: short() });
    expectBlocked();
    send();
    expectBlocked();
    expect(notice()).toHaveTextContent(words.en.until);
    send({ permit: permit("p2") });
    expectBlocked();
    // Another family's order is not touched by it, and coming back finds it again.
    const f2 = { context: "f2" };
    send({ ...f2, replies: [reply("accepted", f2)], permit: permit("p1", f2) });
    expectStep(pay);
    // After a reload nothing is remembered: the parent passes the finding again.
    load();
    expectStep(pay);
  });
});
