import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "@/lib/locale/locale-context";
import { LOCALE_META, SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import type { ActivatedCoursePathData, ActivatedCoursePathSaved } from "./ActivatedCoursePath";
import { LibraryPathSection, type LibraryPathResult } from "./LibraryPathSection";

// Invented references and names; no real learner, path or curriculum.
const path: ActivatedCoursePathData = {
  reference: "p-1",
  contextKey: "ctx-a",
  beneficiaryReference: "b-1",
  status: "active",
  canView: true,
  canRename: true,
  revision: 0,
  courses: [
    { reference: "k-1", name: "Course A" },
    { reference: "k-2", name: "Course B" },
  ],
};
const who = { contextKey: "ctx-a", beneficiaryReference: "b-1" };
const ready: LibraryPathResult = { ...who, status: "ready", path };
const other = { contextKey: "ctx-b", beneficiaryReference: "b-2" };
const otherPath: ActivatedCoursePathData = {
  ...path,
  ...other,
  reference: "p-2",
  courses: [
    { reference: "k-3", name: "Course C" },
    { reference: "k-4", name: "Course D" },
  ],
};
const words = {
  "ar-EG": {
    loading: "بنقرا مسارك.",
    error: "ما قدرناش نقرا مسارك دلوقتي. ده مش معناه إن مكتبتك فاضية.",
    retry: "اقرا تاني",
  },
  "ar-MSA": {
    loading: "جارٍ قراءة مسارك.",
    error: "تعذّرت قراءة مسارك الآن. هذا لا يعني أن مكتبتك فارغة.",
    retry: "أعد القراءة",
  },
  "ar-Gulf": {
    loading: "نقرا مسارك.",
    error: "ما قدرنا نقرا مسارك الحين. هذا ما يعني إن مكتبتك فاضية.",
    retry: "اقرا مرة ثانية",
  },
  en: {
    loading: "Reading your path.",
    error: "We could not read your path just now. This does not mean your library is empty.",
    retry: "Read again",
  },
} satisfies Record<SupportedLocale, object>;

type Setup = {
  locale?: SupportedLocale;
  contextKey?: unknown;
  beneficiaryReference?: unknown;
  result?: unknown;
};
function show(setup: Setup = {}) {
  const onOpenCourse = vi.fn<(reference: string) => void>();
  const onRetry = vi.fn<() => void>();
  const onSaveName = vi.fn(
    async (): Promise<ActivatedCoursePathSaved> => ({ ok: false }) as ActivatedCoursePathSaved,
  );
  const page = (now: Setup) => (
    <LocaleProvider effectiveLocale={now.locale ?? "en"}>
      <p>Lessons of the page</p>
      <LibraryPathSection
        contextKey={("contextKey" in now ? now.contextKey : "ctx-a") as string}
        beneficiaryReference={
          ("beneficiaryReference" in now ? now.beneficiaryReference : "b-1") as string
        }
        result={("result" in now ? now.result : ready) as LibraryPathResult}
        onOpenCourse={onOpenCourse}
        onSaveName={onSaveName}
        onRetry={onRetry}
      />
    </LocaleProvider>
  );
  const view = render(page(setup));
  return {
    onOpenCourse,
    onSaveName,
    onRetry,
    container: view.container,
    again: (next: Setup) => view.rerender(page({ ...setup, ...next })),
  };
}
/** What the card adds to the page: everything after the lessons line. */
const card = (container: HTMLElement) =>
  (container.textContent ?? "").replace("Lessons of the page", "");

afterEach(cleanup);

describe("LibraryPathSection", () => {
  it("shows the path itself once it is read, and passes the way into a curriculum on", () => {
    const { container, onOpenCourse, onRetry } = show();
    expect(card(container)).toContain("Course A");
    expect(card(container)).toContain("Course B");
    expect(screen.queryByRole("status", { name: "" })).not.toHaveTextContent(words.en.loading);
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: /Course A/ })[0]);
    expect(onOpenCourse.mock.calls).toEqual([["k-1"]]);
    expect(onRetry).not.toHaveBeenCalled();
  });

  it.each(SUPPORTED_LOCALES)("reads quietly in %s: one line, no data, no button", (locale) => {
    const { container } = show({ locale, result: { ...who, status: "loading" } });
    expect(card(container)).toBe(words[locale].loading);
    expect(screen.getByRole("status")).toHaveTextContent(words[locale].loading);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    const section = container.querySelector("section");
    expect(section).toHaveAttribute("aria-busy", "true");
    expect(section).toHaveAttribute("dir", LOCALE_META[locale].dir);
  });

  it.each(SUPPORTED_LOCALES)(
    "says the reading failed in %s, offers another try and never says the library is empty",
    (locale) => {
      const { container, onRetry, onOpenCourse, onSaveName } = show({
        locale,
        result: { ...who, status: "error" },
      });
      expect(screen.getByRole("alert")).toHaveTextContent(words[locale].error);
      expect(card(container)).toBe(words[locale].error + words[locale].retry);
      expect(card(container)).toMatch(/does not mean|مش معناه|لا يعني|ما يعني/);
      expect(card(container)).not.toMatch(/no path|have no|ما عندكش|ليس لديك|ما عندك|مفيش مسار/);
      const retry = screen.getByRole("button", { name: words[locale].retry });
      expect(screen.getAllByRole("button")).toHaveLength(1);
      expect(retry.className).toContain("min-h-11");
      expect(retry.className).toContain("whitespace-normal");
      expect(container.querySelector("section")).toHaveAttribute("dir", LOCALE_META[locale].dir);
      expect(onRetry).not.toHaveBeenCalled();
      fireEvent.click(retry);
      fireEvent.click(retry);
      expect(onRetry.mock.calls).toEqual([[], []]);
      expect(onOpenCourse).not.toHaveBeenCalled();
      expect(onSaveName).not.toHaveBeenCalled();
    },
  );

  it.each(SUPPORTED_LOCALES)("leaves only the card out in %s when there is no path", (locale) => {
    const { container } = show({ locale, result: { ...who, status: "absent" } });
    expect(card(container)).toBe("");
    expect(container).toHaveTextContent("Lessons of the page");
    expect(container.querySelector("section")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("goes from reading to the path, to a failure, and back, showing one state at a time", () => {
    const { container, again } = show({ result: { ...who, status: "loading" } });
    again({ result: ready });
    expect(card(container)).toContain("Course A");
    expect(card(container)).not.toContain(words.en.loading);
    again({ result: { ...who, status: "error" } });
    expect(card(container)).toBe(words.en.error + words.en.retry);
    again({ result: { ...who, status: "loading" } });
    expect(card(container)).toBe(words.en.loading);
    again({ result: { ...who, status: "absent" } });
    expect(card(container)).toBe("");
  });

  it.each<[string, object]>([
    ["the context", { contextKey: "ctx-b" }],
    ["the beneficiary", { beneficiaryReference: "b-2" }],
    ["both", other],
  ])("shows nothing of the earlier path once %s on screen changes", (_, now) => {
    const { container, again } = show();
    expect(card(container)).toContain("Course A");
    again(now);
    expect(card(container)).toBe(words.en.loading);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it.each(["error", "absent", "loading"] as const)(
    "does not use a reading of '%s' made for someone else, not even its state",
    (status) => {
      const { container, onRetry } = show({ result: { ...other, status } });
      expect(card(container)).toBe(words.en.loading);
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.queryByRole("button")).toBeNull();
      expect(onRetry).not.toHaveBeenCalled();
    },
  );

  it("shows the new pair's path only when a reading for that pair arrives", () => {
    const { container, again } = show();
    again({ ...other });
    expect(card(container)).toBe(words.en.loading);
    again({ ...other, result: { ...other, status: "ready", path: otherPath } });
    expect(card(container)).toContain("Course C");
    expect(card(container)).not.toMatch(/Course A|Course B/);
    again({ ...who, result: { ...other, status: "ready", path: otherPath } });
    expect(card(container)).toBe(words.en.loading);
  });

  it("shows no path that was read for another pair, even inside a reading for this one", () => {
    const { container } = show({ result: { ...who, status: "ready", path: otherPath } });
    expect(card(container)).toBe("");
  });

  it.each<[string, Setup]>([
    ["no reading", { result: null }],
    ["a missing reading", { result: undefined }],
    ["a reading that is a text", { result: "ready" }],
    ["a reading without a context", { result: { beneficiaryReference: "b-1", status: "error" } }],
    ["a reading with a blank beneficiary", { result: { ...who, beneficiaryReference: " " } }],
    ["a state it does not know", { result: { ...who, status: "empty" } }],
    ["a ready reading without a path", { result: { ...who, status: "ready" } }],
    ["a ready reading with a broken path", { result: { ...who, status: "ready", path: {} } }],
    ["an empty context on screen", { contextKey: "", result: { ...ready, contextKey: "" } }],
    ["a context that is no text", { contextKey: 7, result: { ...ready, contextKey: 7 } }],
    ["a blank beneficiary on screen", { beneficiaryReference: " " }],
  ])("adds nothing to the page for %s", (_, setup) => {
    const { container, onRetry } = show(setup);
    expect(card(container)).toBe("");
    expect(container).toHaveTextContent("Lessons of the page");
    expect(onRetry).not.toHaveBeenCalled();
  });

  it.each(SUPPORTED_LOCALES)(
    "shows no reference in the reading or failure lines in %s",
    (locale) => {
      const { container, again } = show({ locale, result: { ...who, status: "loading" } });
      expect(card(container)).not.toMatch(/ctx-a|b-1|p-1/);
      again({ result: { ...who, status: "error" } });
      expect(card(container)).not.toMatch(/ctx-a|b-1|p-1/);
      expect(container.querySelector("input, a, form")).toBeNull();
    },
  );
});
