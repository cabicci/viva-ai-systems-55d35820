import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LocaleProvider } from "@/lib/locale/locale-context";
import { LOCALE_META, SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import { OwnedCoursesNotice, type OwnedCourseItem } from "./OwnedCoursesNotice";

const words = {
  "ar-EG": {
    title: "المناهج اللي اخترتها موجودة بالفعل",
    body: "مفيش حاجة جديدة تتضاف لطلبك.",
    beneficiary: "لمين",
  },
  "ar-MSA": {
    title: "المناهج التي اخترتها موجودة بالفعل",
    body: "لا يوجد ما يُضاف إلى طلبك.",
    beneficiary: "المستفيد",
  },
  "ar-Gulf": {
    title: "المناهج اللي اخترتها موجودة بالفعل",
    body: "ما فيه شي جديد ينضاف لطلبك.",
    beneficiary: "لمين",
  },
  en: {
    title: "The curricula you chose are already owned",
    body: "There is nothing new to add to your order.",
    beneficiary: "For",
  },
} as const;

// Invented names; nothing here is a real learner or curriculum.
const own: OwnedCourseItem = { id: "o-1", name: "Course A" };
const first: OwnedCourseItem = { id: "o-2", name: "Course B", beneficiaryName: "Child One" };
const second: OwnedCourseItem = { id: "o-3", name: "Course B", beneficiaryName: "Child Two" };

const show = (items: unknown, locale: SupportedLocale = "en") =>
  render(
    <LocaleProvider effectiveLocale={locale}>
      <OwnedCoursesNotice items={items as readonly OwnedCourseItem[]} />
    </LocaleProvider>,
  );
const lines = () =>
  screen
    .getAllByRole("listitem")
    .map((item) => Array.from(item.children, (line) => line.textContent));

afterEach(cleanup);

describe("OwnedCoursesNotice", () => {
  it.each(SUPPORTED_LOCALES)("says what is owned already, and for whom, in %s", (locale) => {
    const { container } = show([own, first, second], locale);
    const text = words[locale];
    const region = screen.getByRole("region", { name: text.title });
    expect(region).toHaveAttribute("dir", LOCALE_META[locale].dir);
    expect(within(region).getByText(text.body)).toBeInTheDocument();
    expect(lines()).toEqual([
      ["Course A"],
      ["Course B", `${text.beneficiary}: Child One`],
      ["Course B", `${text.beneficiary}: Child Two`],
    ]);
    expect(within(region).getByRole("list", { name: text.title })).toBeInTheDocument();
    // Names stand apart from the sentence around them, whatever their direction.
    expect([...container.querySelectorAll("bdi")].map((b) => b.textContent)).toEqual([
      "Course A",
      "Course B",
      "Child One",
      "Course B",
      "Child Two",
    ]);
  });

  it("keeps the same curriculum apart for two beneficiaries", () => {
    show([first, second]);
    expect(lines()).toEqual([
      ["Course B", "For: Child One"],
      ["Course B", "For: Child Two"],
    ]);
  });

  it.each([
    ["undefined", undefined],
    ["null", null],
    ["an empty list", []],
    ["not a list", { 0: own, length: 1 }],
    ["a text", "Course A"],
    ["an entry without a name", [own, { id: "o-9" }]],
    ["an entry with a blank name", [own, { id: "o-9", name: "   " }]],
    ["an entry without an id", [own, { name: "Course Z" }]],
    ["an entry with a number for a name", [own, { id: "o-9", name: 7 }]],
    ["an empty entry", [own, null]],
    ["a beneficiary that is not text", [{ ...own, beneficiaryName: 5 }]],
    ["the same id twice", [first, { ...second, id: first.id }]],
  ])("claims nothing when the list is %s", (_, items) => {
    const { container } = show(items);
    expect(container).toBeEmptyDOMElement();
  });

  it("leaves out a blank beneficiary and trims the names", () => {
    show([
      { id: "o-1", name: "  Course A  ", beneficiaryName: "   " },
      { id: "o-2", name: "Course B", beneficiaryName: "  Child One " },
    ]);
    expect(lines()).toEqual([["Course A"], ["Course B", "For: Child One"]]);
  });

  it("shows names as text, never as markup", () => {
    const { container } = show([{ id: "o-1", name: "<b>bold</b>", beneficiaryName: "<i>x</i>" }]);
    expect(lines()).toEqual([["<b>bold</b>", "For: <i>x</i>"]]);
    expect(container.querySelector("b, i")).toBeNull();
  });

  it("lets a very long name wrap instead of cutting or widening", () => {
    const long = "Curriculum".repeat(40);
    show([{ id: "o-1", name: long, beneficiaryName: long }]);
    const region = screen.getByRole("region");
    expect(region.className).toContain("[overflow-wrap:anywhere]");
    expect(region.className).toContain("min-w-0");
    expect(region.innerHTML).not.toMatch(/truncate|whitespace-nowrap|overflow-hidden|line-clamp/);
    expect(lines()).toEqual([[long, `For: ${long}`]]);
  });

  it.each(SUPPORTED_LOCALES)("offers nothing to buy, press or follow in %s", (locale) => {
    const { container } = show([own, first, second], locale);
    expect(
      container.querySelector("a, button, input, select, textarea, form, [role=button], img, svg"),
    ).toBeNull();
    expect(container.textContent).not.toMatch(
      /\d|سعر|دفع|ادفع|اشتر|تأكيد|أكّد|price|pay|buy|confirm/i,
    );
    expect(container.innerHTML).not.toMatch(/o-1|o-2|o-3/);
  });
});
