import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "@/lib/locale/locale-context";
import { SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import type { LearningPathCourse } from "./CustomLearningPath";
import {
  PricingSelection,
  type PricingChoice,
  type PricingQuote,
  type PricingView,
} from "./PricingSelection";
import type { TrackPlan, TrackPlanPeriod } from "./TrackPlanPicker";

vi.mock("@tanstack/react-router", () => ({ Link: () => null }));

const words = {
  "ar-EG": {
    views: ["باقات المسارات", "اختار مناهجك", "المساعد الذكي"],
    review: "راجع اختيارك",
    summary: "ملخص اختيارك",
    toSummary: "روح للملخص",
    updating: "بنحدّث الملخص، استنى لحظة.",
    error: "ماقدرناش نعرض الملخص دلوقتي.",
    cancelled: "الملخص ده اتلغى، ومش هينفع تكمّل بيه.",
    needsChild: "حدد طفل واحد على الأقل لمسار الأطفال عشان تكمّل.",
    needsWallet: "حدد الرصيد هيتضاف لمين عشان تكمّل.",
  },
  "ar-MSA": {
    views: ["باقات المسارات", "اختر مناهجك", "المساعد الذكي"],
    review: "راجع اختيارك",
    summary: "ملخص اختيارك",
    toSummary: "الانتقال إلى الملخص",
    updating: "جارٍ تحديث الملخص، يُرجى الانتظار.",
    error: "تعذّر عرض الملخص الآن.",
    cancelled: "أُلغي هذا الملخص، ولا يمكنك المتابعة به.",
    needsChild: "حدد طفلًا واحدًا على الأقل لمسار الأطفال حتى تتابع.",
    needsWallet: "حدد لمن يُضاف الرصيد حتى تتابع.",
  },
  "ar-Gulf": {
    views: ["باقات المسارات", "اختر مناهجك", "المساعد الذكي"],
    review: "راجع اختيارك",
    summary: "ملخص اختيارك",
    toSummary: "روح للملخص",
    updating: "نحدّث الملخص الحين، انتظر لحظة.",
    error: "ما قدرنا نعرض الملخص الحين.",
    cancelled: "هالملخص انلغى، وما تقدر تكمّل فيه.",
    needsChild: "حدد طفل واحد على الأقل لمسار الأطفال عشان تكمّل.",
    needsWallet: "حدد الرصيد ينضاف لمين عشان تكمّل.",
  },
  en: {
    views: ["Track plans", "Choose your courses", "AI assistant"],
    review: "Review your choice",
    summary: "Summary of your choice",
    toSummary: "Go to the summary",
    updating: "Updating the summary, one moment.",
    error: "We could not show the summary right now.",
    cancelled: "This summary was cancelled, so you cannot go on with it.",
    needsChild: "Choose at least one child for the kids track to go on.",
    needsWallet: "Choose who gets the credit to go on.",
  },
} as const;

const both = { month: "available", year: "available" } as const;
const priceTexts = { month: "list-month", year: "list-year" };
const plan = { description: "about", priceTexts, offers: both, hasAccess: false };
const trackA: TrackPlan = { ...plan, id: "A", name: "Track A" };
const trackB: TrackPlan = { ...plan, id: "B", name: "Track B" };
const kids: TrackPlan = {
  ...plan,
  id: "K",
  name: "Track K",
  line: "kids",
  beneficiaries: [
    { id: "c1", name: "Child one" },
    { id: "c2", name: "Child two" },
  ],
};
const course = (id: string, status: LearningPathCourse["status"]): LearningPathCourse => ({
  id,
  name: `Course ${id}`,
  path: "Path",
  priceText: "course-list",
  status,
});
const wallets = [
  { id: "own", name: "Own wallet" },
  { id: "family", name: "Family wallet" },
];
const options = [{ id: "o1", name: "Option one", description: "about", priceText: "option-list" }];

const start = {
  locale: "en" as SupportedLocale,
  view: "tracks" as PricingView,
  trackItems: [trackA, trackB, kids] as readonly TrackPlan[],
  trackIds: [] as string[],
  period: "month" as TrackPlanPeriod,
  updating: false,
  children: {} as Record<string, readonly string[]>,
  courseItems: [course("1", "available"), course("2", "available"), course("3", "free")],
  courseIds: [] as string[],
  pathName: "",
  optionId: "",
  walletId: "",
  request: 1,
  quote: { status: "waiting" } as PricingQuote,
};
type State = typeof start;
type ReadyQuote = Extract<PricingQuote, { status: "ready" }>;

const onReview = vi.fn();
const onContinue = vi.fn();
let state: State;
let set: (change: Partial<State>) => void;

/** A parent that keeps everything and gives each new choice a new request, as the page would. */
function Parent({ initial }: { initial: State }) {
  const [current, setCurrent] = useState(initial);
  state = current;
  set = (change) => setCurrent((old) => ({ ...old, ...change }));
  const choose = (change: Partial<State>) => set({ ...change, request: current.request + 1 });
  return (
    <LocaleProvider effectiveLocale={current.locale}>
      <PricingSelection
        view={current.view}
        tracks={{
          items: current.trackItems,
          selectedIds: current.trackIds,
          period: current.period,
          beneficiaryIds: current.children,
          updating: current.updating,
        }}
        courses={{
          items: current.courseItems,
          selectedIds: current.courseIds,
          pathName: current.pathName,
        }}
        assistant={{ options, wallets, optionId: current.optionId, walletId: current.walletId }}
        requestId={`r${current.request}`}
        quote={current.quote}
        onViewChange={(view) => choose({ view })}
        onTracksChange={({ trackIds, period }) => choose({ trackIds, period })}
        onBeneficiariesChange={(track, ids) =>
          choose({ children: { ...current.children, [track]: ids } })
        }
        onContinueLearning={onContinue}
        onCoursesChange={(courseIds) => choose({ courseIds })}
        onPathNameChange={(pathName) => set({ pathName })}
        onAssistantOptionChange={(optionId) => choose({ optionId })}
        onWalletChange={(walletId) => choose({ walletId })}
        onReview={onReview}
      />
    </LocaleProvider>
  );
}

const show = (more: Partial<State> = {}) =>
  render(<Parent initial={{ ...start, ...more }} />).container;
const change = (more: Partial<State>) => act(() => set(more));
const answer = (choice: PricingChoice, more: Partial<ReadyQuote> = {}): ReadyQuote => ({
  status: "ready",
  requestId: `r${state.request}`,
  locale: state.locale,
  choice,
  dueNowText: "due-now",
  lines: ["server-line"],
  items: [
    {
      id: "i",
      name: "Item",
      priceText: "later-price",
      dateText: "later-date",
      status: "confirmed",
    },
  ],
  ...more,
});
const reply = (choice: PricingChoice, more: Partial<ReadyQuote> = {}) =>
  change({ quote: answer(choice, more) });

const panel = () => screen.getByRole("complementary");
const review = () => within(panel()).getByRole("button");
const box = (name: string) => screen.getByRole("checkbox", { name: new RegExp(name) });
const radio = (name: string) => screen.getByRole("radio", { name: new RegExp(name) });

const expectShown = () => {
  for (const part of ["due-now", "server-line", "later-price", "later-date"]) {
    expect(panel()).toHaveTextContent(part);
  }
  expect(review()).toBeEnabled();
};
const expectBlocked = (message?: string) => {
  for (const part of ["due-now", "server-line", "later-price", "later-date"]) {
    expect(panel()).not.toHaveTextContent(part);
  }
  if (message) expect(panel()).toHaveTextContent(message);
  expect(review()).toBeDisabled();
  onReview.mockClear();
  fireEvent.click(review());
  expect(onReview).not.toHaveBeenCalled();
};

const tracksChoice = (ids: string[], period: TrackPlanPeriod = "month"): PricingChoice => ({
  view: "tracks",
  period,
  tracks: ids.map((id) => ({ id })),
});

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe.each(SUPPORTED_LOCALES)("pricing selection in %s", (locale) => {
  const text = words[locale];

  it("switches between three separate views and shows one at a time", () => {
    show({ locale });
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    const [tracksView, coursesView, assistantView] = text.views.map((name) =>
      screen.getByRole("radio", { name }),
    );
    expect(tracksView).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Track A" })).toBeVisible();

    fireEvent.click(coursesView);
    expect(coursesView).toBeChecked();
    expect(screen.queryByRole("checkbox", { name: "Track A" })).toBeNull();
    expect(box("Course 1")).toBeVisible();

    fireEvent.click(assistantView);
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(radio("Option one")).toBeVisible();
  });

  it("shows an answer, then hides it for waiting, failure and cancellation", () => {
    show({ locale, trackIds: ["A"] });
    expectBlocked(text.updating);
    reply(tracksChoice(["A"]));
    expectShown();
    expect(panel()).toHaveAccessibleName(text.summary);
    expect(review()).toHaveAccessibleName(text.review);
    change({ quote: { status: "error", requestId: "r1" } });
    expectBlocked(text.error);
    change({ quote: { status: "cancelled", requestId: "r1" } });
    expectBlocked(text.cancelled);
    change({ quote: { status: "waiting" } });
    expectBlocked(text.updating);
  });

  it("needs the child and the wallet chosen by hand", () => {
    show({ locale, trackIds: ["K"] });
    expectBlocked(text.needsChild);
    fireEvent.click(screen.getByRole("radio", { name: text.views[2] }));
    expect(radio("Own wallet")).not.toBeChecked();
    expect(radio("Family wallet")).not.toBeChecked();
    fireEvent.click(radio("Option one"));
    expectBlocked(text.needsWallet);
    expect(state.walletId).toBe("");
  });

  it("has a shortcut that moves to the summary", () => {
    show({ locale });
    fireEvent.click(screen.getByRole("button", { name: text.toSummary }));
    expect(panel()).toHaveFocus();
  });
});

it("reviews exactly the choice on screen and does nothing else", () => {
  show({ trackIds: ["B", "A"] });
  // The ids may come back in another order.
  reply(tracksChoice(["B", "A"]));
  expectShown();
  expect(onReview).not.toHaveBeenCalled();
  fireEvent.click(review());
  expect(onReview).toHaveBeenCalledExactlyOnceWith({
    requestId: "r1",
    choice: tracksChoice(["A", "B"]),
  });
});

it("drops the old summary at once and never takes a late answer for the new choice", () => {
  show({ trackIds: ["A"] });
  const first = answer(tracksChoice(["A"]));
  change({ quote: first });
  expectShown();

  fireEvent.click(box("Track B"));
  expectBlocked(words.en.updating);
  // The first answer arrives again, late; then a late failure and a late cancellation.
  change({ quote: { ...first } });
  expectBlocked(words.en.updating);
  change({ quote: { status: "error", requestId: "r1" } });
  expectBlocked(words.en.updating);
  change({ quote: { status: "cancelled", requestId: "r1" } });
  expectBlocked(words.en.updating);

  // Back to the first choice: the old answer still belongs to an old request.
  fireEvent.click(box("Track B"));
  change({ quote: first });
  expectBlocked(words.en.updating);
  reply(tracksChoice(["A"]));
  expectShown();
});

it("refuses an answer that names this request but another choice", () => {
  show({ trackIds: ["A"] });
  for (const other of [
    tracksChoice(["B"]),
    tracksChoice(["A", "B"]),
    tracksChoice(["A"], "year"),
    { view: "courses", courseIds: ["A"] },
  ] satisfies PricingChoice[]) {
    reply(other);
    expectBlocked(words.en.error);
  }
});

it("hides the summary when the period changes and leaves out what that period does not sell", () => {
  const monthly: TrackPlan = { ...trackB, offers: { month: "available", year: "unavailable" } };
  show({ trackItems: [trackA, monthly], trackIds: ["A", "B"] });
  reply(tracksChoice(["A", "B"]));
  fireEvent.click(radio("Yearly"));
  expectBlocked(words.en.updating);
  expect(state.trackIds).toEqual(["A"]);
  reply(tracksChoice(["A"], "year"));
  expectShown();
});

it("keeps each child with the kids track and asks again after a change", () => {
  show({ trackIds: ["A", "K"] });
  expect(state.children).toEqual({});
  fireEvent.click(box("Child one"));
  const forChild = (beneficiaryId: string): PricingChoice => ({
    view: "tracks",
    period: "month",
    tracks: [{ id: "A" }, { id: "K", beneficiaryId }],
  });
  reply(forChild("c2"));
  expectBlocked(words.en.error);
  reply(tracksChoice(["A", "K"]));
  expectBlocked(words.en.error);
  reply(forChild("c1"));
  expectShown();
  expect(panel()).toHaveTextContent("Track K (Child one)");
  fireEvent.click(review());
  expect(onReview).toHaveBeenLastCalledWith({ requestId: "r2", choice: forChild("c1") });

  fireEvent.click(box("Child one"));
  fireEvent.click(box("Child two"));
  expectBlocked(words.en.updating);
  // The chosen child leaves the family: nobody takes that place.
  change({ trackItems: [trackA, { ...kids, beneficiaries: [{ id: "c1", name: "Child one" }] }] });
  expectBlocked(words.en.needsChild);
});

it("gives each child a row and an entry of its own, and never the same one twice", () => {
  // React reports two rows with one key here.
  const complaint = vi.spyOn(console, "error");
  const same = kids.beneficiaries!.map((b) => ({ ...b, name: "Same name" }));
  show({
    trackItems: [trackA, { ...kids, beneficiaries: same } as TrackPlan],
    trackIds: ["A", "K"],
    children: { K: ["c2", "c1", "c2", "gone"] },
  });
  const rows = () =>
    within(screen.getByRole("list", { name: "What you chose" }))
      .getAllByRole("listitem")
      .map((row) => row.textContent);
  expect(rows()).toEqual(["Track A", "Track K (Same name)", "Track K (Same name)"]);
  const both: PricingChoice = {
    view: "tracks",
    period: "month",
    tracks: [{ id: "A" }, { id: "K", beneficiaryId: "c1" }, { id: "K", beneficiaryId: "c2" }],
  };
  // An answer for one of the two is not an answer for both.
  reply({ ...both, tracks: both.tracks.slice(0, 2) });
  expectBlocked(words.en.error);
  reply({ ...both, tracks: [...both.tracks].reverse() });
  expectShown();
  fireEvent.click(review());
  expect(onReview).toHaveBeenCalledExactlyOnceWith({ requestId: "r1", choice: both });

  fireEvent.click(screen.getAllByRole("checkbox", { name: "Same name" })[0]);
  expect(state.children).toEqual({ K: ["c2"] });
  expect(rows()).toEqual(["Track A", "Track K (Same name)"]);
  expectBlocked(words.en.updating);
  expect(complaint).not.toHaveBeenCalled();
  complaint.mockRestore();
});

it("takes out a course that became free or owned, along with its summary", () => {
  show({ view: "courses", courseIds: ["1", "2", "3"] });
  reply({ view: "courses", courseIds: ["1", "2"] });
  expectShown();
  expect(panel()).not.toHaveTextContent("Course 3");

  change({ courseItems: [course("1", "owned"), course("2", "available")] });
  expectBlocked(words.en.error);
  expect(panel()).not.toHaveTextContent("Course 1");
  change({ request: 2 });
  expectBlocked(words.en.updating);
  reply({ view: "courses", courseIds: ["2"] });
  expectShown();

  change({ courseItems: [course("1", "owned"), course("2", "free")] });
  expectBlocked("Choose at least one course");
});

it("takes out a track that became free", () => {
  show({ trackIds: ["A"] });
  reply(tracksChoice(["A"]));
  expectShown();
  change({ trackItems: [{ ...trackA, offers: { month: "free", year: "available" } }] });
  expectBlocked("Choose at least one track");
  fireEvent.click(screen.getByRole("button", { name: /Continue learning/ }));
  expect(onContinue).toHaveBeenCalledExactlyOnceWith("A");
});

it("hides amounts written in another language and keeps the choice", () => {
  const view = show({ trackIds: ["A"] });
  reply(tracksChoice(["A"]));
  expectShown();
  change({ locale: "ar-EG" });
  expectBlocked(words["ar-EG"].updating);
  expect(view.querySelector("[type=checkbox]:checked")).toHaveAccessibleName("Track A");
  reply(tracksChoice(["A"]));
  expectShown();
});

it("hides the summary while the track prices are updating and keeps the choice", () => {
  show({ trackIds: ["A"] });
  const old = answer(tracksChoice(["A"]));
  change({ quote: old });
  expectShown();

  change({ updating: true });
  expect(state.quote).toBe(old);
  expect(state.request).toBe(1);
  expectBlocked(words.en.updating);
  expect(box("Track A")).toBeChecked();
  // Nothing about this request is settled until the prices are.
  change({ quote: { status: "error", requestId: "r1" } });
  expectBlocked(words.en.updating);
  change({ quote: { status: "cancelled", requestId: "r1" } });
  expectBlocked(words.en.updating);

  // The prices are back under a newer request: the old answer stays out until its own arrives.
  change({ updating: false, request: 2, quote: old });
  expectBlocked(words.en.updating);
  reply(tracksChoice(["A"]));
  expectShown();
  fireEvent.click(review());
  expect(onReview).toHaveBeenCalledExactlyOnceWith({
    requestId: "r2",
    choice: tracksChoice(["A"]),
  });
});

it.each([
  [{ view: "courses", courseIds: ["1"] }],
  [{ view: "assistant", optionId: "o1", walletId: "own" }],
] satisfies [PricingChoice][])("does not hold back another view meanwhile: %o", (choice) => {
  show({ ...choice, courseIds: ["1"], updating: true });
  reply(choice);
  expectShown();
  change({ updating: false });
  expectShown();
});

it("keeps the assistant apart from tracks and courses", () => {
  show({ view: "courses", courseIds: ["1"], trackIds: ["A"] });
  const courseQuote = answer({ view: "courses", courseIds: ["1"] });
  change({ quote: courseQuote });
  expectShown();
  fireEvent.click(radio("AI assistant"));
  change({ quote: courseQuote });
  expectBlocked("Choose a plan");
  fireEvent.click(radio("Option one"));
  fireEvent.click(radio("Family wallet"));
  const choice: PricingChoice = { view: "assistant", optionId: "o1", walletId: "family" };
  reply({ ...choice, walletId: "own" });
  expectBlocked(words.en.error);
  reply(choice, { items: [] });
  expect(panel()).toHaveTextContent("due-now");
  expect(panel()).toHaveTextContent("Option one (Family wallet)");
  expect(panel()).not.toHaveTextContent(/Course|Track/);
  fireEvent.click(review());
  expect(onReview).toHaveBeenLastCalledWith({ requestId: `r${state.request}`, choice });

  // Each view keeps its own choice.
  fireEvent.click(radio("Choose your courses"));
  expect(box("Course 1")).toBeChecked();
  expectBlocked(words.en.updating);
});

it("keeps the summary while the path is being named, since the name changes no amount", () => {
  show({ view: "courses", courseIds: ["1", "2"] });
  reply({ view: "courses", courseIds: ["2", "1"] });
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "My mix" } });
  expect(screen.getByRole("heading", { name: "My mix" })).toBeVisible();
  expectShown();
});

it("reads in order: choice, discount, what is paid now, renewal, review", () => {
  show({ trackIds: ["A"] });
  reply(tracksChoice(["A"]), { lines: ["discount-one", "discount-two"] });
  const text = panel().textContent ?? "";
  const parts = [
    "What you chose",
    "Track A",
    "Payment and renewal summary",
    "discount-one",
    "discount-two",
    "You pay now: due-now",
    "Later renewals",
    "Renewal price: later-price",
    "Review your choice",
  ];
  for (const part of parts) expect(text.split(part)).toHaveLength(2);
  const places = parts.map((part) => text.indexOf(part));
  expect(places).toEqual([...places].sort((a, b) => a - b));
  expect(text).not.toContain("New price");
});

it("shows a stopped renewal with its last day only", () => {
  show({ trackIds: ["A"] });
  reply(tracksChoice(["A"]), {
    items: [
      {
        id: "i",
        name: "Item",
        priceText: "later-price",
        dateText: "later-date",
        availableUntilText: "last-day",
        status: "stopped",
      },
    ],
  });
  expect(panel()).toHaveTextContent("Available until: last-day");
  expect(panel()).not.toHaveTextContent(/later-(price|date)/);
});

it("offers no link, form or payment field", () => {
  const view = show({ trackIds: ["A"] });
  reply(tracksChoice(["A"]));
  expect(view.querySelector("a, form, iframe")).toBeNull();
});
