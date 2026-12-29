import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "@/lib/locale/locale-context";
import { LOCALE_META, SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import {
  CourseSelection,
  PATH_NAME_MAX_LENGTH,
  type CourseSelectionBeneficiary,
  type CourseSelectionReview,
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
const one: CourseSelectionBeneficiary = { id: "b-one", name: "Child One" };
const two: CourseSelectionBeneficiary = { id: "b-two", name: "Child Two" };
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
  onReview: ReturnType<typeof vi.fn<(review: CourseSelectionReview) => void>>;
};

function show(setup: Setup = {}) {
  const spies: Spies = { onChange: vi.fn(), onReview: vi.fn() };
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
  it.each(SUPPORTED_LOCALES)("offers the choice and the review in %s", (locale) => {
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
    expect(screen.getByText(text.shown)).toBeInTheDocument();
  });

  it("shows only the allowed tracks and curricula, by name, for each beneficiary", () => {
    show();
    for (const name of ["Child One", "Child Two"]) {
      const group = person(name);
      expect(
        within(group)
          .getAllByRole("group")
          .map((track) => track.getAttribute("aria-labelledby"))
          .map((labelId) => document.getElementById(labelId ?? "")?.textContent),
      ).toEqual(["Track A", "Track B"]);
      expect(
        within(group)
          .getAllByRole("checkbox")
          .map((input) => input.closest("label")?.textContent),
      ).toEqual(["Course A", "Course B", "Course C"]);
    }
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
    const twin = { id: "b-twin", name: "Child One" };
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

  it("asks again when a beneficiary's name changes under the same id", () => {
    const { again, onReview } = show({ value: { choices: [pick("b-one", "c-a")] } });
    fireEvent.click(reviewButton());
    again({ beneficiaries: [{ id: "b-one", name: "Child Renamed" }, two] });
    expect(reviewButton()).toHaveAttribute("aria-disabled", "false");
    fireEvent.click(reviewButton());
    expect(onReview).toHaveBeenCalledTimes(2);
  });

  it("sends a selection once, and again only after it changes", () => {
    const { onReview } = show();
    fireEvent.click(reviewButton());
    expect(onReview).not.toHaveBeenCalled();

    fireEvent.click(box(person("Child One"), "Course A"));
    fireEvent.click(reviewButton());
    fireEvent.click(reviewButton());
    fireEvent.click(reviewButton());
    expect(onReview).toHaveBeenCalledTimes(1);
    expect(reviewButton()).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByText(words.en.shown)).toBeInTheDocument();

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
    ["a beneficiary without a name", { beneficiaries: [one, { id: "b-two" }] }],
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
      beneficiaries: [{ id: "b-one", name: "<b>bold</b>" }],
    });
    expect(container.querySelector("b, i")).toBeNull();
    expect(box(person("<b>bold</b>"), long)).toBeInTheDocument();
    const region = screen.getByRole("region");
    expect(region.className).toContain("[overflow-wrap:anywhere]");
    expect(region.innerHTML).not.toMatch(/truncate|whitespace-nowrap|overflow-hidden|line-clamp/);
  });

  it.each(SUPPORTED_LOCALES)("has no price, payment step or link in %s", (locale) => {
    const { container } = show({
      locale,
      value: { choices: [pick("b-one", "c-a"), pick("b-one", "c-b"), pick("b-two", "c-c")] },
    });
    fireEvent.click(reviewButton(locale));
    expect(container.querySelector("a, form, select, img, svg, [type=submit]")).toBeNull();
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(container.textContent).not.toMatch(
      /\d|سعر|دفع|ادفع|اشتر|خصم|كوبون|جنيه|تم التفعيل|price|pay|buy|discount|coupon|checkout|EGP|USD/i,
    );
    expect(container.innerHTML).not.toMatch(/(?<![\w-])(b-one|b-two|c-a|c-b|c-c|t-a|t-b)(?![\w-])/);
  });
});
