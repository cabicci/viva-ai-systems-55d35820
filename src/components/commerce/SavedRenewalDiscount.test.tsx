import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "@/lib/locale/locale-context";
import { LOCALE_META, SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import {
  SavedDiscountNotice,
  SavedRenewalDiscount,
  type SavedDiscountNoticeResult,
  type SavedRenewalCredit,
} from "./SavedRenewalDiscount";

// Invented contexts, names and numbers; no real learner, plan, code or price.
const credit: SavedRenewalCredit = { contextKey: "ctx-a", bps: 1000, payments: 3, term: "month" };
type Setup = {
  locale?: unknown;
  contextKey?: unknown;
  credit?: unknown;
  planTitle?: unknown;
  recipientLabel?: unknown;
  busy?: unknown;
};
function show(setup: Setup = {}) {
  const onReview = vi.fn<(contextKey: string) => void>();
  const page = (now: Setup) => (
    <SavedRenewalDiscount
      locale={("locale" in now ? now.locale : "en") as SupportedLocale}
      contextKey={("contextKey" in now ? now.contextKey : "ctx-a") as string}
      credit={("credit" in now ? now.credit : credit) as SavedRenewalCredit}
      planTitle={("planTitle" in now ? now.planTitle : "Plan One") as string}
      recipientLabel={("recipientLabel" in now ? now.recipientLabel : "Learner One") as string}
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
      "ليك خصم محفوظ",
      "خصم ١٠٪ على ٣ دفعات لو اشتركت من جديد في نفس الباقة الشهرية.",
      "دي مراجعة بس: مش بتفعّل التجديد ومش بتدفع حاجة.",
      "راجع السعر الحالي قبل الموافقة",
      "الباقة:",
      "المستفيد:",
    ],
    [
      "ar-MSA",
      "لك خصم محفوظ",
      "خصم ١٠٪ على ٣ دفعات إن اشتركت من جديد في الباقة الشهرية نفسها.",
      "هذه مراجعة فقط: لا تفعّل التجديد ولا تدفع شيئًا.",
      "راجع السعر الحالي قبل الموافقة",
      "الباقة:",
      "المستفيد:",
    ],
    [
      "ar-Gulf",
      "لك خصم محفوظ",
      "خصم ١٠٪ على ٣ دفعات لو اشتركت من جديد في نفس الباقة الشهرية.",
      "هذي مراجعة بس: ما تفعّل التجديد وما تدفع شي.",
      "راجع السعر الحالي قبل الموافقة",
      "الباقة:",
      "المستفيد:",
    ],
    [
      "en",
      "You have a saved discount",
      "10% off 3 payments if you subscribe again to the same monthly plan.",
      "This is a review only: it does not turn renewal on and takes no payment.",
      "Review the current price before agreeing",
      "Plan:",
      "For:",
    ],
  ] as const)(
    "shows the share, the payments left and the plan's term in %s",
    (locale, title, line, note, review, plan, who) => {
      const { container, onReview } = show({ locale });
      expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent(title);
      expect(shown(container)).toContain(line);
      expect(button()).toHaveTextContent(review);
      expect(button()).toHaveAccessibleName(`${review} ${plan} Plan One ${who} Learner One`);
      expect(screen.getByRole("region")).toHaveAccessibleName(
        `${title} ${plan} Plan One ${who} Learner One`,
      );
      expect(shown(container)).toContain(`${plan} Plan One${who} Learner One`);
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
    expect(shown(container)).toContain(`${english} off 3 payments if you subscribe again`);
    again({ locale: "ar-EG" });
    expect(shown(container)).toContain(`خصم ${arabic} على`);
  });

  it.each([
    [
      1,
      "month",
      "off one payment if you subscribe again to the same monthly plan",
      "على دفعة واحدة لو اشتركت من جديد في نفس الباقة الشهرية",
      "على دفعة واحدة إن اشتركت من جديد في الباقة الشهرية نفسها",
      "على دفعة وحدة لو اشتركت من جديد في نفس الباقة الشهرية",
    ],
    [
      2,
      "year",
      "off 2 payments if you subscribe again to the same yearly plan",
      "على دفعتين لو اشتركت من جديد في نفس الباقة السنوية",
      "على دفعتين إن اشتركت من جديد في الباقة السنوية نفسها",
      "على دفعتين لو اشتركت من جديد في نفس الباقة السنوية.",
    ],
    [
      10,
      "month",
      "off 10 payments if you subscribe again to the same monthly plan",
      "على ١٠ دفعات لو اشتركت من جديد في نفس الباقة الشهرية",
      "على ١٠ دفعات إن اشتركت",
      "على ١٠ دفعات لو اشتركت",
    ],
    [
      11,
      "year",
      "off 11 payments if you subscribe again to the same yearly plan",
      "على ١١ دفعة لو اشتركت من جديد في نفس الباقة السنوية",
      "على ١١ دفعة إن اشتركت",
      "على ١١ دفعة لو اشتركت",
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
    ["no plan name", { planTitle: undefined }],
    ["an empty plan name", { planTitle: "" }],
    ["a blank plan name", { planTitle: " \n\t" }],
    ["a plan name that is no text", { planTitle: 12 }],
    ["no recipient name", { recipientLabel: null }],
    ["an empty recipient name", { recipientLabel: "" }],
    ["a blank recipient name", { recipientLabel: "\u00a0 " }],
    ["a recipient name that is no text", { recipientLabel: { name: "Learner One" } }],
    ["an unknown language", { locale: "fr" }],
    ["a language from the object's own parts", { locale: "toString" }],
  ])("shows nothing for %s", (_, setup) => {
    const { container, onReview } = show(setup);
    expect(container).toBeEmptyDOMElement();
    expect(onReview).not.toHaveBeenCalled();
  });

  it.each(SUPPORTED_LOCALES)(
    "keeps a long Arabic name whole, in its own direction and free to wrap, in %s",
    (locale) => {
      const planTitle = "مسار تجريبي طويل الاسم جدًا لاختبار العرض على الشاشات الضيقة "
        .repeat(3)
        .trim();
      const recipientLabel = "متعلمة تجريبية باسم طويل من عدة كلمات متتابعة بلا نهاية قريبة";
      const { container } = show({ locale, planTitle: `  ${planTitle} `, recipientLabel });
      const names = [...container.querySelectorAll("bdi")].map((name) => name.textContent);
      expect(names).toEqual([planTitle, recipientLabel]);
      expect(button()).toHaveAccessibleName(new RegExp(`${planTitle}.*${recipientLabel}$`));
      const card = screen.getByRole("region");
      expect(card.className).toContain("[overflow-wrap:anywhere]");
      expect(card.className).toContain("min-w-0");
      expect(button().className).toContain("whitespace-normal");
      expect(container.querySelector(".truncate, .line-clamp-1, .whitespace-nowrap")).toBeNull();
    },
  );

  it.each([
    ["ar-EG", "Plan One", "Learner One"],
    ["en", "مسار تجريبي", "متعلمة تجريبية"],
  ] as const)(
    "isolates a name written the other way from the page in %s",
    (locale, planTitle, recipientLabel) => {
      const { container } = show({ locale, planTitle, recipientLabel });
      const names = [...container.querySelectorAll("bdi")];
      expect(names.map((name) => name.textContent)).toEqual([planTitle, recipientLabel]);
      // No fixed direction on a name: the browser reads it from the name's own letters.
      for (const name of names) expect(name).not.toHaveAttribute("dir");
      expect(screen.getByRole("region")).toHaveAttribute("dir", LOCALE_META[locale].dir);
    },
  );

  it("starts the button's spoken name with the words on it", () => {
    show();
    const name = button().getAttribute("aria-labelledby") ?? "";
    const spoken = name
      .split(" ")
      .map((part) => document.getElementById(part)?.textContent ?? "")
      .join(" ");
    expect(spoken.startsWith(button().textContent ?? "missing")).toBe(true);
    expect(button()).toHaveAccessibleName(spoken);
    expect(spoken).toContain("Plan One");
    expect(spoken).toContain("Learner One");
  });

  it("follows the names of the context on screen and never keeps the old ones", () => {
    const { container, again } = show();
    again({
      contextKey: "ctx-b",
      credit: { ...credit, contextKey: "ctx-b" },
      planTitle: "Plan Two",
      recipientLabel: "Learner Two",
    });
    expect(shown(container)).toContain("Plan Two");
    expect(shown(container)).toContain("Learner Two");
    expect(shown(container)).not.toMatch(/Plan One|Learner One/);
    expect(button()).toHaveAccessibleName(/Plan Two.*Learner Two$/);
    again({ contextKey: "ctx-b", credit: { ...credit, contextKey: "ctx-b" }, planTitle: "" });
    expect(container).toBeEmptyDOMElement();
  });

  it.each(SUPPORTED_LOCALES)(
    "speaks of subscribing again and never suggests the old renewal comes back, in %s",
    (locale) => {
      const { container } = show({ locale, credit: { ...credit, payments: 2 } });
      expect(screen.getByRole("heading", { level: 2 }).textContent).not.toMatch(/renew|تجديد/i);
      const text = shown(container);
      expect(text).toMatch(/subscribe again to the same|اشتركت من جديد في/);
      expect(text).not.toMatch(/next|coming|your renewal|جاية|جايين|قادمة|باقتك|تجديدك/);
    },
  );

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

describe("SavedDiscountNotice", () => {
  const notice: SavedDiscountNoticeResult = { contextKey: "ctx-a", status: "noSaving" };
  const noticeWords = {
    "ar-EG": {
      title: "الخصم المحفوظ",
      noSaving: "الخصم ده مش بيغيّر السعر في الطلب ده، ولسه محفوظ ليك.",
      reserved: "الخصم محجوز لطلب تاني. راجع طلباتك.",
      recheck: "محتاجين نراجع الخصم قبل ما تكمّل الدفع.",
    },
    "ar-MSA": {
      title: "الخصم المحفوظ",
      noSaving: "هذا الخصم لا يغيّر السعر في هذا الطلب، وما زال محفوظًا لك.",
      reserved: "الخصم محجوز لطلب آخر. راجع طلباتك.",
      recheck: "نحتاج إلى مراجعة الخصم قبل متابعة الدفع.",
    },
    "ar-Gulf": {
      title: "الخصم المحفوظ",
      noSaving: "هذا الخصم ما يغيّر السعر في هذا الطلب، وللحين محفوظ لك.",
      reserved: "الخصم محجوز لطلب ثاني. راجع طلباتك.",
      recheck: "نحتاج نراجع الخصم قبل ما تكمّل الدفع.",
    },
    en: {
      title: "Saved discount",
      noSaving:
        "This discount does not change the price of this order, and it is still saved for you.",
      reserved: "The discount is held for another order. Check your orders.",
      recheck: "We need to review the discount before you continue to payment.",
    },
  } satisfies Record<SupportedLocale, object>;
  const states = ["noSaving", "reserved", "recheck"] as const;
  type NoticeSetup = { locale?: SupportedLocale; contextKey?: unknown; result?: unknown };
  function showNotice(setup: NoticeSetup = {}) {
    const page = (now: NoticeSetup) => (
      <LocaleProvider effectiveLocale={now.locale ?? "en"}>
        <SavedDiscountNotice
          contextKey={("contextKey" in now ? now.contextKey : "ctx-a") as string}
          result={("result" in now ? now.result : notice) as SavedDiscountNoticeResult}
        />
      </LocaleProvider>
    );
    const view = render(page(setup));
    return {
      container: view.container,
      again: (next: NoticeSetup) => view.rerender(page({ ...setup, ...next })),
    };
  }

  describe.each(SUPPORTED_LOCALES)("in %s", (locale) => {
    const text = noticeWords[locale];

    it.each(states)("words '%s' from the server's state, and nothing else", (status) => {
      const { container } = showNotice({ locale, result: { ...notice, status } });
      const card = screen.getByRole("region", { name: text.title });
      expect(card).toHaveAttribute("dir", LOCALE_META[locale].dir);
      expect(screen.getByRole("status").textContent).toBe(text[status]);
      expect(container.textContent).toBe(text.title + text[status]);
    });

    it.each(states)("shows no amount, code, promise or request to pay for '%s'", (status) => {
      const { container } = showNotice({ locale, result: { ...notice, status } });
      const shown = container.textContent ?? "";
      expect(shown).not.toMatch(/[0-9٠-٩%٪]|ctx-a|EGP|USD/);
      expect(shown).not.toMatch(/always|never|guarantee|pay now|pay again|must pay/i);
      expect(shown).not.toMatch(/دايمًا|دائمًا|أبدًا|مضمون|ادفع|لازم تدفع|يجب الدفع/);
      for (const role of ["button", "link", "textbox", "checkbox"])
        expect(screen.queryByRole(role)).toBeNull();
      expect(container.querySelector("input, a, form, button")).toBeNull();
    });
  });

  it.each<[string, NoticeSetup]>([
    ["no answer", { result: null }],
    ["a missing answer", { result: undefined }],
    ["an answer that is a text", { result: "reserved" }],
    ["an answer for another context", { result: { ...notice, contextKey: "ctx-b" } }],
    ["an answer without a context", { result: { status: "reserved" } }],
    ["an empty context", { contextKey: "", result: { ...notice, contextKey: "" } }],
    ["a blank context", { contextKey: " ", result: { ...notice, contextKey: " " } }],
    ["a context that is no text", { contextKey: 7, result: { ...notice, contextKey: 7 } }],
    ["no state", { result: { contextKey: "ctx-a" } }],
    ["a state it does not know", { result: { ...notice, status: "applied" } }],
    ["a state from the object's own parts", { result: { ...notice, status: "toString" } }],
    ["a state that is no text", { result: { ...notice, status: 1 } }],
  ])("shows nothing for %s", (_, setup) => {
    const { container } = showNotice(setup);
    expect(container).toBeEmptyDOMElement();
  });

  it("hides at once when the context changes, and shows only an answer for the new one", () => {
    const { container, again } = showNotice({ result: { ...notice, status: "reserved" } });
    expect(container.textContent).toContain(noticeWords.en.reserved);
    again({ contextKey: "ctx-b" });
    expect(container).toBeEmptyDOMElement();
    again({ contextKey: "ctx-b", result: { contextKey: "ctx-b", status: "recheck" } });
    expect(container.textContent).toBe(noticeWords.en.title + noticeWords.en.recheck);
  });

  it("ignores anything extra in the answer", () => {
    const { container } = showNotice({
      result: { ...notice, code: "HIDDEN-CODE", amountMinor: 4321, bps: 1000 },
    });
    expect(container.textContent).toBe(noticeWords.en.title + noticeWords.en.noSaving);
  });
});
