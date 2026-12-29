import { describe, expect, it } from "vitest";
import {
  timedSummary,
  type TimedQuote,
  type TimedQuoteLine,
  type TimedSummaryContext,
  type TimedSummaryInput,
  type TimedSummaryLocale,
} from "./timed-summary";

// Invented people, items and amounts; nothing here is a real price, learner or order.
const person = "buyer-a";
const unavailable = { kind: "unavailable" };
type LineSetup = Partial<TimedQuoteLine> & { item: string; who?: string };

/** A quote line that agrees with itself, as the pricing step would save it. */
function lineOf({ item, who = person, ...more }: LineSetup, payments: number): TimedQuoteLine {
  const base = {
    originalMinor: 10000,
    bundleDiscountMinor: 0,
    couponDiscountMinor: 0,
    ...more,
  };
  const afterBundle = base.originalMinor - base.bundleDiscountMinor;
  const finalMinor = afterBundle - base.couponDiscountMinor;
  return {
    id: JSON.stringify([who, `product-${item}`]),
    itemId: item,
    beneficiaryId: who,
    productId: `product-${item}`,
    kind: "track",
    term: "month",
    market: "EG",
    currency: "EGP",
    amountMinor: base.originalMinor,
    revision: 1,
    rightsRevision: 1,
    enabled: true,
    bundle: null,
    finalMinor,
    renewalMinor: payments > 1 ? finalMinor : afterBundle,
    afterCouponMinor: afterBundle,
    ...base,
  };
}
function quoteOf(lines: TimedQuoteLine[], payments?: number): TimedQuote {
  const sum = (pick: (line: TimedQuoteLine) => number) =>
    lines.reduce((total, line) => total + pick(line), 0);
  return {
    ok: true,
    lines,
    originalMinor: sum((line) => line.originalMinor),
    bundleDiscountMinor: sum((line) => line.bundleDiscountMinor),
    couponDiscountMinor: sum((line) => line.couponDiscountMinor),
    totalMinor: sum((line) => line.finalMinor),
    coupon: payments === undefined ? null : { payments },
  };
}
type Change = {
  ctx?: Partial<TimedSummaryContext>;
  input?: Partial<TimedSummaryInput>;
  saved?: Partial<NonNullable<TimedSummaryInput["saved"]>> | null;
  quote?: Partial<TimedQuote>;
  line?: Partial<TimedQuoteLine>;
};
/** A sound case built from line setups; `change` then damages one part of it. */
function caseOf(setups: LineSetup[], payments?: number, change: Change = {}) {
  const lines = setups.map((setup, index) => ({
    ...lineOf(setup, payments ?? 1),
    ...(index === 0 ? change.line : {}),
  }));
  const pairs = setups.map(({ item, who = person }) => ({ itemId: item, beneficiaryId: who }));
  const ctx: TimedSummaryContext = {
    person,
    orderId: "order-a",
    reference: "reference-a",
    locale: "en",
    authorized: setups.map(({ item, who = person }) => ({
      itemId: item,
      beneficiaryId: who,
      productId: `product-${item}`,
      name: `Track ${item}`,
      ...(who === person ? {} : { beneficiaryName: "Child One" }),
    })),
    ...change.ctx,
  };
  const input: TimedSummaryInput = {
    person,
    orderId: "order-a",
    initial: pairs,
    now: 1000,
    result: { status: "offered", excludedItems: [], bundleChanged: false },
    saved:
      change.saved === null
        ? null
        : {
            person,
            orderId: "order-a",
            quote: { ...quoteOf(lines, payments), ...change.quote },
            state: "offered",
            expiresAt: 2000,
            originalItems: pairs,
            excludedItems: [],
            bundleChanged: false,
            ...change.saved,
          },
    ...change.input,
  };
  return readable(timedSummary(ctx, input));
}
/**
 * The same summary with the marks a person does not see taken out: Intl puts a no-break space
 * beside the currency code and a direction mark before Arabic amounts.
 */
function readable<T>(summary: T): T {
  return JSON.parse(
    JSON.stringify(summary)
      .replace(/[\u200e\u200f\u061c]/g, "")
      .replace(/\u00a0/g, " "),
  ) as T;
}
const offerOf = (...args: Parameters<typeof caseOf>) => {
  const summary = caseOf(...args);
  if (summary.kind !== "offer") throw new Error("no offer");
  return summary.offer;
};
const one: LineSetup[] = [{ item: "a" }];

describe("timedSummary", () => {
  it("shows a plain monthly track with the saved price and no invented date", () => {
    expect(caseOf(one)).toEqual({
      kind: "offer",
      offer: {
        status: "review",
        reference: "reference-a",
        items: [
          {
            id: "timed-0",
            name: "Track a",
            durationText: "One month",
            dateText:
              "Starts on the day of activation, or when the current balance ends. If you choose to renew: EGP 100.00 per month.",
            priceText: "EGP 100.00",
          },
        ],
        dueTodayText: "EGP 100.00",
        excludedItems: [],
        bundleChanged: false,
      },
    });
  });

  it("gives no renewal agreement, and no date with digits of its own", () => {
    const [item] = offerOf(one).items;
    expect(item).not.toHaveProperty("renewalPriceText");
    expect(item.dateText.replace("EGP 100.00", "")).not.toMatch(/\d/);
  });

  it.each([
    [
      "ar-EG",
      "شهر واحد",
      "بيبدأ من يوم التفعيل، أو بعد ما الرصيد الحالي يخلص. لو اخترت التجديد: ٩٠٫٠٠ EGP للشهر في الدفعتين الجايين، وبعد كده ١٠٠٫٠٠ EGP للشهر لما خصم الكوبون يخلص.",
    ],
    [
      "ar-MSA",
      "شهر واحد",
      "يبدأ من يوم التفعيل، أو بعد انتهاء الرصيد الحالي. إن اخترت التجديد: ٩٠٫٠٠ EGP شهريًا في الدفعتين التاليتين، ثم ١٠٠٫٠٠ EGP شهريًا بعد انتهاء خصم الكوبون.",
    ],
    [
      "ar-Gulf",
      "شهر واحد",
      "يبدأ من يوم التفعيل، أو بعد ما يخلص الرصيد الحالي. لو اخترت التجديد: ٩٠٫٠٠ EGP للشهر في الدفعتين الجايات، وبعدها ١٠٠٫٠٠ EGP للشهر لما يخلص خصم الكوبون.",
    ],
    [
      "en",
      "One month",
      "Starts on the day of activation, or when the current balance ends. If you choose to renew: EGP 90.00 per month for the next 2 payments, then EGP 100.00 per month once the coupon discount ends.",
    ],
  ] as const)("says when a three-payment coupon ends, in %s", (locale, duration, dateText) => {
    const [item] = offerOf([{ item: "a", couponDiscountMinor: 1000 }], 3, {
      ctx: { locale },
    }).items;
    expect(item.durationText).toBe(duration);
    expect(item.dateText).toBe(dateText);
    expect(item.couponDiscountText).toBe(locale === "en" ? "EGP 10.00" : "١٠٫٠٠ EGP");
    expect(item.priceBeforeText).toBe(locale === "en" ? "EGP 100.00" : "١٠٠٫٠٠ EGP");
  });

  it.each([
    [2, "ar-EG", "في الدفعة الجاية، وبعد كده"],
    [2, "ar-MSA", "في الدفعة التالية، ثم"],
    [2, "ar-Gulf", "في الدفعة الجاية، وبعدها"],
    [2, "en", "for the next payment, then"],
    [4, "ar-EG", "في الـ٣ دفعات الجاية، وبعد كده"],
    [4, "ar-MSA", "في الدفعات الـ٣ التالية، ثم"],
    [4, "ar-Gulf", "في الـ٣ دفعات الجاية، وبعدها"],
    [4, "en", "for the next 3 payments, then"],
  ] as const)("counts the payments left of a %i-payment coupon in %s", (payments, locale, part) => {
    const [item] = offerOf([{ item: "a", couponDiscountMinor: 1000 }], payments, {
      ctx: { locale },
    }).items;
    expect(item.dateText).toContain(part);
  });

  it.each([
    ["ar-EG", "خصم الكوبون للدفعة دي بس. لو اخترت التجديد: ١٠٠٫٠٠ EGP للشهر."],
    ["ar-MSA", "خصم الكوبون لهذه الدفعة فقط. إن اخترت التجديد: ١٠٠٫٠٠ EGP شهريًا."],
    ["ar-Gulf", "خصم الكوبون لهالدفعة بس. لو اخترت التجديد: ١٠٠٫٠٠ EGP للشهر."],
    [
      "en",
      "The coupon discount is for this payment only. If you choose to renew: EGP 100.00 per month.",
    ],
  ] as const)("says a one-payment coupon ends with this payment, in %s", (locale, sentence) => {
    const [item] = offerOf([{ item: "a", couponDiscountMinor: 1000 }], 1, {
      ctx: { locale },
    }).items;
    expect(item.dateText.endsWith(sentence)).toBe(true);
    expect(item.priceText).toBe(locale === "en" ? "EGP 90.00" : "٩٠٫٠٠ EGP");
  });

  it("shows a bundle of yearly tracks for the buyer and a child, in the buyer's own order", () => {
    const offer = offerOf(
      [
        {
          item: "b",
          who: "child-1",
          term: "year",
          bundleDiscountMinor: 2000,
          market: "INTL",
          currency: "USD",
        },
        {
          item: "a",
          who: "child-1",
          term: "year",
          bundleDiscountMinor: 1000,
          market: "INTL",
          currency: "USD",
          originalMinor: 5000,
        },
        { item: "a", term: "year", market: "INTL", currency: "USD", originalMinor: 5000 },
      ],
      undefined,
    );
    expect(offer.dueTodayText).toBe("USD 170.00");
    expect(offer.items.map((item) => item.id)).toEqual(["timed-0", "timed-1", "timed-2"]);
    expect(offer.items[0]).toEqual({
      id: "timed-0",
      name: "Track b",
      beneficiaryName: "Child One",
      durationText: "One year",
      dateText:
        "Starts on the day of activation, or when the current balance ends. If you choose to renew: USD 80.00 per year.",
      priceText: "USD 80.00",
      priceBeforeText: "USD 100.00",
      bundleDiscountText: "USD 20.00",
    });
    expect(offer.items[2]).not.toHaveProperty("beneficiaryName");
    expect(offer.items[2]).not.toHaveProperty("priceBeforeText");
    // No id, key or product reaches the screen.
    expect(JSON.stringify(offer)).not.toMatch(/child-1|buyer-a|product-|order-a/);
  });

  it("keeps the line ids to the buyer's order whatever order the quote lists them in", () => {
    const setups: LineSetup[] = [{ item: "b" }, { item: "a", originalMinor: 5000 }];
    const offer = offerOf(setups);
    expect(offer.items.map((item) => [item.id, item.name, item.priceText])).toEqual([
      ["timed-0", "Track b", "EGP 100.00"],
      ["timed-1", "Track a", "EGP 50.00"],
    ]);
  });

  it("shows one monthly assistant", () => {
    const [item] = offerOf([{ item: "a", kind: "assistant" }]).items;
    expect(item.durationText).toBe("One month");
  });

  it.each(["ar-EG", "ar-MSA", "ar-Gulf", "en"] as const)(
    "shows an exemption without any renewal in %s",
    (locale: TimedSummaryLocale) => {
      const offer = offerOf(
        [{ item: "a", couponDiscountMinor: 10000, renewalMinor: null, afterCouponMinor: null }],
        1,
        { ctx: { locale } },
      );
      expect(offer.status).toBe("exempt");
      expect(offer.dueTodayText).toBe(locale === "en" ? "EGP 0.00" : "٠٫٠٠ EGP");
      const sentence = {
        "ar-EG": "الإعفاء ده من غير تجديد.",
        "ar-MSA": "هذا الإعفاء بلا تجديد.",
        "ar-Gulf": "هالإعفاء بدون تجديد.",
        en: "This exemption does not renew.",
      }[locale];
      expect(offer.items[0].dateText.endsWith(sentence)).toBe(true);
      expect(offer.items[0].dateText).not.toMatch(/EGP/);
    },
  );

  it("leaves the currency code and its amount unbreakable, as Intl writes them", () => {
    const summary = timedSummary(
      {
        person,
        orderId: "order-a",
        reference: "reference-a",
        locale: "en",
        authorized: [
          { itemId: "a", beneficiaryId: person, productId: "product-a", name: "Track a" },
        ],
      },
      {
        person,
        orderId: "order-a",
        initial: [{ itemId: "a", beneficiaryId: person }],
        now: 1000,
        result: { status: "offered", excludedItems: [], bundleChanged: false },
        saved: {
          person,
          orderId: "order-a",
          quote: quoteOf([lineOf({ item: "a" }, 1)]),
          state: "offered",
          expiresAt: 2000,
          originalItems: [{ itemId: "a", beneficiaryId: person }],
          excludedItems: [],
          bundleChanged: false,
        },
      },
    );
    expect(summary.kind === "offer" && summary.offer.dueTodayText).toBe("EGP\u00a0100.00");
  });

  it("keeps every digit of a large amount", () => {
    const offer = offerOf([{ item: "a", originalMinor: 900719925474099 }]);
    expect(offer.dueTodayText).toBe("EGP 9,007,199,254,740.99");
    expect(offerOf([{ item: "a", originalMinor: 105 }]).dueTodayText).toBe("EGP 1.05");
  });

  it("takes dates as well as milliseconds for the two moments", () => {
    const change = { input: { now: new Date(1000) }, saved: { expiresAt: new Date(2000) } };
    expect(caseOf(one, undefined, change).kind).toBe("offer");
  });

  it.each<[string, LineSetup[], number | undefined, Change]>([
    ["another buyer in the request", one, undefined, { input: { person: "buyer-b" } }],
    ["another buyer in the saved order", one, undefined, { saved: { person: "buyer-b" } }],
    ["another order in the request", one, undefined, { input: { orderId: "order-b" } }],
    ["another order saved", one, undefined, { saved: { orderId: "order-b" } }],
    ["no saved order", one, undefined, { saved: null }],
    ["a reference that is the buyer", one, undefined, { ctx: { reference: person } }],
    ["no reference", one, undefined, { ctx: { reference: " " } }],
    ["an unknown locale", one, undefined, { ctx: { locale: "fr" as never } }],
    [
      "a locale from the object's own parts",
      one,
      undefined,
      { ctx: { locale: "toString" as never } },
    ],
    ["an order that is not offered", one, undefined, { saved: { state: "accepted" } }],
    [
      "a result that is not offered",
      one,
      undefined,
      { input: { result: { status: "review", excludedItems: [], bundleChanged: false } } },
    ],
    ["an offer that has ended", one, undefined, { saved: { expiresAt: 1000 } }],
    ["an end that is no moment", one, undefined, { saved: { expiresAt: "2000" as never } }],
    ["a now that is no moment", one, undefined, { input: { now: Number.NaN } }],
    [
      "an item left out of the result",
      one,
      undefined,
      {
        input: {
          result: {
            status: "offered",
            excludedItems: [{ itemId: "a", beneficiaryId: person }],
            bundleChanged: false,
          },
        },
      },
    ],
    [
      "an item left out of the saved order",
      one,
      undefined,
      { saved: { excludedItems: [{ itemId: "x", beneficiaryId: person }] } },
    ],
    [
      "a changed bundle in the result",
      one,
      undefined,
      { input: { result: { status: "offered", excludedItems: [], bundleChanged: true } } },
    ],
    ["a changed bundle saved", one, undefined, { saved: { bundleChanged: true } }],
    ["nothing chosen", one, undefined, { input: { initial: [] } }],
    [
      "a choice listed twice",
      one,
      undefined,
      {
        input: {
          initial: [
            { itemId: "a", beneficiaryId: person },
            { itemId: "a", beneficiaryId: person },
          ],
        },
      },
    ],
    [
      "another choice than the saved one",
      one,
      undefined,
      { input: { initial: [{ itemId: "b", beneficiaryId: person }] } },
    ],
    [
      "another beneficiary than the saved one",
      one,
      undefined,
      { input: { initial: [{ itemId: "a", beneficiaryId: "child-1" }] } },
    ],
    [
      "other saved original items",
      one,
      undefined,
      { saved: { originalItems: [{ itemId: "b", beneficiaryId: person }] } },
    ],
    ["nothing allowed now", one, undefined, { ctx: { authorized: [] } }],
    [
      "a child without a name",
      [{ item: "a", who: "child-1" }],
      undefined,
      {
        ctx: {
          authorized: [
            { itemId: "a", beneficiaryId: "child-1", productId: "product-a", name: "Track a" },
          ],
        },
      },
    ],
    [
      "an item without a name",
      one,
      undefined,
      {
        ctx: {
          authorized: [{ itemId: "a", beneficiaryId: person, productId: "product-a", name: " " }],
        },
      },
    ],
    [
      "another product than the quote's",
      one,
      undefined,
      {
        ctx: {
          authorized: [
            { itemId: "a", beneficiaryId: person, productId: "product-x", name: "Track a" },
          ],
        },
      },
    ],
    ["a quote that failed", one, undefined, { quote: { ok: false as never } }],
    ["a quote without lines", one, undefined, { quote: { lines: [] } }],
    ["a permanent course", one, undefined, { line: { kind: "course", term: "permanent" } }],
    ["a yearly assistant", one, undefined, { line: { kind: "assistant", term: "year" } }],
    ["a track without a known term", one, undefined, { line: { term: "week" } }],
    ["an unknown currency", one, undefined, { line: { currency: "EUR" } }],
    ["a currency of the other market", one, undefined, { line: { currency: "USD" } }],
    ["a disabled item", one, undefined, { line: { enabled: false } }],
    [
      "a final price that does not add up",
      one,
      undefined,
      { line: { finalMinor: 9000, renewalMinor: 10000 } },
    ],
    ["a price that is no whole number", one, undefined, { line: { originalMinor: 100.5 } }],
    ["a negative discount", one, undefined, { line: { bundleDiscountMinor: -1 } }],
    [
      "a coupon discount without a coupon",
      [{ item: "a", couponDiscountMinor: 1000 }],
      undefined,
      {},
    ],
    ["a total that is not the lines' sum", one, undefined, { quote: { totalMinor: 9000 } }],
    [
      "a discount total that is not the lines' sum",
      one,
      undefined,
      { quote: { bundleDiscountMinor: 5 } },
    ],
    ["no renewal price on a paid line", one, undefined, { line: { renewalMinor: null } }],
    ["a renewal price of another amount", one, undefined, { line: { renewalMinor: 9999 } }],
    [
      "a one-payment coupon with the reduced renewal price",
      [{ item: "a", couponDiscountMinor: 1000, renewalMinor: 9000 }],
      1,
      {},
    ],
    [
      "a three-payment coupon with the full renewal price",
      [{ item: "a", couponDiscountMinor: 1000, renewalMinor: 10000 }],
      3,
      {},
    ],
    [
      "a price after the coupon of another amount",
      [{ item: "a", couponDiscountMinor: 1000, afterCouponMinor: 9000 }],
      3,
      {},
    ],
    [
      "a coupon without a payment count",
      [{ item: "a", couponDiscountMinor: 1000 }],
      Number.NaN,
      {},
    ],
    ["a coupon for no payment", [{ item: "a", couponDiscountMinor: 1000 }], 0, {}],
    [
      "an exemption that carries a renewal price",
      [{ item: "a", couponDiscountMinor: 10000 }],
      1,
      {},
    ],
    [
      "a free line beside a paid one",
      [{ item: "a", couponDiscountMinor: 10000 }, { item: "b" }],
      1,
      {},
    ],
    [
      "an assistant beside a track",
      [{ item: "a", kind: "assistant" }, { item: "b" }],
      undefined,
      {},
    ],
    [
      "two assistants",
      [
        { item: "a", kind: "assistant" },
        { item: "b", kind: "assistant" },
      ],
      undefined,
      {},
    ],
    ["a month beside a year", [{ item: "a" }, { item: "b", term: "year" }], undefined, {}],
    [
      "two currencies",
      [{ item: "a" }, { item: "b", market: "INTL", currency: "USD" }],
      undefined,
      {},
    ],
  ])("is unavailable for %s", (_, setups, payments, change) => {
    expect(caseOf(setups, payments, change)).toEqual(unavailable);
  });

  it("is unavailable for the same product twice for one beneficiary", () => {
    const summary = caseOf([{ item: "a" }, { item: "b", productId: "product-a" }], undefined, {
      ctx: {
        authorized: [
          { itemId: "a", beneficiaryId: person, productId: "product-a", name: "Track a" },
          { itemId: "b", beneficiaryId: person, productId: "product-a", name: "Track b" },
        ],
      },
    });
    expect(summary).toEqual(unavailable);
  });

  it("is unavailable, without throwing, for parts that are missing altogether", () => {
    expect(timedSummary(undefined as never, undefined as never)).toEqual(unavailable);
    expect(caseOf(one, undefined, { input: { result: undefined as never } })).toEqual(unavailable);
    expect(caseOf(one, undefined, { quote: { lines: [null as never] } })).toEqual(unavailable);
    expect(caseOf(one, undefined, { ctx: { authorized: undefined as never } })).toEqual(
      unavailable,
    );
  });
});
