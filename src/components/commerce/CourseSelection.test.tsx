import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "@/lib/locale/locale-context";
import { LOCALE_META, SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import {
  CourseSelection,
  PATH_NAME_MAX_LENGTH,
  type CourseSelectionBeneficiary,
  type CourseSelectionReview,
  type CourseSelectionReviewResult,
  type CourseSelectionTrack,
  type CourseSelectionValue,
} from "./CourseSelection";

const words = {
  "ar-EG": {
    title: "اختار المناهج",
    note: "دي مراجعة لاختيارك بس. مفيش حاجة بتتفعّل من هنا.",
    chosen: "اللي اخترته",
    none: "لسه ما اخترتش أي منهج.",
    pathLabel: "اسم المسار (اختياري)",
    pathHint: "الاسم للتمييز بس، ومش بيغيّر أي حاجة في الطلب.",
    defaultName: "مساري الخاص",
    review: "راجع الطلب",
    needOne: "اختار منهج واحد على الأقل علشان تراجع الطلب.",
    shown: "الاختيار ده اتبعت للمراجعة. غيّره لو عايز تراجع من جديد.",
    unavailable: "مش قادرين نعرض الاختيارات دلوقتي.",
    noneOffered: "مفيش مناهج متاحة للاختيار هنا دلوقتي.",
    pending: "بنبعت اختيارك للمراجعة.",
    failed: "المراجعة ما تمّتش. اختيارك زي ما هو، وتقدر تطلبها تاني.",
    unclear: "ما وصلناش رد واضح على المراجعة. غيّر الاختيار لو عايز تطلبها من جديد.",
  },
  "ar-MSA": {
    title: "اختر المناهج",
    note: "هذه مراجعة لاختيارك فقط. لا يُفعَّل شيء من هنا.",
    chosen: "ما اخترته",
    none: "لم تختر أي منهج بعد.",
    pathLabel: "اسم المسار (اختياري)",
    pathHint: "الاسم للتمييز فقط، ولا يغيّر شيئًا في الطلب.",
    defaultName: "مساري الخاص",
    review: "راجع الطلب",
    needOne: "اختر منهجًا واحدًا على الأقل لتراجع الطلب.",
    shown: "أُرسل هذا الاختيار للمراجعة. غيّره إن أردت المراجعة من جديد.",
    unavailable: "تعذّر عرض الاختيارات الآن.",
    noneOffered: "لا توجد مناهج متاحة للاختيار هنا الآن.",
    pending: "نرسل اختيارك للمراجعة.",
    failed: "لم تتم المراجعة. اختيارك كما هو، ويمكنك طلبها مرة أخرى.",
    unclear: "لم يصلنا رد واضح على المراجعة. غيّر الاختيار إن أردت طلبها من جديد.",
  },
  "ar-Gulf": {
    title: "اختر المناهج",
    note: "هذي مراجعة لاختيارك بس. ما يتفعّل شي من هنا.",
    chosen: "اللي اخترته",
    none: "للحين ما اخترت أي منهج.",
    pathLabel: "اسم المسار (اختياري)",
    pathHint: "الاسم للتمييز بس، وما يغيّر شي في الطلب.",
    defaultName: "مساري الخاص",
    review: "راجع الطلب",
    needOne: "اختر منهج واحد على الأقل عشان تراجع الطلب.",
    shown: "هالاختيار انرسل للمراجعة. غيّره إذا تبي تراجع من جديد.",
    unavailable: "ما نقدر نعرض الاختيارات الحين.",
    noneOffered: "ما فيه مناهج متاحة للاختيار هنا الحين.",
    pending: "نرسل اختيارك للمراجعة.",
    failed: "المراجعة ما تمّت. اختيارك مثل ما هو، وتقدر تطلبها مرة ثانية.",
    unclear: "ما وصلنا رد واضح على المراجعة. غيّر الاختيار إذا تبي تطلبها من جديد.",
  },
  en: {
    title: "Choose curricula",
    note: "This only reviews your choice. Nothing is activated from here.",
    chosen: "Your choice",
    none: "You have not chosen a curriculum yet.",
    pathLabel: "Path name (optional)",
    pathHint: "The name is only a label and changes nothing in the order.",
    defaultName: "My own path",
    review: "Review the order",
    needOne: "Choose at least one curriculum to review the order.",
    shown: "This choice was sent for review. Change it to review again.",
    unavailable: "The choices cannot be shown right now.",
    noneOffered: "No curricula can be chosen here right now.",
    pending: "Sending your choice for review.",
    failed: "The review did not go through. Your choice is unchanged and you can ask again.",
    unclear: "No clear answer came back for the review. Change the choice to ask again.",
  },
} as const;

// Invented names and ids; nothing here is a real learner, family or curriculum.
const trackA: CourseSelectionTrack = {
  id: "t-a",
  name: "Track A",
  courses: [
    { id: "c-a", name: "Course A" },
    { id: "c-b", name: "Course B" },
  ],
};
const trackB: CourseSelectionTrack = {
  id: "t-b",
  name: "Track B",
  courses: [{ id: "c-c", name: "Course C" }],
};
// The references are neutral labels of this screen, not account numbers.
const all = ["c-a", "c-b", "c-c"];
const one: CourseSelectionBeneficiary = { id: "b-one", name: "Child One", eligibleItemIds: all };
const two: CourseSelectionBeneficiary = { id: "b-two", name: "Child Two", eligibleItemIds: all };
const empty: CourseSelectionValue = { choices: [] };
const pick = (beneficiaryId: string, itemId: string) => ({ itemId, beneficiaryId });

type Setup = {
  tracks?: unknown;
  beneficiaries?: unknown;
  value?: unknown;
  locale?: SupportedLocale;
};

function Harness({ setup, spies }: { setup: Setup; spies: Spies }) {
  const [value, setValue] = useState(setup.value === undefined ? empty : setup.value);
  return (
    <LocaleProvider effectiveLocale={setup.locale ?? "en"}>
      <CourseSelection
        tracks={(setup.tracks ?? [trackA, trackB]) as CourseSelectionTrack[]}
        beneficiaries={(setup.beneficiaries ?? [one, two]) as CourseSelectionBeneficiary[]}
        value={value as CourseSelectionValue}
        onChange={(next) => {
          spies.onChange(next);
          setValue(next);
        }}
        onReview={spies.onReview}
      />
    </LocaleProvider>
  );
}
type Spies = {
  onChange: ReturnType<typeof vi.fn<(value: CourseSelectionValue) => void>>;
  onReview: ReturnType<
    typeof vi.fn<(review: CourseSelectionReview) => Promise<CourseSelectionReviewResult>>
  >;
};
type Reply = (result: unknown) => Promise<void>;
/** Makes the next review wait; the returned functions answer it or let it fail outright. */
function hold(spy: Spies["onReview"]): { answer: Reply; reject: () => Promise<void> } {
  let settle: (result: CourseSelectionReviewResult) => void = () => {};
  let fail: (reason: Error) => void = () => {};
  spy.mockImplementationOnce(
    () =>
      new Promise((resolve, reject) => {
        settle = resolve;
        fail = reject;
      }),
  );
  return {
    answer: (result) => act(async () => settle(result as CourseSelectionReviewResult)),
    reject: () => act(async () => fail(new Error("lost"))),
  };
}

function show(setup: Setup = {}) {
  const spies: Spies = { onChange: vi.fn(), onReview: vi.fn(async () => ({ ok: true })) };
  const view = render(<Harness setup={setup} spies={spies} />);
  return {
    ...spies,
    container: view.container,
    again: (next: Setup) => view.rerender(<Harness setup={{ ...setup, ...next }} spies={spies} />),
  };
}
const person = (name: string, index = 0) => screen.getAllByRole("group", { name })[index];
const box = (group: HTMLElement, course: string) =>
  within(group).getByRole("checkbox", { name: course });
const chosen = (group: HTMLElement) =>
  within(group)
    .queryAllByRole("listitem")
    .map((item) => item.textContent);
const reviewButton = (locale: SupportedLocale = "en") =>
  screen.getByRole("button", { name: words[locale].review });
const lastReview = (spy: Spies["onReview"]) => spy.mock.calls.at(-1)?.[0];

afterEach(cleanup);

describe("CourseSelection", () => {
  it.each(SUPPORTED_LOCALES)("offers the choice and the review in %s", async (locale) => {
    const text = words[locale];
    const { onReview } = show({ locale });
    const region = screen.getByRole("region", { name: text.title });
    expect(region).toHaveAttribute("dir", LOCALE_META[locale].dir);
    expect(within(region).getByText(text.note)).toBeInTheDocument();
    expect(within(person("Child One")).getByText(text.none)).toBeInTheDocument();
    expect(reviewButton(locale)).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByText(text.needOne)).toBeInTheDocument();

    fireEvent.click(box(person("Child One"), "Course A"));
    fireEvent.click(box(person("Child One"), "Course C"));
    const list = within(person("Child One")).getByRole("list", { name: text.chosen });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    const name = within(person("Child One")).getByRole("textbox", { name: text.pathLabel });
    expect(name).toHaveAttribute("placeholder", text.defaultName);
    expect(name).toHaveAccessibleDescription(text.pathHint);

    expect(reviewButton(locale)).toHaveAttribute("aria-disabled", "false");
    fireEvent.click(reviewButton(locale));
    expect(onReview).toHaveBeenCalledTimes(1);
    expect(screen.getByText(text.pending)).toBeInTheDocument();
    expect(await screen.findByText(text.shown)).toBeInTheDocument();
  });

  it("offers each beneficiary only what the server allows them, and no empty track", () => {
    show({
      beneficiaries: [
        one,
        { ...two, eligibleItemIds: ["c-c", "c-unknown"] },
        { id: "b-three", name: "Child Three", eligibleItemIds: [] },
      ],
    });
    const offered = (name: string) => ({
      tracks: within(person(name))
        .queryAllByRole("group")
        .map((track) => track.getAttribute("aria-labelledby"))
        .map((labelId) => document.getElementById(labelId ?? "")?.textContent),
      courses: within(person(name))
        .queryAllByRole("checkbox")
        .map((input) => input.closest("label")?.textContent),
    });
    expect(offered("Child One")).toEqual({
      tracks: ["Track A", "Track B"],
      courses: ["Course A", "Course B", "Course C"],
    });
    expect(offered("Child Two")).toEqual({ tracks: ["Track B"], courses: ["Course C"] });
    expect(offered("Child Three")).toEqual({ tracks: [], courses: [] });
    expect(within(person("Child Three")).getByText(words.en.noneOffered)).toBeInTheDocument();
    expect(within(person("Child Three")).queryByText(words.en.none)).toBeNull();
    expect(within(person("Child Two")).queryByText("Track A")).toBeNull();
  });

  it("chooses one curriculum from one track", () => {
    const { onChange, onReview } = show({ tracks: [trackA], beneficiaries: [one] });
    fireEvent.click(box(person("Child One"), "Course B"));
    expect(onChange).toHaveBeenLastCalledWith({ choices: [pick("b-one", "c-b")], pathNames: {} });
    expect(chosen(person("Child One"))).toEqual(["Course B"]);
    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.click(reviewButton());
    expect(lastReview(onReview)).toEqual({ choices: [pick("b-one", "c-b")], paths: [] });
  });

  it("gathers one child's choices across tracks, in the offer's order", () => {
    const { onReview } = show();
    fireEvent.click(box(person("Child One"), "Course C"));
    fireEvent.click(box(person("Child One"), "Course A"));
    expect(chosen(person("Child One"))).toEqual(["Course A", "Course C"]);
    expect(chosen(person("Child Two"))).toEqual([]);
    fireEvent.click(reviewButton());
    expect(lastReview(onReview)).toEqual({
      choices: [pick("b-one", "c-a"), pick("b-one", "c-c")],
      paths: [{ beneficiaryId: "b-one" }],
    });
  });

  it("keeps two siblings apart, even with one name and the same curriculum", () => {
    const twin = { id: "b-twin", name: "Child One", eligibleItemIds: all };
    const { onReview } = show({ beneficiaries: [one, twin] });
    fireEvent.click(box(person("Child One", 0), "Course A"));
    fireEvent.click(box(person("Child One", 1), "Course A"));
    fireEvent.click(box(person("Child One", 1), "Course B"));
    expect(chosen(person("Child One", 0))).toEqual(["Course A"]);
    expect(chosen(person("Child One", 1))).toEqual(["Course A", "Course B"]);
    expect(within(person("Child One", 0)).queryByRole("textbox")).toBeNull();
    expect(within(person("Child One", 1)).getByRole("textbox")).toBeInTheDocument();
    fireEvent.click(reviewButton());
    expect(lastReview(onReview)).toEqual({
      choices: [pick("b-one", "c-a"), pick("b-twin", "c-a"), pick("b-twin", "c-b")],
      paths: [{ beneficiaryId: "b-twin" }],
    });
  });

  it("never holds or sends the same pair twice", () => {
    const { onChange, onReview } = show({
      value: {
        choices: [pick("b-one", "c-a"), pick("b-one", "c-a"), pick("b-two", "c-a")],
      },
    });
    expect(chosen(person("Child One"))).toEqual(["Course A"]);
    fireEvent.click(reviewButton());
    expect(lastReview(onReview)?.choices).toEqual([pick("b-one", "c-a"), pick("b-two", "c-a")]);
    fireEvent.click(box(person("Child Two"), "Course B"));
    expect(onChange.mock.calls.at(-1)?.[0].choices).toEqual([
      pick("b-one", "c-a"),
      pick("b-two", "c-a"),
      pick("b-two", "c-b"),
    ]);
    fireEvent.click(box(person("Child One"), "Course A"));
    expect(box(person("Child One"), "Course A")).not.toBeChecked();
    expect(box(person("Child Two"), "Course A")).toBeChecked();
  });

  it("sends an optional path name trimmed, and leaves a blank one out", () => {
    const { onChange, onReview } = show();
    fireEvent.click(box(person("Child One"), "Course A"));
    fireEvent.click(box(person("Child One"), "Course B"));
    fireEvent.click(box(person("Child Two"), "Course A"));
    fireEvent.click(box(person("Child Two"), "Course C"));
    const first = within(person("Child One")).getByRole("textbox");
    fireEvent.change(first, { target: { value: "  Path One " } });
    fireEvent.change(within(person("Child Two")).getByRole("textbox"), {
      target: { value: "   " },
    });
    expect(onChange.mock.calls.at(-1)?.[0].pathNames).toEqual({
      "b-one": "  Path One ",
      "b-two": "   ",
    });
    fireEvent.click(reviewButton());
    const review = lastReview(onReview);
    expect(review?.paths).toEqual([
      { beneficiaryId: "b-one", name: "Path One" },
      { beneficiaryId: "b-two" },
    ]);
    expect(review?.paths[1]).not.toHaveProperty("name");
    expect(review?.choices).toHaveLength(4);
  });

  it("drops the path name once fewer than two curricula are left", () => {
    const { onChange, onReview } = show();
    fireEvent.click(box(person("Child One"), "Course A"));
    fireEvent.click(box(person("Child One"), "Course B"));
    fireEvent.change(within(person("Child One")).getByRole("textbox"), {
      target: { value: "Path One" },
    });
    fireEvent.click(box(person("Child One"), "Course B"));
    expect(onChange).toHaveBeenLastCalledWith({ choices: [pick("b-one", "c-a")], pathNames: {} });
    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.click(box(person("Child One"), "Course C"));
    expect(within(person("Child One")).getByRole("textbox")).toHaveValue("");
    fireEvent.click(reviewButton());
    expect(lastReview(onReview)?.paths).toEqual([{ beneficiaryId: "b-one" }]);
  });

  it("keeps a path name within its length", () => {
    const { onReview } = show({
      value: {
        choices: [pick("b-one", "c-a"), pick("b-one", "c-b")],
        pathNames: { "b-one": "x".repeat(PATH_NAME_MAX_LENGTH + 9) },
      },
    });
    const field = within(person("Child One")).getByRole("textbox");
    expect(field).toHaveAttribute("maxlength", String(PATH_NAME_MAX_LENGTH));
    expect(field).toHaveValue("x".repeat(PATH_NAME_MAX_LENGTH));
    fireEvent.click(reviewButton());
    expect(lastReview(onReview)?.paths[0].name).toHaveLength(PATH_NAME_MAX_LENGTH);
  });

  it("forgets a child who left the family list, choices and name alike", () => {
    const value = {
      choices: [
        pick("b-one", "c-a"),
        pick("b-two", "c-a"),
        pick("b-two", "c-b"),
        pick("b-gone", "c-a"),
      ],
      pathNames: { "b-two": "Path Two", "b-gone": "Old path" },
    };
    const { again, onChange, onReview, container } = show({ value });
    expect(chosen(person("Child Two"))).toEqual(["Course A", "Course B"]);
    fireEvent.click(reviewButton());
    expect(lastReview(onReview)).toEqual({
      choices: [pick("b-one", "c-a"), pick("b-two", "c-a"), pick("b-two", "c-b")],
      paths: [{ beneficiaryId: "b-two", name: "Path Two" }],
    });

    again({ beneficiaries: [one] });
    expect(screen.queryByRole("group", { name: "Child Two" })).toBeNull();
    expect(container.textContent).not.toMatch(/Child Two|Path Two|Old path/);
    expect(screen.queryByRole("textbox")).toBeNull();
    // The list changed, so the same button asks again, with the remaining child only.
    expect(reviewButton()).toHaveAttribute("aria-disabled", "false");
    fireEvent.click(reviewButton());
    expect(onReview).toHaveBeenCalledTimes(2);
    expect(lastReview(onReview)).toEqual({ choices: [pick("b-one", "c-a")], paths: [] });
    fireEvent.click(box(person("Child One"), "Course C"));
    expect(onChange).toHaveBeenLastCalledWith({
      choices: [pick("b-one", "c-a"), pick("b-one", "c-c")],
      pathNames: {},
    });
  });

  it("forgets a curriculum that is no longer offered", () => {
    const { again, onReview } = show({
      value: { choices: [pick("b-one", "c-a"), pick("b-one", "c-c")] },
    });
    again({ tracks: [trackA] });
    expect(chosen(person("Child One"))).toEqual(["Course A"]);
    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.click(reviewButton());
    expect(lastReview(onReview)).toEqual({ choices: [pick("b-one", "c-a")], paths: [] });
  });

  it("treats a reference whose name changed as someone new", () => {
    const { again, onChange, onReview } = show({
      value: {
        choices: [pick("b-one", "c-a"), pick("b-one", "c-b"), pick("b-two", "c-c")],
        pathNames: { "b-one": "Path One" },
      },
    });
    again({ beneficiaries: [{ ...one, name: "Child Renamed" }, two] });
    expect(chosen(person("Child Renamed"))).toEqual([]);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith({ choices: [pick("b-two", "c-c")], pathNames: {} });
    fireEvent.click(reviewButton());
    expect(lastReview(onReview)).toEqual({ choices: [pick("b-two", "c-c")], paths: [] });
  });

  it("sends a selection once, and again only after it changes", async () => {
    const { onReview } = show();
    fireEvent.click(reviewButton());
    expect(onReview).not.toHaveBeenCalled();

    fireEvent.click(box(person("Child One"), "Course A"));
    fireEvent.click(reviewButton());
    fireEvent.click(reviewButton());
    fireEvent.click(reviewButton());
    expect(onReview).toHaveBeenCalledTimes(1);
    expect(reviewButton()).toHaveAttribute("aria-disabled", "true");
    expect(await screen.findByText(words.en.shown)).toBeInTheDocument();
    expect(reviewButton()).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(reviewButton());
    expect(onReview).toHaveBeenCalledTimes(1);

    fireEvent.click(box(person("Child One"), "Course B"));
    expect(screen.queryByText(words.en.shown)).toBeNull();
    fireEvent.click(reviewButton());
    expect(onReview).toHaveBeenCalledTimes(2);
    fireEvent.change(within(person("Child One")).getByRole("textbox"), {
      target: { value: "Path One" },
    });
    fireEvent.click(reviewButton());
    expect(onReview).toHaveBeenCalledTimes(3);
    expect(lastReview(onReview)?.paths).toEqual([{ beneficiaryId: "b-one", name: "Path One" }]);
  });

  it.each([
    ["no tracks", { tracks: [] }],
    ["tracks that are not a list", { tracks: "Track A" }],
    ["a track without a name", { tracks: [{ ...trackA, name: " " }] }],
    ["a track without curricula", { tracks: [{ ...trackA, courses: [] }] }],
    ["a curriculum without a name", { tracks: [{ ...trackA, courses: [{ id: "c-a" }] }] }],
    ["the same track twice", { tracks: [trackA, trackA] }],
    ["one curriculum in two tracks", { tracks: [trackA, { ...trackB, courses: trackA.courses }] }],
    ["no beneficiaries", { beneficiaries: [] }],
    ["beneficiaries that are not a list", { beneficiaries: one }],
    [
      "a beneficiary without a name",
      { beneficiaries: [one, { id: "b-two", eligibleItemIds: all }] },
    ],
    [
      "a beneficiary without an eligibility list",
      { beneficiaries: [one, { id: "b-two", name: "Child Two" }] },
    ],
    [
      "an eligibility list that is not a list",
      { beneficiaries: [{ ...one, eligibleItemIds: "c-a" }] },
    ],
    [
      "an eligibility entry that is not text",
      { beneficiaries: [{ ...one, eligibleItemIds: ["c-a", 4] }] },
    ],
    ["two beneficiaries with one id", { beneficiaries: [one, { ...two, id: one.id }] }],
    ["no value", { value: null }],
    ["a value without choices", { value: { pathNames: {} } }],
  ])("shows nothing to choose or review with %s", (_, setup) => {
    const { container } = show({ ...setup, locale: "en" });
    expect(container.textContent).toBe(words.en.unavailable);
    expect(container.querySelector("input, button")).toBeNull();
  });

  it("ignores choices that are not sound without losing the rest", () => {
    const { onReview } = show({
      value: {
        choices: [
          null,
          "c-a",
          { itemId: "c-a" },
          { itemId: 3, beneficiaryId: "b-one" },
          pick("b-two", "c-c"),
        ],
        pathNames: { "b-two": 7 },
      },
    });
    fireEvent.click(reviewButton());
    expect(lastReview(onReview)).toEqual({ choices: [pick("b-two", "c-c")], paths: [] });
  });

  it("shows names as text and lets long ones wrap", () => {
    const long = "Curriculum".repeat(30);
    const { container } = show({
      tracks: [{ id: "t-a", name: "<i>t</i>", courses: [{ id: "c-a", name: long }] }],
      beneficiaries: [{ id: "b-one", name: "<b>bold</b>", eligibleItemIds: ["c-a"] }],
    });
    expect(container.querySelector("b, i")).toBeNull();
    expect(box(person("<b>bold</b>"), long)).toBeInTheDocument();
    const region = screen.getByRole("region");
    expect(region.className).toContain("[overflow-wrap:anywhere]");
    expect(region.innerHTML).not.toMatch(/truncate|whitespace-nowrap|overflow-hidden|line-clamp/);
  });

  it.each(SUPPORTED_LOCALES)("has no price, payment step or link in %s", async (locale) => {
    const { container } = show({
      locale,
      value: { choices: [pick("b-one", "c-a"), pick("b-one", "c-b"), pick("b-two", "c-c")] },
    });
    fireEvent.click(reviewButton(locale));
    await screen.findByText(words[locale].shown);
    expect(container.querySelector("a, form, select, img, svg, [type=submit]")).toBeNull();
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(container.textContent).not.toMatch(
      /\d|سعر|دفع|ادفع|اشتر|خصم|كوبون|جنيه|تم التفعيل|price|pay|buy|discount|coupon|checkout|EGP|USD/i,
    );
    expect(container.innerHTML).not.toMatch(/(?<![\w-])(b-one|b-two|c-a|c-b|c-c|t-a|t-b)(?![\w-])/);
  });

  describe("eligibility per beneficiary", () => {
    const narrow = { ...two, eligibleItemIds: ["c-c"] };

    it("neither shows nor sends a choice the beneficiary is not allowed", () => {
      const { onReview } = show({
        beneficiaries: [one, narrow],
        value: {
          choices: [pick("b-one", "c-a"), pick("b-two", "c-a"), pick("b-two", "c-c")],
          pathNames: { "b-two": "Old path" },
        },
      });
      expect(chosen(person("Child Two"))).toEqual(["Course C"]);
      expect(screen.queryByRole("textbox")).toBeNull();
      fireEvent.click(reviewButton());
      expect(lastReview(onReview)).toEqual({
        choices: [pick("b-one", "c-a"), pick("b-two", "c-c")],
        paths: [],
      });
    });

    it("drops choices and name when the eligibility changes, even if it comes back", () => {
      const { again, onChange, onReview, container } = show({
        value: {
          choices: [pick("b-one", "c-a"), pick("b-two", "c-a"), pick("b-two", "c-c")],
          pathNames: { "b-two": "Path Two" },
        },
      });
      again({ beneficiaries: [one, narrow] });
      expect(chosen(person("Child Two"))).toEqual([]);
      expect(container.textContent).not.toContain("Path Two");
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenLastCalledWith({ choices: [pick("b-one", "c-a")], pathNames: {} });

      again({ beneficiaries: [one, two] });
      expect(chosen(person("Child Two"))).toEqual([]);
      expect(chosen(person("Child One"))).toEqual(["Course A"]);
      fireEvent.click(reviewButton());
      expect(lastReview(onReview)).toEqual({ choices: [pick("b-one", "c-a")], paths: [] });
    });

    it("does not bring old choices back when a reference returns to the family", () => {
      const { again, onReview } = show({
        value: { choices: [pick("b-one", "c-a"), pick("b-two", "c-a"), pick("b-two", "c-b")] },
      });
      again({ beneficiaries: [one] });
      again({ beneficiaries: [one, two] });
      expect(chosen(person("Child Two"))).toEqual([]);
      fireEvent.click(box(person("Child Two"), "Course C"));
      expect(chosen(person("Child Two"))).toEqual(["Course C"]);
      fireEvent.click(reviewButton());
      expect(lastReview(onReview)).toEqual({
        choices: [pick("b-one", "c-a"), pick("b-two", "c-c")],
        paths: [],
      });
    });

    it("holds old data back even from a parent that keeps handing it over", () => {
      const onChange = vi.fn();
      const onReview = vi.fn(async () => ({ ok: true }));
      const value = {
        choices: [pick("b-one", "c-a"), pick("b-two", "c-a"), pick("b-two", "c-b")],
        pathNames: { "b-two": "Path Two" },
      };
      const page = (family: CourseSelectionBeneficiary[]) => (
        <LocaleProvider effectiveLocale="en">
          <CourseSelection
            tracks={[trackA, trackB]}
            beneficiaries={family}
            value={value}
            onChange={onChange}
            onReview={onReview}
          />
        </LocaleProvider>
      );
      const view = render(page([one, two]));
      view.rerender(page([one, narrow]));
      view.rerender(page([one, two]));
      view.rerender(page([one, two]));
      expect(chosen(person("Child Two"))).toEqual([]);
      expect(view.container.textContent).not.toContain("Path Two");
      expect(onChange.mock.calls.length).toBeLessThanOrEqual(2);
      for (const [cleaned] of onChange.mock.calls) {
        expect(cleaned).toEqual({ choices: [pick("b-one", "c-a")], pathNames: {} });
      }
      fireEvent.click(reviewButton());
      expect(onReview).toHaveBeenLastCalledWith({ choices: [pick("b-one", "c-a")], paths: [] });
    });
  });

  describe("review answers", () => {
    it.each(SUPPORTED_LOCALES)(
      "lets the learner ask again after a plain failure in %s",
      async (locale) => {
        const text = words[locale];
        const { onReview, onChange } = show({ locale, value: { choices: [pick("b-one", "c-a")] } });
        onReview.mockResolvedValueOnce({ ok: false });
        fireEvent.click(reviewButton(locale));
        expect(await screen.findByText(text.failed)).toBeInTheDocument();
        expect(reviewButton(locale)).toHaveAttribute("aria-disabled", "false");
        expect(box(person("Child One"), "Course A")).toBeChecked();
        // Nothing is asked again unless the learner presses.
        expect(onReview).toHaveBeenCalledTimes(1);
        expect(onChange).not.toHaveBeenCalled();

        fireEvent.click(reviewButton(locale));
        expect(onReview).toHaveBeenCalledTimes(2);
        expect(onReview.mock.calls[1][0]).toEqual(onReview.mock.calls[0][0]);
        expect(await screen.findByText(text.shown)).toBeInTheDocument();
        expect(screen.queryByText(text.failed)).toBeNull();
      },
    );

    it("sends once however fast the button is pressed, before and after a failure", async () => {
      const { onReview } = show({ value: { choices: [pick("b-one", "c-a")] } });
      const first = hold(onReview);
      fireEvent.click(reviewButton());
      fireEvent.click(reviewButton());
      fireEvent.click(reviewButton());
      expect(onReview).toHaveBeenCalledTimes(1);
      expect(reviewButton()).toHaveAttribute("aria-disabled", "true");
      expect(screen.getByText(words.en.pending)).toBeInTheDocument();
      await first.answer({ ok: false });

      const second = hold(onReview);
      fireEvent.click(reviewButton());
      fireEvent.click(reviewButton());
      expect(onReview).toHaveBeenCalledTimes(2);
      await second.answer({ ok: true });
      expect(screen.getByText(words.en.shown)).toBeInTheDocument();
      fireEvent.click(reviewButton());
      expect(onReview).toHaveBeenCalledTimes(2);
    });

    it.each([
      ["a success", { ok: true }],
      ["a failure", { ok: false }],
    ])("ignores %s that answers an older selection", async (_, result) => {
      const { onReview } = show({ value: { choices: [pick("b-one", "c-a")] } });
      const old = hold(onReview);
      fireEvent.click(reviewButton());
      fireEvent.click(box(person("Child One"), "Course B"));
      await old.answer(result);
      expect(screen.queryByText(words.en.shown)).toBeNull();
      expect(screen.queryByText(words.en.failed)).toBeNull();
      expect(reviewButton()).toHaveAttribute("aria-disabled", "false");
      fireEvent.click(reviewButton());
      expect(onReview).toHaveBeenCalledTimes(2);
      expect(lastReview(onReview)?.choices).toHaveLength(2);
    });

    it("ignores an old answer even after the learner returns to the same selection", async () => {
      const { onReview } = show({ value: { choices: [pick("b-one", "c-a")] } });
      const old = hold(onReview);
      fireEvent.click(reviewButton());
      fireEvent.click(box(person("Child One"), "Course B"));
      fireEvent.click(box(person("Child One"), "Course B"));
      expect(reviewButton()).toHaveAttribute("aria-disabled", "true");
      await old.answer({ ok: true });
      expect(screen.queryByText(words.en.shown)).toBeNull();
      expect(reviewButton()).toHaveAttribute("aria-disabled", "false");
    });

    it("ignores an old answer after the family changed", async () => {
      const { again, onReview } = show({ value: { choices: [pick("b-one", "c-a")] } });
      const old = hold(onReview);
      fireEvent.click(reviewButton());
      again({ beneficiaries: [one] });
      await old.answer({ ok: false });
      expect(screen.queryByText(words.en.failed)).toBeNull();
      expect(reviewButton()).toHaveAttribute("aria-disabled", "false");
    });

    it.each([
      ["the family", { beneficiaries: [one] }, { beneficiaries: [one, two] }],
      ["the offer", { tracks: [trackA] }, { tracks: [trackA, trackB] }],
    ])("ignores an old answer after %s changed and changed back", async (_, away, back) => {
      const { again, onReview } = show({ value: { choices: [pick("b-one", "c-a")] } });
      const old = hold(onReview);
      fireEvent.click(reviewButton());
      again(away);
      again(back);
      await old.answer({ ok: true });
      expect(screen.queryByText(words.en.shown)).toBeNull();
      expect(reviewButton()).toHaveAttribute("aria-disabled", "false");
      fireEvent.click(reviewButton());
      expect(onReview).toHaveBeenCalledTimes(2);
    });

    it.each(SUPPORTED_LOCALES)(
      "keeps the request closed without a clear answer in %s",
      async (locale) => {
        const text = words[locale];
        const { onReview } = show({ locale, value: { choices: [pick("b-one", "c-a")] } });
        const lost = hold(onReview);
        fireEvent.click(reviewButton(locale));
        await lost.reject();
        expect(screen.getByText(text.unclear)).toBeInTheDocument();
        expect(reviewButton(locale)).toHaveAttribute("aria-disabled", "true");
        fireEvent.click(reviewButton(locale));
        expect(onReview).toHaveBeenCalledTimes(1);

        fireEvent.click(box(person("Child One"), "Course B"));
        expect(screen.queryByText(text.unclear)).toBeNull();
        const odd = hold(onReview);
        fireEvent.click(reviewButton(locale));
        await odd.answer(undefined);
        expect(screen.getByText(text.unclear)).toBeInTheDocument();
      },
    );

    it("treats a parent that throws as no clear answer", () => {
      const { onReview } = show({ value: { choices: [pick("b-one", "c-a")] } });
      onReview.mockImplementationOnce(() => {
        throw new Error("broken");
      });
      fireEvent.click(reviewButton());
      expect(screen.getByText(words.en.unclear)).toBeInTheDocument();
      expect(reviewButton()).toHaveAttribute("aria-disabled", "true");
    });
  });
});
