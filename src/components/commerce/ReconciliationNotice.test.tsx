import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LocaleProvider } from "@/lib/locale/locale-context";
import { SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import {
  ReconciliationNotice,
  type ReconciliationContext,
  type ReconciliationReading,
} from "./ReconciliationNotice";

const words = {
  "ar-EG": {
    title: "فيه دفعات مش مطابقة",
    body: "فيه دفعات لسه مش متطابقة مع الطلبات.مستنية مراجعة المسؤول ومطابقة كل دفعة بطلبها.",
    count: "عدد الدفعات: ",
    unknownCount: "مش معروف دلوقتي",
    unknown: "حالة مطابقة الدفعات مش معروفة",
    failed: "ماقدرناش نقرا حالة الدفعات. ده مش معناه إن كل الدفعات مطابقة.",
    missing: "لسه مفيش قراءة مؤكدة. ده مش معناه إن كل الدفعات مطابقة.",
  },
  "ar-MSA": {
    title: "توجد دفعات غير مطابقة",
    body: "توجد دفعات لم تُطابَق مع الطلبات بعد.تنتظر مراجعة المسؤول ومطابقة كل دفعة بطلبها.",
    count: "عدد الدفعات: ",
    unknownCount: "غير معروف حاليًا",
    unknown: "حالة مطابقة الدفعات غير معروفة",
    failed: "تعذرت قراءة حالة الدفعات. لا يعني ذلك أن كل الدفعات مطابقة.",
    missing: "لا توجد قراءة مؤكدة بعد. لا يعني ذلك أن كل الدفعات مطابقة.",
  },
  "ar-Gulf": {
    title: "فيه دفعات غير مطابقة",
    body: "فيه دفعات للحين ما تطابقت مع الطلبات.تنتظر مراجعة المسؤول ومطابقة كل دفعة بطلبها.",
    count: "عدد الدفعات: ",
    unknownCount: "غير معروف الحين",
    unknown: "حالة مطابقة الدفعات غير معروفة",
    failed: "ما قدرنا نقرأ حالة الدفعات. هذا ما يعني إن كل الدفعات مطابقة.",
    missing: "للحين ما فيه قراءة مؤكدة. هذا ما يعني إن كل الدفعات مطابقة.",
  },
  en: {
    title: "Some payments are not matched",
    body: "There are payments that are not matched to orders yet.They wait for an administrator to review them and match each one to its order.",
    count: "Number of payments: ",
    unknownCount: "Not known right now",
    unknown: "Payment matching status is not known",
    failed:
      "The payment status could not be read. This does not mean that every payment is matched.",
    missing: "There is no confirmed reading yet. This does not mean that every payment is matched.",
  },
} as const;

const scope = { reference: "admin-a", cycle: "cycle-2" };
const admin: ReconciliationContext = { ...scope, administrator: true };
const read = (unmatched: number | "some", change = {}): ReconciliationReading => ({
  ...scope,
  status: "read",
  unmatched,
  ...change,
});
const failed: ReconciliationReading = { ...scope, status: "failed" };

const view = (
  reading?: ReconciliationReading,
  context: ReconciliationContext | undefined = admin,
  locale: SupportedLocale = "en",
) => (
  <LocaleProvider effectiveLocale={locale}>
    <ReconciliationNotice context={context} reading={reading} />
  </LocaleProvider>
);
const status = () => screen.getByRole("status").textContent;
const missingText = words.en.unknown + words.en.missing;

afterEach(cleanup);

describe.each(SUPPORTED_LOCALES)("ReconciliationNotice in %s", (locale) => {
  const text = words[locale];

  it("says what is wrong, what it waits for and how many", () => {
    render(view(read(3), admin, locale));
    expect(screen.getByRole("region", { name: text.title })).toBeVisible();
    expect(status()).toBe(`${text.title}${text.body}${text.count}3`);
  });

  it("says that the number is not known", () => {
    render(view(read("some"), admin, locale));
    expect(status()).toBe(text.title + text.body + text.count + text.unknownCount);
  });

  it("does not take a failed or a missing reading for zero", () => {
    const { rerender } = render(view(failed, admin, locale));
    expect(status()).toBe(text.unknown + text.failed);
    rerender(view(undefined, admin, locale));
    expect(status()).toBe(text.unknown + text.missing);
  });
});

describe("ReconciliationNotice", () => {
  it("has nothing to say after a trusted zero", () => {
    render(view(read(0)));
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it.each([
    ["reference", { reference: "admin-b" }],
    ["cycle", { cycle: "cycle-1" }],
  ])("ignores a late answer with another %s, a zero too", (_, change) => {
    const { rerender } = render(view(read(3)));
    rerender(view(read(7, change)));
    expect(status()).toBe(missingText);
    rerender(view(read(0, change)));
    expect(status()).toBe(missingText);
    rerender(view({ ...failed, ...change }));
    expect(status()).toBe(missingText);
  });

  it.each([
    ["reference", { reference: "admin-b" }],
    ["cycle", { cycle: "cycle-3" }],
  ])("drops the answer at once when the %s changes", (_, change) => {
    const { rerender } = render(view(read(0)));
    rerender(view(read(0), { ...admin, ...change }));
    expect(status()).toBe(missingText);
    rerender(view(read(3), { ...admin, ...change }));
    expect(status()).toBe(missingText);
  });

  it("keeps the place that is read out while answers come and go", () => {
    const { rerender } = render(view());
    const live = screen.getByRole("status");
    for (const reading of [failed, read(0), read(3)]) {
      rerender(view(reading));
      expect(screen.getByRole("status")).toBe(live);
    }
  });

  it.each([
    ["no context", undefined],
    ["a learner", { ...admin, administrator: false }],
    ["an unclear role", { ...admin, administrator: "true" as never }],
    ["no reference", { ...admin, reference: "" }],
    ["no cycle", { ...admin, cycle: "" }],
  ])("shows nothing at all with %s", (_, context) => {
    const { container } = render(
      <LocaleProvider effectiveLocale="en">
        <ReconciliationNotice
          context={context}
          reading={read(3, { reference: context?.reference, cycle: context?.cycle })}
        />
      </LocaleProvider>,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("takes everything away when the administrator context ends", () => {
    const { container, rerender } = render(view(read(3)));
    rerender(view(read(3), { ...admin, administrator: false }));
    expect(container).toBeEmptyDOMElement();
  });

  it.each([-1, 1.5, NaN, Infinity, "0", "3", null, undefined])(
    "treats a damaged number (%s) as not known",
    (unmatched) => {
      render(view(read(unmatched as never)));
      expect(status()).toBe(missingText);
    },
  );

  it("does not trust a number without a successful reading", () => {
    const { rerender } = render(view({ ...failed, unmatched: 0 } as never));
    expect(status()).toBe(words.en.unknown + words.en.failed);
    rerender(view(read(0, { status: "loading" })));
    expect(status()).toBe(missingText);
  });

  it("never shows a reference or anything extra, and offers nothing to press", () => {
    const extra = { amount: "extra-amount", person: "extra-person" };
    const { container } = render(view(read(3, extra)));
    for (const hidden of ["admin-a", "cycle-2", "extra-amount", "extra-person"]) {
      expect(container.innerHTML).not.toContain(hidden);
    }
    expect(container.querySelector("a, button, input, select, textarea, form")).toBeNull();
    expect(screen.queryByRole("img")).toBeNull();
  });
});
