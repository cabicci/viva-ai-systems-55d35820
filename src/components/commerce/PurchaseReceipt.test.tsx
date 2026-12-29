import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "@/lib/locale/locale-context";
import { SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import {
  PurchaseReceipt,
  type PurchaseReceiptData,
  type PurchaseReceiptOutcome,
  type PurchaseReceiptScope,
} from "./PurchaseReceipt";

vi.mock("@tanstack/react-router", () => ({ Link: () => null }));

const words = {
  "ar-EG": {
    paid: ["إيصال الشراء", "الدفع اتأكد.", "إجمالي المدفوع"],
    exempt: ["تأكيد الإعفاء", "الطلب ده معفي، وما اتدفعش فيه فلوس.", "الإجمالي"],
    invitation: ["تأكيد الدعوة", "الطلب ده بدعوة، وما اتدفعش فيه فلوس.", "الإجمالي"],
    labels: ["التاريخ والوقت", "مرجع الطلب"],
    items: "اختياراتك",
    beneficiary: "لمين",
  },
  "ar-MSA": {
    paid: ["إيصال الشراء", "تم تأكيد الدفع.", "إجمالي المدفوع"],
    exempt: ["تأكيد الإعفاء", "هذا الطلب معفى، ولم يُدفع فيه أي مبلغ.", "الإجمالي"],
    invitation: ["تأكيد الدعوة", "هذا الطلب بدعوة، ولم يُدفع فيه أي مبلغ.", "الإجمالي"],
    labels: ["التاريخ والوقت", "مرجع الطلب"],
    items: "اختياراتك",
    beneficiary: "المستفيد",
  },
  "ar-Gulf": {
    paid: ["إيصال الشراء", "تأكد الدفع.", "إجمالي المدفوع"],
    exempt: ["تأكيد الإعفاء", "هذا الطلب معفى، وما اندفع فيه أي مبلغ.", "الإجمالي"],
    invitation: ["تأكيد الدعوة", "هذا الطلب بدعوة، وما اندفع فيه أي مبلغ.", "الإجمالي"],
    labels: ["التاريخ والوقت", "مرجع الطلب"],
    items: "اختياراتك",
    beneficiary: "لمين",
  },
  en: {
    paid: ["Purchase receipt", "Your payment is confirmed.", "Total paid"],
    exempt: ["Exemption confirmation", "This order is exempt. No money was paid for it.", "Total"],
    invitation: [
      "Invitation confirmation",
      "This order came with an invitation. No money was paid for it.",
      "Total",
    ],
    labels: ["Date and time", "Order reference"],
    items: "Your choices",
    beneficiary: "For",
  },
} as const;

const current: PurchaseReceiptScope = {
  orderReference: "internal-order",
  context: "family-a",
  requestNumber: 2,
};
const paid: PurchaseReceiptData = {
  ...current,
  confirmed: true,
  kind: "paid",
  publicReference: "LAB-1",
  totalText: "total-text",
  dateText: "date-text",
  items: [
    { id: "id-1", name: "Course", beneficiaryName: "Child", line: "kids" },
    { id: "id-2", name: "Course" },
  ],
};

const view = (
  receipt?: PurchaseReceiptData,
  scope: PurchaseReceiptScope = current,
  locale: SupportedLocale = "en",
) => (
  <LocaleProvider effectiveLocale={locale}>
    <PurchaseReceipt current={scope} receipt={receipt} />
  </LocaleProvider>
);

afterEach(cleanup);

describe.each(SUPPORTED_LOCALES)("PurchaseReceipt in %s", (locale) => {
  it.each(["paid", "exempt", "invitation"] as const)("words a %s order", (kind) => {
    const text = words[locale];
    render(view({ ...paid, kind }, current, locale));
    const [title, note, total] = text[kind];
    const card = screen.getByRole("region", { name: title });
    expect(within(card).getByRole("heading", { level: 2, name: title })).toBeVisible();
    expect(within(card).getByText(note)).toBeVisible();
    expect(
      within(card)
        .getAllByRole("term")
        .map((t) => t.textContent),
    ).toEqual([...text.labels, total]);
    expect(
      within(card)
        .getAllByRole("definition")
        .map((d) => d.textContent),
    ).toEqual(["date-text", "LAB-1", "total-text"]);
    const rows = within(within(card).getByRole("list", { name: text.items })).getAllByRole(
      "listitem",
    );
    expect(rows.map((row) => row.textContent)).toEqual([
      `Course${text.beneficiary}: Child`,
      "Course",
    ]);
  });
});

describe("PurchaseReceipt", () => {
  it.each(["exempt", "invitation"] as const)("never calls a %s order a payment", (kind) => {
    for (const locale of SUPPORTED_LOCALES) {
      const { container, unmount } = render(view({ ...paid, kind }, current, locale));
      for (const phrase of [...words[locale].paid]) {
        expect(container.textContent).not.toContain(phrase);
      }
      unmount();
    }
  });

  it("shows nothing while waiting", () => {
    const { container, rerender } = render(view());
    expect(container).toBeEmptyDOMElement();
    rerender(view({ ...paid, confirmed: false }));
    expect(container).toBeEmptyDOMElement();
    rerender(view({ ...paid, confirmed: "true" as never }));
    expect(container).toBeEmptyDOMElement();
    rerender(view(paid));
    expect(screen.getByRole("region")).toBeVisible();
  });

  it.each([
    ["order", { orderReference: "other" }],
    ["family", { context: "family-b" }],
    ["newer request", { requestNumber: 3 }],
    ["older request", { requestNumber: 1 }],
  ])("takes the receipt away at once for another %s", (_, change) => {
    const { container, rerender } = render(view(paid));
    expect(screen.getByRole("region")).toBeVisible();
    rerender(view(paid, { ...current, ...change }));
    expect(container).toBeEmptyDOMElement();
  });

  it.each(["orderReference", "context"] as const)("does not match on an empty %s", (key) => {
    const { container } = render(view({ ...paid, [key]: "" }, { ...current, [key]: "" }));
    expect(container).toBeEmptyDOMElement();
  });

  it.each<[string, object]>([
    ["no total", { totalText: " " }],
    ["a missing total", { totalText: undefined }],
    ["no date", { dateText: "" }],
    ["no reference", { publicReference: "" }],
    ["an internal id as reference", { publicReference: "a".repeat(8) + "-b".repeat(14) }],
    ["a reference with too many digits", { publicReference: "0000-0000-0000-0000" }],
    ["a reference with other signs", { publicReference: "LAB 1" }],
    ["an unknown kind", { kind: "refund" }],
    ["a kind every object has", { kind: "toString" }],
    ["no items", { items: [] }],
    ["missing items", { items: undefined }],
    ["an item without a name", { items: [...paid.items, { id: "id-3", name: "" }] }],
    ["an item without an id", { items: [{ id: "", name: "Course" }] }],
    ["the same item twice", { items: [paid.items[0], paid.items[0]] }],
  ])("shows nothing with %s", (_, change) => {
    const { container } = render(view({ ...paid, ...change } as PurchaseReceiptData));
    expect(container).toBeEmptyDOMElement();
  });

  it("leaves out ids and anything that is not part of a receipt", () => {
    const extra = { ...paid, method: "extra-method", payer: "extra-payer" };
    const { container } = render(view(extra));
    for (const hidden of ["internal-order", "family-a", "id-1", "extra-method", "extra-payer"]) {
      expect(container.innerHTML).not.toContain(hidden);
    }
  });

  it("offers nothing to press, open or fill in", () => {
    const { container } = render(view(paid));
    expect(container.querySelector("a, button, input, select, textarea, form")).toBeNull();
  });

  it("uses the approved logos, from this site only, without reading them out", () => {
    const { container } = render(view(paid));
    const sources = [...container.querySelectorAll("img")].map((i) => i.getAttribute("src"));
    expect(sources).toEqual([
      "/brand/masaarat-logo-lockup.png",
      expect.stringMatching(/^\/brand\/.*kids.*\.png$/),
    ]);
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("keeps each ready text apart from the direction around it", () => {
    const { container } = render(view(paid, current, "ar-EG"));
    expect([...container.querySelectorAll("bdi")].map((b) => b.textContent)).toEqual([
      "Course",
      "Child",
      "Course",
      "date-text",
      "LAB-1",
      "total-text",
    ]);
  });
});

const messages = {
  "ar-EG": [
    "طلبك اتفعّل",
    "التفعيل تم، بس الإيصال مش متاح دلوقتي.",
    "فيه مبلغ تاني تحت المراجعة",
    "المبلغ ده من محاولة تانية ومسجّل عندنا. طلبك الحالي مؤكد ومش محتاج أي دفع جديد.",
  ],
  "ar-MSA": [
    "تم تفعيل طلبك",
    "تم التفعيل، لكن الإيصال غير متاح حاليًا.",
    "يوجد مبلغ آخر قيد المراجعة",
    "هذا المبلغ من محاولة أخرى ومسجَّل لدينا. طلبك الحالي مؤكد ولا يحتاج إلى أي دفع جديد.",
  ],
  "ar-Gulf": [
    "تم تفعيل طلبك",
    "التفعيل تم، لكن الإيصال مو متاح الحين.",
    "فيه مبلغ ثاني تحت المراجعة",
    "هذا المبلغ من محاولة ثانية ومسجّل عندنا. طلبك الحالي مؤكد وما يحتاج أي دفع جديد.",
  ],
  en: [
    "Your order is active",
    "It is activated, but the receipt is not available right now.",
    "Another amount is under review",
    "This amount is from another attempt and is on our records. Your current order is confirmed and needs no new payment.",
  ],
} as const;

const unavailable: PurchaseReceiptOutcome = {
  ...current,
  activated: true,
  receiptUnavailable: true,
};
const other: PurchaseReceiptOutcome = { ...current, activated: true, otherAmountInReview: true };

const withOutcome = (
  outcome: PurchaseReceiptOutcome,
  receipt?: PurchaseReceiptData,
  scope: PurchaseReceiptScope = current,
  locale: SupportedLocale = "en",
) => (
  <LocaleProvider effectiveLocale={locale}>
    <PurchaseReceipt current={scope} receipt={receipt} outcome={outcome} />
  </LocaleProvider>
);
const regions = () =>
  screen
    .queryAllByRole("region")
    .map((r) => within(r).getByRole("heading", { level: 2 }).textContent);

describe.each(SUPPORTED_LOCALES)("PurchaseReceipt with an outcome in %s", (locale) => {
  const [title, body, otherTitle, otherBody] = messages[locale];

  it("says that the order is active and the receipt is not available, and no more", () => {
    const { container } = render(withOutcome(unavailable, undefined, current, locale));
    expect(screen.getByRole("region", { name: title })).toBeVisible();
    expect(container.textContent).toBe(title + body);
  });

  it("puts the other amount in a notice of its own, after the message or the receipt", () => {
    const both = { ...unavailable, otherAmountInReview: true };
    const { container, rerender } = render(withOutcome(both, undefined, current, locale));
    expect(container.textContent).toBe(title + body + otherTitle + otherBody);
    rerender(withOutcome(other, paid, current, locale));
    expect(regions()).toEqual([words[locale].paid[0], otherTitle]);
    expect(screen.getByRole("region", { name: otherTitle })).toHaveTextContent(
      otherTitle + otherBody,
    );
  });
});

describe("PurchaseReceipt with an outcome", () => {
  const [title, , otherTitle] = messages.en;
  const receiptTitle = words.en.paid[0];
  const both = { ...unavailable, otherAmountInReview: true };

  it("keeps the receipt exactly as it was", () => {
    const { container, rerender } = render(view(paid));
    const plain = container.innerHTML;
    rerender(withOutcome(unavailable, paid));
    expect(container.innerHTML).toBe(plain);
  });

  it("waits quietly until it is told that the receipt is not available", () => {
    const { container, rerender } = render(withOutcome({ ...current, activated: true }));
    expect(container).toBeEmptyDOMElement();
    rerender(withOutcome(other));
    expect(container).toBeEmptyDOMElement();
    rerender(withOutcome(other, { ...paid, totalText: "" }));
    expect(container).toBeEmptyDOMElement();
    rerender(withOutcome(both));
    expect(regions()).toEqual([title, otherTitle]);
  });

  it("puts the message in place of an incomplete receipt, with nothing of it", () => {
    const { container } = render(withOutcome(unavailable, { ...paid, totalText: "" }));
    expect(container.textContent).toBe(messages.en[0] + messages.en[1]);
  });

  it.each([
    ["order", { orderReference: "other" }],
    ["family", { context: "family-b" }],
    ["newer request", { requestNumber: 3 }],
    ["older request", { requestNumber: 1 }],
  ])("takes everything away at once for another %s", (_, change) => {
    const { container, rerender } = render(withOutcome(both));
    expect(regions()).toEqual([title, otherTitle]);
    rerender(withOutcome(both, undefined, { ...current, ...change }));
    expect(container).toBeEmptyDOMElement();
    // An outcome from elsewhere adds nothing to a receipt that does match.
    rerender(withOutcome({ ...both, ...change }, paid));
    expect(regions()).toEqual([receiptTitle]);
    // A receipt from elsewhere puts a matching outcome in doubt.
    rerender(withOutcome(both, { ...paid, ...change }));
    expect(container).toBeEmptyDOMElement();
  });

  it.each(["orderReference", "context"] as const)("does not match on an empty %s", (key) => {
    const { container } = render(
      withOutcome({ ...both, [key]: "" }, undefined, { ...current, [key]: "" }),
    );
    expect(container).toBeEmptyDOMElement();
  });

  it.each([
    ["not activated", { activated: false }],
    ["unclear about it", { activated: "true" as never }],
    ["unclear about the receipt", { receiptUnavailable: "true" as never }],
  ])("shows nothing when the outcome is %s", (_, change) => {
    const { container } = render(withOutcome({ ...both, ...change }));
    expect(container).toBeEmptyDOMElement();
  });

  it.each([
    ["not activated", { activated: false }],
    ["unclear about the other amount", { otherAmountInReview: "true" as never }],
  ])("leaves the receipt alone when the outcome is %s", (_, change) => {
    render(withOutcome({ ...both, ...change }, paid));
    expect(regions()).toEqual([receiptTitle]);
  });

  it("shows nothing while a receipt says that the order is not final", () => {
    const { container } = render(withOutcome(both, { ...paid, confirmed: false }));
    expect(container).toBeEmptyDOMElement();
  });

  it("never shows ids, an amount or anything extra, and offers nothing to press", () => {
    const extra = { ...both, amountText: "extra-amount", attemptId: "extra-attempt" };
    const { container } = render(withOutcome(extra));
    expect(regions()).toEqual([title, otherTitle]);
    for (const hidden of ["internal-order", "family-a", "extra-amount", "extra-attempt"]) {
      expect(container.innerHTML).not.toContain(hidden);
    }
    expect(container.textContent).not.toMatch(/\d|refund/i);
    expect(container.querySelector("a, button, input, select, textarea, form")).toBeNull();
    expect(screen.queryByRole("img")).toBeNull();
    expect([...container.querySelectorAll("img")].map((i) => i.getAttribute("src"))).toEqual([
      "/brand/masaarat-logo-lockup.png",
    ]);
  });
});

describe("PurchaseReceipt net paid per item", () => {
  const netWords: Record<SupportedLocale, string> = {
    "ar-EG": "المدفوع",
    "ar-MSA": "المبلغ المدفوع",
    "ar-Gulf": "المدفوع",
    en: "Paid",
  };
  // Synthetic amounts; the receipt never reads them.
  const several: PurchaseReceiptData = {
    ...paid,
    totalText: "360 units",
    items: [
      { id: "id-1", name: "Course", beneficiaryName: "Child", netPaidText: "144 units" },
      { id: "id-2", name: "Course", netPaidText: "216 units" },
    ],
  };
  const itemLines = (container: HTMLElement) =>
    [...container.querySelectorAll("li")].map((li) =>
      [...li.querySelectorAll("p")].map((p) => p.textContent),
    );
  const count = (container: HTMLElement, text: string) =>
    (container.textContent ?? "").split(text).length - 1;

  it.each(SUPPORTED_LOCALES)(
    "shows each item's net paid once, after its beneficiary, in %s",
    (locale) => {
      const { container } = render(view(several, current, locale));
      const net = netWords[locale];
      expect(itemLines(container)).toEqual([
        ["Course", `${words[locale].beneficiary}: Child`, `${net}: 144 units`],
        ["Course", `${net}: 216 units`],
      ]);
      expect(count(container, "144 units")).toBe(1);
      expect(count(container, "216 units")).toBe(1);
      expect(count(container, "360 units")).toBe(1);
      const amounts = [...container.querySelectorAll("li bdi")].map((b) => b.textContent);
      expect(amounts).toEqual(["Course", "Child", "144 units", "Course", "216 units"]);
    },
  );

  it("leaves the item amount out of a receipt with one item: the total already says it", () => {
    const single = {
      ...several,
      items: [{ id: "id-1", name: "Course", netPaidText: "360 units" }],
    };
    const { container } = render(view(single));
    expect(itemLines(container)).toEqual([["Course"]]);
    expect(count(container, "360 units")).toBe(1);
    expect(container.textContent).not.toContain("Paid:");
  });

  it.each([
    ["left out", undefined],
    ["empty", ""],
    ["only spaces", "   "],
    ["a number", 216 as never],
    ["null", null as never],
  ])("leaves out the whole breakdown when one item's amount is %s", (_, value) => {
    const gap = {
      ...several,
      items: [several.items[0], { ...several.items[1], netPaidText: value }],
    };
    const { container } = render(view(gap));
    expect(itemLines(container)).toEqual([["Course", "For: Child"], ["Course"]]);
    expect(container.textContent).not.toContain("144");
    expect(container.textContent).not.toContain("216");
    // The receipt itself stays, with its total.
    expect(screen.getByRole("region", { name: "Purchase receipt" })).toBeInTheDocument();
    expect(count(container, "360 units")).toBe(1);
  });

  it.each(["exempt", "invitation"] as const)("never shows an item amount on %s", (kind) => {
    const { container } = render(view({ ...several, kind }));
    expect(itemLines(container)).toEqual([["Course", "For: Child"], ["Course"]]);
    expect(container.textContent).not.toMatch(/144|216|Paid/);
  });

  it.each([
    ["another account", { ...current, context: "family-b" }],
    ["another order", { ...current, orderReference: "other-order" }],
    ["another request", { ...current, requestNumber: 3 }],
  ])("shows nothing at all once the page is on %s", (_, scope) => {
    const { container, rerender } = render(view(several));
    expect(container.textContent).toContain("144 units");
    rerender(view(several, scope));
    expect(container).toBeEmptyDOMElement();
  });

  it("shows nothing at all while the receipt is not confirmed", () => {
    const { container } = render(view({ ...several, confirmed: false }));
    expect(container).toBeEmptyDOMElement();
  });

  it("does not read the amounts: texts that do not add up are shown as given", () => {
    const odd = {
      ...several,
      items: [
        { id: "id-1", name: "Course", netPaidText: "same" },
        { id: "id-2", name: "Course", netPaidText: "same" },
        { id: "id-3", name: "Course", netPaidText: "<b>-5</b>" },
      ],
    };
    const { container } = render(view(odd));
    expect(itemLines(container)).toEqual([
      ["Course", "Paid: same"],
      ["Course", "Paid: same"],
      ["Course", "Paid: <b>-5</b>"],
    ]);
    expect(container.querySelector("b")).toBeNull();
    expect(count(container, "360 units")).toBe(1);
  });

  it("adds nothing to press", () => {
    const { container } = render(view(several));
    expect(container.querySelector("a, button, input, select, textarea, form")).toBeNull();
  });
});

describe.each(SUPPORTED_LOCALES)("PurchaseReceipt reference and time labels in %s", (locale) => {
  it.each(["paid", "exempt", "invitation"] as const)(
    "names the order reference and the date and time on a %s order, values as given",
    (kind) => {
      const [time, reference] =
        locale === "en" ? ["Date and time", "Order reference"] : ["التاريخ والوقت", "مرجع الطلب"];
      render(view({ ...paid, kind, dateText: "day-and-hour-text" }, current, locale));
      const terms = screen.getAllByRole("term").map((term) => term.textContent);
      expect(terms.slice(0, 2)).toEqual([time, reference]);
      expect(terms).not.toContain(locale === "en" ? "Reference" : "الرقم المرجعي");
      expect(terms).not.toContain(locale === "en" ? "Date" : "التاريخ");
      const values = screen.getAllByRole("definition").map((value) => value.textContent);
      expect(values.slice(0, 2)).toEqual(["day-and-hour-text", "LAB-1"]);
      expect(document.body.textContent).not.toContain("internal-order");
    },
  );
});
