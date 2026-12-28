import { useState } from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "@/lib/locale/locale-context";
import { SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import { CustomLearningPath, type LearningPathCourse } from "./CustomLearningPath";

afterEach(cleanup);

const words: Record<
  SupportedLocale,
  {
    title: string;
    free: string;
    owned: string;
    none: string;
    single: string;
    two: string;
    three: string;
    defaultName: string;
    nameLabel: string;
  }
> = {
  "ar-EG": {
    title: "اختار مناهجك",
    free: "مجاني",
    owned: "عندك بالفعل",
    none: "لسه ما اخترتش أي منهج.",
    single: "شراء منفرد: منهج واحد.",
    two: "مسار مستقل. عدد المناهج: 2.",
    three: "مسار مستقل. عدد المناهج: 3.",
    defaultName: "مساري الخاص",
    nameLabel: "اسم مسارك",
  },
  "ar-MSA": {
    title: "اختر مناهجك",
    free: "مجاني",
    owned: "لديك بالفعل",
    none: "لم تختر أي منهج بعد.",
    single: "شراء منفرد: منهج واحد.",
    two: "مسار مستقل. عدد المناهج: 2.",
    three: "مسار مستقل. عدد المناهج: 3.",
    defaultName: "مساري الخاص",
    nameLabel: "اسم مسارك",
  },
  "ar-Gulf": {
    title: "اختر مناهجك",
    free: "مجاني",
    owned: "عندك من قبل",
    none: "للحين ما اخترت أي منهج.",
    single: "شراء منفرد: منهج واحد.",
    two: "مسار مستقل. عدد المناهج: 2.",
    three: "مسار مستقل. عدد المناهج: 3.",
    defaultName: "مساري الخاص",
    nameLabel: "اسم مسارك",
  },
  en: {
    title: "Choose your courses",
    free: "Free",
    owned: "Already yours",
    none: "You have not chosen a course yet.",
    single: "Single purchase: one course.",
    two: "Your own path. Number of courses: 2.",
    three: "Your own path. Number of courses: 3.",
    defaultName: "My own path",
    nameLabel: "Name your path",
  },
};

/** Invented courses. The price texts are not numbers, so nothing here can be calculated. */
const courses: LearningPathCourse[] = [
  { id: "a1", name: "Course A1", path: "Path A", priceText: "price-a1", status: "available" },
  { id: "a2", name: "Course A2", path: "Path A", priceText: "price-a2", status: "available" },
  { id: "a3", name: "Course A3", path: "Path A", priceText: "price-a3", status: "free" },
  { id: "b1", name: "Course B1", path: "Path B", priceText: "price-b1", status: "available" },
  { id: "b2", name: "Course B2", path: "Path B", priceText: "price-b2", status: "owned" },
];

const onIds = vi.fn();
const onName = vi.fn();

/** The parent owns everything; its summary stands for the text a server would send back. */
function Parent({
  initialIds = [],
  initialName = "",
}: {
  initialIds?: string[];
  initialName?: string;
}) {
  const [ids, setIds] = useState(initialIds);
  const [name, setName] = useState(initialName);
  return (
    <CustomLearningPath
      courses={courses}
      selectedIds={ids}
      pathName={name}
      summary={[`server summary for ${ids.join("+")}`]}
      onSelectedIdsChange={(next) => {
        onIds(next);
        setIds(next);
      }}
      onPathNameChange={(next) => {
        onName(next);
        setName(next);
      }}
    />
  );
}

function show(locale: SupportedLocale, props: Parameters<typeof Parent>[0] = {}) {
  onIds.mockClear();
  onName.mockClear();
  const tree = (language: SupportedLocale) => (
    <LocaleProvider effectiveLocale={language}>
      <Parent {...props} />
    </LocaleProvider>
  );
  const view = render(tree(locale));
  return { ...view, changeLanguage: (language: SupportedLocale) => view.rerender(tree(language)) };
}

const box = (name: string) => screen.getByRole("checkbox", { name: new RegExp(`^${name}`) });
const nameField = () => screen.queryByRole("textbox");
const chosenCourses = () => screen.queryAllByRole("listitem").map((item) => item.textContent);

describe.each(SUPPORTED_LOCALES)("custom learning path in %s", (locale) => {
  const w = words[locale];

  it("goes from nothing to a single purchase to a path across two paths, and back", () => {
    show(locale);
    expect(screen.getByRole("region", { name: w.title })).toBeVisible();
    expect(screen.getByText(w.none)).toBeVisible();
    expect(nameField()).toBeNull();

    fireEvent.click(box("Course A1"));
    expect(onIds).toHaveBeenLastCalledWith(["a1"]);
    expect(screen.getByText(w.single)).toBeVisible();
    expect(screen.queryByText(w.defaultName)).toBeNull();
    expect(nameField()).toBeNull();

    fireEvent.click(box("Course B1"));
    expect(onIds).toHaveBeenLastCalledWith(["a1", "b1"]);
    expect(screen.getByText(w.two)).toBeVisible();
    expect(screen.queryByText(w.single)).toBeNull();
    expect(screen.getByRole("heading", { name: w.defaultName })).toBeVisible();
    expect(chosenCourses()).toEqual(["Course A1", "Course B1"]);

    fireEvent.click(box("Course A2"));
    expect(screen.getByText(w.three)).toBeVisible();

    for (const name of ["Course A1", "Course A2", "Course B1"]) fireEvent.click(box(name));
    expect(onIds).toHaveBeenLastCalledWith([]);
    expect(screen.getByText(w.none)).toBeVisible();
    expect(chosenCourses()).toEqual([]);
  });

  it("names the path through a visibly labelled field and falls back to the default", () => {
    show(locale, { initialIds: ["a1", "a2"] });
    expect(screen.getByText(w.nameLabel)).toBeVisible();
    const field = screen.getByRole("textbox", { name: w.nameLabel });
    expect(field).toHaveValue("");
    expect(field).toHaveAttribute("maxlength", "48");
    fireEvent.change(field, { target: { value: "خطة Plan" } });
    expect(onName).toHaveBeenLastCalledWith("خطة Plan");
    expect(screen.getByRole("heading", { name: "خطة Plan" })).toBeVisible();
    fireEvent.change(field, { target: { value: "   " } });
    expect(screen.getByRole("heading", { name: w.defaultName })).toBeVisible();
  });

  it("shows free and owned courses without a way to buy them", () => {
    show(locale);
    expect(screen.getAllByRole("checkbox")).toHaveLength(3);
    for (const [name, label] of [
      ["Course A3", w.free],
      ["Course B2", w.owned],
    ])
      expect(screen.getByText(name).closest("p")).toHaveTextContent(`${name} ${label}`);
    for (const hidden of ["price-a3", "price-b2"]) expect(screen.queryByText(hidden)).toBeNull();
  });

  it("keeps the selection and the typed name when the language changes", () => {
    const { changeLanguage } = show(locale, { initialIds: ["a1", "b1"], initialName: "My plan" });
    for (const next of SUPPORTED_LOCALES.filter((other) => other !== locale)) {
      changeLanguage(next);
      expect(screen.getByText(words[next].two)).toBeVisible();
      expect(screen.getByRole("textbox", { name: words[next].nameLabel })).toHaveValue("My plan");
      expect(chosenCourses()).toEqual(["Course A1", "Course B1"]);
    }
    expect(onIds).not.toHaveBeenCalled();
    expect(onName).not.toHaveBeenCalled();
  });
});

it("hides the name at one course while the parent keeps the draft", () => {
  show("en", { initialIds: ["a1", "b1"] });
  fireEvent.change(nameField()!, { target: { value: "My plan" } });
  onName.mockClear();
  fireEvent.click(box("Course B1"));
  expect(nameField()).toBeNull();
  expect(screen.queryByText("My plan")).toBeNull();
  expect(onName).not.toHaveBeenCalled();
  fireEvent.click(box("Course A2"));
  expect(nameField()).toHaveValue("My plan");
  expect(screen.getByRole("heading", { name: "My plan" })).toBeVisible();
});

it("leaves free, owned, unknown and repeated ids out of the purchase", () => {
  show("en", { initialIds: ["a3", "b2", "gone", "a1", "a1"] });
  expect(screen.getByText(words.en.single)).toBeVisible();
  expect(chosenCourses()).toEqual(["Course A1"]);
  expect(onIds).not.toHaveBeenCalled();
  fireEvent.click(box("Course B1"));
  expect(onIds).toHaveBeenLastCalledWith(["a1", "b1"]);
});

it("groups courses under their path and shows each ready price with its own course", () => {
  show("en");
  for (const [path, names] of [
    ["Path A", ["Course A1 price-a1", "Course A2 price-a2"]],
    ["Path B", ["Course B1 price-b1"]],
  ] as const) {
    const boxes = within(screen.getByRole("group", { name: path })).getAllByRole("checkbox");
    expect(boxes).toHaveLength(names.length);
    boxes.forEach((element, index) => expect(element).toHaveAccessibleName(names[index]));
  }
});

it("shows the server's summary as it is, only while something is chosen", () => {
  show("en");
  expect(screen.queryByText(/server summary/)).toBeNull();
  fireEvent.click(box("Course A1"));
  expect(screen.getByText("server summary for a1")).toBeVisible();
  fireEvent.click(box("Course B1"));
  expect(screen.getByText("server summary for a1+b1")).toBeVisible();
  expect(screen.queryByText("server summary for a1")).toBeNull();
});

it("follows the parent only: a refused change leaves the screen as it was", () => {
  const refuse = vi.fn();
  render(
    <LocaleProvider effectiveLocale="en">
      <CustomLearningPath
        courses={courses}
        selectedIds={["a1"]}
        pathName=""
        summary={[]}
        onSelectedIdsChange={refuse}
        onPathNameChange={refuse}
      />
    </LocaleProvider>,
  );
  fireEvent.click(box("Course B1"));
  expect(refuse).toHaveBeenCalledExactlyOnceWith(["a1", "b1"]);
  expect(box("Course B1")).not.toBeChecked();
  expect(screen.getByText(words.en.single)).toBeVisible();
});

it("does not put the typed name in a live region", () => {
  show("en", { initialIds: ["a1", "b1"], initialName: "My plan" });
  for (const live of screen.getAllByRole("status")) expect(live).not.toHaveTextContent("My plan");
});
