import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "@/lib/locale/locale-context";
import { SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import {
  PurchaseReceipt,
  type PurchaseReceiptData,
  type PurchaseReceiptScope,
} from "./PurchaseReceipt";

vi.mock("@tanstack/react-router", () => ({ Link: () => null }));

const words = {
  "ar-EG": {
    paid: ["إيصال الشراء", "الدفع اتأكد.", "إجمالي المدفوع"],
    exempt: ["تأكيد الإعفاء", "الطلب ده معفي، وما اتدفعش فيه فلوس.", "الإجمالي"],
    invitation: ["تأكيد الدعوة", "الطلب ده بدعوة، وما اتدفعش فيه فلوس.", "الإجمالي"],
    labels: ["التاريخ", "الرقم المرجعي"],
    items: "اختياراتك",
    beneficiary: "لمين",
  },
  "ar-MSA": {
    paid: ["إيصال الشراء", "تم تأكيد الدفع.", "إجمالي المدفوع"],
    exempt: ["تأكيد الإعفاء", "هذا الطلب معفى، ولم يُدفع فيه أي مبلغ.", "الإجمالي"],
    invitation: ["تأكيد الدعوة", "هذا الطلب بدعوة، ولم يُدفع فيه أي مبلغ.", "الإجمالي"],
    labels: ["التاريخ", "الرقم المرجعي"],
    items: "اختياراتك",
    beneficiary: "المستفيد",
  },
  "ar-Gulf": {
    paid: ["إيصال الشراء", "تأكد الدفع.", "إجمالي المدفوع"],
    exempt: ["تأكيد الإعفاء", "هذا الطلب معفى، وما اندفع فيه أي مبلغ.", "الإجمالي"],
    invitation: ["تأكيد الدعوة", "هذا الطلب بدعوة، وما اندفع فيه أي مبلغ.", "الإجمالي"],
    labels: ["التاريخ", "الرقم المرجعي"],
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
    labels: ["Date", "Reference"],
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
