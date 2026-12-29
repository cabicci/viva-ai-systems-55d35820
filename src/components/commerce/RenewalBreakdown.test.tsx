import type { ComponentProps } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LocaleProvider } from "@/lib/locale/locale-context";
import { SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import { RenewalBreakdown, type RenewalBreakdownItem } from "./RenewalBreakdown";

afterEach(cleanup);

const words: Record<
  SupportedLocale,
  {
    title: string;
    updating: string;
    error: string;
    dueNow: string;
    later: string;
    separate: string;
    date: string;
    price: string;
    newPrice: string;
    newPriceConsent: string;
    confirmed: string;
    stopped: string;
    needsConsent: string;
    permanent: string;
  }
> = {
  "ar-EG": {
    title: "ملخص الدفع والتجديد",
    updating: "بنحدّث الملخص، استنى لحظة.",
    error: "ماقدرناش نعرض الملخص دلوقتي.",
    dueNow: "إجمالي الطلب",
    later: "التجديد بعد كده",
    separate: "مبالغ التجديد خارج إجمالي الطلب.",
    date: "موعد التجديد",
    price: "سعر التجديد",
    newPrice: "السعر الجديد",
    confirmed: "التجديد مؤكد في موعده.",
    stopped: "التجديد متوقف، ومش هيتجدد تلقائيًا.",
    needsConsent: "مش هيتجدد غير لو وافقت على سعر التجديد.",
    newPriceConsent: "مش هيتجدد غير لو وافقت على السعر الجديد.",
    permanent: "مدة الوصول: دائمة.",
  },
  "ar-MSA": {
    title: "ملخص الدفع والتجديد",
    updating: "جارٍ تحديث الملخص، يُرجى الانتظار.",
    error: "تعذّر عرض الملخص الآن.",
    dueNow: "إجمالي الطلب",
    later: "التجديد لاحقًا",
    separate: "مبالغ التجديد خارج إجمالي الطلب.",
    date: "موعد التجديد",
    price: "سعر التجديد",
    newPrice: "السعر الجديد",
    confirmed: "التجديد مؤكد في موعده.",
    stopped: "التجديد متوقف، ولن يُجدَّد تلقائيًا.",
    needsConsent: "لن يُجدَّد إلا إذا وافقت على سعر التجديد.",
    newPriceConsent: "لن يُجدَّد إلا إذا وافقت على السعر الجديد.",
    permanent: "مدة الوصول: دائمة.",
  },
  "ar-Gulf": {
    title: "ملخص الدفع والتجديد",
    updating: "نحدّث الملخص الحين، انتظر لحظة.",
    error: "ما قدرنا نعرض الملخص الحين.",
    dueNow: "إجمالي الطلب",
    later: "التجديد بعدين",
    separate: "مبالغ التجديد خارج إجمالي الطلب.",
    date: "موعد التجديد",
    price: "سعر التجديد",
    newPrice: "السعر الجديد",
    confirmed: "التجديد مؤكد في موعده.",
    stopped: "التجديد متوقف، وما راح يتجدد تلقائيًا.",
    needsConsent: "ما راح يتجدد إلا إذا وافقت على سعر التجديد.",
    newPriceConsent: "ما راح يتجدد إلا إذا وافقت على السعر الجديد.",
    permanent: "مدة الوصول: دائمة.",
  },
  en: {
    title: "Payment and renewal summary",
    updating: "Updating the summary, one moment.",
    error: "We could not show the summary right now.",
    dueNow: "Order total",
    later: "Later renewals",
    separate: "Renewal amounts are outside the order total.",
    date: "Renewal date",
    price: "Renewal price",
    newPrice: "New price",
    confirmed: "Renewal is confirmed for its date.",
    stopped: "Renewal is stopped and will not happen automatically.",
    needsConsent: "It will not renew unless you agree to the renewal price.",
    newPriceConsent: "It will not renew unless you agree to the new price.",
    permanent: "Length of access: permanent.",
  },
};

/** Invented texts, not numbers or dates, so anything calculated or reformatted would show. */
const item = (key: string, status: RenewalBreakdownItem["status"]): RenewalBreakdownItem => ({
  id: `id-${key}`,
  name: `Course ${key}`,
  priceText: `price-${key}`,
  dateText: `date-${key}`,
  status,
});
const items = [
  item("c", "confirmed"),
  item("s", "stopped"),
  item("n", "needsConsent"),
  item("p", "permanent"),
];

type Props = ComponentProps<typeof RenewalBreakdown>;
const ready: Props = { state: "ready", dueNowText: "total-now", items };

const view = (locale: SupportedLocale, props: Props) => (
  <LocaleProvider effectiveLocale={locale}>
    <RenewalBreakdown {...props} />
  </LocaleProvider>
);

/** The heading of the panel when nothing in it renews. */
const permanentTitle = {
  "ar-EG": "ملخص الدفع",
  "ar-MSA": "ملخص الدفع",
  "ar-Gulf": "ملخص الدفع",
  en: "Payment summary",
};
const region = (locale: SupportedLocale, title: string = words[locale].title) =>
  screen.getByRole("region", { name: title });

/** The text of an item from its first to its last character. */
function itemText(
  locale: SupportedLocale,
  { name, priceText, dateText, priceChanged, status }: RenewalBreakdownItem,
) {
  const w = words[locale];
  if (status === "confirmed" || status === "needsConsent") {
    const label = priceChanged ? w.newPrice : w.price;
    const consent = status === "needsConsent" && priceChanged ? w.newPriceConsent : w[status];
    return `${name}${w.date}: ${dateText}${label}: ${priceText}${consent}`;
  }
  return `${name}${w[status]}`;
}

/** Compares the whole component, so nothing from an earlier state, price or language can remain. */
function expectShown(locale: SupportedLocale, props: Props) {
  const w = words[locale];
  if (props.state !== "ready") {
    expect(region(locale).textContent).toBe(w.title + w[props.state]);
    return;
  }
  const renews = props.items.some((i) => i.status === "confirmed" || i.status === "needsConsent");
  const permanent = props.items.length > 0 && props.items.every((i) => i.status === "permanent");
  const title = permanent ? permanentTitle[locale] : w.title;
  const later = props.items.length
    ? (permanent ? "" : w.later) +
      (renews ? w.separate : "") +
      props.items.map((i) => itemText(locale, i)).join("")
    : "";
  const discounts = (props.discountLines ?? []).join("");
  expect(region(locale, title).textContent).toBe(
    `${title}${discounts}${w.dueNow}: ${props.dueNowText}${later}`,
  );
  expect(screen.queryAllByRole("listitem").map((li) => li.textContent)).toEqual(
    props.items.map((i) => itemText(locale, i)),
  );
}

describe.each(SUPPORTED_LOCALES)("renewal breakdown in %s", (locale) => {
  const w = words[locale];

  it("separates the order total from each later renewal", () => {
    render(view(locale, ready));
    expectShown(locale, ready);
    expect(screen.getByRole("status").textContent).toBe(`${w.dueNow}: total-now`);
    expect(screen.getByRole("list", { name: w.later })).toBeVisible();
    expect(screen.getByText(w.separate)).toBeVisible();
  });

  it("shows no amount and no date for a stopped or a permanent course", () => {
    render(view(locale, ready));
    for (const text of ["price-s", "date-s", "price-p", "date-p"])
      expect(region(locale)).not.toHaveTextContent(text);
  });

  it("speaks of the length of access, and never of renewing, for permanent courses alone", () => {
    const permanent = [item("p", "permanent"), item("q", "permanent")];
    const { rerender } = render(view(locale, { ...ready, items: permanent }));
    const title = permanentTitle[locale];
    const alone = region(locale, title);
    expect(alone.textContent).toBe(
      `${title}${w.dueNow}: total-nowCourse p${w.permanent}Course q${w.permanent}`,
    );
    expect(alone).not.toHaveTextContent(/renew|تجديد|يتجدد|يُجدَّد/i);
    expect(
      screen.getByRole("list", { name: locale === "en" ? "Length of access" : "مدة الوصول" }),
    ).toBeVisible();
    // One course that does renew brings the renewal wording back.
    rerender(view(locale, { ...ready, items: [...permanent, items[0]] }));
    expect(region(locale)).toHaveTextContent(w.later);
    expect(region(locale)).toHaveTextContent(w.permanent);
  });

  it("calls a renewal price new only when the parent says it changed", () => {
    const { rerender } = render(view(locale, ready));
    expect(region(locale)).not.toHaveTextContent(w.newPrice);
    const changed = items.map((i) => ({ ...i, priceChanged: true }));
    rerender(view(locale, { ...ready, items: changed }));
    expectShown(locale, { ...ready, items: changed });
    const [confirmed, stopped, consent, permanent] = screen.getAllByRole("listitem");
    for (const row of [confirmed, consent]) expect(row).toHaveTextContent(w.newPrice);
    for (const row of [stopped, permanent]) expect(row).not.toHaveTextContent(w.newPrice);
    const same = items.map((i) => ({ ...i, priceChanged: false }));
    rerender(view(locale, { ...ready, items: same }));
    expectShown(locale, ready);
  });

  it("puts the discounts once, right above the order total, and hides them with it", () => {
    const props = { ...ready, discountLines: ["discount-one", "discount-two"] };
    const { rerender } = render(view(locale, props));
    expectShown(locale, props);
    for (const state of ["updating", "error"] as const) {
      rerender(view(locale, { ...props, state }));
      expectShown(locale, { ...props, state });
    }
    rerender(view(locale, ready));
    expectShown(locale, ready);
  });

  it.each(["updating", "error"] as const)("removes the old summary while %s", (state) => {
    const { rerender } = render(view(locale, ready));
    const status = screen.getByRole("status");
    rerender(view(locale, { ...ready, state }));
    expectShown(locale, { ...ready, state });
    expect(screen.getByRole("status")).toBe(status);
    expect(region(locale)).toHaveAttribute("aria-busy", String(state === "updating"));
    const next = { ...ready, dueNowText: "total-new" };
    rerender(view(locale, next));
    expectShown(locale, next);
    expect(screen.getByRole("status")).toBe(status);
  });

  it("replaces every text when the language changes, in every state", () => {
    const { rerender } = render(view(locale, ready));
    for (const next of [...SUPPORTED_LOCALES.filter((other) => other !== locale), locale])
      for (const state of ["ready", "updating", "error"] as const) {
        rerender(view(next, { ...ready, state }));
        expectShown(next, { ...ready, state });
      }
  });
});

const statuses = ["confirmed", "stopped", "needsConsent", "permanent"] as const;
it.each(statuses.flatMap((from) => statuses.filter((to) => to !== from).map((to) => [from, to])))(
  "moves one course from %s to %s without leftovers",
  (from, to) => {
    const props = (status: (typeof statuses)[number]) => ({ ...ready, items: [item("x", status)] });
    const { rerender } = render(view("en", props(from)));
    expectShown("en", props(from));
    const row = screen.getByRole("listitem");
    rerender(view("en", props(to)));
    expectShown("en", props(to));
    expect(screen.getByRole("listitem")).toBe(row);
  },
);

it("follows added, removed, reordered and repriced courses by id, in the parent's order", () => {
  const { rerender } = render(view("en", ready));
  const row = screen.getAllByRole("listitem")[0];
  const [c, s, n, p] = items;
  const repriced = { ...c, priceText: "price-new", dateText: "date-new" };
  for (const next of [[p, n, repriced], [repriced, { ...s, id: "id-other" }], [repriced]]) {
    rerender(view("en", { ...ready, items: next }));
    expectShown("en", { ...ready, items: next });
    expect(screen.getAllByRole("listitem")[next.indexOf(repriced)]).toBe(row);
  }
  rerender(view("en", { ...ready, items: [] }));
  expectShown("en", { ...ready, items: [] });
  expect(screen.queryByRole("list")).toBeNull();
});

it("keeps two courses with the same name apart", () => {
  const same = [
    { ...item("1", "confirmed"), name: "Same name" },
    { ...item("2", "needsConsent"), name: "Same name" },
  ];
  render(view("en", { ...ready, items: same }));
  expectShown("en", { ...ready, items: same });
});

it("shows a very long name in full", () => {
  const long = { ...item("l", "confirmed"), name: "منهج Long name ".repeat(20).trim() };
  render(view("ar-EG", { ...ready, items: [long] }));
  expectShown("ar-EG", { ...ready, items: [long] });
});

it.each([
  ["ar-EG", "متاح لغاية"],
  ["ar-MSA", "متاح حتى"],
  ["ar-Gulf", "متاح لغاية"],
  ["en", "Available until"],
] as const)("shows the last day of access of a stopped course only, in %s", (locale, label) => {
  const until = items.map((i) => ({ ...i, availableUntilText: `until-${i.id}` }));
  const { rerender } = render(view(locale, { ...ready, items: until }));
  const rows = screen.getAllByRole("listitem").map((li) => li.textContent);
  expect(rows).toEqual(
    items.map((i) => itemText(locale, i) + (i.status === "stopped" ? `${label}: until-id-s` : "")),
  );
  rerender(view(locale, { state: "updating", dueNowText: "total-now", items: until }));
  expect(region(locale)).not.toHaveTextContent("until-");
  rerender(view(locale, ready));
  expect(region(locale)).not.toHaveTextContent(label);
});

it("offers no action", () => {
  render(view("en", ready));
  for (const role of ["button", "link", "checkbox", "textbox"])
    expect(screen.queryByRole(role)).toBeNull();
});

describe.each(SUPPORTED_LOCALES)("order total on the review screen in %s", (locale) => {
  const totalLabel = locale === "en" ? "Order total" : "إجمالي الطلب";
  const total = () => screen.getByRole("status").textContent;

  it.each<[string, Partial<Props>]>([
    ["no discount line", {}],
    ["a discount line", { discountLines: ["discount-one"] }],
    ["a discount line that says it does not apply", { discountLines: ["discount-not-applied"] }],
    ["nothing that renews", { items: [item("p", "permanent")] }],
    ["no items at all", { items: [] }],
  ])("always shows the order total, by that name, with %s", (_, more) => {
    render(view(locale, { ...ready, ...more }));
    expect(total()).toBe(`${totalLabel}: total-now`);
    for (const line of more.discountLines ?? []) expect(screen.getByText(line)).toBeTruthy();
  });

  it("says renewal amounts are outside the order total, only when something renews", () => {
    const outside =
      locale === "en"
        ? "Renewal amounts are outside the order total."
        : "مبالغ التجديد خارج إجمالي الطلب.";
    const { rerender } = render(view(locale, ready));
    expect(screen.getByText(outside)).toBeTruthy();
    rerender(view(locale, { ...ready, items: [item("s", "stopped"), item("p", "permanent")] }));
    expect(screen.queryByText(outside)).toBeNull();
  });

  it("does not say a payment happens or happened, in the total or the renewal note", () => {
    const { container } = render(view(locale, { ...ready, discountLines: ["discount-one"] }));
    const text = container.textContent ?? "";
    expect(text).not.toMatch(/you pay|pay now|paid|charged/i);
    expect(text).not.toMatch(/هتدفع|ستدفع|بتدفع|اتدفع|تم الدفع|اتخصم|دفعت/);
  });

  it("shows the total as given and works nothing out from the discount text", () => {
    render(view(locale, { ...ready, dueNowText: "total-as-sent", discountLines: ["was 9 now 5"] }));
    expect(total()).toBe(`${totalLabel}: total-as-sent`);
    expect(screen.getByText("was 9 now 5")).toBeTruthy();
  });
});
