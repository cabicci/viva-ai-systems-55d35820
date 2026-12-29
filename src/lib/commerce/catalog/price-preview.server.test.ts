import { describe, expect, it } from "vitest";
import {
  pricePreview,
  type PricePreviewAuthorized,
  type PricePreviewInput,
  type PricePreviewQuote,
  type PricePreviewQuoteLine,
} from "./price-preview.server";

// Invented items, learners and amounts; nothing here is a real price or person.
const self = "buyer-a";
type Setup = Partial<PricePreviewQuoteLine> & { item: string; who?: string };

/** A line that adds up, with the next prices as the server sets them for a paid, timed item. */
function lineOf({ item, who = self, ...more }: Setup, payments: number): PricePreviewQuoteLine {
  const base = { originalMinor: 10000, bundleDiscountMinor: 0, couponDiscountMinor: 0, ...more };
  const afterBundle = base.originalMinor - base.bundleDiscountMinor;
  const finalMinor = afterBundle - base.couponDiscountMinor;
  const timed = (more.term ?? "month") !== "permanent";
  return {
    itemId: item,
    beneficiaryId: who,
    term: "month",
    currency: "EGP",
    finalMinor,
    renewalMinor: timed ? (payments > 1 ? finalMinor : afterBundle) : null,
    afterCouponMinor: timed ? afterBundle : null,
    ...base,
  };
}
function quoteOf(lines: PricePreviewQuoteLine[], payments?: number): PricePreviewQuote {
  const sum = (pick: (line: PricePreviewQuoteLine) => number) =>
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
const named = ({ item, who = self }: Setup): PricePreviewAuthorized => ({
  itemId: item,
  beneficiaryId: who,
  name: `Track ${item}`,
  ...(who === self ? {} : { beneficiaryName: "Child One" }),
});
type Change = {
  input?: Partial<PricePreviewInput>;
  quote?: Partial<PricePreviewQuote>;
  line?: Partial<PricePreviewQuoteLine>;
  /** Chosen items that were left out, so they have no line. */
  left?: Setup[];
};
function caseOf(setups: Setup[], payments?: number, change: Change = {}) {
  const lines = setups.map((setup, index) => ({
    ...lineOf(setup, payments ?? 1),
    ...(index === 0 ? change.line : {}),
  }));
  const left = change.left ?? [];
  return readable(
    pricePreview({
      locale: "en",
      // The quote lists its lines in its own order, not the buyer's.
      quote: { ...quoteOf([...lines].reverse(), payments), ...change.quote },
      authorized: [...setups, ...left].map(named),
      excludedItems: left.map(({ item, who = self }) => ({ itemId: item, beneficiaryId: who })),
      bundleChanged: false,
      ...change.input,
    }),
  );
}
/** The same result without the marks a person does not see around amounts. */
function readable<T>(value: T): T {
  return JSON.parse(
    JSON.stringify(value)
      .replace(/[\u200e\u200f\u061c]/g, "")
      .replace(/\u00a0/g, " "),
  ) as T;
}
const one: Setup[] = [{ item: "a" }];

describe("pricePreview", () => {
  it("shows a paid monthly item with the server's next price and no invented date", () => {
    expect(caseOf(one)).toEqual({
      dueNowText: "EGP 100.00",
      lines: [],
      items: [
        {
          id: "preview-0",
          name: "Track a",
          priceText: "EGP 100.00 per month",
          dateText: "Set after activation",
          status: "needsConsent",
        },
      ],
    });
  });

  it("shows the server's date text when it sent one", () => {
    const authorized = [{ ...named(one[0]), dateText: "the date the server wrote" }];
    expect(caseOf(one, undefined, { input: { authorized } })!.items[0].dateText).toBe(
      "the date the server wrote",
    );
  });

  it("shows items in the buyer's order with the learner's name, and totals the savings", () => {
    const preview = caseOf(
      [
        { item: "b", who: "child-1", term: "year", bundleDiscountMinor: 2000, currency: "USD" },
        { item: "a", term: "year", bundleDiscountMinor: 500, currency: "USD", originalMinor: 5000 },
      ],
      undefined,
    )!;
    expect(preview.dueNowText).toBe("USD 125.00");
    expect(preview.lines).toEqual(["Bundle discount: USD 25.00"]);
    expect(preview.items.map((item) => [item.id, item.name, item.priceText])).toEqual([
      ["preview-0", "Track b (Child One)", "USD 80.00 per year"],
      ["preview-1", "Track a", "USD 45.00 per year"],
    ]);
    expect(JSON.stringify(preview)).not.toMatch(/child-1|buyer-a/);
  });

  it.each([
    [
      "ar-EG",
      "٩٠٫٠٠ EGP للشهر في الدفعتين الجايين، وبعد كده ١٠٠٫٠٠ EGP للشهر لما خصم الكوبون يخلص",
      "خصم الكوبون: ١٠٫٠٠ EGP",
      "بيتحدد بعد التفعيل",
    ],
    [
      "ar-MSA",
      "٩٠٫٠٠ EGP شهريًا في الدفعتين التاليتين، ثم ١٠٠٫٠٠ EGP شهريًا بعد انتهاء خصم الكوبون",
      "خصم الكوبون: ١٠٫٠٠ EGP",
      "يُحدَّد بعد التفعيل",
    ],
    [
      "ar-Gulf",
      "٩٠٫٠٠ EGP للشهر في الدفعتين الجايات، وبعدها ١٠٠٫٠٠ EGP للشهر لما يخلص خصم الكوبون",
      "خصم الكوبون: ١٠٫٠٠ EGP",
      "يتحدد بعد التفعيل",
    ],
    [
      "en",
      "EGP 90.00 per month for the next 2 payments, then EGP 100.00 per month once the coupon discount ends",
      "Coupon discount: EGP 10.00",
      "Set after activation",
    ],
  ] as const)(
    "says how many reduced payments are left of a three-payment coupon in %s",
    (locale, priceText, line, dateText) => {
      const preview = caseOf([{ item: "a", couponDiscountMinor: 1000 }], 3, { input: { locale } })!;
      expect(preview.items[0]).toMatchObject({ priceText, dateText, status: "needsConsent" });
      expect(preview.lines).toEqual([line]);
    },
  );

  it.each([
    [2, "ar-EG", "في الدفعة الجاية، وبعد كده"],
    [2, "en", "for the next payment, then"],
    [4, "ar-EG", "في الـ٣ دفعات الجاية، وبعد كده"],
    [4, "ar-MSA", "في الدفعات الـ٣ التالية، ثم"],
    [4, "ar-Gulf", "في الـ٣ دفعات الجاية، وبعدها"],
    [4, "en", "for the next 3 payments, then"],
  ] as const)("counts the payments left of a %i-payment coupon in %s", (payments, locale, part) => {
    const preview = caseOf([{ item: "a", couponDiscountMinor: 1000 }], payments, {
      input: { locale },
    });
    expect(preview!.items[0].priceText).toContain(part);
  });

  it("shows one next price when the coupon was for this payment only", () => {
    const preview = caseOf([{ item: "a", couponDiscountMinor: 1000 }], 1)!;
    expect(preview.dueNowText).toBe("EGP 90.00");
    expect(preview.items[0].priceText).toBe("EGP 100.00 per month");
  });

  it("shows one next price for a line a longer coupon did not reduce", () => {
    const preview = caseOf([{ item: "a" }, { item: "b", couponDiscountMinor: 1000 }], 3)!;
    expect(preview.items[0].priceText).toBe("EGP 100.00 per month");
    expect(preview.items[1].priceText).toContain("for the next 2 payments");
  });

  it("shows a permanent course as permanent, with what is paid for it", () => {
    const preview = caseOf([{ item: "a", term: "permanent" }])!;
    expect(preview.items).toEqual([
      {
        id: "preview-0",
        name: "Track a",
        priceText: "EGP 100.00",
        dateText: "Set after activation",
        status: "permanent",
      },
    ]);
  });

  it.each([
    ["ar-EG", "Track a (Child One): إعفاء من غير تجديد.", "٠٫٠٠ EGP"],
    ["ar-MSA", "Track a (Child One): إعفاء بلا تجديد.", "٠٫٠٠ EGP"],
    ["ar-Gulf", "Track a (Child One): إعفاء بدون تجديد.", "٠٫٠٠ EGP"],
    ["en", "Track a (Child One): an exemption that does not renew.", "EGP 0.00"],
  ] as const)("shows a timed exemption in %s as a line and no item", (locale, line, due) => {
    const preview = caseOf(
      [
        {
          item: "a",
          who: "child-1",
          couponDiscountMinor: 10000,
          renewalMinor: null,
          afterCouponMinor: null,
        },
      ],
      1,
      { input: { locale } },
    )!;
    expect(preview.items).toEqual([]);
    expect(preview.dueNowText).toBe(due);
    expect(preview.lines).toHaveLength(2);
    expect(preview.lines[1]).toBe(line);
  });

  it.each([
    ["ar-EG", "Track x (Child One): مش ضمن الطلب ده ومش داخل في المبلغ."],
    ["ar-MSA", "Track x (Child One): ليس ضمن هذا الطلب ولا يدخل في المبلغ."],
    ["ar-Gulf", "Track x (Child One): مو ضمن هالطلب وما يدخل في المبلغ."],
    ["en", "Track x (Child One): not part of this order and not in the amount."],
  ] as const)("names what was left out in %s, without an item for it", (locale, line) => {
    const preview = caseOf(one, undefined, {
      input: { locale },
      left: [{ item: "x", who: "child-1" }],
    })!;
    expect(preview.lines).toEqual([line]);
    expect(preview.items.map((item) => item.id)).toEqual(["preview-0"]);
  });

  it("keeps an item's id to its place in the choice when an earlier one was left out", () => {
    const preview = pricePreview({
      locale: "en",
      quote: quoteOf([lineOf({ item: "a" }, 1)]),
      authorized: [named({ item: "x" }), named({ item: "a" })],
      excludedItems: [{ itemId: "x", beneficiaryId: self }],
      bundleChanged: false,
    })!;
    expect(preview.items.map((item) => item.id)).toEqual(["preview-1"]);
  });

  it.each([
    [
      "ar-EG",
      "خصم المجموعة محسوب من غير المناهج المملوكة بالفعل: ٢٠٫٠٠ EGP",
      "بعد استبعاد المناهج المملوكة بالفعل، خصم المجموعة مش ساري على الطلب ده.",
    ],
    [
      "ar-MSA",
      "خصم المجموعة محسوب بعد استبعاد المناهج المملوكة بالفعل: ٢٠٫٠٠ EGP",
      "بعد استبعاد المناهج المملوكة بالفعل، لا يسري خصم المجموعة على هذا الطلب.",
    ],
    [
      "ar-Gulf",
      "خصم المجموعة محسوب بدون المناهج المملوكة من قبل: ٢٠٫٠٠ EGP",
      "بعد استبعاد المناهج المملوكة من قبل، خصم المجموعة ما يسري على هالطلب.",
    ],
    [
      "en",
      "Bundle discount, counted without the courses already owned: EGP 20.00",
      "With the courses already owned left out, the bundle discount does not apply to this order.",
    ],
  ] as const)(
    "says in %s that the bundle discount leaves out what is already owned",
    (locale, now, gone) => {
      const input = { locale, bundleChanged: true };
      expect(
        caseOf([{ item: "a", bundleDiscountMinor: 2000 }], undefined, { input })!.lines,
      ).toEqual([now]);
      expect(caseOf(one, undefined, { input })!.lines).toEqual([gone]);
    },
  );

  describe("with the server's access text", () => {
    const access = (
      setups: Setup[],
      texts: (string | undefined)[],
      payments?: number,
      more: Change = {},
    ) =>
      caseOf(setups, payments, {
        ...more,
        input: {
          ...more.input,
          authorized: [...setups, ...(more.left ?? [])].map((setup, index) => ({
            ...named(setup),
            ...(texts[index] === undefined ? {} : { accessText: texts[index] }),
          })),
        },
      });

    it("shows it as a note under the item's and the learner's names, each with its own", () => {
      const preview = access(
        [{ item: "a", who: "child-1" }, { item: "b", who: "child-1" }, { item: "a" }],
        ["open from the first moment", "open from the second moment", "open for the buyer"],
      )!;
      expect(preview.lines).toEqual([
        "Track a (Child One): open from the first moment",
        "Track b (Child One): open from the second moment",
        "Track a: open for the buyer",
      ]);
      // The renewal date's place keeps the renewal text only.
      expect(preview.items.map((item) => item.dateText)).toEqual(
        Array(3).fill("Set after activation"),
      );
      expect(JSON.stringify(preview.items)).not.toContain("open from");
    });

    it("notes only the items that carry one, and changes nothing for the others", () => {
      const setups: Setup[] = [{ item: "a" }, { item: "b", bundleDiscountMinor: 500 }];
      const without = caseOf(setups)!;
      const preview = access(setups, [undefined, "open from the second moment"])!;
      expect(preview.lines).toEqual([...without.lines, "Track b: open from the second moment"]);
      expect(preview.items).toEqual(without.items);
      expect(preview.dueNowText).toBe(without.dueNowText);
    });

    it("shows it for a timed exemption too, before the line that says it does not renew", () => {
      const preview = access(
        [
          {
            item: "a",
            who: "child-1",
            couponDiscountMinor: 10000,
            renewalMinor: null,
            afterCouponMinor: null,
          },
        ],
        ["open from the first moment"],
        1,
      )!;
      expect(preview.items).toEqual([]);
      expect(preview.lines.slice(1)).toEqual([
        "Track a (Child One): open from the first moment",
        "Track a (Child One): an exemption that does not renew.",
      ]);
    });

    it("keeps the renewal text the server sent in its own place beside it", () => {
      const preview = pricePreview({
        locale: "en",
        quote: quoteOf([lineOf({ item: "a" }, 1)]),
        authorized: [
          { ...named({ item: "a" }), dateText: "the renewal text", accessText: "the access text" },
        ],
        excludedItems: [],
        bundleChanged: false,
      })!;
      expect(preview.items[0].dateText).toBe("the renewal text");
      expect(preview.lines).toEqual(["Track a: the access text"]);
    });

    it("drops blank space around it", () => {
      expect(access(one, ["  open from the first moment \n"])!.lines).toEqual([
        "Track a: open from the first moment",
      ]);
    });

    it.each<[string, Setup[], (string | undefined)[], Change]>([
      ["an empty text", one, [""], {}],
      ["a text of blank space", one, [" \n "], {}],
      ["a text that is no text", one, [7 as never], {}],
      [
        "a permanent course",
        [{ item: "a", term: "permanent" }],
        ["open from the first moment"],
        {},
      ],
      [
        "a permanent course beside a timed item",
        [{ item: "a" }, { item: "b", term: "permanent" }],
        [undefined, "open"],
        {},
      ],
      [
        "an item left out of the order",
        one,
        [undefined, "open from the first moment"],
        { left: [{ item: "x" }] },
      ],
    ])("is null for %s", (_, setups, texts, change) => {
      expect(access(setups, texts, undefined, change)).toBeNull();
    });
  });

  it("writes amounts to the smallest unit without rounding", () => {
    expect(caseOf([{ item: "a", originalMinor: 900719925474099 }])!.dueNowText).toBe(
      "EGP 9,007,199,254,740.99",
    );
    expect(caseOf([{ item: "a", originalMinor: 105 }])!.dueNowText).toBe("EGP 1.05");
  });

  it("never shows anything else the quote or its coupon carries", () => {
    const quote = quoteOf([lineOf({ item: "a", couponDiscountMinor: 1000 }, 2)], 2);
    const preview = pricePreview({
      locale: "en",
      quote: { ...quote, coupon: { payments: 2, code: "HIDDEN-CODE", id: "coupon-id" } as never },
      authorized: [named({ item: "a" })],
      excludedItems: [],
      bundleChanged: false,
    });
    expect(JSON.stringify(preview)).not.toMatch(/HIDDEN|coupon-id|buyer-a/);
  });

  it.each<[string, Setup[], number | undefined, Change]>([
    ["an unknown locale", one, undefined, { input: { locale: "fr" as never } }],
    [
      "a locale from the object's own parts",
      one,
      undefined,
      { input: { locale: "constructor" as never } },
    ],
    ["a quote that failed", one, undefined, { quote: { ok: false as never } }],
    ["no quote", one, undefined, { input: { quote: null as never } }],
    ["a quote without lines", one, undefined, { quote: { lines: [] } }],
    ["nothing chosen", one, undefined, { input: { authorized: [] } }],
    [
      "a choice listed twice",
      one,
      undefined,
      { input: { authorized: [named(one[0]), named(one[0])] } },
    ],
    [
      "a line for something not chosen",
      one,
      undefined,
      { input: { authorized: [named({ item: "b" })] } },
    ],
    [
      "a chosen item without a line",
      one,
      undefined,
      { input: { authorized: [named(one[0]), named({ item: "b" })] } },
    ],
    [
      "a line for a left-out item",
      one,
      undefined,
      { input: { excludedItems: [{ itemId: "a", beneficiaryId: self }] } },
    ],
    [
      "a left-out item that was not chosen",
      one,
      undefined,
      { input: { excludedItems: [{ itemId: "z", beneficiaryId: self }] } },
    ],
    ["a left-out item listed twice", one, undefined, { left: [{ item: "x" }, { item: "x" }] }],
    [
      "a left-out list that is no list",
      one,
      undefined,
      { input: { excludedItems: undefined as never } },
    ],
    [
      "a bundle flag that is no yes or no",
      one,
      undefined,
      { input: { bundleChanged: undefined as never } },
    ],
    [
      "an item without a name",
      one,
      undefined,
      { input: { authorized: [{ ...named(one[0]), name: " " }] } },
    ],
    [
      "an empty learner name",
      one,
      undefined,
      { input: { authorized: [{ ...named(one[0]), beneficiaryName: "" }] } },
    ],
    [
      "an empty date text",
      one,
      undefined,
      { input: { authorized: [{ ...named(one[0]), dateText: " " }] } },
    ],
    ["an unknown term", one, undefined, { line: { term: "week" } }],
    ["an unknown currency", one, undefined, { line: { currency: "EUR" } }],
    ["a final price that does not add up", one, undefined, { line: { finalMinor: 9000 } }],
    ["an amount that is no whole number", one, undefined, { line: { originalMinor: 100.5 } }],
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
    ["a paid timed line without a next price", one, undefined, { line: { renewalMinor: null } }],
    [
      "a paid timed line without a price after the coupon",
      one,
      undefined,
      { line: { afterCouponMinor: null } },
    ],
    ["a next price of nothing", one, undefined, { line: { renewalMinor: 0 } }],
    [
      "a permanent course with a next price",
      [{ item: "a", term: "permanent", renewalMinor: 10000 }],
      undefined,
      {},
    ],
    ["an exemption with a next price", [{ item: "a", couponDiscountMinor: 10000 }], 1, {}],
    ["a coupon for no payment", [{ item: "a", couponDiscountMinor: 1000 }], 0, {}],
    [
      "a coupon without a payment count",
      [{ item: "a", couponDiscountMinor: 1000 }],
      Number.NaN,
      {},
    ],
    ["two currencies", [{ item: "a" }, { item: "b", currency: "USD" }], undefined, {}],
  ])("is null for %s", (_, setups, payments, change) => {
    expect(caseOf(setups, payments, change)).toBeNull();
  });

  it("is null, without throwing, for parts that are missing altogether", () => {
    expect(pricePreview(undefined as never)).toBeNull();
    expect(caseOf(one, undefined, { quote: { lines: [null as never] } })).toBeNull();
    expect(caseOf(one, undefined, { input: { authorized: undefined as never } })).toBeNull();
    expect(caseOf(one, undefined, { quote: { coupon: undefined as never } })).toBeNull();
  });
});
