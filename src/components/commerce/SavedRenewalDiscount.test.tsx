import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LOCALE_META, SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import { SavedRenewalDiscount, type SavedRenewalCredit } from "./SavedRenewalDiscount";

// Invented contexts and numbers; no real learner, code or price.
const credit: SavedRenewalCredit = { contextKey: "ctx-a", bps: 1000, payments: 3, term: "month" };
type Setup = {
  locale?: unknown;
  contextKey?: unknown;
  credit?: unknown;
  busy?: unknown;
};
function show(setup: Setup = {}) {
  const onReview = vi.fn<(contextKey: string) => void>();
  const page = (now: Setup) => (
    <SavedRenewalDiscount
      locale={("locale" in now ? now.locale : "en") as SupportedLocale}
      contextKey={("contextKey" in now ? now.contextKey : "ctx-a") as string}
      credit={("credit" in now ? now.credit : credit) as SavedRenewalCredit}
      onReview={onReview}
      busy={("busy" in now ? now.busy : false) as boolean}
    />
  );
  const view = render(page(setup));
  return {
    onReview,
    container: view.container,
    again: (next: Setup) => view.rerender(page({ ...setup, ...next })),
  };
}
/** The card's text without the direction marks Intl may add. */
const shown = (container: HTMLElement) =>
  (container.textContent ?? "").replace(/[\u200e\u200f\u061c]/g, "");
const button = () => screen.getByRole("button");

afterEach(cleanup);

describe("SavedRenewalDiscount", () => {
  it.each([
    [
      "ar-EG",
      "خصم محفوظ ليك على التجديد",
      "خصم ١٠٪ على ٣ دفعات جاية من باقتك الشهرية.",
      "دي مراجعة بس: مش بتفعّل التجديد ومش بتدفع حاجة.",
      "راجع السعر الحالي قبل الموافقة",
    ],
    [
      "ar-MSA",
      "خصم محفوظ لك على التجديد",
      "خصم ١٠٪ على ٣ دفعات قادمة من باقتك الشهرية.",
      "هذه مراجعة فقط: لا تفعّل التجديد ولا تدفع شيئًا.",
      "راجع السعر الحالي قبل الموافقة",
    ],
    [
      "ar-Gulf",
      "خصم محفوظ لك على التجديد",
      "خصم ١٠٪ على ٣ دفعات جاية من باقتك الشهرية.",
      "هذي مراجعة بس: ما تفعّل التجديد وما تدفع شي.",
      "راجع السعر الحالي قبل الموافقة",
    ],
    [
      "en",
      "A discount saved for your renewal",
      "10% off the next 3 payments of your monthly plan.",
      "This is a review only: it does not turn renewal on and takes no payment.",
      "Review the current price before agreeing",
    ],
  ] as const)(
    "shows the share, the payments left and the plan's term in %s",
    (locale, title, line, note, review) => {
      const { container, onReview } = show({ locale });
      expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent(title);
      expect(shown(container)).toContain(line);
      expect(button()).toHaveAccessibleName(review);
      expect(button()).toHaveAccessibleDescription(note);
      expect(button()).toHaveAttribute("aria-disabled", "false");
      expect(screen.getByRole("region")).toHaveAttribute("dir", LOCALE_META[locale].dir);
      expect(screen.getByRole("status")).toBeEmptyDOMElement();
      expect(onReview).not.toHaveBeenCalled();
    },
  );

  it.each([
    [1000, "10%", "١٠٪"],
    [1250, "12.5%", "١٢٫٥٪"],
    [1, "0.01%", "٠٫٠١٪"],
    [10, "0.1%", "٠٫١٪"],
    [105, "1.05%", "١٫٠٥٪"],
    [2999, "29.99%", "٢٩٫٩٩٪"],
    [5700, "57%", "٥٧٪"],
    [9999, "99.99%", "٩٩٫٩٩٪"],
  ])("writes %i basis points exactly, to two decimals at most", (bps, english, arabic) => {
    const { container, again } = show({ credit: { ...credit, bps } });
    expect(shown(container)).toContain(`${english} off the next`);
    again({ locale: "ar-EG" });
    expect(shown(container)).toContain(`خصم ${arabic} على`);
  });

  it.each([
    [
      1,
      "month",
      "the next payment of your monthly plan",
      "دفعة واحدة جاية من باقتك الشهرية",
      "دفعة واحدة قادمة",
      "دفعة وحدة جاية",
    ],
    [
      2,
      "year",
      "the next 2 payments of your yearly plan",
      "دفعتين جايين من باقتك السنوية",
      "دفعتين قادمتين",
      "دفعتين جايات",
    ],
    [
      10,
      "month",
      "the next 10 payments of your monthly plan",
      "١٠ دفعات جاية من باقتك الشهرية",
      "١٠ دفعات قادمة",
      "١٠ دفعات جاية",
    ],
    [
      11,
      "year",
      "the next 11 payments of your yearly plan",
      "١١ دفعة جاية من باقتك السنوية",
      "١١ دفعة قادمة",
      "١١ دفعة جاية",
    ],
  ] as const)(
    "counts %i payments of a %s plan in each language",
    (payments, term, english, egyptian, standard, gulf) => {
      const { container, again } = show({ credit: { ...credit, payments, term } });
      expect(shown(container)).toContain(english);
      again({ locale: "ar-EG" });
      expect(shown(container)).toContain(egyptian);
      again({ locale: "ar-MSA" });
      expect(shown(container)).toContain(standard);
      again({ locale: "ar-Gulf" });
      expect(shown(container)).toContain(gulf);
    },
  );

  it("asks for the review with the context on screen, once per press, and nothing else", () => {
    const { onReview } = show();
    fireEvent.click(button());
    expect(onReview.mock.calls).toEqual([["ctx-a"]]);
  });

  it.each(SUPPORTED_LOCALES)("stops the button while busy, and says so, in %s", (locale) => {
    const { onReview, again } = show({ locale, busy: true });
    expect(button()).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("status")).not.toBeEmptyDOMElement();
    fireEvent.click(button());
    fireEvent.click(button());
    expect(onReview).not.toHaveBeenCalled();
    again({ busy: false });
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    fireEvent.click(button());
    expect(onReview).toHaveBeenCalledExactlyOnceWith("ctx-a");
  });

  it("treats a busy flag that is not a clear no as busy", () => {
    const { onReview } = show({ busy: undefined });
    fireEvent.click(button());
    expect(onReview).not.toHaveBeenCalled();
  });

  it("hides at once when the context changes, and shows only a credit read for the new one", () => {
    const { container, again, onReview } = show();
    again({ contextKey: "ctx-b" });
    expect(container).toBeEmptyDOMElement();
    again({ contextKey: "ctx-b", credit: { ...credit, contextKey: "ctx-b", bps: 1250 } });
    expect(shown(container)).toContain("12.5% off");
    fireEvent.click(button());
    expect(onReview.mock.calls).toEqual([["ctx-b"]]);
    again({ contextKey: "ctx-a", credit: { ...credit, contextKey: "ctx-b", bps: 1250 } });
    expect(container).toBeEmptyDOMElement();
  });

  it.each<[string, Setup]>([
    ["no credit", { credit: null }],
    ["a missing credit", { credit: undefined }],
    ["a credit that is a text", { credit: "10%" }],
    ["a credit for another context", { credit: { ...credit, contextKey: "ctx-b" } }],
    ["an empty context", { contextKey: "", credit: { ...credit, contextKey: "" } }],
    ["a blank context", { contextKey: " ", credit: { ...credit, contextKey: " " } }],
    ["a context that is no text", { contextKey: 7, credit: { ...credit, contextKey: 7 } }],
    ["no share", { credit: { ...credit, bps: 0 } }],
    ["a negative share", { credit: { ...credit, bps: -100 } }],
    ["a full share", { credit: { ...credit, bps: 10000 } }],
    ["a share that is no whole number", { credit: { ...credit, bps: 12.5 } }],
    ["a share as text", { credit: { ...credit, bps: "1000" } }],
    ["a share that is no number", { credit: { ...credit, bps: Number.NaN } }],
    ["no payments left", { credit: { ...credit, payments: 0 } }],
    ["a negative count", { credit: { ...credit, payments: -1 } }],
    ["half a payment", { credit: { ...credit, payments: 1.5 } }],
    ["a count without end", { credit: { ...credit, payments: Infinity } }],
    ["a count as text", { credit: { ...credit, payments: "3" } }],
    ["a permanent term", { credit: { ...credit, term: "permanent" } }],
    ["no term", { credit: { ...credit, term: undefined } }],
    ["an unknown language", { locale: "fr" }],
    ["a language from the object's own parts", { locale: "toString" }],
  ])("shows nothing for %s", (_, setup) => {
    const { container, onReview } = show(setup);
    expect(container).toBeEmptyDOMElement();
    expect(onReview).not.toHaveBeenCalled();
  });

  it.each(SUPPORTED_LOCALES)(
    "shows no code, reference, amount or promise of payment in %s",
    (locale) => {
      const { container } = show({
        locale,
        credit: { ...credit, code: "HIDDEN-CODE", id: "credit-id", amountMinor: 4321 },
      });
      const text = shown(container);
      expect(text).not.toMatch(/HIDDEN|credit-id|ctx-a|4321|٤٣٢١|EGP|USD/);
      expect(text).not.toMatch(/applied|charged|اتطبّق|اتخصم|تم الدفع|سيُخصم/);
      expect(container.querySelector("input, a, form")).toBeNull();
      expect(screen.getAllByRole("button")).toHaveLength(1);
    },
  );
});
