import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LocaleProvider } from "@/lib/locale/locale-context";
import { SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import { RenewalReview, type RenewalReviewReading, type RenewalReviewScope } from "./RenewalReview";

const words = {
  "ar-EG": [
    "تجديدك مستني المراجعة",
    "بنراجع عملية سابقة، والتجديد مستني نتيجة المراجعة.",
    "تقدر تكمّل دروسك المتاحة ليك دلوقتي.",
  ],
  "ar-MSA": [
    "تجديدك بانتظار المراجعة",
    "نراجع عملية سابقة، والتجديد بانتظار نتيجة المراجعة.",
    "يمكنك متابعة دروسك المتاحة لك حاليًا.",
  ],
  "ar-Gulf": [
    "تجديدك ينتظر المراجعة",
    "نراجع عملية سابقة، والتجديد ينتظر نتيجة المراجعة.",
    "تقدر تكمل دروسك المتاحة لك الحين.",
  ],
  en: [
    "Your renewal is waiting for a review",
    "We are reviewing an earlier operation, and the renewal waits for the result.",
    "You can go on with the lessons that are open to you now.",
  ],
} as const;

const scope: RenewalReviewScope = {
  context: "family-a",
  reference: "renewal-a",
  cycle: "cycle-2",
};
const waiting: RenewalReviewReading = { ...scope, review: "waiting" };
const withAccess: RenewalReviewReading = { ...waiting, currentAccess: true };

const view = (
  reading?: RenewalReviewReading,
  current: RenewalReviewScope | undefined = scope,
  locale: SupportedLocale = "en",
) => (
  <LocaleProvider effectiveLocale={locale}>
    <RenewalReview current={current} reading={reading} />
  </LocaleProvider>
);
const status = () => screen.getByRole("status");
const [title, body, access] = words.en;

const elsewhere: [string, Partial<RenewalReviewScope>][] = [
  ["family", { context: "family-b" }],
  ["renewal", { reference: "renewal-b" }],
  ["cycle", { cycle: "cycle-1" }],
];

afterEach(cleanup);

describe.each(SUPPORTED_LOCALES)("RenewalReview in %s", (locale) => {
  const [title, body, access] = words[locale];

  it("says that the renewal waits, and follows the current access as it changes", () => {
    const { rerender } = render(view(waiting, scope, locale));
    expect(screen.getByRole("region", { name: title })).toBeVisible();
    expect(status().textContent).toBe(title + body);
    rerender(view(withAccess, scope, locale));
    expect(status().textContent).toBe(title + body + access);
    rerender(view({ ...waiting, currentAccess: false }, scope, locale));
    expect(status().textContent).toBe(title + body);
  });

  it("goes away without a word once the review is settled", () => {
    const { rerender } = render(view(withAccess, scope, locale));
    rerender(view({ ...withAccess, review: "settled" }, scope, locale));
    expect(status()).toBeEmptyDOMElement();
  });
});

describe("RenewalReview", () => {
  it.each(elsewhere)("ignores a late answer about another %s", (_, change) => {
    const { rerender } = render(view());
    rerender(view({ ...withAccess, ...change }));
    expect(status()).toBeEmptyDOMElement();
    rerender(view(withAccess));
    expect(status().textContent).toBe(title + body + access);
  });

  it.each(elsewhere)("takes the notice away at once for another %s", (_, change) => {
    const { rerender } = render(view(withAccess));
    expect(status().textContent).toBe(title + body + access);
    rerender(view(withAccess, { ...scope, ...change }));
    expect(status()).toBeEmptyDOMElement();
  });

  it("does not bring back an old review after a settled one", () => {
    const now = { ...scope, cycle: "cycle-3" };
    const { rerender } = render(view({ ...withAccess, ...now, review: "settled" }, now));
    rerender(view(withAccess, now));
    expect(status()).toBeEmptyDOMElement();
  });

  it("shows nothing without data", () => {
    const { rerender } = render(view());
    expect(status()).toBeEmptyDOMElement();
    rerender(
      <LocaleProvider effectiveLocale="en">
        <RenewalReview reading={withAccess} />
      </LocaleProvider>,
    );
    expect(status()).toBeEmptyDOMElement();
  });

  it.each(["context", "reference", "cycle"] as const)("does not match on an empty %s", (key) => {
    render(view({ ...withAccess, [key]: "" }, { ...scope, [key]: "" }));
    expect(status()).toBeEmptyDOMElement();
  });

  it.each(["unknown", "", undefined])("shows nothing for an unknown review (%s)", (review) => {
    render(view({ ...withAccess, review: review as never }));
    expect(status()).toBeEmptyDOMElement();
  });

  it.each(["true", 1, null, undefined])("does not take %s for a confirmed access", (value) => {
    render(view({ ...waiting, currentAccess: value as never }));
    expect(status().textContent).toBe(title + body);
  });

  it("keeps the place that is read out while answers come and go", () => {
    const { rerender } = render(view());
    const live = status();
    for (const reading of [waiting, withAccess, undefined]) {
      rerender(view(reading));
      expect(status()).toBe(live);
    }
  });

  it("never shows a reference or anything extra, and offers nothing to press", () => {
    const extra = { ...withAccess, amount: "extra-amount", cause: "extra-cause" };
    const { container } = render(view(extra));
    for (const hidden of ["family-a", "renewal-a", "cycle-2", "extra-amount", "extra-cause"]) {
      expect(container.innerHTML).not.toContain(hidden);
    }
    expect(container.querySelector("a, button, input, select, textarea, form")).toBeNull();
    expect(screen.queryByRole("img")).toBeNull();
  });
});
