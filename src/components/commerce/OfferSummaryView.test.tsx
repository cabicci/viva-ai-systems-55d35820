import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LocaleProvider } from "@/lib/locale/locale-context";
import { SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import { OfferSummaryView, type OfferSummary, type OfferTerms } from "./OfferSummaryView";

const words = {
  "ar-EG": {
    title: "ملخص العروض",
    note: "الشاشة دي للمراجعة بس، ومش بتحفظ أي تغيير.",
    updating: "بنحدّث الملخص، استنى لحظة.",
    error: "ماقدرناش نعرض الملخص دلوقتي.",
    empty: "مفيش عروض للمراجعة.",
    columns: ["الحالي", "المقترح"],
    effect: "الأثر على الطالب",
    conflict: "فيه تعارض",
    missing: "غير مذكور",
  },
  "ar-MSA": {
    title: "ملخص العروض",
    note: "هذه الشاشة للمراجعة فقط، ولا تحفظ أي تغيير.",
    updating: "جارٍ تحديث الملخص، يُرجى الانتظار.",
    error: "تعذّر عرض الملخص الآن.",
    empty: "لا توجد عروض للمراجعة.",
    columns: ["الحالي", "المقترح"],
    effect: "الأثر على الطالب",
    conflict: "يوجد تعارض",
    missing: "غير مذكور",
  },
  "ar-Gulf": {
    title: "ملخص العروض",
    note: "هالشاشة للمراجعة بس، وما تحفظ أي تغيير.",
    updating: "نحدّث الملخص الحين، انتظر لحظة.",
    error: "ما قدرنا نعرض الملخص الحين.",
    empty: "ما فيه عروض للمراجعة.",
    columns: ["الحالي", "المقترح"],
    effect: "الأثر على الطالب",
    conflict: "فيه تعارض",
    missing: "غير مذكور",
  },
  en: {
    title: "Offer summary",
    note: "This screen is for review only and saves no change.",
    updating: "Updating the summary, one moment.",
    error: "We could not show the summary right now.",
    empty: "There are no offers to review.",
    columns: ["Current", "Proposed"],
    effect: "Effect on the student",
    conflict: "There is a conflict",
    missing: "Not stated",
  },
} as const;

const arabicFields = [
  "حالة العرض",
  "العناصر",
  "المدة",
  "السعر النهائي",
  "الخصم",
  "نطاق المجانية",
  "التوقيت",
];
const englishFields = [
  "Offer status",
  "Items",
  "Duration",
  "Final price",
  "Discount",
  "What is free",
  "Timing",
];

const terms = (key: string): OfferTerms => ({
  status: [`${key}-status`],
  contents: [`${key}-item-1`, `${key}-item-2`],
  duration: [`${key}-duration`],
  finalPrice: [`${key}-price`],
  discount: [`${key}-discount`],
  freeScope: [`${key}-free`],
  timing: [`${key}-timing`],
});
const shownTerms = (key: string) => [
  `${key}-status`,
  `${key}-item-1${key}-item-2`,
  `${key}-duration`,
  `${key}-price`,
  `${key}-discount`,
  `${key}-free`,
  `${key}-timing`,
];
const offer = (id: string, more: Partial<OfferSummary> = {}): OfferSummary => ({
  id,
  name: `Offer ${id}`,
  current: terms(`${id}-now`),
  proposed: terms(`${id}-next`),
  studentEffect: `${id}-effect`,
  conflicts: [],
  ...more,
});

type Props = Parameters<typeof OfferSummaryView>[0];
const view = (locale: SupportedLocale, props: Props) => (
  <LocaleProvider effectiveLocale={locale}>
    <OfferSummaryView {...props} />
  </LocaleProvider>
);
const card = (id: string) => screen.getByRole("article", { name: new RegExp(`: ${id}$`) });
const column = (id: string, index: number) =>
  within(card(id))
    .getAllByRole("cell")
    .filter((_, i) => i % 2 === index)
    .map((cell) => cell.textContent);

afterEach(cleanup);

describe.each(SUPPORTED_LOCALES)("offer summary in %s", (locale) => {
  const text = words[locale];

  it("shows the current and the proposed terms side by side, as sent", () => {
    render(view(locale, { state: "ready", offers: [offer("a")] }));
    const region = screen.getByRole("region", { name: text.title });
    expect(region).toHaveTextContent(text.note);
    const table = within(card("a")).getByRole("table", { name: "Offer a" });
    const heads = [...table.querySelectorAll("th[scope=col]")].map((th) => th.textContent);
    expect(heads).toEqual(text.columns);
    const rows = [...table.querySelectorAll("th[scope=rowgroup]")].map((th) => th.textContent);
    expect(rows).toEqual(locale === "en" ? englishFields : arabicFields);
    expect(column("a", 0)).toEqual(shownTerms("a-now"));
    expect(column("a", 1)).toEqual(shownTerms("a-next"));
    expect(card("a")).toHaveTextContent(`${text.effect}a-effect`);
    expect(card("a")).not.toHaveTextContent(text.conflict);
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("hides every offer while waiting, after a failure and when there is none", () => {
    const offers = [offer("a", { conflicts: ["why"] })];
    const { rerender } = render(view(locale, { state: "ready", offers }));
    const status = screen.getByRole("status");
    const region = screen.getByRole("region");
    for (const state of ["updating", "error"] as const) {
      rerender(view(locale, { state, offers }));
      expect(status).toHaveTextContent(text[state]);
      expect(region).toHaveTextContent(new RegExp(`^${text.title}${text.note}${text[state]}$`));
      expect(region).toHaveAttribute("aria-busy", String(state === "updating"));
    }
    rerender(view(locale, { state: "ready", offers: [] }));
    expect(status).toHaveTextContent(text.empty);
    expect(screen.queryByRole("article")).toBeNull();
  });

  it("gives the reasons of a conflict and promises nothing", () => {
    const conflicts = ["reason one", "", "reason two"];
    render(view(locale, { state: "ready", offers: [offer("a", { conflicts }), offer("b")] }));
    const list = within(card("a")).getByRole("list", { name: text.conflict });
    const reasons = within(list)
      .getAllByRole("listitem")
      .map((li) => li.textContent);
    expect(reasons).toEqual(["reason one", text.missing, "reason two"]);
    expect(within(card("b")).queryByRole("list")).toBeNull();
  });

  it("says when a text is missing instead of leaving a gap", () => {
    const blank = { ...terms("x"), contents: [], finalPrice: [""], discount: ["  "] };
    const offers = [offer("a", { proposed: blank, studentEffect: "" })];
    render(view(locale, { state: "ready", offers }));
    const cells = column("a", 1);
    expect([cells[1], cells[3], cells[4]]).toEqual([text.missing, text.missing, text.missing]);
    expect(cells[0]).toBe("x-status");
    expect(card("a")).toHaveTextContent(`${text.effect}${text.missing}`);
  });
});

it("keeps each offer with its own terms when the two swap places", () => {
  const offers = [offer("a", { conflicts: ["only a"] }), offer("b")];
  const { rerender } = render(view("en", { state: "ready", offers }));
  const check = (order: string[]) => {
    expect(screen.getAllByRole("article")).toEqual(order.map(card));
    for (const id of order) {
      expect(column(id, 0)).toEqual(shownTerms(`${id}-now`));
      expect(column(id, 1)).toEqual(shownTerms(`${id}-next`));
      expect(card(id)).toHaveTextContent(`${id}-effect`);
    }
    expect(card("a")).toHaveTextContent("only a");
    expect(card("b")).not.toHaveTextContent("only a");
  };
  check(["a", "b"]);
  rerender(view("en", { state: "ready", offers: [...offers].reverse() }));
  check(["b", "a"]);
});

it("tells two offers with the same name and price apart by their id", () => {
  const same = { name: "Same", current: terms("same"), proposed: terms("same") };
  render(view("en", { state: "ready", offers: [offer("a", same), offer("b", same)] }));
  expect(screen.getAllByRole("article")).toHaveLength(2);
  expect(card("a")).toHaveAccessibleName("Same Offer ID: a");
  expect(card("b")).toHaveAccessibleName("Same Offer ID: b");
  expect(column("a", 0)).toEqual(column("b", 1));
});

it("shows a long text in full and offers no action", () => {
  const long = "W".repeat(300);
  const { container } = render(
    view("en", { state: "ready", offers: [offer("a", { name: long, conflicts: [long] })] }),
  );
  expect(screen.getByRole("heading", { name: long })).toBeVisible();
  expect(container.querySelector("a, button, input, select, textarea, form")).toBeNull();
});
