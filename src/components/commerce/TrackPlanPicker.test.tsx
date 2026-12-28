import { useState, type ComponentProps } from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider, useLocale } from "@/lib/locale/locale-context";
import { LOCALE_META, SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import {
  TrackPlanPicker,
  type TrackOffer,
  type TrackPlan,
  type TrackPlanPeriod,
} from "./TrackPlanPicker";

vi.mock("@tanstack/react-router", () => ({ Link: () => null, useRouterState: () => undefined }));

const words: Record<SupportedLocale, Record<string, string>> = {
  "ar-EG": {
    title: "اختار مساراتك",
    period: "مدة الاشتراك",
    month: "شهري",
    year: "سنوي",
    updating: "بنحدّث الأسعار، استنى لحظة.",
    count: "عدد المسارات المختارة: ",
    free: "مجاني",
    unavailable: "مش متاح للاشتراك دلوقتي",
    access: "المسار ده مفتوح ليك.",
    extend: "المسار ده مفتوح ليك، وتقدر تختاره عشان تمدّد.",
    continueLearning: "كمّل التعلّم",
  },
  "ar-MSA": {
    title: "اختر مساراتك",
    period: "مدة الاشتراك",
    month: "شهري",
    year: "سنوي",
    updating: "جارٍ تحديث الأسعار، يُرجى الانتظار.",
    count: "عدد المسارات المختارة: ",
    free: "مجاني",
    unavailable: "غير متاح للاشتراك الآن",
    access: "هذا المسار مفتوح لك.",
    extend: "هذا المسار مفتوح لك، ويمكنك اختياره للتمديد.",
    continueLearning: "متابعة التعلّم",
  },
  "ar-Gulf": {
    title: "اختر مساراتك",
    period: "مدة الاشتراك",
    month: "شهري",
    year: "سنوي",
    updating: "نحدّث الأسعار الحين، انتظر لحظة.",
    count: "عدد المسارات المختارة: ",
    free: "مجاني",
    unavailable: "مو متاح للاشتراك الحين",
    access: "هالمسار مفتوح لك.",
    extend: "هالمسار مفتوح لك، وتقدر تختاره عشان تمدّد.",
    continueLearning: "كمّل التعلّم",
  },
  en: {
    title: "Choose your tracks",
    period: "Subscription period",
    month: "Monthly",
    year: "Yearly",
    updating: "Updating the prices, one moment.",
    count: "Number of chosen tracks: ",
    free: "Free",
    unavailable: "Not available for subscription now",
    access: "This track is open to you.",
    extend: "This track is open to you, and you can choose it to extend.",
    continueLearning: "Continue learning",
  },
};

/** Invented tracks. Price texts are words, so anything calculated or converted would show. */
const both = (offer: TrackOffer) => ({ month: offer, year: offer });
type AdultTrack = Extract<TrackPlan, { beneficiaries?: undefined }>;
const track = (key: string, more: Partial<AdultTrack> = {}): AdultTrack => ({
  id: key,
  name: `Track ${key}`,
  description: `About ${key}`,
  priceTexts: { month: `month-price-${key}`, year: `year-price-${key}` },
  offers: both("available"),
  hasAccess: false,
  ...more,
});
const tracks = [
  track("A", { line: "ai" }),
  track("B", { hasAccess: true }),
  track("F", { offers: both("free") }),
  track("U", { offers: both("unavailable") }),
  track("O", { offers: both("unavailable"), hasAccess: true }),
];

const onSelection = vi.fn();
const onContinue = vi.fn();
const onBeneficiaries = vi.fn();
beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

type Picker = ComponentProps<typeof TrackPlanPicker>;
type Setup = Partial<Pick<Picker, "tracks" | "selectedIds" | "period" | "updating">>;

/** Keeps the selection the way a page would; tracks and prices come from outside. */
function Parent({
  tracks: list = tracks,
  selectedIds = [],
  period = "month",
  updating = false,
}: Setup) {
  const { dir } = useLocale();
  const [selection, setSelection] = useState({ trackIds: [...selectedIds], period });
  const [children, setChildren] = useState<Record<string, string[]>>({});
  return (
    <div dir={dir}>
      <TrackPlanPicker
        tracks={list}
        selectedIds={selection.trackIds}
        period={selection.period}
        beneficiaryIds={children}
        updating={updating}
        onSelectionChange={(next) => {
          onSelection(next);
          setSelection(next);
        }}
        onBeneficiariesChange={(trackId, ids) => {
          onBeneficiaries(trackId, ids);
          setChildren({ ...children, [trackId]: ids });
        }}
        onContinue={onContinue}
      />
    </div>
  );
}

function show(locale: SupportedLocale, setup: Setup = {}) {
  const tree = (language: SupportedLocale, next: Setup) => (
    <LocaleProvider effectiveLocale={language}>
      <Parent {...next} />
    </LocaleProvider>
  );
  const { rerender } = render(tree(locale, setup));
  return (language: SupportedLocale, next: Setup = setup) => rerender(tree(language, next));
}

const box = (key: string) => screen.getByRole("checkbox", { name: `Track ${key}` });
const card = (key: string) => screen.getByText(`Track ${key}`).closest("li")!;
const checked = () =>
  screen.getAllByRole<HTMLInputElement>("checkbox").flatMap((b) => (b.checked ? [b] : []));
describe.each(SUPPORTED_LOCALES)("track plan picker in %s", (locale) => {
  const w = words[locale];
  const count = (n: number) => `${w.count}${n}.`;
  const periodButton = (period: TrackPlanPeriod) =>
    within(screen.getByRole("group", { name: w.period })).getByRole("radio", { name: w[period] });

  it("adds and removes tracks one by one, reporting ids and the period only", () => {
    show(locale);
    expect(screen.getByRole("region", { name: w.title })).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent(count(0));
    fireEvent.click(box("A"));
    expect(onSelection).toHaveBeenLastCalledWith({ trackIds: ["A"], period: "month" });
    fireEvent.click(box("B"));
    expect(onSelection).toHaveBeenLastCalledWith({ trackIds: ["A", "B"], period: "month" });
    expect(screen.getByRole("status")).toHaveTextContent(count(2));
    fireEvent.click(box("A"));
    expect(onSelection).toHaveBeenLastCalledWith({ trackIds: ["B"], period: "month" });
    expect(checked()).toEqual([box("B")]);
  });

  it("keeps the chosen tracks when the period changes and shows that period's prices only", () => {
    show(locale, { selectedIds: ["A", "B"] });
    expect(card("A")).toHaveTextContent("month-price-A");
    for (const [period, other] of [
      ["year", "month"],
      ["month", "year"],
    ] as const) {
      fireEvent.click(periodButton(period));
      expect(onSelection).toHaveBeenLastCalledWith({ trackIds: ["A", "B"], period });
      expect(periodButton(period)).toBeChecked();
      expect(checked()).toEqual([box("A"), box("B")]);
      for (const key of ["A", "B"]) expect(card(key)).toHaveTextContent(`${period}-price-${key}`);
      expect(screen.getByRole("list")).not.toHaveTextContent(`${other}-price`);
    }
  });

  it("keeps free and unavailable tracks out of buying and shows no price for them", () => {
    show(locale, { selectedIds: ["F", "U", "O", "gone", "A", "A"] });
    expect(screen.getAllByRole("checkbox")).toEqual([box("A"), box("B")]);
    expect(card("F")).toHaveTextContent(w.free);
    for (const key of ["U", "O"]) expect(card(key)).toHaveTextContent(w.unavailable);
    for (const key of ["F", "U", "O"]) expect(card(key)).not.toHaveTextContent("price");
    expect(screen.getByRole("status")).toHaveTextContent(count(1));
    expect(onSelection).not.toHaveBeenCalled();
    fireEvent.click(periodButton("year"));
    expect(onSelection).toHaveBeenLastCalledWith({ trackIds: ["A"], period: "year" });
  });

  it("continues learning for a right or a free track only, apart from the selection", () => {
    show(locale);
    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(3);
    ["B", "F", "O"].forEach((key, index) => {
      expect(buttons[index]).toHaveAccessibleName(`${w.continueLearning} Track ${key}`);
      fireEvent.click(buttons[index]);
      expect(onContinue).toHaveBeenLastCalledWith(key);
    });
    expect(onSelection).not.toHaveBeenCalled();
    expect(checked()).toEqual([]);
  });

  it("lets a learner with a running subscription choose the track to extend it", () => {
    show(locale);
    expect(card("B")).toHaveTextContent(w.extend);
    expect(card("O")).toHaveTextContent(w.access);
    expect(box("B")).toBeEnabled();
    fireEvent.click(box("B"));
    expect(onSelection).toHaveBeenLastCalledWith({ trackIds: ["B"], period: "month" });
  });

  it("hides every price while updating and keeps the selection", () => {
    const update = show(locale, { selectedIds: ["A"] });
    const status = screen.getByRole("status");
    update(locale, { updating: true });
    expect(screen.getByRole("list")).not.toHaveTextContent("price");
    expect(status).toHaveTextContent(`${w.updating} ${count(1)}`);
    fireEvent.click(box("B"));
    expect(checked()).toEqual([box("A"), box("B")]);
    const fresh = track("A", { priceTexts: { month: "fresh-month", year: "fresh-year" } });
    update(locale, { tracks: [fresh, tracks[1]] });
    expect(card("A")).toHaveTextContent("fresh-month");
    expect(screen.queryByText("month-price-A")).toBeNull();
    expect(screen.getByRole("status")).toBe(status);
    expect(status).not.toHaveTextContent(w.updating);
  });

  it("changes language and direction without losing the selection", () => {
    const update = show(locale, { selectedIds: ["A"], period: "year" });
    for (const next of SUPPORTED_LOCALES.filter((other) => other !== locale)) {
      update(next);
      const n = words[next];
      const region = screen.getByRole("region", { name: n.title });
      expect(region.parentElement).toHaveAttribute("dir", LOCALE_META[next].dir);
      expect(screen.getByRole("status").textContent).toBe(`${n.count}1.`);
      expect(screen.getByRole("radio", { name: n.year })).toBeChecked();
      expect(checked()).toEqual([box("A")]);
      expect(card("B")).toHaveTextContent(n.extend);
      expect(card("U")).toHaveTextContent(n.unavailable);
    }
    expect(onSelection).not.toHaveBeenCalled();
  });
});

it("treats two tracks with the same price and name as two tracks", () => {
  const same = { name: "Track X", priceTexts: { month: "same-price", year: "same-price" } };
  show("en", { tracks: [track("1", same), track("2", same)] });
  const boxes = screen.getAllByRole("checkbox", { name: "Track X" });
  expect(screen.getAllByText("same-price")).toHaveLength(2);
  fireEvent.click(boxes[1]);
  expect(onSelection).toHaveBeenLastCalledWith({ trackIds: ["2"], period: "month" });
  expect(checked()).toEqual([boxes[1]]);
  fireEvent.click(boxes[0]);
  expect(onSelection).toHaveBeenLastCalledWith({ trackIds: ["2", "1"], period: "month" });
});

it("shows a track added later and keeps what was chosen before", () => {
  const update = show("en", { tracks: [tracks[0]], selectedIds: ["A"] });
  update("en", { tracks: [track("New"), tracks[0]] });
  expect(card("New")).toHaveTextContent("month-price-New");
  expect(checked()).toEqual([box("A")]);
  fireEvent.click(box("New"));
  expect(onSelection).toHaveBeenLastCalledWith({ trackIds: ["A", "New"], period: "month" });
});

it("describes each checkbox with its own details and hides the logo from its name", () => {
  show("en");
  expect(box("A")).toHaveAccessibleDescription("About A month-price-A");
  expect(box("B")).toHaveAccessibleDescription(`About B month-price-B ${words.en.extend}`);
  expect(card("A").querySelector("img")).toHaveAttribute("src", expect.stringContaining("ai"));
  expect(card("B").querySelector("img")).toBeNull();
  expect(screen.queryByRole("img")).toBeNull();
});

it("sells each period on its own and drops only what the new period does not have", () => {
  const monthly = track("M", { offers: { month: "available", year: "unavailable" } });
  const yearly = track("Y", { offers: { month: "free", year: "available" } });
  show("en", { tracks: [tracks[0], monthly, yearly], selectedIds: ["A", "M"] });
  expect(screen.queryByRole("checkbox", { name: "Track Y" })).toBeNull();
  expect(card("Y")).toHaveTextContent("Free");

  fireEvent.click(screen.getByRole("radio", { name: "Yearly" }));
  expect(onSelection).toHaveBeenLastCalledWith({ trackIds: ["A"], period: "year" });
  expect(card("M")).toHaveTextContent(words.en.unavailable);
  expect(card("M")).not.toHaveTextContent("price");
  expect(card("Y")).toHaveTextContent("year-price-Y");
  expect(checked()).toEqual([box("A")]);

  fireEvent.click(screen.getByRole("radio", { name: "Monthly" }));
  expect(onSelection).toHaveBeenLastCalledWith({ trackIds: ["A"], period: "month" });
  expect(box("M")).not.toBeChecked();
});

const childWords = {
  "ar-EG": ["المسار ده لأنهي طفل؟", "تقدر تختار أكتر من طفل.", "مفيش ملف طفل متاح للاختيار."],
  "ar-MSA": ["لأي طفل هذا المسار؟", "يمكنك اختيار أكثر من طفل.", "لا يوجد ملف طفل متاح للاختيار."],
  "ar-Gulf": ["هالمسار لأي طفل؟", "تقدر تختار أكثر من طفل.", "ما فيه ملف طفل متاح للاختيار."],
  en: [
    "Which child is this track for?",
    "You can choose more than one child.",
    "There is no child profile to choose.",
  ],
} as const;

describe.each(SUPPORTED_LOCALES)("kids track in %s", (locale) => {
  const [label, several, none] = childWords[locale];
  const kids = (beneficiaries: { id: string; name: string }[], hasAccess = false): TrackPlan => ({
    ...track("K", { hasAccess }),
    line: "kids",
    beneficiaries,
  });
  const family = [
    { id: "c1", name: "Child one" },
    { id: "c2", name: "Child two" },
  ];
  const group = () => within(card("K")).getByRole("group", { name: `${label} Track K` });
  const child = (name: string) => within(group()).getByRole("checkbox", { name });

  it("asks for the children once chosen, picks nobody itself and reports them apart", () => {
    show(locale, { tracks: [kids(family), tracks[0]] });
    expect(card("K").querySelector("img")).toHaveAttribute("src", expect.stringContaining("kids"));
    expect(screen.queryByText(label)).toBeNull();
    fireEvent.click(box("A"));
    expect(screen.queryByText(label)).toBeNull();
    fireEvent.click(box("K"));
    expect(group()).toHaveAccessibleDescription(several);
    expect(child("Child one")).not.toBeChecked();
    expect(child("Child two")).not.toBeChecked();
    expect(onBeneficiaries).not.toHaveBeenCalled();

    fireEvent.click(child("Child two"));
    expect(onBeneficiaries).toHaveBeenLastCalledWith("K", ["c2"]);
    fireEvent.click(child("Child one"));
    expect(onBeneficiaries).toHaveBeenLastCalledWith("K", ["c2", "c1"]);
    expect(child("Child one")).toBeChecked();
    expect(child("Child two")).toBeChecked();
    fireEvent.click(child("Child two"));
    expect(onBeneficiaries).toHaveBeenLastCalledWith("K", ["c1"]);
    fireEvent.click(child("Child one"));
    expect(onBeneficiaries).toHaveBeenLastCalledWith("K", []);
  });

  it("forgets a child who is no longer offered and says when there is none", () => {
    const update = show(locale, { tracks: [kids(family)], selectedIds: ["K"] });
    fireEvent.click(child("Child two"));
    update(locale, { tracks: [kids([family[0]])] });
    expect(group()).not.toHaveTextContent(several);
    expect(child("Child one")).not.toBeChecked();
    fireEvent.click(child("Child one"));
    expect(onBeneficiaries).toHaveBeenLastCalledWith("K", ["c1"]);
    update(locale, { tracks: [kids([])] });
    expect(screen.queryByText(label)).toBeNull();
    expect(screen.getByText(none)).toBeVisible();
  });

  it("never calls a child's access the parent's own", () => {
    show(locale, { tracks: [kids(family, true)] });
    expect(card("K")).not.toHaveTextContent(words[locale].extend);
    expect(card("K")).not.toHaveTextContent(words[locale].access);
  });

  it("tells two children with the same name apart by their ids", () => {
    const twins = family.map((b) => ({ ...b, name: "Same name" }));
    show(locale, { tracks: [kids(twins)], selectedIds: ["K"] });
    const [first, second] = within(group()).getAllByRole("checkbox", { name: "Same name" });
    fireEvent.click(second);
    expect(onBeneficiaries).toHaveBeenLastCalledWith("K", ["c2"]);
    expect(first).not.toBeChecked();
    fireEvent.click(first);
    fireEvent.click(second);
    expect(onBeneficiaries).toHaveBeenLastCalledWith("K", ["c1"]);
    expect(first).toBeChecked();
  });
});

it("follows the parent only: a refused change leaves the screen as it was", () => {
  render(
    <LocaleProvider effectiveLocale="en">
      <TrackPlanPicker
        tracks={tracks}
        selectedIds={["A"]}
        period="month"
        beneficiaryIds={{}}
        updating={false}
        onSelectionChange={onSelection}
        onBeneficiariesChange={onBeneficiaries}
        onContinue={onContinue}
      />
    </LocaleProvider>,
  );
  fireEvent.click(box("B"));
  fireEvent.click(screen.getByRole("radio", { name: "Yearly" }));
  expect(onSelection).toHaveBeenCalledTimes(2);
  expect(checked()).toEqual([box("A")]);
  expect(screen.getByRole("radio", { name: "Monthly" })).toBeChecked();
});
