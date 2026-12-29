import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "@/lib/locale/locale-context";
import { LOCALE_META, SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import { ChosenOffer, type ChosenOfferData, type ChosenOfferItem } from "./ChosenOffer";

const words = {
  "ar-EG": {
    review: "اقرا التفاصيل قبل ما تأكد. الدفع خطوة تانية بعد التأكيد.",
    title: "راجع اختيارك",
    back: "ارجع لاختياراتك",
    item: ["لمين", "المدة", "الموعد", "قبل الخصم", "بعد الخصم", "السعر"],
    dueToday: "إجمالي النهارده",
    changed: "العرض اتغير. راجع الملخص الجديد قبل ما تأكد.",
    seen: "راجعت الملخص الجديد",
    confirm: "أكّد اختيارك",
    confirmExempt: "أكّد من غير دفع",
    exempt: "إعفاء كامل: مش مطلوب منك دفع ولا وسيلة دفع.",
    pending: "اختيارك تحت المراجعة. مش محتاج تأكده تاني.",
    unavailable: "ماقدرناش نعرض اختيارك دلوقتي. ارجع لاختياراتك.",
    confirming: "بنبعت تأكيدك، استنى لحظة.",
    refused: "التأكيد ما اتقبلش. راجع اختيارك قبل ما تأكد تاني.",
  },
  "ar-MSA": {
    review: "اقرأ التفاصيل قبل التأكيد. الدفع خطوة لاحقة بعد التأكيد.",
    title: "راجع اختيارك",
    back: "العودة إلى اختياراتك",
    item: ["المستفيد", "المدة", "الموعد", "قبل الخصم", "بعد الخصم", "السعر"],
    dueToday: "إجمالي اليوم",
    changed: "تغيّر العرض. راجع الملخص الجديد قبل التأكيد.",
    seen: "راجعتُ الملخص الجديد",
    confirm: "تأكيد اختيارك",
    confirmExempt: "تأكيد دون دفع",
    exempt: "إعفاء كامل: لا يُطلب منك دفع ولا وسيلة دفع.",
    pending: "اختيارك قيد المراجعة. لا حاجة إلى تأكيده مرة أخرى.",
    unavailable: "تعذّر عرض اختيارك الآن. عُد إلى اختياراتك.",
    confirming: "جارٍ إرسال تأكيدك، يُرجى الانتظار.",
    refused: "لم يُقبل التأكيد. راجع اختيارك قبل التأكيد مرة أخرى.",
  },
  "ar-Gulf": {
    review: "اقرأ التفاصيل قبل ما تأكد. الدفع خطوة ثانية بعد التأكيد.",
    title: "راجع اختيارك",
    back: "ارجع لاختياراتك",
    item: ["لمين", "المدة", "الموعد", "قبل الخصم", "بعد الخصم", "السعر"],
    dueToday: "إجمالي اليوم",
    changed: "العرض تغيّر. راجع الملخص الجديد قبل ما تأكد.",
    seen: "راجعت الملخص الجديد",
    confirm: "أكّد اختيارك",
    confirmExempt: "أكّد من دون دفع",
    exempt: "إعفاء كامل: ما ينطلب منك دفع ولا وسيلة دفع.",
    pending: "اختيارك تحت المراجعة. ما يحتاج تأكده مرة ثانية.",
    unavailable: "ما قدرنا نعرض اختيارك الحين. ارجع لاختياراتك.",
    confirming: "نرسل تأكيدك، انتظر لحظة.",
    refused: "التأكيد ما انقبل. راجع اختيارك قبل ما تأكد مرة ثانية.",
  },
  en: {
    review: "Read the details before you confirm. Payment is a separate step after that.",
    title: "Review your choice",
    back: "Back to your choices",
    item: ["For", "Duration", "Date", "Before discount", "After discount", "Price"],
    dueToday: "Total today",
    changed: "The offer has changed. Review the new summary before you confirm.",
    seen: "I have reviewed the new summary",
    confirm: "Confirm your choice",
    confirmExempt: "Confirm without payment",
    exempt: "Full exemption: no payment and no payment method is needed.",
    pending: "Your choice is under review. There is no need to confirm it again.",
    unavailable: "We could not show your choice right now. Go back to your choices.",
    confirming: "Sending your confirmation, one moment.",
    refused: "The confirmation was not accepted. Review your choice before confirming again.",
  },
} as const;
/** What CheckoutStep says on its own; this step comes before all of it. */
const paymentWords =
  /choose a payment method|Complete checkout|packages|اختر وسيلة الدفع|إتمام الدفع|الباقات/i;
const success = /success|thank|paid|activated|نجح|نجاح|تم الدفع|مبروك|شكر/i;

type Shown = Exclude<ChosenOfferData, { status: "unavailable" }>;
const item = (key: string, more: Partial<ChosenOfferItem> = {}): ChosenOfferItem => ({
  id: `id-${key}`,
  name: `Name ${key}`,
  durationText: `duration-${key}`,
  dateText: `date-${key}`,
  priceText: `after-${key}`,
  ...more,
});
const base: Shown = {
  status: "review",
  reference: "r1",
  items: [item("a", { priceBeforeText: "before-a" }), item("b", { beneficiaryName: "Child" })],
  dueTodayText: "total",
};
const unavailable: ChosenOfferData = { status: "unavailable" };

let settle: { resolve: () => void; reject: () => void }[];
const onConfirm = vi.fn(
  (_: string) =>
    new Promise<void>((resolve, reject) =>
      settle.push({ resolve, reject: () => reject(new Error("no")) }),
    ),
);
function Page({ offer }: { offer: ChosenOfferData }) {
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={opener} onClick={() => setOpen(true)}>
        opener
      </button>
      <ChosenOffer
        offer={offer}
        open={open}
        onOpenChange={setOpen}
        returnFocusRef={opener}
        onConfirm={onConfirm}
      />
    </>
  );
}
const view = (offer: ChosenOfferData, locale: SupportedLocale = "en") => (
  <LocaleProvider effectiveLocale={locale}>
    <Page offer={offer} />
  </LocaleProvider>
);
/** Opens the review and returns a way to send another offer from the parent. */
const start = (offer: ChosenOfferData = base, locale: SupportedLocale = "en") => {
  const { rerender } = render(view(offer, locale));
  fireEvent.click(screen.getByText("opener"));
  return (next: ChosenOfferData) => rerender(view(next, locale));
};
const dialog = () => screen.getByRole("dialog");
const button = (name: string) => within(dialog()).getByRole("button", { name });
/** The first of the two ways out; the corner button may carry the same name. */
const back = (locale: SupportedLocale = "en") =>
  within(dialog()).getAllByRole("button", { name: words[locale].back })[0];
const confirm = (locale: SupportedLocale = "en") => button(words[locale].confirm);
const expectBlocked = (element: HTMLElement) => {
  expect(element).toHaveAttribute("aria-disabled", "true");
  const calls = onConfirm.mock.calls.length;
  fireEvent.click(element);
  expect(onConfirm).toHaveBeenCalledTimes(calls);
};

beforeEach(() => {
  vi.clearAllMocks();
  settle = [];
});
afterEach(cleanup);

describe.each(SUPPORTED_LOCALES)("chosen offer in %s", (locale) => {
  const text = words[locale];

  it("shows the ready texts of every item and asks once to confirm", async () => {
    start(base, locale);
    const [who, duration, date, before, after, price] = text.item;
    expect(dialog()).toHaveAttribute("dir", LOCALE_META[locale].dir);
    expect(dialog()).toHaveAccessibleName(text.title);
    expect(dialog()).toHaveAccessibleDescription(text.review);
    expect(dialog()).not.toHaveTextContent(paymentWords);
    expect(within(dialog()).getAllByRole("button", { name: text.back })).toHaveLength(2);
    expect(
      within(dialog())
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual([
      `Name a${duration}: duration-a${date}: date-a${before}: before-a${after}: after-a`,
      `Name b${who}: Child${duration}: duration-b${date}: date-b${price}: after-b`,
    ]);
    expect(dialog()).toHaveTextContent(`${text.dueToday}: total`);
    expect(onConfirm).not.toHaveBeenCalled();

    fireEvent.click(confirm(locale));
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith("r1");
    expect(within(dialog()).getByRole("status")).toHaveTextContent(text.confirming);
    await act(async () => settle[0].resolve());
    expect(dialog()).toHaveAccessibleDescription(text.pending);
    expect(within(dialog()).getByRole("status")).toHaveTextContent(text.pending);
    expect(dialog()).not.toHaveTextContent(success);
    expect(within(dialog()).queryByRole("button", { name: text.confirm })).toBeNull();
  });

  it("asks for another look when the offer changes", () => {
    const send = start(base, locale);
    expect(dialog()).not.toHaveTextContent(text.changed);
    send({ ...base, reference: "r2", dueTodayText: "total-new" });
    expect(within(dialog()).getByRole("status")).toHaveTextContent(text.changed);
    expectBlocked(confirm(locale));
    fireEvent.click(within(dialog()).getByRole("checkbox", { name: text.seen }));
    fireEvent.click(confirm(locale));
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith("r2");
  });

  it("never mentions a payment method to someone who is exempt", async () => {
    start({ ...base, status: "exempt" }, locale);
    expect(dialog()).toHaveAccessibleDescription(text.exempt);
    expect(dialog()).not.toHaveTextContent(paymentWords);
    fireEvent.click(button(text.confirmExempt));
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith("r1");
    await act(async () => settle[0].resolve());
    expect(dialog()).toHaveAccessibleDescription(text.pending);
    expect(dialog()).not.toHaveTextContent(success);
  });

  it("offers nothing to confirm while under review or unavailable", () => {
    const send = start({ ...base, status: "pending" }, locale);
    expect(dialog()).toHaveAccessibleDescription(text.pending);
    expect(dialog()).toHaveTextContent("Name a");
    expect(back(locale)).toBeEnabled();
    expect(within(dialog()).queryByRole("button", { name: text.confirm })).toBeNull();
    send(unavailable);
    expect(dialog()).toHaveAccessibleDescription(text.unavailable);
    expect(dialog()).not.toHaveTextContent(/Name|total/);
    expect(within(dialog()).queryByRole("button", { name: text.confirm })).toBeNull();
    expect(dialog()).not.toHaveTextContent(paymentWords);
  });

  it("says when the confirmation was refused and lets the learner decide again", async () => {
    start(base, locale);
    fireEvent.click(confirm(locale));
    await act(async () => settle[0].reject());
    expect(within(dialog()).getByRole("alert")).toHaveTextContent(text.refused);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    fireEvent.click(confirm(locale));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(onConfirm).toHaveBeenCalledTimes(2);
  });
});

it("sends one confirmation for a double click and for clicks while waiting", async () => {
  start();
  const target = confirm();
  act(() => {
    target.click();
    target.click();
  });
  expectBlocked(target);
  expect(onConfirm).toHaveBeenCalledTimes(1);
  // It cannot be left half way either.
  expect(back()).toBeDisabled();
  fireEvent.keyDown(dialog(), { key: "Escape" });
  expect(dialog()).toBeVisible();
});

it("never confirms one reference twice, even after leaving and coming back", async () => {
  const send = start();
  fireEvent.click(confirm());
  await act(async () => settle[0].resolve());
  fireEvent.click(back());
  fireEvent.click(screen.getByText("opener"));
  expect(within(dialog()).queryByRole("button", { name: words.en.confirm })).toBeNull();

  send({ ...base, reference: "r2" });
  fireEvent.click(within(dialog()).getByRole("checkbox"));
  fireEvent.click(confirm());
  expect(onConfirm.mock.calls).toEqual([["r1"], ["r2"]]);
  await act(async () => settle[1].resolve());
  send(base);
  expect(within(dialog()).queryByRole("button", { name: words.en.confirm })).toBeNull();
});

it("holds back a newer offer until the first confirmation has settled", async () => {
  const send = start();
  fireEvent.click(confirm());
  send({ ...base, reference: "r2" });
  expect(within(dialog()).getByRole("checkbox")).toBeDisabled();
  expectBlocked(confirm());
  await act(async () => settle[0].reject());
  // The refusal was about the older offer.
  expect(screen.queryByRole("alert")).toBeNull();
  expectBlocked(confirm());
  fireEvent.click(within(dialog()).getByRole("checkbox"));
  fireEvent.click(confirm());
  expect(onConfirm).toHaveBeenLastCalledWith("r2");
});

it.each<[string, Partial<Shown>]>([
  ["amount", { dueTodayText: "total-new" }],
  ["item", { items: [base.items[0]] }],
  ["date", { items: [{ ...base.items[0], dateText: "date-new" }, base.items[1]] }],
  ["beneficiary", { items: [base.items[0], { ...base.items[1], beneficiaryName: "Other" }] }],
  ["kind", { status: "exempt" }],
])("asks for another look at a new %s under the same reference", (_, more) => {
  const send = start();
  send({ ...base, ...more });
  const target = button(more.status ? words.en.confirmExempt : words.en.confirm);
  expectBlocked(target);
  fireEvent.click(within(dialog()).getByRole("checkbox"));
  expect(target).toHaveAttribute("aria-disabled", "false");
  // One look is for one version only.
  send({ ...base, ...more, reference: "r3" });
  expect(within(dialog()).getByRole("checkbox")).not.toBeChecked();
  expectBlocked(target);
});

it("asks for a look at once when the parent says the offer had already changed", () => {
  start({ ...base, changed: true });
  expectBlocked(confirm());
  fireEvent.click(within(dialog()).getByRole("checkbox"));
  fireEvent.click(confirm());
  expect(onConfirm).toHaveBeenCalledTimes(1);
});

it("does not call the first offer a change after it could not be shown", () => {
  const send = start(unavailable);
  send(base);
  expect(within(dialog()).queryByRole("checkbox")).toBeNull();
  send(unavailable);
  send({ ...base, reference: "r2" });
  expectBlocked(confirm());
});

describe("another look within one opening", () => {
  const A = base;
  const B: Shown = { ...base, reference: "r2", dueTodayText: "total-b" };
  const C: Shown = { ...base, reference: "r3", dueTodayText: "total-c" };
  const box = () => within(dialog()).getByRole("checkbox");

  it("is asked for when A comes back after B", () => {
    const send = start(A);
    send(B);
    send(A);
    expect(within(dialog()).getByRole("status")).toHaveTextContent(words.en.changed);
    expectBlocked(confirm());
    fireEvent.click(box());
    fireEvent.click(confirm());
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith("r1");
  });

  it("is asked for when B comes back after C, though B had been looked at", () => {
    const send = start(A);
    send(B);
    fireEvent.click(box());
    expect(confirm()).toHaveAttribute("aria-disabled", "false");
    send(C);
    expectBlocked(confirm());
    send(B);
    expect(box()).not.toBeChecked();
    expectBlocked(confirm());
    fireEvent.click(box());
    fireEvent.click(confirm());
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith("r2");
  });

  it("is asked for when only the beneficiary changes and comes back", () => {
    const other = { ...A, items: [A.items[0], { ...A.items[1], beneficiaryName: "Other" }] };
    const send = start(A);
    send(other);
    expectBlocked(confirm());
    fireEvent.click(box());
    send(A);
    expect(box()).not.toBeChecked();
    expectBlocked(confirm());
  });

  it("is asked for when the same offer returns after it could not be shown", () => {
    const send = start(A);
    send(unavailable);
    send(A);
    expectBlocked(confirm());
  });

  it("is not asked for, or taken back, when the parent only draws the same offer again", () => {
    // New objects, another key order and empty extras; nothing the learner can see.
    const again = (): Shown => ({
      ...B,
      items: B.items.map(({ id, name, ...rest }) => ({
        ...rest,
        beneficiaryName: rest.beneficiaryName ?? "",
        name,
        id,
      })),
    });
    const send = start(B);
    send(again());
    expect(within(dialog()).queryByRole("checkbox")).toBeNull();
    send(A);
    send(B);
    fireEvent.click(box());
    send(again());
    send({ ...again(), changed: true });
    expect(box()).toBeChecked();
    fireEvent.click(confirm());
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith("r2");
  });

  it("stays asked for when the parent drops its own flag", () => {
    const send = start(A);
    send({ ...A, changed: true });
    send(A);
    expectBlocked(confirm());
  });

  it("starts over with the next opening", () => {
    const send = start(A);
    send(B);
    fireEvent.click(back());
    fireEvent.click(screen.getByText("opener"));
    expect(within(dialog()).queryByRole("checkbox")).toBeNull();
    fireEvent.click(confirm());
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith("r2");
  });

  it("does not bring an old refusal back with the offer", async () => {
    const send = start(A);
    fireEvent.click(confirm());
    await act(async () => settle[0].reject());
    expect(within(dialog()).getByRole("alert")).toBeVisible();
    send(B);
    send(A);
    expect(screen.queryByRole("alert")).toBeNull();
    expectBlocked(confirm());
  });

  it("cannot be used to confirm a reference again after it was sent", async () => {
    const send = start(A);
    fireEvent.click(confirm());
    send(B);
    send(A);
    expect(confirm()).toHaveAttribute("aria-disabled", "true");
    await act(async () => settle[0].resolve());
    expect(within(dialog()).queryByRole("button", { name: words.en.confirm })).toBeNull();
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("is kept when only the language of the page changes", () => {
    const { rerender } = render(view(A));
    fireEvent.click(screen.getByText("opener"));
    rerender(view(B));
    fireEvent.click(box());
    rerender(view(B, "ar-EG"));
    expect(box()).toBeChecked();
    expect(dialog()).toHaveAccessibleName(words["ar-EG"].title);
    fireEvent.click(confirm("ar-EG"));
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith("r2");
  });
});

it("keeps two items with the same name apart and in the parent's order", () => {
  const same = [item("1", { name: "Same" }), item("2", { name: "Same" })];
  const send = start({ ...base, items: same });
  const [first] = within(dialog()).getAllByRole("listitem");
  send({ ...base, items: [...same].reverse() });
  const rows = within(dialog()).getAllByRole("listitem");
  expect(rows[1]).toBe(first);
  expect(rows[0]).toHaveTextContent("after-2");
});

describe("focus", () => {
  const heading = () => within(dialog()).getByRole("heading", { name: "What you chose" });

  it("starts on the summary, not on the confirmation", () => {
    start();
    expect(heading()).toHaveFocus();
  });

  it.each([
    ["the back button", () => fireEvent.click(back())],
    ["Escape", () => fireEvent.keyDown(dialog(), { key: "Escape" })],
  ])("returns to the opener with %s", async (_, leave) => {
    for (const offer of [base, { ...base, status: "exempt" } as const]) {
      start(offer);
      leave();
      expect(screen.queryByRole("dialog")).toBeNull();
      await waitFor(() => expect(screen.getByText("opener")).toHaveFocus());
      cleanup();
    }
  });

  it("stays on the confirmation when the offer changes, and inside when the state does", async () => {
    const send = start();
    confirm().focus();
    send({ ...base, reference: "r2" });
    expect(confirm()).toHaveFocus();
    for (const offer of [{ ...base, status: "pending" } as const, base]) {
      send(offer);
      // Longer than the moment in which a closing dialog gives the focus back.
      await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
      expect(heading()).toHaveFocus();
    }
  });
});

it("asks for no contact, account or payment details", () => {
  start();
  expect(dialog().querySelector("input, select, textarea, a, form, iframe")).toBeNull();
});

const discounted = {
  ...base.items[0],
  priceBeforeText: "200 EGP",
  priceText: "144 EGP",
  bundleDiscountText: "40 EGP",
  couponDiscountText: "16 EGP",
  renewalPriceText: "160 EGP per month",
};
const review = (changes: Partial<ChosenOfferItem> = {}): Shown => ({
  ...base,
  items: [{ ...discounted, ...changes }, base.items[1]],
});

it.each(["bundleDiscountText", "couponDiscountText", "renewalPriceText"] as const)(
  "requires fresh confirmation for a change to %s, even after it returns",
  (field) => {
    const send = start(review());
    send(review({ [field]: "  " + discounted[field] + "  " }));
    expect(within(dialog()).queryByRole("checkbox")).toBeNull();
    send(review({ [field]: "Updated terms" }));
    expectBlocked(confirm());
    fireEvent.click(confirm());
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.click(within(dialog()).getByRole("checkbox"));
    send(review());
    expectBlocked(confirm());
    expect(within(dialog()).getByRole("checkbox")).not.toBeChecked();
  },
);

it("shows savings after the final price only for the intended beneficiary", () => {
  start(review());
  const [first, second] = within(dialog()).getAllByRole("listitem");
  expect(first.textContent).toMatch(/144 EGP.*40 EGP.*16 EGP.*160 EGP per month/);
  expect(within(dialog()).getAllByText("160 EGP per month")).toHaveLength(1);
  expect(second.textContent).not.toMatch(/Bundle discount|Coupon discount|Renewal price/);
});

it("never displays renewal terms on an exempt offer even with stale data", () => {
  start({ ...review({ priceText: "0" }), status: "exempt", dueTodayText: "0" });
  expect(dialog().textContent).not.toMatch(/Renewal price|160 EGP per month/);
});

it("omits unsupported savings when the original price is missing", () => {
  start(review({ priceBeforeText: undefined, renewalPriceText: undefined }));
  expect(dialog().textContent).not.toMatch(/Bundle discount|Coupon discount|Renewal price/);
});

describe("ChosenOffer owned exclusions", () => {
  const ownedWords = {
    "ar-EG": {
      title: "اتشال من طلبك",
      owned: "المنهج عندك بالفعل",
      by: (name: string) => `المنهج عند ${name} بالفعل`,
      bundle: "خصم التجميع اتغيّر بعد اللي اتشال. الإجمالي اللي تحت هو الجديد.",
    },
    "ar-MSA": {
      title: "أُزيل من طلبك",
      owned: "المنهج لديك بالفعل",
      by: (name: string) => `المنهج لدى ${name} بالفعل`,
      bundle: "تغيّر خصم التجميع بعد الإزالة. الإجمالي أدناه هو الجديد.",
    },
    "ar-Gulf": {
      title: "انشال من طلبك",
      owned: "المنهج عندك بالفعل",
      by: (name: string) => `المنهج عند ${name} بالفعل`,
      bundle: "خصم التجميع تغيّر بعد اللي انشال. الإجمالي اللي تحت هو الجديد.",
    },
    en: {
      title: "Removed from your order",
      owned: "You already have this curriculum",
      by: (name: string) => `${name} already has this curriculum`,
      bundle: "The bundle discount changed after the removal. The total below is the new one.",
    },
  } as const;

  // Invented names; nothing here is a real learner or order.
  const mine = { id: "x-1", name: "Owned course" };
  const childs = { id: "x-2", name: "Owned course", beneficiaryName: "Child" };
  const withOwned: Shown = { ...base, excludedItems: [mine, childs], bundleChanged: true };
  const box = () => within(dialog()).getByRole("checkbox");
  const removed = () =>
    within(within(dialog()).getByRole("list", { name: ownedWords.en.title }))
      .getAllByRole("listitem")
      .map((li) => li.textContent);

  it.each(SUPPORTED_LOCALES)(
    "names what was removed and why, before the total, in %s",
    (locale) => {
      start(withOwned, locale);
      const text = ownedWords[locale];
      const list = within(dialog()).getByRole("list", { name: text.title });
      expect(
        within(list)
          .getAllByRole("listitem")
          .map((li) => li.textContent),
      ).toEqual([`Owned course: ${text.owned}`, `Owned course: ${text.by("Child")}`]);
      expect(within(dialog()).getByText(text.bundle)).toBeInTheDocument();
      // No price for what was removed, and it comes before today's total.
      expect(list.textContent).not.toMatch(/before-|after-|total/);
      const total = within(dialog()).getByText("total");
      expect(list.compareDocumentPosition(total) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(list.querySelector("a, button, input")).toBeNull();
    },
  );

  it("asks for a look from the first offer that removed something", () => {
    start({ ...base, excludedItems: [mine] });
    expect(within(dialog()).getByRole("status")).toHaveTextContent(words.en.changed);
    expect(box()).not.toBeChecked();
    expectBlocked(confirm());
    fireEvent.click(box());
    fireEvent.click(confirm());
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith("r1");
  });

  it("asks again when the removed list changes under the same reference", () => {
    const send = start({ ...base, excludedItems: [mine] });
    fireEvent.click(box());
    expect(confirm()).toHaveAttribute("aria-disabled", "false");
    send({ ...base, excludedItems: [mine, childs] });
    expect(box()).not.toBeChecked();
    expectBlocked(confirm());
    expect(removed()).toHaveLength(2);
  });

  it.each<[string, Shown]>([
    [
      "the beneficiary of a removed item",
      { ...base, excludedItems: [{ ...mine, beneficiaryName: "Child" }] },
    ],
    ["the name of a removed item", { ...base, excludedItems: [{ ...mine, name: "Other course" }] }],
    ["the server's word on the bundle", { ...base, excludedItems: [mine], bundleChanged: true }],
  ])("asks again when %s changes under the same reference", (_, next) => {
    const send = start({ ...base, excludedItems: [mine] });
    fireEvent.click(box());
    send(next);
    expect(box()).not.toBeChecked();
    expectBlocked(confirm());
    fireEvent.click(box());
    fireEvent.click(confirm());
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith("r1");
  });

  it("does not ask again when the same removal arrives in a new object", () => {
    const send = start({ ...base, excludedItems: [mine], bundleChanged: true });
    fireEvent.click(box());
    send({ ...base, excludedItems: [{ ...mine }], bundleChanged: true });
    expect(box()).toBeChecked();
    expect(confirm()).toHaveAttribute("aria-disabled", "false");
  });

  it("shows the changed bundle only on the server's word", () => {
    const send = start({ ...base, excludedItems: [mine] });
    expect(dialog().textContent).not.toContain(ownedWords.en.bundle);
    for (const value of ["true", 1, null, false]) {
      send({ ...base, excludedItems: [mine], bundleChanged: value as never });
      expect(dialog().textContent).not.toContain(ownedWords.en.bundle);
    }
    send({ ...base, excludedItems: [mine], bundleChanged: true });
    expect(dialog().textContent?.split(ownedWords.en.bundle)).toHaveLength(2);
  });

  it("stays as it was without removals: no section and no forced look", () => {
    start({ ...base, excludedItems: [] });
    expect(dialog().textContent).not.toContain(ownedWords.en.title);
    expect(within(dialog()).queryByRole("checkbox")).toBeNull();
    expect(confirm()).toHaveAttribute("aria-disabled", "false");
  });

  it("leaves out removed entries that have no name or id, and trims the rest", () => {
    start({
      ...base,
      excludedItems: [
        { id: "", name: "No id" },
        { id: "x-3", name: "   " },
        { id: "x-4", name: "  Kept  ", beneficiaryName: "  " },
        null as never,
      ],
    });
    expect(removed()).toEqual([`Kept: ${ownedWords.en.owned}`]);
  });

  it("says nothing of removals once the offer is pending", () => {
    start({ ...withOwned, status: "pending" });
    expect(dialog().textContent).not.toContain(ownedWords.en.title);
    expect(dialog().textContent).not.toContain(ownedWords.en.bundle);
    expect(within(dialog()).queryByRole("checkbox")).toBeNull();
  });

  it("shows removals on an exempt offer too, and still asks for the look", () => {
    start({ ...base, status: "exempt", excludedItems: [childs] });
    expect(removed()).toEqual([`Owned course: ${ownedWords.en.by("Child")}`]);
    expectBlocked(button(words.en.confirmExempt));
    fireEvent.click(box());
    fireEvent.click(button(words.en.confirmExempt));
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith("r1");
  });
});

describe("ChosenOffer offer end", () => {
  const endWords = {
    "ar-EG": "العرض ده ساري لحد",
    "ar-MSA": "هذا العرض سارٍ حتى",
    "ar-Gulf": "هالعرض ساري لين",
    en: "This offer is open until",
  } as const;
  // An invented ready text; the component never reads it as a date.
  const end = "end-text UTC";
  const timed: Shown = { ...base, expiresText: end };
  const box = () => within(dialog()).getByRole("checkbox");
  const endLine = (locale: SupportedLocale = "en") =>
    within(dialog()).queryByText((_, node) => node?.textContent === `${endWords[locale]}: ${end}`);

  it.each(SUPPORTED_LOCALES)(
    "says when a temporary offer ends, beside the total, in %s",
    (locale) => {
      start(timed, locale);
      const line = endLine(locale);
      expect(line).toBeInTheDocument();
      expect(line?.tagName).toBe("P");
      expect(line?.querySelector("bdi")).toHaveTextContent(end);
      const total = within(dialog()).getByText("total").closest("p");
      expect(line?.parentElement).toBe(total?.parentElement);
      expect(total?.nextElementSibling).toBe(line);
      // Read before confirming, without an extra step.
      expect(confirm(locale)).toHaveAttribute("aria-disabled", "false");
      expect(within(dialog()).queryByRole("checkbox")).toBeNull();
    },
  );

  it.each(SUPPORTED_LOCALES)("says it for a full exemption too in %s", (locale) => {
    start({ ...timed, status: "exempt" }, locale);
    expect(endLine(locale)).toBeInTheDocument();
    expect(button(words[locale].confirmExempt)).toHaveAttribute("aria-disabled", "false");
  });

  it("keeps it apart from the study dates of the items", () => {
    start(timed);
    expect(within(dialog()).getByText("date-a")).toBeInTheDocument();
    expect(within(dialog()).getByText("date-b")).toBeInTheDocument();
    expect(endLine()?.closest("li")).toBeNull();
    expect(within(dialog()).getAllByText(end)).toHaveLength(1);
    expect(endWords.en).toMatch(/offer/i);
    for (const locale of ["ar-EG", "ar-MSA", "ar-Gulf"] as const) {
      expect(endWords[locale]).toMatch(/عرض/);
    }
  });

  it.each([
    ["no text", {}],
    ["a blank text", { expiresText: "   " }],
    ["a text that is not text", { expiresText: 5 as unknown as string }],
  ])("shows no end line with %s", (_, more) => {
    start({ ...base, ...more });
    expect(within(dialog()).queryByText(new RegExp(endWords.en))).toBeNull();
    expect(confirm()).toHaveAttribute("aria-disabled", "false");
  });

  it("shows no end line while the offer waits or cannot be shown", () => {
    const send = start({ ...timed, status: "pending" });
    expect(within(dialog()).queryByText(new RegExp(endWords.en))).toBeNull();
    expect(within(dialog()).queryByText(end)).toBeNull();
    send(unavailable);
    expect(within(dialog()).queryByText(new RegExp(endWords.en))).toBeNull();
  });

  it("trims the text and shows it as given, with no clock of its own", () => {
    vi.useFakeTimers();
    try {
      const tick = vi.spyOn(globalThis, "setInterval");
      start({ ...base, expiresText: `  ${end}  ` });
      expect(endLine()).toBeInTheDocument();
      expect(tick).not.toHaveBeenCalled();
      vi.advanceTimersByTime(48 * 60 * 60 * 1000);
      expect(endLine()).toBeInTheDocument();
      expect(confirm()).toHaveAttribute("aria-disabled", "false");
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ["changes", { ...timed, expiresText: "other-end UTC" }],
    ["appears", timed],
    ["goes", base],
  ])("asks for another look when the end %s under the same reference", (name, next) => {
    const send = start(name === "appears" ? base : timed);
    expect(confirm()).toHaveAttribute("aria-disabled", "false");
    send(next);
    expect(within(dialog()).getByRole("status")).toHaveTextContent(words.en.changed);
    expectBlocked(confirm());
    fireEvent.click(box());
    fireEvent.click(confirm());
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith("r1");
  });

  it("does not carry the look from one offer to another with the same end", () => {
    const send = start(timed);
    send({ ...timed, expiresText: "other-end UTC" });
    fireEvent.click(box());
    expect(confirm()).toHaveAttribute("aria-disabled", "false");
    send({ ...timed, reference: "r2", expiresText: "other-end UTC" });
    expect(box()).not.toBeChecked();
    expectBlocked(confirm());
    fireEvent.click(box());
    fireEvent.click(confirm());
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith("r2");
  });

  it("sees no change in the same end sent again in a new object", () => {
    const send = start(timed);
    send({ ...timed, expiresText: ` ${end} `, items: timed.items.map((line) => ({ ...line })) });
    expect(within(dialog()).queryByRole("checkbox")).toBeNull();
    expect(confirm()).toHaveAttribute("aria-disabled", "false");
  });

  it("does not count a waiting offer's end as a change when it is taken away", () => {
    const send = start({ ...timed, status: "pending" });
    send({ ...base, status: "pending" });
    expect(within(dialog()).queryByText(words.en.changed)).toBeNull();
  });
});
