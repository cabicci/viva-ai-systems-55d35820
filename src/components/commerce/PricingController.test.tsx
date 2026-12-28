import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "@/lib/locale/locale-context";
import { SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import type { LearningPathCourse } from "./CustomLearningPath";
import {
  PricingController,
  type PricingOffers,
  type PricingQuoteRequest,
  type PricingReview,
  type PricingTrack,
} from "./PricingController";
import type { PricingChoice, PricingQuote } from "./PricingSelection";

vi.mock("@tanstack/react-router", () => ({ Link: () => null }));

const views = {
  "ar-EG": ["باقات المسارات", "اختار مناهجك", "المساعد الذكي"],
  "ar-MSA": ["باقات المسارات", "اختر مناهجك", "المساعد الذكي"],
  "ar-Gulf": ["باقات المسارات", "اختر مناهجك", "المساعد الذكي"],
  en: ["Track plans", "Choose your courses", "AI assistant"],
} as const;
const retry = {
  "ar-EG": "اطلب السعر تاني",
  "ar-MSA": "اطلب السعر مرة أخرى",
  "ar-Gulf": "اطلب السعر مرة ثانية",
  en: "Get the price again",
} as const;

const plan = {
  descriptions: { month: "about-month", year: "about-year" },
  priceTexts: { month: "list-month", year: "list-year" },
  offers: { month: "available", year: "available" },
  hasAccess: false,
} as const;
const trackA: PricingTrack = { ...plan, id: "A", name: "Track A" };
const trackB: PricingTrack = { ...plan, id: "B", name: "Track B" };
const child = (n: number) => ({ id: `c${n}`, name: `Child ${n}` });
const kids: PricingTrack = {
  ...plan,
  id: "K",
  name: "Track K",
  line: "kids",
  beneficiaries: [child(1), child(2)],
};
const course = (id: string, status: LearningPathCourse["status"] = "available") => ({
  id,
  name: `Course ${id}`,
  path: "Path",
  priceText: "course-list",
  status,
});
const offers: PricingOffers = {
  version: "v1",
  familyContext: "f1",
  tracks: [trackA, trackB, kids],
  tracksUpdating: false,
  courses: [course("1"), course("2"), course("3", "owned")],
  assistantOptions: [{ id: "o1", name: "Option one", description: "about", priceText: "list" }],
  assistantWallets: [
    { id: "own", name: "Own wallet" },
    { id: "family", name: "Family wallet" },
  ],
};

type Sent = PricingQuoteRequest & {
  resolve: (quote: PricingQuote) => void;
  reject: (reason: Error) => void;
};
let sent: Sent[];
const requestQuote = vi.fn(
  (request: PricingQuoteRequest) =>
    new Promise<PricingQuote>((resolve, reject) => sent.push({ ...request, resolve, reject })),
);
const onReview = vi.fn<(review: PricingReview) => Promise<void>>();
const onContinue = vi.fn();

type Props = { locale?: SupportedLocale; couponCode?: string } & Partial<PricingOffers>;
const view = ({ locale = "en", couponCode, ...more }: Props = {}) => (
  <LocaleProvider effectiveLocale={locale}>
    <PricingController
      offers={{ ...offers, ...more }}
      couponCode={couponCode}
      requestQuote={requestQuote}
      onReview={onReview}
      onContinueLearning={onContinue}
    />
  </LocaleProvider>
);

const last = () => sent[sent.length - 1];
/** A good answer to one request, with an amount of its own so answers can be told apart. */
const answerTo = (request: Sent, amount: string): PricingQuote => ({
  status: "ready",
  requestId: request.requestId,
  locale: request.locale,
  choice: request.choice,
  dueNowText: amount,
  lines: [],
  items: [],
});
const settle = (request: Sent, quote: PricingQuote) => act(async () => request.resolve(quote));
const reply = (request: Sent, amount: string) => settle(request, answerTo(request, amount));

const panel = () => screen.getByRole("complementary");
const review = () => within(panel()).getByRole("button");
const box = (name: string) => screen.getByRole("checkbox", { name: new RegExp(name) });
const radio = (name: string) => screen.getByRole("radio", { name: new RegExp(name) });
const pick = (element: HTMLElement) => fireEvent.click(element);
const expectWaiting = () => {
  expect(panel()).not.toHaveTextContent("amount-");
  expect(review()).toBeDisabled();
};
const expectAmount = (amount: string) => {
  expect(panel()).toHaveTextContent(amount);
  expect(review()).toBeEnabled();
};

beforeEach(() => {
  vi.clearAllMocks();
  sent = [];
  onReview.mockResolvedValue();
});
afterEach(cleanup);

describe.each(SUPPORTED_LOCALES)("pricing controller in %s", (locale) => {
  it.each(["error", "cancelled"] as const)(
    "offers another try after a quote that is %s",
    async (status) => {
      render(view({ locale }));
      pick(box("Track A"));
      const [first] = sent;
      expect(first.locale).toBe(locale);
      expect(screen.queryByRole("button", { name: retry[locale] })).toBeNull();
      await settle(first, { status, requestId: first.requestId });
      expectWaiting();

      pick(screen.getByRole("button", { name: retry[locale] }));
      expect(screen.queryByRole("button", { name: retry[locale] })).toBeNull();
      expect(panel()).toHaveFocus();
      expect(sent).toHaveLength(2);
      expect(last().requestId).not.toBe(first.requestId);
      expect(last().choice).toEqual(first.choice);
      await reply(last(), "amount-2");
      expectAmount("amount-2");
    },
  );

  it("asks for nothing until the choice is complete", () => {
    render(view({ locale }));
    pick(box("Track K"));
    expect(requestQuote).not.toHaveBeenCalled();
    pick(box("Child 2"));
    expect(sent).toHaveLength(1);
    expect(last().choice).toEqual({
      view: "tracks",
      period: "month",
      tracks: [{ id: "K", beneficiaryId: "c2" }],
    });

    pick(screen.getByRole("radio", { name: views[locale][1] }));
    pick(screen.getByRole("radio", { name: views[locale][2] }));
    pick(radio("Option one"));
    expect(sent).toHaveLength(1);
    expect(radio("Own wallet")).not.toBeChecked();
    expect(radio("Family wallet")).not.toBeChecked();
    pick(radio("Family wallet"));
    expect(sent).toHaveLength(2);
    expect(last().choice).toEqual({ view: "assistant", optionId: "o1", walletId: "family" });
  });
});

it("sends one request with only the number, the language and the choice", () => {
  const { rerender } = render(<StrictMode>{view()}</StrictMode>);
  pick(box("Track A"));
  rerender(<StrictMode>{view()}</StrictMode>);
  expect(requestQuote).toHaveBeenCalledTimes(1);
  expect(requestQuote).toHaveBeenCalledWith({
    requestId: expect.any(String),
    locale: "en",
    choice: { view: "tracks", period: "month", tracks: [{ id: "A" }] },
  });
});

it("takes only the newest answer when answers come back in reverse", async () => {
  render(view());
  pick(box("Track A"));
  pick(box("Track B"));
  expect(sent).toHaveLength(2);
  await reply(sent[1], "amount-both");
  expectAmount("amount-both");
  await reply(sent[0], "amount-old");
  expectAmount("amount-both");
  expect(panel()).not.toHaveTextContent("amount-old");
});

it("gives a new number when the learner goes back to the same choice", async () => {
  render(view());
  pick(box("Track A"));
  await reply(sent[0], "amount-1");
  pick(box("Track B"));
  expectWaiting();
  pick(box("Track B"));
  expectWaiting();
  expect(sent[2].choice).toEqual(sent[0].choice);
  expect(new Set(sent.map((s) => s.requestId)).size).toBe(3);
  await reply(sent[0], "amount-1");
  await reply(sent[1], "amount-2");
  expectWaiting();
  await reply(sent[2], "amount-3");
  expectAmount("amount-3");
});

it("gives a new number when the learner leaves a view and comes back", async () => {
  render(view());
  pick(box("Track A"));
  await reply(sent[0], "amount-1");
  pick(radio("Choose your courses"));
  expectWaiting();
  expect(sent).toHaveLength(1);
  pick(radio("Track plans"));
  expect(box("Track A")).toBeChecked();
  expectWaiting();
  expect(sent).toHaveLength(2);
  await reply(sent[1], "amount-2");
  expectAmount("amount-2");
});

it.each<[string, Props]>([
  ["language", { locale: "ar-EG" }],
  ["data version", { version: "v2" }],
  ["coupon", { couponCode: "code" }],
  ["family", { familyContext: "f2" }],
])("asks again after another %s, and again on the way back", async (_, props) => {
  const { rerender } = render(view());
  pick(box("Track A"));
  await reply(sent[0], "amount-1");
  rerender(view(props));
  expectWaiting();
  expect(sent).toHaveLength(2);
  expect(sent[1].couponCode).toBe(props.couponCode);
  rerender(view());
  expectWaiting();
  expect(sent).toHaveLength(3);
  expect(sent[2]).not.toHaveProperty("couponCode");
  await reply(sent[1], "amount-2");
  expectWaiting();
  await reply(sent[2], "amount-3");
  expectAmount("amount-3");
});

it("waits for the track prices, then asks under a new number", async () => {
  const { rerender } = render(view());
  pick(box("Track A"));
  await reply(sent[0], "amount-1");
  rerender(view({ tracksUpdating: true }));
  expectWaiting();
  pick(box("Track B"));
  expect(sent).toHaveLength(1);
  rerender(view());
  expectWaiting();
  expect(sent).toHaveLength(2);
  await reply(sent[1], "amount-2");
  expectAmount("amount-2");
});

it("treats an answer that does not fit its request as an error", async () => {
  render(view());
  pick(box("Track A"));
  const bad: ((good: PricingQuote & { status: "ready" }) => PricingQuote)[] = [
    (good) => ({ ...good, requestId: "other" }),
    (good) => ({ ...good, locale: "ar-EG" }),
    (good) => ({ ...good, choice: { view: "courses", courseIds: ["A"] } }),
    () => ({ status: "waiting" }),
    () => ({ status: "cancelled", requestId: "other" }),
  ];
  for (const change of bad) {
    const good = answerTo(last(), "amount-bad") as PricingQuote & { status: "ready" };
    await settle(last(), change(good));
    expectWaiting();
    expect(panel()).toHaveTextContent("We could not show the summary right now.");
    pick(screen.getByRole("button", { name: retry.en }));
  }
  await act(async () => last().reject(new Error("offline")));
  expectWaiting();
  expect(screen.getByRole("button", { name: retry.en })).toBeVisible();
});

describe("several children for one track", () => {
  const pairs = () => (last().choice as Extract<PricingChoice, { view: "tracks" }>).tracks;
  const forChild = (n: number) => ({ id: "K", beneficiaryId: `c${n}` });
  const family = (...beneficiaries: { id: string; name: string }[]): Props => ({
    tracks: [trackA, trackB, { ...kids, beneficiaries } as PricingTrack],
  });

  it("asks for both in one request, one entry each, and again without the one removed", async () => {
    render(view());
    pick(box("Track A"));
    pick(box("Track K"));
    pick(box("Child 2"));
    expect(pairs()).toEqual([{ id: "A" }, forChild(2)]);
    await reply(last(), "amount-one");
    pick(box("Child 1"));
    expectWaiting();
    expect(pairs()).toEqual([{ id: "A" }, forChild(1), forChild(2)]);
    const asked = sent.length;
    await reply(last(), "amount-both");
    await act(async () => pick(review()));
    expect(onReview).toHaveBeenCalledExactlyOnceWith({
      requestId: last().requestId,
      choice: { view: "tracks", period: "month", tracks: [{ id: "A" }, forChild(1), forChild(2)] },
    });

    pick(box("Child 2"));
    expectWaiting();
    expect(sent).toHaveLength(asked + 1);
    expect(pairs()).toEqual([{ id: "A" }, forChild(1)]);
    // The answer for both comes again, late.
    await reply(sent[asked - 1], "amount-both");
    expectWaiting();
    await reply(last(), "amount-less");
    expectAmount("amount-less");

    pick(box("Child 1"));
    expectWaiting();
    expect(sent).toHaveLength(asked + 1);
  });

  it("keeps two children with the same name as two", async () => {
    render(view(family({ id: "c1", name: "Same" }, { id: "c2", name: "Same" })));
    pick(box("Track K"));
    const [first, second] = screen.getAllByRole("checkbox", { name: "Same" });
    pick(first);
    pick(second);
    expect(pairs()).toEqual([forChild(1), forChild(2)]);
    expect(within(panel()).getAllByText("Same")).toHaveLength(2);
    pick(first);
    expect(pairs()).toEqual([forChild(2)]);
  });

  it("never puts one child in the place of another who leaves and comes back", async () => {
    const { rerender } = render(view());
    pick(box("Track K"));
    pick(box("Child 1"));
    pick(box("Child 2"));
    await reply(last(), "amount-both");
    rerender(view(family(child(1), child(3))));
    expectWaiting();
    expect(pairs()).toEqual([forChild(1)]);
    expect(box("Child 3")).not.toBeChecked();
    rerender(view());
    expect(box("Child 1")).toBeChecked();
    expect(box("Child 2")).not.toBeChecked();
    expect(pairs()).toEqual([forChild(1)]);
  });

  // The same data version on purpose: the change alone has to be enough.
  it.each<[string, Props]>([
    ["the chosen child gets another name", family({ id: "c1", name: "Child 1 new" }, child(2))],
    ["a child who is not chosen leaves", family(child(1))],
    ["a child is added", family(child(1), child(2), child(3))],
    [
      "another track stops being offered",
      {
        tracks: [trackA, { ...trackB, offers: { month: "unavailable", year: "available" } }, kids],
      },
    ],
  ])("drops the old answer when %s", async (_, props) => {
    const { rerender } = render(view());
    pick(box("Track K"));
    pick(box("Child 1"));
    const [old] = sent;
    await reply(old, "amount-old");
    expectAmount("amount-old");
    rerender(view(props));
    expectWaiting();
    pick(review());
    expect(onReview).not.toHaveBeenCalled();
    expect(sent).toHaveLength(2);
    await reply(old, "amount-old");
    expectWaiting();
    await reply(sent[1], "amount-new");
    expectAmount("amount-new");
  });

  it("asks nothing new when the parent only draws the same data again", async () => {
    const { rerender } = render(view());
    pick(box("Track K"));
    pick(box("Child 1"));
    await reply(last(), "amount-1");
    rerender(view(family(child(1), child(2))));
    expect(sent).toHaveLength(1);
    expectAmount("amount-1");
  });

  it("starts with no child when the track is taken out and chosen again", () => {
    const { rerender } = render(view());
    pick(box("Track K"));
    pick(box("Child 1"));
    pick(box("Track K"));
    pick(box("Track K"));
    expect(box("Child 1")).not.toBeChecked();

    pick(box("Child 1"));
    const gone = { ...kids, offers: { month: "unavailable", year: "unavailable" } } as PricingTrack;
    rerender(view({ tracks: [trackA, gone] }));
    rerender(view());
    expect(box("Track K")).not.toBeChecked();
    pick(box("Track K"));
    expect(box("Child 1")).not.toBeChecked();
  });

  it("carries nobody over to another family, not even under the same ids", async () => {
    const { rerender } = render(view());
    pick(box("Track K"));
    pick(box("Child 1"));
    pick(box("Child 2"));
    const [, both] = sent;
    rerender(view({ familyContext: "f2" }));
    expect(box("Child 1")).not.toBeChecked();
    expect(box("Child 2")).not.toBeChecked();
    expect(panel()).not.toHaveTextContent("Child");
    await reply(both, "amount-both");
    expectWaiting();
    expect(sent).toHaveLength(2);
    pick(box("Child 2"));
    expect(pairs()).toEqual([forChild(2)]);
    await reply(both, "amount-both");
    expectWaiting();
  });

  it("leaves what a child already has as it is while others are added and removed", async () => {
    render(view({ tracks: [{ ...kids, hasAccess: true }] }));
    const open = "This track is open to a child in your family.";
    const card = () => screen.getByText("Track K", { selector: "li label bdi" }).closest("li")!;
    const expectOpen = () => {
      expect(card()).toHaveTextContent(open);
      expect(within(card()).getByRole("button", { name: /Continue learning/ })).toBeEnabled();
    };
    expectOpen();
    pick(box("Track K"));
    pick(box("Child 2"));
    expectOpen();
    // The request is about the child chosen now, and the old rights come only from the answer.
    expect(pairs()).toEqual([forChild(2)]);
    const good = answerTo(last(), "amount-1") as Extract<PricingQuote, { status: "ready" }>;
    const kept = { id: "old", name: "Kept as it was", priceText: "", dateText: "" };
    await settle(last(), { ...good, items: [{ ...kept, status: "permanent" }] });
    expect(panel()).toHaveTextContent("Kept as it wasLength of access: permanent.");
    pick(box("Child 2"));
    expect(panel()).not.toHaveTextContent("Kept as it was");
    expectOpen();
  });
});

it("clears the children, the wallet and the typed name for another family", () => {
  const { rerender } = render(view());
  pick(box("Track A"));
  pick(box("Track K"));
  pick(box("Child 1"));
  pick(radio("AI assistant"));
  pick(radio("Option one"));
  pick(radio("Own wallet"));
  pick(radio("Choose your courses"));
  pick(box("Course 1"));
  pick(box("Course 2"));
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Mine" } });

  for (const familyContext of ["f2", "f1"]) {
    rerender(view({ familyContext }));
    expect(screen.getByRole("textbox")).toHaveValue("");
    expect(box("Course 1")).toBeChecked();
    pick(radio("AI assistant"));
    expect(radio("Own wallet")).not.toBeChecked();
    pick(radio("Track plans"));
    expect(box("Child 1")).not.toBeChecked();
    expect(box("Track A")).toBeChecked();
    pick(radio("Choose your courses"));
  }
});

it.each<[string, () => void, Props]>([
  [
    "course",
    () => {
      pick(radio("Choose your courses"));
      pick(box("Course 1"));
    },
    { courses: [course("1"), course("2", "owned")] },
  ],
  [
    "wallet",
    () => {
      pick(radio("AI assistant"));
      pick(radio("Option one"));
      pick(radio("Own wallet"));
    },
    { assistantWallets: [offers.assistantWallets[0]] },
  ],
])("drops the old answer when another %s stops being offered", async (_, choose, props) => {
  const { rerender } = render(view());
  choose();
  await reply(last(), "amount-old");
  expectAmount("amount-old");
  rerender(view(props));
  expectWaiting();
  expect(sent).toHaveLength(2);
});

it("does not bring back a course by itself after it stopped being for sale", () => {
  const { rerender } = render(view());
  pick(radio("Choose your courses"));
  pick(box("Course 1"));
  pick(box("Course 2"));
  rerender(view({ courses: [course("1", "owned"), course("2")] }));
  expect(last().choice).toEqual({ view: "courses", courseIds: ["2"] });
  rerender(view());
  expect(box("Course 1")).not.toBeChecked();
});

describe("path name", () => {
  const openCourses = () => {
    render(view());
    pick(radio("Choose your courses"));
    pick(box("Course 1"));
    pick(box("Course 2"));
  };
  const name = (value: string) =>
    fireEvent.change(screen.getByRole("textbox"), { target: { value } });

  it("goes with the review of two courses and asks for no new price", async () => {
    openCourses();
    const asked = sent.length;
    await reply(last(), "amount-2");
    name("  My mix ");
    expectAmount("amount-2");
    expect(sent).toHaveLength(asked);
    await act(async () => pick(review()));
    expect(onReview).toHaveBeenCalledExactlyOnceWith({
      requestId: last().requestId,
      choice: { view: "courses", courseIds: ["1", "2"] },
      pathName: "My mix",
    });
  });

  it("is left out when blank, for a single course and for the assistant", async () => {
    openCourses();
    name("  ");
    await reply(last(), "amount-1");
    await act(async () => pick(review()));
    name("My mix");
    pick(box("Course 2"));
    await reply(last(), "amount-2");
    await act(async () => pick(review()));
    pick(radio("AI assistant"));
    pick(radio("Option one"));
    pick(radio("Own wallet"));
    expect(JSON.stringify(last())).not.toContain("My mix");
    await reply(last(), "amount-3");
    await act(async () => pick(review()));
    expect(onReview).toHaveBeenCalledTimes(3);
    for (const [sentReview] of onReview.mock.calls) {
      expect(sentReview).not.toHaveProperty("pathName");
    }
    // Back to two courses: the name the learner typed is still there.
    pick(radio("Choose your courses"));
    pick(box("Course 2"));
    expect(screen.getByRole("textbox")).toHaveValue("My mix");
  });
});

it("opens one review however often the button is pressed, and again once it has closed", async () => {
  let close = () => {};
  onReview.mockImplementation(() => new Promise((resolve) => (close = resolve)));
  render(view());
  pick(box("Track A"));
  await reply(last(), "amount-1");
  for (let i = 0; i < 4; i++) pick(review());
  expect(onReview).toHaveBeenCalledTimes(1);
  await act(async () => close());
  pick(review());
  expect(onReview).toHaveBeenCalledTimes(2);

  // A failed review can be opened again too.
  onReview.mockRejectedValueOnce(new Error("closed"));
  await act(async () => close());
  await act(async () => pick(review()));
  pick(review());
  expect(onReview).toHaveBeenCalledTimes(4);
});

it("describes a card only by a period it is offered for", () => {
  const monthly: PricingTrack = { ...trackA, offers: { month: "available", year: "unavailable" } };
  const none: PricingTrack = {
    ...trackB,
    offers: { month: "unavailable", year: "unavailable" },
  };
  render(view({ tracks: [monthly, none, { ...kids, hasAccess: true }] }));
  const [first, second, third] = within(
    screen.getByRole("list", { name: "Choose your tracks" }),
  ).getAllByRole("listitem");
  for (const period of ["Monthly", "Yearly"]) {
    pick(radio(period));
    expect(first).toHaveTextContent("about-month");
    expect(first).not.toHaveTextContent("about-year");
    expect(second).not.toHaveTextContent("about-");
  }
  expect(third).toHaveTextContent("about-year");
  pick(within(third).getByRole("button"));
  expect(onContinue).toHaveBeenCalledExactlyOnceWith("K");
});

it("keeps nothing in the browser", async () => {
  const store = vi.spyOn(Storage.prototype, "setItem");
  render(view());
  pick(box("Track A"));
  await reply(last(), "amount-1");
  expect(store).not.toHaveBeenCalled();
});
