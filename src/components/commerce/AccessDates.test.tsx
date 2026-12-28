import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LocaleProvider, useLocale } from "@/lib/locale/locale-context";
import { LOCALE_META, SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import { AccessDates, type AccessDatesItem } from "./AccessDates";

const words = {
  "ar-EG": {
    title: "مواعيد اشتراكك",
    cairo: "كل المواعيد بتوقيت القاهرة.",
    beneficiary: "لمين",
    start: "بداية الاشتراك",
    end: "نهاية الاشتراك",
    temporary: "اشتراك لمدة محددة.",
    permanent: "اشتراك دائم، من غير تاريخ نهاية.",
    paused: "متوقف مؤقتًا لأن فيه فترة مجانية. تاريخ النهاية لسه ما اتحددش.",
    review: "تحت المراجعة. المواعيد لسه ما اتأكدتش.",
  },
  "ar-MSA": {
    title: "مواعيد اشتراكك",
    cairo: "جميع المواعيد بتوقيت القاهرة.",
    beneficiary: "المستفيد",
    start: "بداية الاشتراك",
    end: "نهاية الاشتراك",
    temporary: "اشتراك لمدة محددة.",
    permanent: "اشتراك دائم، بلا تاريخ نهاية.",
    paused: "متوقف مؤقتًا بسبب فترة مجانية. لم يُحدَّد تاريخ النهاية بعد.",
    review: "قيد المراجعة. لم تتأكد المواعيد بعد.",
  },
  "ar-Gulf": {
    title: "مواعيد اشتراكك",
    cairo: "كل المواعيد بتوقيت القاهرة.",
    beneficiary: "لمين",
    start: "بداية الاشتراك",
    end: "نهاية الاشتراك",
    temporary: "اشتراك لمدة محددة.",
    permanent: "اشتراك دائم، من دون تاريخ نهاية.",
    paused: "متوقف مؤقتًا لأن فيه فترة مجانية. تاريخ النهاية ما تحدد للحين.",
    review: "تحت المراجعة. المواعيد ما تأكدت للحين.",
  },
  en: {
    title: "Your subscription dates",
    cairo: "All dates are in Cairo time.",
    beneficiary: "For",
    start: "Subscription starts",
    end: "Subscription ends",
    temporary: "Subscription for a set period.",
    permanent: "Permanent subscription, with no end date.",
    paused: "Paused because of a free period. The end date is not set yet.",
    review: "Under review. The dates are not confirmed yet.",
  },
} as const;

const temporary: AccessDatesItem = {
  id: "t",
  name: "Course T",
  beneficiaryName: "Child",
  status: "temporary",
  startText: "start-t",
  endText: "end-t",
};
const permanent: AccessDatesItem = {
  id: "p",
  name: "Course P",
  status: "permanent",
  startText: "start-p",
};
const paused: AccessDatesItem = {
  id: "h",
  name: "Course H",
  status: "paused",
  startText: "start-h",
};
const pausedWithoutStart: AccessDatesItem = { id: "h2", name: "Course H2", status: "paused" };
const review: AccessDatesItem = { id: "r", name: "Course R", status: "review" };
const mixed = [temporary, permanent, paused, pausedWithoutStart, review];

/** The page sets the direction, as the site does. */
function Page({ items }: { items: readonly AccessDatesItem[] }) {
  const { dir } = useLocale();
  return (
    <main dir={dir}>
      <AccessDates items={items} />
    </main>
  );
}
const view = (items: readonly AccessDatesItem[], locale: SupportedLocale) => (
  <LocaleProvider effectiveLocale={locale}>
    <Page items={items} />
  </LocaleProvider>
);
const show = (items: readonly AccessDatesItem[], locale: SupportedLocale = "en") =>
  render(view(items, locale));
/** The lines of each item in reading order. */
const lines = () =>
  screen
    .getAllByRole("listitem")
    .map((item) => Array.from(item.children, (line) => line.textContent));
const expected = (locale: SupportedLocale) => {
  const text = words[locale];
  return [
    [
      "Course T",
      `${text.beneficiary}: Child`,
      text.temporary,
      `${text.start}: start-t`,
      `${text.end}: end-t`,
    ],
    ["Course P", text.permanent, `${text.start}: start-p`],
    ["Course H", text.paused, `${text.start}: start-h`],
    ["Course H2", text.paused],
    ["Course R", text.review],
  ];
};

afterEach(cleanup);

describe.each(SUPPORTED_LOCALES)("access dates in %s", (locale) => {
  const text = words[locale];

  it("reads out the name, the state and then only the dates of that state", () => {
    show(mixed, locale);
    const region = screen.getByRole("region", { name: text.title });
    expect(within(region).getByRole("list", { name: text.title })).toBeVisible();
    expect(Array.from(region.children, (child) => child.tagName)).toEqual(["H2", "P", "UL"]);
    expect(region.children[1]).toHaveTextContent(text.cairo);
    expect(lines()).toEqual(expected(locale));
    expect(region.closest("[dir]")).toHaveAttribute("dir", LOCALE_META[locale].dir);
  });

  it("offers no renewal, payment or anything to press", () => {
    const { container } = show(mixed, locale);
    expect(container).not.toHaveTextContent(
      /renew|automatic|\bpay|payment|price|buy|subscribe now|تجدد|تجديد|يتجدد|تلقائي|ادفع|الدفع|سعر|اشترك الآن/i,
    );
    expect(container.querySelector("a, button, input, form, [tabindex]")).toBeNull();
  });

  it("changes every word of its own, and no ready text, with the language", () => {
    const from = locale === "en" ? "ar-EG" : "en";
    const { rerender } = show(mixed, from);
    const before = screen.getAllByRole("listitem");
    rerender(view(mixed, locale));
    expect(screen.getAllByRole("listitem")).toEqual(before);
    expect(screen.getByRole("heading")).toHaveTextContent(text.title);
    expect(lines()).toEqual(expected(locale));
  });
});

it("never takes a paused subscription for a permanent one", () => {
  show([paused, pausedWithoutStart]);
  expect(screen.getByRole("region")).not.toHaveTextContent(/permanent|no end date/i);
  expect(screen.getByRole("region")).not.toHaveTextContent(words.en.end);
});

it("hides dates that do not belong to the state, even if they are sent", () => {
  const extra = { startText: "wrong-start", endText: "wrong-end" };
  show([
    { ...permanent, endText: "wrong-end" } as AccessDatesItem,
    { ...paused, endText: "wrong-end" } as AccessDatesItem,
    { ...review, ...extra } as AccessDatesItem,
  ]);
  expect(screen.getByRole("region")).not.toHaveTextContent("wrong");
  expect(screen.getByText(/start-p/)).toBeVisible();
});

it("mentions Cairo time only when there is a date", () => {
  const { rerender } = show([review, pausedWithoutStart]);
  expect(screen.queryByText(words.en.cairo)).toBeNull();
  rerender(view([review, paused], "en"));
  expect(screen.getByText(words.en.cairo)).toBeVisible();
});

it("shows nothing without items", () => {
  const { container } = show([]);
  expect(container.querySelector("main")).toBeEmptyDOMElement();
});

it("follows an item through a new order and a new state, with names that repeat", () => {
  const same = [
    { ...temporary, name: "Same" },
    { ...paused, name: "Same" },
  ];
  const { rerender } = show(same);
  const [first] = screen.getAllByRole("listitem");
  const { id, name } = temporary;
  rerender(view([same[1], { id, name, status: "review" }], "en"));
  const rows = screen.getAllByRole("listitem");
  expect(rows[1]).toBe(first);
  expect(lines()[1]).toEqual(["Course T", words.en.review]);
});

it("shows long names whole and keeps each one's direction to itself", () => {
  const long = "W".repeat(120);
  show([{ ...temporary, name: long, beneficiaryName: "اسم طويل ".repeat(12).trim() }], "ar-EG");
  expect(screen.getByText(long).tagName).toBe("BDI");
  expect(screen.getByText(/اسم طويل/).tagName).toBe("BDI");
  expect(screen.getByText("start-t").tagName).toBe("BDI");
  expect(screen.getByText("end-t").tagName).toBe("BDI");
});
