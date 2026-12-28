import type { ComponentType, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { LocaleProvider } from "@/lib/locale/locale-context";
import { formatStatUnit } from "@/lib/locale/stat-units";
import { LOCALE_META, SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import { getUiString } from "@/lib/locale/ui-strings";

const state = vi.hoisted(() => ({
  page: undefined as ComponentType | undefined,
  locale: "en" as SupportedLocale,
  analytics: undefined as unknown,
  from: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: ComponentType }) => {
    state.page = options.component;
    return options;
  },
  useNavigate: () => vi.fn(),
  useRouterState: ({
    select,
  }: {
    select: (value: { location: { search: { locale: SupportedLocale } } }) => unknown;
  }) => select({ location: { search: { locale: state.locale } } }),
  Link: ({ children }: { children: ReactNode }) => <a href="/dashboard">{children}</a>,
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({ data: state.analytics, isLoading: false, isError: false }),
}));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ user: { id: "fixture-user" } }) }));
vi.mock("@/lib/auth-route-guard", () => ({
  requireAuthBeforeLoad: vi.fn(),
  AuthSessionGate: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/dashboard/Sidebar", () => ({ Sidebar: () => null }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: state.from } }));

import "@/routes/analytics";

const LAST = 13;
/** Local time on day `index` of the series; 0 is the oldest and 13 is today. */
const local = (index: number, hour: number, minute = 0, second = 0) =>
  new Date(2026, 0, 16 - LAST + index, hour, minute, second).toISOString();

/** Two events on day 5 and one just after the following midnight; three on day 9; today empty. */
const stamps = [
  local(5, 0),
  local(5, 23, 59, 59),
  local(6, 0),
  local(9, 1),
  local(9, 12),
  local(9, 23, 59, 59),
];
const counts = [0, 0, 0, 0, 0, 2, 1, 0, 0, 3, 0, 0, 0, 0];

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 0, 16, 0, 30));
  state.analytics = {
    events: stamps.map((created_at) => ({
      event_type: "lesson_opened",
      path_id: "business",
      created_at,
    })),
    lessonStatus: [],
    missions: [],
    quizzes: [],
    streak: null,
    time: null,
  };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function page(locale: SupportedLocale) {
  state.locale = locale;
  const Page = state.page!;
  return (
    <LocaleProvider effectiveLocale={locale}>
      <Page />
    </LocaleProvider>
  );
}

function expectedTexts(locale: SupportedLocale) {
  const t = (key: Parameters<typeof getUiString>[1]) => getUiString(locale, key);
  const language = locale === "ar-MSA" ? "ar" : locale === "ar-Gulf" ? "ar-AE" : locale;
  return counts.map((count, index) =>
    t("analytics.activityTooltip")
      .replace(
        "{date}",
        new Date(2026, 0, 16 - LAST + index).toLocaleDateString(language, {
          month: "short",
          day: "numeric",
        }),
      )
      .replace("{events}", formatStatUnit("event", count, t)),
  );
}

function chart(locale: SupportedLocale) {
  const name = getUiString(locale, "analytics.activityTitle");
  const section = screen.getByRole("heading", { name }).closest("section")!;
  const days = within(within(section).getByRole("radiogroup", { name })).getAllByRole("radio");
  const picker = within(section).getByRole<HTMLSelectElement>("combobox", { name });
  return { section, days, picker };
}

/**
 * Only the chosen day may be written on the chart, in the current language alone.
 * The phone picker and the wide-screen line show the same day; styles show one of them at a time.
 */
function expectShown(locale: SupportedLocale, index: number) {
  const { section, days, picker } = chart(locale);
  const shown = SUPPORTED_LOCALES.flatMap(expectedTexts).filter((text) =>
    within(section).queryByText(text, { ignore: "option" }),
  );
  expect(new Set(shown)).toEqual(new Set([expectedTexts(locale)[index]]));
  expect(picker).toHaveDisplayValue(expectedTexts(locale)[index]);
  expect(days.map((day) => (day as HTMLInputElement).checked)).toEqual(
    counts.map((_, day) => day === index),
  );
}

describe.each(SUPPORTED_LOCALES)("fourteen-day activity in %s", (locale) => {
  it("names every day with its own date and count, in order", () => {
    render(page(locale));
    const texts = expectedTexts(locale);
    const { section, days } = chart(locale);
    expect(new Set(texts).size).toBe(14);
    expect(days).toHaveLength(14);
    days.forEach((day, index) => expect(day).toHaveAccessibleName(texts[index]));
    expect(
      Array.from(section.querySelectorAll("[title]"), (column) => column.getAttribute("title")),
    ).toEqual(texts);
    expect(section.closest("[dir]")).toHaveAttribute("dir", LOCALE_META[locale].dir);
  });

  it("writes the chosen day without hover, today first, and clears the earlier one", () => {
    render(page(locale));
    expectShown(locale, LAST);
    for (const index of [5, 6, 0, 9, LAST]) {
      fireEvent.click(chart(locale).days[index]);
      expectShown(locale, index);
    }
  });

  it("offers the same fourteen texts in the picker and keeps it in step with the columns", () => {
    render(page(locale));
    const { days, picker } = chart(locale);
    expect(Array.from(picker.options, (option) => option.text)).toEqual(expectedTexts(locale));
    fireEvent.change(picker, { target: { value: "5" } });
    expectShown(locale, 5);
    fireEvent.click(days[0]);
    expectShown(locale, 0);
    fireEvent.change(picker, { target: { value: "9" } });
    expectShown(locale, 9);
  });

  it("keeps the chosen day and drops the old text when the language changes", () => {
    const { rerender } = render(page(locale));
    fireEvent.click(chart(locale).days[5]);
    for (const next of SUPPORTED_LOCALES.filter((other) => other !== locale)) {
      rerender(page(next));
      expectShown(next, 5);
    }
  });
});

it("keeps one group of keyboard-reachable days", () => {
  render(page("en"));
  const { days } = chart("en");
  expect(new Set(days.map((day) => (day as HTMLInputElement).name)).size).toBe(1);
  days.forEach((day) => {
    expect(day).toBeEnabled();
    expect(day).not.toHaveAttribute("tabindex", "-1");
  });
});

it("covers the whole column, corners included, with the clickable area", () => {
  render(page("en"));
  // Browsers round a radio button, and its rounded corners would not answer a click.
  chart("en").days.forEach((day) => {
    expect(day).toHaveClass("absolute", "inset-0", "h-full", "w-full", "appearance-none");
  });
});

it("keeps the bar heights and the faded empty days, whichever day is chosen", () => {
  const { container } = render(page("en"));
  const bars = () =>
    Array.from(container.querySelectorAll<HTMLElement>("[title] [style*=height]"), (bar) => [
      Math.round(parseFloat(bar.style.height)),
      bar.style.opacity,
    ]);
  const expected = counts.map((count) => [
    Math.round(Math.max((count / 3) * 100, 4)),
    count ? "1" : "0.2",
  ]);
  expect(bars()).toEqual(expected);
  fireEvent.click(chart("en").days[5]);
  expect(bars()).toEqual(expected);
});

describe("when the days move on", () => {
  /** Label of 3 to 30 January 2026, whatever day the page is opened on. */
  const label = (day: number, locale: SupportedLocale) => {
    const language = locale === "ar-MSA" ? "ar" : locale === "ar-Gulf" ? "ar-AE" : locale;
    return new Date(2026, 0, day).toLocaleDateString(language, { month: "short", day: "numeric" });
  };
  const text = (day: number, locale: SupportedLocale) =>
    getUiString(locale, "analytics.activityTooltip")
      .replace("{date}", label(day, locale))
      .replace(
        "{events}",
        formatStatUnit("event", counts[day - 3] ?? 0, (key) => getUiString(locale, key)),
      );
  const expectDay = (day: number, today: number, locale: SupportedLocale = "en") => {
    const { section, days, picker } = chart(locale);
    expect(picker).toHaveDisplayValue(text(day, locale));
    expect(within(section).getByText(text(day, locale), { ignore: "option" })).toBeInTheDocument();
    const checked = days.map((radio) => (radio as HTMLInputElement).checked);
    expect(checked).toEqual(counts.map((_, i) => i === LAST - (today - day)));
  };
  const goTo = (day: number) => vi.setSystemTime(new Date(2026, 0, day, 0, 30));
  /** The same events arriving again, as a refetch does. */
  const refresh = () => {
    const old = state.analytics as { events: object[] };
    state.analytics = { ...old, events: [...old.events] };
  };

  it.each(SUPPORTED_LOCALES)("keeps the chosen date after midnight and a change to %s", (next) => {
    const first = next === "en" ? "ar-EG" : "en";
    const { rerender } = render(page(first));
    fireEvent.click(chart(first).days[9]);
    expectDay(12, 16, first);
    goTo(17);
    rerender(page(next));
    expectDay(12, 17, next);
  });

  it("keeps the chosen date when new data arrives, from the picker too", () => {
    const { rerender } = render(page("en"));
    fireEvent.change(chart("en").picker, { target: { value: "5" } });
    goTo(17);
    refresh();
    rerender(page("en"));
    expectDay(8, 17);
    goTo(18);
    refresh();
    rerender(page("en"));
    expectDay(8, 18);
  });

  it("keeps the date to the last of the fourteen days, then goes back to today for good", () => {
    const { rerender } = render(page("en"));
    fireEvent.click(chart("en").days[1]);
    for (const [today, shown] of [
      [17, 4],
      [18, 18],
      [19, 19],
    ]) {
      goTo(today);
      refresh();
      rerender(page("en"));
      expectDay(shown, today);
    }
  });

  it("follows today until a day is chosen", () => {
    const { rerender } = render(page("en"));
    expectDay(16, 16);
    goTo(17);
    refresh();
    rerender(page("en"));
    expectDay(17, 17);
  });

  it.each([
    ["at once", [LAST]],
    ["after another day", [5, LAST]],
  ])("keeps today as a fixed date when it is chosen %s", (_, picks) => {
    const { rerender } = render(page("en"));
    picks.forEach((index) => fireEvent.click(chart("en").days[index]));
    expectDay(16, 16);
    goTo(17);
    refresh();
    rerender(page("en"));
    expectDay(16, 17);
  });

  it.each([
    ["on a chosen day that stays", 9, 17, 8],
    ["on today when no day is chosen", undefined, 17, LAST],
    ["on today when the chosen day has left", 0, 17, LAST],
  ])("keeps the keyboard focus %s", (_, chosen, today, focused) => {
    const { rerender } = render(page("en"));
    if (chosen !== undefined) fireEvent.click(chart("en").days[chosen]);
    chart("en").days[chosen ?? LAST].focus();
    goTo(today);
    refresh();
    rerender(page("en"));
    expect(chart("en").days[focused]).toHaveFocus();
    expect(chart("en").days[focused]).toBeChecked();
  });

  it("leaves the focus alone when it is outside the columns", () => {
    const { rerender } = render(page("en"));
    fireEvent.click(chart("en").days[9]);
    chart("en").picker.focus();
    goTo(17);
    refresh();
    rerender(page("en"));
    expectDay(12, 17);
    expect(chart("en").picker).toHaveFocus();
  });

  it("does not move by itself, without new data or a new language", () => {
    const { rerender } = render(page("en"));
    fireEvent.click(chart("en").days[9]);
    goTo(17);
    rerender(page("en"));
    expectDay(12, 16);
  });
});

it("asks for no data when a day is chosen", () => {
  render(page("en"));
  chart("en").days.forEach((day) => fireEvent.click(day));
  fireEvent.change(chart("en").picker, { target: { value: "5" } });
  expect(state.from).not.toHaveBeenCalled();
});
