import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "@/lib/locale/locale-context";
import { LOCALE_META, SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import type { ChosenOfferData } from "./ChosenOffer";
import {
  COUPON_CODE_MAX_LENGTH,
  CourseReviewFlow,
  type CourseConfirmReply,
  type CourseResumeState,
  type CoursePendingOffer,
  type CourseReviewReply,
  type CourseReviewRequest,
} from "./CourseReviewFlow";
import type { CourseSelectionBeneficiary, CourseSelectionTrack } from "./CourseSelection";

const words = {
  "ar-EG": {
    couponLabel: "كود الخصم (اختياري)",
    invalidCoupon: "كود الخصم ده مش مقبول مع الاختيار ده. غيّره أو امسحه واطلب المراجعة تاني.",
    unavailable: "الاختيار ده مش متاح دلوقتي. غيّر اختيارك واطلب المراجعة تاني.",
    review: "اختيارك محتاج مراجعة قبل ما نعرضه عليك. مفيش حاجة مطلوبة منك دلوقتي.",
    showOffer: "اعرض الطلب",
    waiting: "طلبك مستني التحقق. مش محتاج تبعته تاني.",
    stale: "العرض اتغيّر أو انتهى، ومفيش حاجة اتسجلت. اطلب المراجعة تاني علشان تشوف العرض الجديد.",
    accepted: "طلبك اتأكد قبل كده، وباقي خطوة الدفع.",
    active: "اختيارك متفعّل بالفعل. مفيش حاجة مطلوبة منك هنا.",
    ask: "راجع الطلب",
  },
  "ar-MSA": {
    couponLabel: "رمز الخصم (اختياري)",
    invalidCoupon: "رمز الخصم غير مقبول مع هذا الاختيار. غيّره أو احذفه واطلب المراجعة مرة أخرى.",
    unavailable: "هذا الاختيار غير متاح الآن. غيّر اختيارك واطلب المراجعة مرة أخرى.",
    review: "اختيارك يحتاج إلى مراجعة قبل عرضه عليك. لا شيء مطلوب منك الآن.",
    showOffer: "اعرض الطلب",
    waiting: "طلبك في انتظار التحقق. لا حاجة إلى إرساله مرة أخرى.",
    stale: "تغيّر العرض أو انتهى، ولم يُسجَّل شيء. اطلب المراجعة مرة أخرى لترى العرض الجديد.",
    accepted: "تم تأكيد طلبك من قبل، وبقيت خطوة الدفع.",
    active: "اختيارك مفعَّل بالفعل. لا شيء مطلوب منك هنا.",
    ask: "راجع الطلب",
  },
  "ar-Gulf": {
    couponLabel: "كود الخصم (اختياري)",
    invalidCoupon: "كود الخصم مو مقبول مع هالاختيار. غيّره أو امسحه واطلب المراجعة مرة ثانية.",
    unavailable: "هالاختيار مو متاح الحين. غيّر اختيارك واطلب المراجعة مرة ثانية.",
    review: "اختيارك يحتاج مراجعة قبل ما نعرضه عليك. ما فيه شي مطلوب منك الحين.",
    showOffer: "اعرض الطلب",
    waiting: "طلبك ينتظر التحقق. ما تحتاج ترسله مرة ثانية.",
    stale: "العرض تغيّر أو انتهى، وما انسجّل شي. اطلب المراجعة مرة ثانية عشان تشوف العرض الجديد.",
    accepted: "طلبك تأكّد من قبل، وباقي خطوة الدفع.",
    active: "اختيارك مفعّل من قبل. ما فيه شي مطلوب منك هنا.",
    ask: "راجع الطلب",
  },
  en: {
    couponLabel: "Discount code (optional)",
    invalidCoupon:
      "This discount code is not accepted with this choice. Change or clear it and ask for the review again.",
    unavailable: "This choice is not available right now. Change it and ask for the review again.",
    review: "Your choice needs a review before we can show it. Nothing is needed from you now.",
    showOffer: "Show the order",
    waiting: "Your order is waiting to be verified. There is no need to send it again.",
    stale:
      "The offer changed or ended, and nothing was recorded. Ask for the review again to see the new one.",
    accepted: "Your order was confirmed before, and the payment step is still to come.",
    active: "Your choice is already active. Nothing is needed from you here.",
    ask: "Review the order",
  },
} as const;
// Words of the parts that are only wired here, in English.
const parts = {
  confirm: "Confirm your choice",
  back: "Back to your choices",
  refused: "The confirmation was not accepted. Review your choice before confirming again.",
  pending: "Your choice is under review. There is no need to confirm it again.",
  failed: "The review did not go through. Your choice is unchanged and you can ask again.",
  unclear: "No clear answer came back for the review. Change the choice to ask again.",
  owned: "The curricula you chose are already owned",
};

// Invented names, labels and ready texts; nothing here is a real learner, curriculum or amount.
const all = ["c-a", "c-b", "c-c"];
const tracks: CourseSelectionTrack[] = [
  {
    id: "t-a",
    name: "Track A",
    courses: [
      { id: "c-a", name: "Course A" },
      { id: "c-b", name: "Course B" },
    ],
  },
  { id: "t-b", name: "Track B", courses: [{ id: "c-c", name: "Course C" }] },
];
const one: CourseSelectionBeneficiary = { id: "r-1", name: "Child One", eligibleItemIds: all };
const two: CourseSelectionBeneficiary = { id: "r-2", name: "Child Two", eligibleItemIds: all };
const offerOf = (reference: string, status: "review" | "exempt" | "pending" = "review") =>
  ({
    status,
    reference,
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
    dueTodayText: `Total text ${reference}`,
  }) satisfies ChosenOfferData;

const pendingOf = (reference: string): CoursePendingOffer => ({
  ...offerOf(reference),
  status: "pending",
});

type Review = (request: CourseReviewRequest) => Promise<CourseReviewReply>;
type Confirm = (reference: string) => Promise<CourseConfirmReply>;
type Setup = {
  locale?: SupportedLocale;
  sessionKey?: string;
  beneficiaries?: CourseSelectionBeneficiary[];
  pendingOffer?: CoursePendingOffer;
};

function show(setup: Setup = {}) {
  const onReview = vi.fn<Review>(async () => ({ kind: "offer", offer: offerOf("ref-a") }));
  const onConfirm = vi.fn<Confirm>(async () => ({ recorded: true }));
  const onResume = vi.fn<(state: CourseResumeState) => void>();
  const page = (now: Setup) => (
    <LocaleProvider effectiveLocale={now.locale ?? "en"}>
      <CourseReviewFlow
        sessionKey={now.sessionKey ?? "session-a"}
        tracks={tracks}
        beneficiaries={now.beneficiaries ?? [one, two]}
        pendingOffer={now.pendingOffer}
        onReview={onReview}
        onConfirm={onConfirm}
        onResume={onResume}
      />
    </LocaleProvider>
  );
  const view = render(page(setup));
  return {
    onReview,
    onConfirm,
    onResume,
    container: view.container,
    again: (next: Setup) => view.rerender(page({ ...setup, ...next })),
  };
}
/** Makes the next call wait; the returned functions answer it or let it fail outright. */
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
const person = (name: string) => screen.getByRole("group", { name });
const choose = (name: string, course: string) =>
  fireEvent.click(within(person(name)).getByRole("checkbox", { name: course }));
const askButton = (locale: SupportedLocale = "en") =>
  screen.getByRole("button", { name: words[locale].ask });
const ask = async (locale: SupportedLocale = "en") => {
  await act(async () => {
    fireEvent.click(askButton(locale));
  });
};
const coupon = (locale: SupportedLocale = "en") =>
  screen.getByRole("textbox", { name: words[locale].couponLabel });
const typeCoupon = (code: string) => fireEvent.change(coupon(), { target: { value: code } });
const dialog = () => screen.queryByRole("dialog");
const press = async (name: string) => {
  await act(async () => {
    // The dialog has two ways back; the last one is the button under the summary.
    fireEvent.click(screen.getAllByRole("button", { name }).at(-1)!);
  });
};
const request = (spy: ReturnType<typeof vi.fn<Review>>, index = -1) => spy.mock.calls.at(index)![0];

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("CourseReviewFlow", () => {
  it.each(SUPPORTED_LOCALES)("goes from a selection to the offer in %s", async (locale) => {
    const { onReview, onConfirm, container } = show({ locale });
    expect(container.firstElementChild).toHaveAttribute("dir", LOCALE_META[locale].dir);
    expect(coupon(locale)).toHaveValue("");
    choose("Child One", "Course A");
    await ask(locale);
    expect(onReview).toHaveBeenCalledTimes(1);
    expect(within(dialog()!).getByText("Total text ref-a")).toBeInTheDocument();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("sends the selection, a trimmed coupon and a request key, and prices nothing", async () => {
    const { onReview } = show();
    onReview.mockResolvedValue({ kind: "review" });
    choose("Child One", "Course A");
    choose("Child Two", "Course A");
    choose("Child Two", "Course C");
    typeCoupon("  CODE-A ");
    await ask();
    const sent = request(onReview);
    expect(sent).toEqual({
      choices: [
        { itemId: "c-a", beneficiaryId: "r-1" },
        { itemId: "c-a", beneficiaryId: "r-2" },
        { itemId: "c-c", beneficiaryId: "r-2" },
      ],
      paths: [{ beneficiaryId: "r-2" }],
      requestKey: expect.any(String),
      attempt: 1,
      couponCode: "CODE-A",
    });
    expect(sent.requestKey).not.toMatch(/r-1|r-2|session-a|CODE/);

    typeCoupon("   ");
    await ask();
    expect(request(onReview)).not.toHaveProperty("couponCode");
    expect(coupon()).toHaveAttribute("maxlength", String(COUPON_CODE_MAX_LENGTH));
  });

  it("repeats the key for the same request and gives a new one to anything else", async () => {
    const { onReview } = show();
    onReview.mockResolvedValueOnce({ ok: false });
    choose("Child One", "Course A");
    await ask();
    expect(screen.getByText(parts.failed)).toBeInTheDocument();
    expect(dialog()).toBeNull();
    // Nothing is asked again unless the learner presses.
    expect(onReview).toHaveBeenCalledTimes(1);

    onReview.mockResolvedValue({ kind: "review" });
    await ask();
    const [first, again] = [request(onReview, 0), request(onReview, 1)];
    expect(again).toEqual({ ...first, attempt: 2 });

    choose("Child One", "Course B");
    await ask();
    const other = request(onReview);
    expect(other.requestKey).not.toBe(first.requestKey);
    expect(other.attempt).toBe(1);

    choose("Child One", "Course B");
    await ask();
    expect(request(onReview)).toEqual({ ...first, attempt: 3 });

    typeCoupon("CODE-A");
    await ask();
    expect(request(onReview).requestKey).not.toBe(first.requestKey);
    expect(new Set(onReview.mock.calls.map(([sent]) => sent.requestKey)).size).toBe(3);
  });

  it("uses different keys in another mount", async () => {
    const first = show();
    first.onReview.mockResolvedValue({ kind: "review" });
    choose("Child One", "Course A");
    await ask();
    cleanup();
    const second = show();
    second.onReview.mockResolvedValue({ kind: "review" });
    choose("Child One", "Course A");
    await ask();
    expect(request(second.onReview).requestKey).not.toBe(request(first.onReview).requestKey);
  });

  it("shows the owned notice instead of an offer", async () => {
    const { onReview, onConfirm } = show();
    onReview.mockResolvedValue({
      kind: "owned",
      items: [{ id: "o-1", name: "Course A", beneficiaryName: "Child One" }],
    });
    choose("Child One", "Course A");
    await ask();
    const notice = screen.getByRole("region", { name: parts.owned });
    expect(within(notice).getByRole("listitem")).toHaveTextContent("Course A");
    expect(dialog()).toBeNull();
    expect(screen.queryByRole("button", { name: words.en.showOffer })).toBeNull();
    expect(onConfirm).not.toHaveBeenCalled();

    choose("Child One", "Course B");
    expect(screen.queryByRole("region", { name: parts.owned })).toBeNull();
  });

  it.each(SUPPORTED_LOCALES)("says why there is no offer in %s", async (locale) => {
    const text = words[locale];
    const { onReview } = show({ locale });
    choose("Child One", "Course A");
    onReview.mockResolvedValueOnce({ kind: "unavailable" });
    await ask(locale);
    expect(screen.getByText(text.unavailable)).toBeInTheDocument();
    choose("Child One", "Course B");
    expect(screen.queryByText(text.unavailable)).toBeNull();

    onReview.mockResolvedValueOnce({ kind: "review" });
    await ask(locale);
    expect(screen.getByText(text.review)).toBeInTheDocument();
    choose("Child One", "Course C");

    onReview.mockResolvedValueOnce({ kind: "invalid_coupon" });
    await ask(locale);
    expect(screen.getByRole("alert")).toHaveTextContent(text.invalidCoupon);
    expect(coupon(locale)).toHaveAttribute("aria-invalid", "true");
    expect(coupon(locale)).toHaveAccessibleDescription(text.invalidCoupon);
    expect(dialog()).toBeNull();
  });

  it("frees the review after the coupon changes, with nothing kept from before", async () => {
    const { onReview } = show();
    choose("Child One", "Course A");
    typeCoupon("CODE-A");
    onReview.mockResolvedValueOnce({ kind: "invalid_coupon" });
    await ask();
    expect(askButton()).toHaveAttribute("aria-disabled", "true");

    typeCoupon("CODE-B");
    expect(screen.getByRole("alert")).toBeEmptyDOMElement();
    expect(coupon()).toHaveAttribute("aria-invalid", "false");
    expect(within(person("Child One")).getByRole("checkbox", { name: "Course A" })).toBeChecked();
    expect(askButton()).toHaveAttribute("aria-disabled", "false");
    await ask();
    expect(request(onReview).couponCode).toBe("CODE-B");
    expect(dialog()).not.toBeNull();
  });

  it.each([
    ["the selection changed", () => choose("Child One", "Course B")],
    [
      "the selection changed and came back",
      () => {
        choose("Child One", "Course B");
        choose("Child One", "Course B");
      },
    ],
    ["the coupon changed", () => typeCoupon("CODE-B")],
    [
      "the coupon changed and came back",
      () => {
        typeCoupon("CODE-B");
        typeCoupon("");
      },
    ],
  ])("ignores an answer that comes after %s", async (_, change) => {
    const { onReview } = show();
    choose("Child One", "Course A");
    const old = hold(onReview);
    await ask();
    change();
    await old.answer({ kind: "offer", offer: offerOf("ref-old") });
    expect(dialog()).toBeNull();
    expect(screen.queryByRole("button", { name: words.en.showOffer })).toBeNull();
    expect(screen.queryByText(/ref-old/)).toBeNull();
  });

  it.each([
    ["the family", { beneficiaries: [one] }],
    ["the session", { sessionKey: "session-b" }],
  ])("ignores an answer that comes after %s changed", async (_, next) => {
    const { onReview, again } = show();
    choose("Child One", "Course A");
    const old = hold(onReview);
    await ask();
    again(next);
    await old.answer({ kind: "offer", offer: offerOf("ref-old") });
    expect(dialog()).toBeNull();
    expect(screen.queryByRole("button", { name: words.en.showOffer })).toBeNull();
  });

  it("drops the offer on screen when the family changes, even if it changes back", async () => {
    const { again } = show();
    choose("Child One", "Course A");
    await ask();
    expect(dialog()).not.toBeNull();
    again({ beneficiaries: [one] });
    expect(dialog()).toBeNull();
    expect(screen.queryByRole("button", { name: words.en.showOffer })).toBeNull();
    again({ beneficiaries: [one, two] });
    expect(dialog()).toBeNull();
    expect(screen.queryByRole("button", { name: words.en.showOffer })).toBeNull();
  });

  it("starts over under a new session: no choice, coupon or offer is carried", async () => {
    const { again, onReview } = show();
    choose("Child One", "Course A");
    typeCoupon("CODE-A");
    await ask();
    again({ sessionKey: "session-b" });
    expect(dialog()).toBeNull();
    expect(coupon()).toHaveValue("");
    expect(screen.queryAllByRole("checkbox", { checked: true })).toHaveLength(0);
    expect(askButton()).toHaveAttribute("aria-disabled", "true");
    await ask();
    expect(onReview).toHaveBeenCalledTimes(1);
  });

  it("closes the offer, gives the focus back and shows it again on request", async () => {
    const { onReview } = show();
    choose("Child One", "Course A");
    askButton().focus();
    await ask();
    await press(parts.back);
    expect(dialog()).toBeNull();
    await waitFor(() => expect(askButton()).toHaveFocus());

    const again = screen.getByRole("button", { name: words.en.showOffer });
    again.focus();
    await press(words.en.showOffer);
    expect(within(dialog()!).getByText("Total text ref-a")).toBeInTheDocument();
    expect(onReview).toHaveBeenCalledTimes(1);
    await press(parts.back);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: words.en.showOffer })).toHaveFocus(),
    );

    choose("Child One", "Course B");
    expect(screen.queryByRole("button", { name: words.en.showOffer })).toBeNull();
    await ask();
    expect(onReview).toHaveBeenCalledTimes(2);
  });

  it("confirms the reference on screen once, then waits", async () => {
    const { onReview, onConfirm } = show();
    choose("Child One", "Course A");
    await ask();
    await press(parts.confirm);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith("ref-a");
    expect(screen.getByText(words.en.waiting)).toBeInTheDocument();
    expect(within(dialog()!).getAllByText(parts.pending).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: parts.confirm })).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();

    await press(parts.back);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: words.en.showOffer })).toHaveFocus(),
    );
    await press(words.en.showOffer);
    expect(screen.queryByRole("button", { name: parts.confirm })).toBeNull();
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onReview).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["is lost", (held: ReturnType<typeof hold>) => held.reject()],
    ["is not clear", (held: ReturnType<typeof hold>) => held.answer({})],
    ["is empty", (held: ReturnType<typeof hold>) => held.answer(undefined)],
  ])("waits and never sends again when the confirmation %s", async (_, end) => {
    const { onConfirm, again } = show();
    choose("Child One", "Course A");
    await ask();
    const held = hold(onConfirm);
    await press(parts.confirm);
    await end(held);
    expect(screen.getByText(words.en.waiting)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: parts.confirm })).toBeNull();
    expect(screen.queryByText(parts.refused)).toBeNull();
    // The wait outlives a change of the lists: what was sent may have been recorded.
    again({ beneficiaries: [one] });
    expect(screen.getByText(words.en.waiting)).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(onConfirm).toHaveBeenCalledTimes(1);
    // What was read before the change is gone for good, and the wait stays.
    expect(dialog()).toBeNull();
    expect(screen.queryByRole("button", { name: words.en.showOffer })).toBeNull();
    again({ beneficiaries: [one, two] });
    expect(screen.getByText(words.en.waiting)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: words.en.showOffer })).toBeNull();
    expect(screen.queryByText(/Total text|Child One/)).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("lets the learner confirm again only when nothing was recorded", async () => {
    const { onConfirm } = show();
    choose("Child One", "Course A");
    await ask();
    onConfirm.mockResolvedValueOnce({ recorded: false });
    await press(parts.confirm);
    expect(within(dialog()!).getByText(parts.refused)).toBeInTheDocument();
    expect(screen.queryByText(words.en.waiting)).toBeNull();
    // By hand only.
    expect(onConfirm).toHaveBeenCalledTimes(1);
    await press(parts.confirm);
    expect(onConfirm).toHaveBeenCalledTimes(2);
    expect(onConfirm).toHaveBeenLastCalledWith("ref-a");
    expect(screen.getByText(words.en.waiting)).toBeInTheDocument();
  });

  it("sends one confirmation however fast the button is pressed", async () => {
    const { onConfirm } = show();
    choose("Child One", "Course A");
    await ask();
    const held = hold(onConfirm);
    const button = screen.getByRole("button", { name: parts.confirm });
    await act(async () => {
      fireEvent.click(button);
      fireEvent.click(button);
    });
    await press(parts.confirm);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    await held.answer({ recorded: true });
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("confirms the newer offer after a second review, never the first", async () => {
    const { onReview, onConfirm } = show();
    choose("Child One", "Course A");
    await ask();
    await press(parts.back);
    choose("Child One", "Course B");
    onReview.mockResolvedValueOnce({ kind: "offer", offer: offerOf("ref-b") });
    await ask();
    expect(within(dialog()!).getByText("Total text ref-b")).toBeInTheDocument();
    expect(screen.queryByText("Total text ref-a")).toBeNull();
    await press(parts.confirm);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith("ref-b");
  });

  it.each(SUPPORTED_LOCALES)("takes a waiting order from the parent in %s", async (locale) => {
    const text = words[locale];
    const { onReview, onConfirm } = show({ locale, pendingOffer: pendingOf("ref-p") });
    expect(screen.getByRole("status")).toHaveTextContent(text.waiting);
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: text.ask })).toBeNull();
    expect(dialog()).toBeNull();
    await press(text.showOffer);
    expect(within(dialog()!).getByText("Total text ref-p")).toBeInTheDocument();
    expect(within(dialog()!).getAllByRole("button")).toHaveLength(
      within(dialog()!)
        .getAllByRole("button")
        .filter((b) => !b.hasAttribute("aria-disabled")).length,
    );
    expect(onReview).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("puts the parent's waiting order before an offer of its own", async () => {
    const { again, onConfirm } = show();
    choose("Child One", "Course A");
    await ask();
    again({ pendingOffer: pendingOf("ref-p") });
    expect(within(dialog()!).getByText("Total text ref-p")).toBeInTheDocument();
    expect(screen.queryByText("Total text ref-a")).toBeNull();
    expect(screen.queryByRole("button", { name: parts.confirm })).toBeNull();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it.each([
    ["an unknown kind", { kind: "paid" }],
    ["an offer without a reference", { kind: "offer", offer: { status: "review", items: [] } }],
    [
      "an offer of an unknown status",
      { kind: "offer", offer: { status: "active", reference: "x" } },
    ],
    ["an owned answer without items", { kind: "owned", items: [] }],
    [
      "an owned answer with a nameless item",
      { kind: "owned", items: [{ id: "o-1", name: "Course A" }, { id: "o-2" }] },
    ],
    [
      "an owned answer with a repeated id",
      {
        kind: "owned",
        items: [
          { id: "o-1", name: "Course A" },
          { id: "o-1", name: "Course B" },
        ],
      },
    ],
    ["nothing", undefined],
  ])("treats %s as no clear answer and does not ask again", async (_, reply) => {
    const { onReview } = show();
    onReview.mockResolvedValueOnce(reply as CourseReviewReply);
    choose("Child One", "Course A");
    await ask();
    expect(screen.getByText(parts.unclear)).toBeInTheDocument();
    expect(dialog()).toBeNull();
    expect(screen.queryByRole("region", { name: parts.owned })).toBeNull();
    expect(screen.queryAllByRole("listitem")).toHaveLength(1);
    expect(askButton()).toHaveAttribute("aria-disabled", "true");
    await ask();
    expect(onReview).toHaveBeenCalledTimes(1);
  });

  it("shows an offer the server could not build as unavailable, with nothing to confirm", async () => {
    const { onReview, onConfirm } = show();
    onReview.mockResolvedValueOnce({ kind: "offer", offer: { status: "unavailable" } });
    choose("Child One", "Course A");
    await ask();
    expect(dialog()).not.toBeNull();
    expect(screen.queryByRole("button", { name: parts.confirm })).toBeNull();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("calls nothing until the learner presses", () => {
    const { onReview, onConfirm, container } = show();
    choose("Child One", "Course A");
    typeCoupon("CODE-A");
    expect(onReview).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(container.querySelector("a, form, [type=submit]")).toBeNull();
  });

  describe("an offer the server calls stale", () => {
    const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

    it.each(SUPPORTED_LOCALES)(
      "asks for a new review by hand, with a new key, in %s",
      async (locale) => {
        const text = words[locale];
        const { onReview } = show({ locale });
        choose("Child One", "Course A");
        fireEvent.change(coupon(locale), { target: { value: "CODE-A" } });
        onReview.mockResolvedValueOnce({ kind: "stale" });
        await ask(locale);
        expect(screen.getByText(text.stale)).toBeInTheDocument();
        expect(dialog()).toBeNull();
        expect(coupon(locale)).toHaveValue("CODE-A");
        expect(
          within(person("Child One")).getByRole("checkbox", { name: "Course A" }),
        ).toBeChecked();
        expect(askButton(locale)).toHaveAttribute("aria-disabled", "false");
        // Not by itself.
        expect(onReview).toHaveBeenCalledTimes(1);

        await ask(locale);
        const [ended, next] = [request(onReview, 0), request(onReview, 1)];
        expect(next.requestKey).not.toBe(ended.requestKey);
        expect(next).toEqual({ ...ended, requestKey: next.requestKey, attempt: 1 });
        expect(screen.queryByText(text.stale)).toBeNull();
        expect(within(dialog()!).getByText("Total text ref-a")).toBeInTheDocument();
      },
    );

    it.each(SUPPORTED_LOCALES)(
      "drops a stale offer at confirmation and keeps the choice in %s",
      async (locale) => {
        const text = words[locale];
        const { onReview, onConfirm } = show({ locale });
        choose("Child One", "Course A");
        fireEvent.change(coupon(locale), { target: { value: "CODE-A" } });
        await ask(locale);
        onConfirm.mockResolvedValueOnce({ kind: "stale" });
        const confirmButton = within(dialog()!)
          .getAllByRole("button")
          .find((button) => button.hasAttribute("aria-disabled"))!;
        await act(async () => {
          fireEvent.click(confirmButton);
        });
        expect(dialog()).toBeNull();
        expect(screen.queryByRole("button", { name: text.showOffer })).toBeNull();
        expect(screen.queryByText(text.waiting)).toBeNull();
        expect(screen.queryByText(/Total text/)).toBeNull();
        expect(screen.getByText(text.stale)).toHaveFocus();
        expect(coupon(locale)).toHaveValue("CODE-A");
        expect(
          within(person("Child One")).getByRole("checkbox", { name: "Course A" }),
        ).toBeChecked();
        expect(onConfirm).toHaveBeenCalledTimes(1);
        expect(onReview).toHaveBeenCalledTimes(1);

        onReview.mockResolvedValueOnce({ kind: "offer", offer: offerOf("ref-new") });
        expect(askButton(locale)).toHaveAttribute("aria-disabled", "false");
        await ask(locale);
        expect(request(onReview).requestKey).not.toBe(request(onReview, 0).requestKey);
        expect(request(onReview).attempt).toBe(1);
        expect(within(dialog()!).getByText("Total text ref-new")).toBeInTheDocument();
        const newConfirm = within(dialog()!)
          .getAllByRole("button")
          .find((button) => button.hasAttribute("aria-disabled"))!;
        await act(async () => {
          fireEvent.click(newConfirm);
        });
        expect(onConfirm).toHaveBeenLastCalledWith("ref-new");
        expect(screen.getByText(text.waiting)).toBeInTheDocument();
      },
    );

    it("ends the key even when the stale answer arrives late", async () => {
      const { onReview } = show();
      onReview.mockResolvedValue({ kind: "review" });
      choose("Child One", "Course A");
      const old = hold(onReview);
      await ask();
      choose("Child One", "Course B");
      await old.answer({ kind: "stale" });
      expect(screen.queryByText(words.en.stale)).toBeNull();
      choose("Child One", "Course B");
      await ask();
      expect(request(onReview).requestKey).not.toBe(request(onReview, 0).requestKey);
    });

    it("uses a random version 4 key of the platform for each selection", async () => {
      const dice = vi.spyOn(Math, "random");
      const { onReview } = show();
      onReview.mockResolvedValue({ kind: "review" });
      choose("Child One", "Course A");
      await ask();
      choose("Child One", "Course B");
      await ask();
      const keys = onReview.mock.calls.map(([sent]) => sent.requestKey);
      expect(keys[0]).toMatch(UUID_V4);
      expect(keys[1]).toMatch(UUID_V4);
      expect(keys[0]).not.toBe(keys[1]);
      expect(dice).not.toHaveBeenCalled();
    });

    it.each([
      [
        "throws",
        () => {
          throw new Error("no generator");
        },
      ],
      ["gives something else", () => "not-a-key"],
    ])("sends nothing when the key generator %s", async (_, broken) => {
      vi.spyOn(globalThis.crypto, "randomUUID").mockImplementation(broken as never);
      const { onReview } = show();
      choose("Child One", "Course A");
      await ask();
      expect(onReview).not.toHaveBeenCalled();
      expect(dialog()).toBeNull();
      expect(screen.getByText(parts.failed)).toBeInTheDocument();
    });
  });

  describe("what must not stay or come back", () => {
    it("hides the offer for good when the family changes while the confirmation is out", async () => {
      const { onConfirm, again } = show();
      choose("Child One", "Course A");
      await ask();
      const held = hold(onConfirm);
      await press(parts.confirm);
      again({ beneficiaries: [one] });
      expect(dialog()).toBeNull();
      expect(screen.getByText(words.en.waiting)).toBeInTheDocument();
      expect(screen.queryByRole("checkbox")).toBeNull();
      expect(screen.queryByRole("button", { name: words.en.showOffer })).toBeNull();

      again({ beneficiaries: [one, two] });
      await held.answer({ recorded: true });
      expect(screen.getByText(words.en.waiting)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: words.en.showOffer })).toBeNull();
      expect(screen.queryByText(/Total text|Child One/)).toBeNull();
      expect(screen.queryByRole("checkbox")).toBeNull();
      expect(onConfirm).toHaveBeenCalledTimes(1);
    });

    it("frees the screen without the old offer when that confirmation was not recorded", async () => {
      const { onConfirm, onReview, again } = show();
      choose("Child One", "Course A");
      await ask();
      const held = hold(onConfirm);
      await press(parts.confirm);
      again({ beneficiaries: [one] });
      await held.answer({ recorded: false });
      expect(screen.queryByText(words.en.waiting)).toBeNull();
      expect(dialog()).toBeNull();
      expect(screen.queryByRole("button", { name: words.en.showOffer })).toBeNull();
      expect(within(person("Child One")).getByRole("checkbox", { name: "Course A" })).toBeChecked();
      await ask();
      expect(onReview).toHaveBeenCalledTimes(2);
    });

    it.each(SUPPORTED_LOCALES)(
      "closes the screen on a pending answer to the review in %s",
      async (locale) => {
        const text = words[locale];
        const { onReview, onConfirm } = show({ locale });
        onReview.mockResolvedValueOnce({ kind: "offer", offer: pendingOf("ref-p") });
        choose("Child One", "Course A");
        await ask(locale);
        expect(screen.getByText(text.waiting)).toBeInTheDocument();
        expect(screen.queryByRole("checkbox")).toBeNull();
        expect(screen.queryByRole("textbox")).toBeNull();
        expect(screen.queryByRole("button", { name: text.ask })).toBeNull();
        expect(within(dialog()!).getByText("Total text ref-p")).toBeInTheDocument();
        expect(
          within(dialog()!)
            .getAllByRole("button")
            .some((button) => button.hasAttribute("aria-disabled")),
        ).toBe(false);
        expect(onReview).toHaveBeenCalledTimes(1);
        expect(onConfirm).not.toHaveBeenCalled();
      },
    );

    it("brings no old offer back when the parent's waiting order goes away", async () => {
      const { again, onReview } = show();
      choose("Child One", "Course A");
      await ask();
      await press(parts.back);
      again({ pendingOffer: pendingOf("ref-p") });
      again({ pendingOffer: undefined });
      expect(dialog()).toBeNull();
      expect(screen.queryByRole("button", { name: words.en.showOffer })).toBeNull();
      expect(screen.queryByText(words.en.waiting)).toBeNull();
      expect(screen.queryByText(/Total text/)).toBeNull();
      expect(within(person("Child One")).getByRole("checkbox", { name: "Course A" })).toBeChecked();
      await ask();
      expect(onReview).toHaveBeenCalledTimes(2);
    });

    it("ends its own wait when the parent's waiting order came and went", async () => {
      const { again, onConfirm } = show();
      choose("Child One", "Course A");
      await ask();
      const held = hold(onConfirm);
      await press(parts.confirm);
      await held.reject();
      expect(screen.getByText(words.en.waiting)).toBeInTheDocument();
      again({ pendingOffer: pendingOf("ref-p") });
      expect(screen.getByText(words.en.waiting)).toBeInTheDocument();
      again({ pendingOffer: undefined });
      expect(screen.queryByText(words.en.waiting)).toBeNull();
      expect(dialog()).toBeNull();
      expect(screen.queryByRole("button", { name: words.en.showOffer })).toBeNull();
      expect(screen.getAllByRole("checkbox").length).toBeGreaterThan(0);
    });

    it("shows no child's name from an old answer once the eligibility is withdrawn", async () => {
      const { onReview, again, container } = show();
      onReview.mockResolvedValueOnce({
        kind: "owned",
        items: [{ id: "o-1", name: "Course C", beneficiaryName: "Owned For Two" }],
      });
      choose("Child Two", "Course C");
      await ask();
      expect(container.textContent).toContain("Owned For Two");
      again({ beneficiaries: [one, { ...two, eligibleItemIds: [] }] });
      expect(container.textContent).not.toContain("Owned For Two");
      expect(screen.queryByRole("region", { name: parts.owned })).toBeNull();
      again({ beneficiaries: [one, two] });
      expect(container.textContent).not.toContain("Owned For Two");
    });

    it("takes the offer's names away with the eligibility, even when it returns", async () => {
      const { again } = show();
      choose("Child One", "Course A");
      await ask();
      expect(within(dialog()!).getByText("Child One")).toBeInTheDocument();
      again({ beneficiaries: [{ ...one, eligibleItemIds: [] }, two] });
      expect(dialog()).toBeNull();
      again({ beneficiaries: [one, two] });
      expect(dialog()).toBeNull();
      expect(screen.queryByRole("button", { name: words.en.showOffer })).toBeNull();
      expect(screen.queryByText(/Total text/)).toBeNull();
    });
  });

  describe("an order that was confirmed before", () => {
    const states: CourseResumeState[] = ["accepted", "active", "pending"];
    const cases = SUPPORTED_LOCALES.flatMap((locale) =>
      states.map((state) => [locale, state] as const),
    );
    const noteOf = (locale: SupportedLocale, state: CourseResumeState) =>
      state === "pending" ? words[locale].waiting : words[locale][state];

    it.each(cases)("shows only where it stands in %s when it is %s", async (locale, state) => {
      const { onReview, onConfirm, onResume, container } = show({ locale });
      choose("Child One", "Course A");
      choose("Child One", "Course C");
      fireEvent.change(coupon(locale), { target: { value: "CODE-A" } });
      onReview.mockResolvedValueOnce({ kind: "resume", state });
      await ask(locale);

      const note = screen.getByRole("status");
      expect(note).toHaveTextContent(noteOf(locale, state));
      expect(note).toHaveFocus();
      // The state alone: no name, number, offer, choice or way to send anything again.
      expect(container.textContent).toBe(noteOf(locale, state));
      expect(container.textContent).not.toMatch(/\d/);
      expect(container.querySelector("input, button, a, [role=dialog]")).toBeNull();
      expect(dialog()).toBeNull();
      expect(onResume).toHaveBeenCalledTimes(1);
      expect(onResume).toHaveBeenCalledWith(state);
      expect(onResume.mock.calls[0]).toHaveLength(1);
      expect(onReview).toHaveBeenCalledTimes(1);
      expect(onConfirm).not.toHaveBeenCalled();
    });

    it("tells an accepted order from an active one without speaking of a charge", async () => {
      expect(words.en.accepted).toMatch(/payment step is still to come/);
      expect(words.en.active).not.toMatch(/pa(y|id)|charge|collect/i);
      expect(words["ar-EG"].active).not.toMatch(/دفع|تحصيل|خصم/);
      expect(words["ar-MSA"].active).not.toMatch(/دفع|تحصيل|خصم/);
      expect(words["ar-Gulf"].active).not.toMatch(/دفع|تحصيل|خصم/);
    });

    it("stays as it is through later changes of the lists, and hands over once", async () => {
      const { onReview, onResume, again, container } = show();
      choose("Child One", "Course A");
      onReview.mockResolvedValueOnce({ kind: "resume", state: "accepted" });
      await ask();
      again({ beneficiaries: [one] });
      again({ beneficiaries: [one, two] });
      expect(container.textContent).toBe(words.en.accepted);
      expect(onResume).toHaveBeenCalledTimes(1);
      expect(onReview).toHaveBeenCalledTimes(1);
    });

    it.each([
      ["the selection changed", () => choose("Child One", "Course B")],
      ["the coupon changed", () => typeCoupon("CODE-B")],
      [
        "the family changed",
        (view: ReturnType<typeof show>) => view.again({ beneficiaries: [one] }),
      ],
      [
        "the family changed and changed back",
        (view: ReturnType<typeof show>) => {
          view.again({ beneficiaries: [one] });
          view.again({ beneficiaries: [one, two] });
        },
      ],
      [
        "the session changed",
        (view: ReturnType<typeof show>) => view.again({ sessionKey: "session-b" }),
      ],
      [
        "another order started waiting",
        (view: ReturnType<typeof show>) => view.again({ pendingOffer: pendingOf("ref-p") }),
      ],
      [
        "another order waited and was settled",
        (view: ReturnType<typeof show>) => {
          view.again({ pendingOffer: pendingOf("ref-p") });
          view.again({ pendingOffer: undefined });
        },
      ],
    ])("ignores a resume answer that comes after %s", async (_, change) => {
      const view = show();
      choose("Child One", "Course A");
      const old = hold(view.onReview);
      await ask();
      change(view);
      await old.answer({ kind: "resume", state: "accepted" });
      expect(view.onResume).not.toHaveBeenCalled();
      expect(screen.queryByText(words.en.accepted)).toBeNull();
      expect(screen.queryByText(words.en.active)).toBeNull();
    });

    it("gives way to the parent's waiting order and comes back with nothing old", async () => {
      const { onReview, onResume, again } = show();
      choose("Child One", "Course A");
      onReview.mockResolvedValueOnce({ kind: "resume", state: "active" });
      await ask();
      again({ pendingOffer: pendingOf("ref-p") });
      expect(screen.getByRole("status")).toHaveTextContent(words.en.waiting);
      expect(screen.queryByText(words.en.active)).toBeNull();
      again({ pendingOffer: undefined });
      expect(screen.queryByText(words.en.active)).toBeNull();
      expect(screen.queryByText(words.en.waiting)).toBeNull();
      expect(screen.getAllByRole("checkbox").length).toBeGreaterThan(0);
      expect(onResume).toHaveBeenCalledTimes(1);
    });

    it.each([
      ["without a state", { kind: "resume" }],
      ["with an unknown state", { kind: "resume", state: "paid" }],
    ])("treats a resume answer %s as no clear answer", async (_, reply) => {
      const { onReview, onResume } = show();
      onReview.mockResolvedValueOnce(reply as CourseReviewReply);
      choose("Child One", "Course A");
      await ask();
      expect(screen.getByText(parts.unclear)).toBeInTheDocument();
      expect(onResume).not.toHaveBeenCalled();
    });
  });

  describe("what makes a request key", () => {
    it("keeps the key when only the path name changes", async () => {
      const { onReview } = show();
      onReview.mockResolvedValue({ ok: false });
      choose("Child One", "Course A");
      choose("Child One", "Course C");
      await ask();
      fireEvent.change(within(person("Child One")).getByRole("textbox"), {
        target: { value: "Path One" },
      });
      await ask();
      fireEvent.change(within(person("Child One")).getByRole("textbox"), {
        target: { value: "Another name" },
      });
      await ask();
      const sent = onReview.mock.calls.map(([call]) => call);
      expect(sent.map((call) => call.requestKey)).toEqual(Array(3).fill(sent[0].requestKey));
      expect(sent.map((call) => call.attempt)).toEqual([1, 2, 3]);
      expect(sent.map((call) => call.paths[0].name)).toEqual([
        undefined,
        "Path One",
        "Another name",
      ]);
      for (const call of sent) expect(call.requestKey).not.toMatch(/Path|Another|name/i);
    });

    it("keeps the key whatever the order of choosing", async () => {
      const { onReview } = show();
      onReview.mockResolvedValue({ ok: false });
      choose("Child Two", "Course C");
      choose("Child One", "Course A");
      await ask();
      choose("Child Two", "Course C");
      choose("Child One", "Course A");
      choose("Child One", "Course A");
      choose("Child Two", "Course C");
      await ask();
      expect(request(onReview).requestKey).toBe(request(onReview, 0).requestKey);
      expect(request(onReview).attempt).toBe(2);
    });

    it("does not end a newer key when an old stale answer arrives late", async () => {
      const { onReview } = show();
      choose("Child One", "Course A");
      const first = hold(onReview);
      await ask();
      // The coupon goes and comes back: the same request may be asked again while the first waits.
      typeCoupon("CODE-B");
      typeCoupon("");
      onReview.mockResolvedValueOnce({ kind: "stale" });
      await ask();
      onReview.mockResolvedValueOnce({ ok: false });
      await ask();
      await first.answer({ kind: "stale" });
      onReview.mockResolvedValueOnce({ ok: false });
      await ask();
      const keys = onReview.mock.calls.map(([call]) => [call.requestKey, call.attempt]);
      const [old, fresh] = [keys[0][0], keys[2][0]];
      expect(fresh).not.toBe(old);
      expect(keys).toEqual([
        [old, 1],
        [old, 2],
        [fresh, 1],
        [fresh, 2],
      ]);
    });
  });
});
