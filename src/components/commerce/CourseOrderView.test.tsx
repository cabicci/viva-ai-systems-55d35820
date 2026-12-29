import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "@/lib/locale/locale-context";
import { LOCALE_META, SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import type { ChosenOfferData } from "./ChosenOffer";
import { CourseOrderView, type CourseOrderResult } from "./CourseOrderView";
import type {
  CourseConfirmReply,
  CourseResumeState,
  CourseReviewReply,
  CourseReviewRequest,
} from "./CourseReviewFlow";
import type { CourseSelectionBeneficiary, CourseSelectionTrack } from "./CourseSelection";
import type { OrderResponseAction } from "./OrderResponse";
import type { ResumeOrderState, ResumeOrderTarget } from "./ResumeOrder";

const words = {
  "ar-EG": { checking: "بنتأكد من حالة طلبك. مش محتاج تبعت أو تأكد تاني.", ask: "راجع الطلب" },
  "ar-MSA": {
    checking: "نتحقق من حالة طلبك. لا حاجة إلى الإرسال أو التأكيد مرة أخرى.",
    ask: "راجع الطلب",
  },
  "ar-Gulf": {
    checking: "نتأكد من حالة طلبك. ما تحتاج ترسل أو تأكد مرة ثانية.",
    ask: "راجع الطلب",
  },
  en: {
    checking: "We are checking where your order stands. There is no need to send or confirm again.",
    ask: "Review the order",
  },
} as const;
// Words of the parts that are only wired here, in English.
const parts = {
  confirm: "Confirm your choice",
  accepted: "Your order was accepted",
  pay: "Complete the payment",
  checkingOrder: "We are checking your order",
  check: "Check the order status",
  refused: "The confirmation was not accepted. Review your choice before confirming again.",
  stale:
    "The offer changed or ended, and nothing was recorded. Ask for the review again to see the new one.",
};

// Invented names, labels and ready texts; nothing here is a real learner, order or amount.
const tracks: CourseSelectionTrack[] = [
  {
    id: "t-a",
    name: "Track A",
    courses: [
      { id: "c-a", name: "Course A" },
      { id: "c-b", name: "Course B" },
    ],
  },
];
const one: CourseSelectionBeneficiary = {
  id: "r-1",
  name: "Child One",
  eligibleItemIds: ["c-a", "c-b"],
};
const offer: ChosenOfferData = {
  status: "review",
  reference: "offer-a",
  items: [
    {
      id: "line-a",
      name: "Course A",
      beneficiaryName: "Child One",
      durationText: "Duration text",
      dateText: "Date text",
      priceText: "Price text",
    },
  ],
  dueTodayText: "Total text",
};
const stateOf = (
  orderReference = "order-a",
  context = "family-a",
  more: Partial<ResumeOrderState> = {},
): ResumeOrderState => ({
  orderReference,
  context,
  requestNumber: 1,
  replies: [{ orderReference, context, requestNumber: 1, outcome: "accepted" }],
  attempts: [],
  permit: { orderReference, context, id: "permit-a" },
  ...more,
});
const orderOf = (readNumber: number, more: Record<string, unknown> = {}): CourseOrderResult =>
  ({
    kind: "order",
    sessionKey: "session-a",
    context: "family-a",
    readNumber,
    orderReference: "order-a",
    offerReference: "offer-a",
    state: stateOf(),
    ...more,
  }) as CourseOrderResult;

type Setup = {
  locale?: SupportedLocale;
  sessionKey?: string;
  context?: string;
  readNumber?: number;
  result?: unknown;
  beneficiaries?: CourseSelectionBeneficiary[];
};
function show(setup: Setup = {}) {
  const onReview = vi.fn<(request: CourseReviewRequest) => Promise<CourseReviewReply>>(
    async () => ({ kind: "offer", offer }),
  );
  const onConfirm = vi.fn<(reference: string) => Promise<CourseConfirmReply>>(async () => ({
    recorded: true,
  }));
  const onResume = vi.fn<(state: CourseResumeState) => void>();
  const onOrderAction = vi.fn<
    (action: OrderResponseAction, target: ResumeOrderTarget) => Promise<void>
  >(async () => {});
  const page = (now: Setup) => (
    <LocaleProvider effectiveLocale={now.locale ?? "en"}>
      <CourseOrderView
        sessionKey={now.sessionKey ?? "session-a"}
        context={now.context ?? "family-a"}
        readNumber={now.readNumber ?? 0}
        result={now.result as CourseOrderResult | undefined}
        tracks={tracks}
        beneficiaries={now.beneficiaries ?? [one]}
        onReview={onReview}
        onConfirm={onConfirm}
        onResume={onResume}
        onOrderAction={onOrderAction}
      />
    </LocaleProvider>
  );
  let last = setup;
  const view = render(page(setup));
  return {
    onReview,
    onConfirm,
    onResume,
    onOrderAction,
    container: view.container,
    again: (next: Setup) => {
      last = { ...last, ...next };
      view.rerender(page(last));
    },
  };
}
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
const press = async (name: string) => {
  await act(async () => {
    fireEvent.click(screen.getAllByRole("button", { name }).at(-1)!);
  });
};
const chooseAndAsk = async (locale: SupportedLocale = "en", course = "Course A") => {
  fireEvent.click(screen.getByRole("checkbox", { name: course }));
  await press(words[locale].ask);
};
/** Chooses, reviews and confirms; the confirmation ends as the spy says. */
const confirmOrder = async () => {
  await chooseAndAsk();
  await press(parts.confirm);
};
const isChoosing = () => screen.queryAllByRole("checkbox").length > 0;
const dialog = () => screen.queryByRole("dialog");

afterEach(cleanup);

describe("CourseOrderView", () => {
  it.each(SUPPORTED_LOCALES)(
    "starts with the selection and waits plainly after confirming in %s",
    async (locale) => {
      const text = words[locale];
      const { onReview, onConfirm, onOrderAction, container } = show({ locale });
      expect(isChoosing()).toBe(true);
      fireEvent.click(screen.getByRole("checkbox", { name: "Course A" }));
      await press(text.ask);
      const confirmButton = within(dialog()!)
        .getAllByRole("button")
        .find((button) => button.hasAttribute("aria-disabled"))!;
      await act(async () => {
        fireEvent.click(confirmButton);
      });
      expect(onConfirm).toHaveBeenCalledExactlyOnceWith("offer-a");

      const note = screen.getByRole("status");
      expect(note).toHaveTextContent(text.checking);
      expect(note).toHaveAttribute("dir", LOCALE_META[locale].dir);
      expect(note).toHaveFocus();
      // One sentence and nothing else: no name, amount, offer, button or payment.
      expect(container.textContent).toBe(text.checking);
      expect(document.body.textContent).not.toMatch(/Child One|Course A|Total text|Price text/);
      expect(document.body.querySelector("button, input, a, [role=dialog]")).toBeNull();
      expect(container.textContent).not.toMatch(/\d/);
      expect(onReview).toHaveBeenCalledTimes(1);
      expect(onOrderAction).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["is lost", (held: ReturnType<typeof hold>) => held.reject()],
    ["is not clear", (held: ReturnType<typeof hold>) => held.answer({})],
    ["is empty", (held: ReturnType<typeof hold>) => held.answer(undefined)],
  ])("waits the same way when the confirmation %s", async (_, end) => {
    const { onConfirm, container } = show();
    await chooseAndAsk();
    const held = hold(onConfirm);
    await press(parts.confirm);
    await end(held);
    expect(container.textContent).toBe(words.en.checking);
    expect(dialog()).toBeNull();
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("moves to the order only with the parent's matching result", async () => {
    const { again, onOrderAction, container } = show();
    await confirmOrder();
    again({ readNumber: 1 });
    expect(container.textContent).toBe(words.en.checking);
    again({ result: orderOf(1) });
    expect(screen.getByText(parts.accepted)).toBeInTheDocument();
    expect(screen.queryByText(words.en.checking)).toBeNull();
    expect(isChoosing()).toBe(false);

    await press(parts.pay);
    expect(onOrderAction).toHaveBeenCalledTimes(1);
    expect(onOrderAction).toHaveBeenCalledWith("pay", {
      orderReference: "order-a",
      context: "family-a",
      permitId: "permit-a",
    });
  });

  it("offers no payment without the server's own permit", async () => {
    const { again } = show();
    await confirmOrder();
    again({
      readNumber: 1,
      result: orderOf(1, { state: stateOf("order-a", "family-a", { permit: undefined }) }),
    });
    expect(screen.getByText(parts.checkingOrder)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: parts.pay })).toBeNull();
    expect(screen.getByRole("button", { name: parts.check })).toBeInTheDocument();
  });

  it.each([
    ["another session", { sessionKey: "session-b" }],
    ["another family", { context: "family-b" }],
    ["an older read", { readNumber: 1 }],
    ["a read that was never made", { readNumber: 3 }],
    ["a damaged read number", { readNumber: "2" }],
    ["no order reference", { orderReference: " " }],
    ["another offer", { offerReference: "offer-b" }],
    ["no offer reference", { offerReference: undefined }],
    ["a state about another order", { state: stateOf("order-b") }],
    ["a state about another family", { state: stateOf("order-a", "family-b") }],
    ["no state", { state: undefined }],
    [
      "a state without its lists",
      { state: { orderReference: "order-a", context: "family-a", requestNumber: 1 } },
    ],
    ["an unknown kind", { kind: "paid" }],
  ])("keeps waiting on a result for %s", async (_, more) => {
    const { again, container, onOrderAction } = show();
    await confirmOrder();
    again({ readNumber: 2, result: orderOf(2, more) });
    expect(container.textContent).toBe(words.en.checking);
    expect(screen.queryByRole("button")).toBeNull();
    expect(onOrderAction).not.toHaveBeenCalled();
  });

  it("does not take a resume state for the order: it waits for the matching result", async () => {
    const { again, onReview, onResume, container } = show();
    onReview.mockResolvedValueOnce({ kind: "resume", state: "accepted" });
    await chooseAndAsk();
    expect(onResume).toHaveBeenCalledExactlyOnceWith("accepted");
    // The flow's own sentence is not repeated beside this one.
    expect(container.textContent).toBe(words.en.checking);
    expect(screen.queryByRole("button")).toBeNull();

    again({ readNumber: 1, result: orderOf(1, { state: stateOf("order-b") }) });
    expect(container.textContent).toBe(words.en.checking);
    // No offer was confirmed from here, so the order needs no offer reference.
    again({ readNumber: 2, result: orderOf(2, { offerReference: undefined }) });
    expect(screen.getByText(parts.accepted)).toBeInTheDocument();
    expect(onResume).toHaveBeenCalledTimes(1);
  });

  it("shows an order the parent already holds, as after a reload", () => {
    const { onReview, onConfirm } = show({ readNumber: 4, result: orderOf(4) });
    expect(screen.getByText(parts.accepted)).toBeInTheDocument();
    expect(isChoosing()).toBe(false);
    expect(onReview).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("keeps the order on screen while a newer read is out, then takes its result", async () => {
    const { again, onOrderAction } = show({ readNumber: 1, result: orderOf(1) });
    await press(parts.pay);
    again({ readNumber: 2 });
    expect(screen.getByText(/payment step is open|checking your order/i)).toBeInTheDocument();
    expect(screen.queryByText(words.en.checking)).toBeNull();
    again({
      result: orderOf(2, {
        state: stateOf("order-a", "family-a", {
          requestNumber: 2,
          replies: [
            { orderReference: "order-a", context: "family-a", requestNumber: 2, outcome: "active" },
          ],
          permit: undefined,
        }),
      }),
    });
    expect(screen.getByText("Activated")).toBeInTheDocument();
    // An older result handed over again changes nothing.
    again({ result: orderOf(1) });
    expect(screen.getByText("Activated")).toBeInTheDocument();
    expect(onOrderAction).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["was not recorded", { recorded: false }, parts.refused],
    ["met a stale offer", { kind: "stale" }, parts.stale],
  ])("hands a confirmation that %s back to the review", async (_, reply, sentence) => {
    const { onConfirm, onReview } = show();
    onConfirm.mockResolvedValueOnce(reply as CourseConfirmReply);
    await confirmOrder();
    expect(screen.queryByText(words.en.checking)).toBeNull();
    expect(screen.getAllByText(sentence)).toHaveLength(1);
    await act(async () => {});
    // The choice is still there, and nothing was sent again.
    expect(document.body.querySelector("input[type=checkbox]")).not.toBeNull();
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onReview).toHaveBeenCalledTimes(1);
  });

  it("returns to a clean selection when the server proves nothing was recorded", async () => {
    const { again, onConfirm, onReview } = show();
    const held = hold(onConfirm);
    await confirmOrder();
    await held.reject();
    again({
      readNumber: 1,
      result: {
        kind: "none",
        sessionKey: "session-a",
        context: "family-a",
        readNumber: 1,
        offerReference: "offer-b",
      },
    });
    expect(screen.getByRole("status")).toHaveTextContent(words.en.checking);
    again({
      readNumber: 2,
      result: {
        kind: "none",
        sessionKey: "session-a",
        context: "family-a",
        readNumber: 2,
        offerReference: "offer-a",
      },
    });
    expect(screen.queryByText(words.en.checking)).toBeNull();
    expect(isChoosing()).toBe(true);
    expect(screen.queryAllByRole("checkbox", { checked: true })).toHaveLength(0);
    expect(dialog()).toBeNull();
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onReview).toHaveBeenCalledTimes(1);
  });

  it("does not take a 'none' result when nothing was confirmed from here", () => {
    show({
      readNumber: 1,
      result: {
        kind: "none",
        sessionKey: "session-a",
        context: "family-a",
        readNumber: 1,
        offerReference: "offer-a",
      },
    });
    expect(isChoosing()).toBe(true);
  });

  it.each([
    ["the account", { sessionKey: "session-b" }, { sessionKey: "session-a" }],
    ["the family", { context: "family-b" }, { context: "family-a" }],
  ])(
    "hides an order at once when %s changes, even after it changes back",
    async (_, away, back) => {
      const { again } = show({ readNumber: 3, result: orderOf(3) });
      expect(screen.getByText(parts.accepted)).toBeInTheDocument();
      again(away);
      expect(screen.queryByText(parts.accepted)).toBeNull();
      expect(screen.queryByRole("button", { name: parts.pay })).toBeNull();
      expect(isChoosing()).toBe(true);
      again(back);
      expect(screen.queryByText(parts.accepted)).toBeNull();
      expect(screen.queryByRole("button", { name: parts.pay })).toBeNull();
      expect(isChoosing()).toBe(true);
      // Only a read made after the change brings it back.
      again({ readNumber: 4, result: orderOf(4) });
      expect(screen.getByText(parts.accepted)).toBeInTheDocument();
    },
  );

  it.each([
    ["the account", { sessionKey: "session-b" }, { sessionKey: "session-a" }],
    ["the family", { context: "family-b" }, { context: "family-a" }],
  ])(
    "ends the wait when %s changes, and ignores the confirmation's late answer",
    async (_, away, back) => {
      const { again, onConfirm } = show();
      await chooseAndAsk();
      const held = hold(onConfirm);
      await press(parts.confirm);
      again(away);
      await held.answer({ recorded: true });
      expect(screen.queryByText(words.en.checking)).toBeNull();
      expect(isChoosing()).toBe(true);
      again(back);
      expect(screen.queryByText(words.en.checking)).toBeNull();
      expect(screen.queryAllByRole("checkbox", { checked: true })).toHaveLength(0);
      expect(document.body.textContent).not.toMatch(/Total text/);
    },
  );

  it("starts the selection over after a change while waiting", async () => {
    const { again, container } = show();
    await confirmOrder();
    expect(container.textContent).toBe(words.en.checking);
    again({ context: "family-b" });
    expect(isChoosing()).toBe(true);
    again({ context: "family-a" });
    expect(isChoosing()).toBe(true);
    expect(screen.queryByText(words.en.checking)).toBeNull();
  });
});
