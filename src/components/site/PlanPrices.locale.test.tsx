import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { APPROVED_PRICES_MINOR } from "@/lib/billing/catalogue/prices";
import { LocaleProvider, useLocale } from "@/lib/locale/locale-context";
import { LOCALE_META, SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import { getUiString } from "@/lib/locale/ui-strings";
import { PlanPrices, PlanPriceView, type PlanPriceValues } from "./PlanPrices";

afterEach(cleanup);

const PLANS = ["pro", "pro_plus"] as const;
type Plan = (typeof PLANS)[number];

/** Both paid cards on one screen, with the app's own language switch. */
function PricingScreen() {
  const { dir, setLocale } = useLocale();
  return (
    <div data-testid="screen" dir={dir}>
      {SUPPORTED_LOCALES.map((locale) => (
        <button key={locale} type="button" onClick={() => setLocale(locale)}>
          {locale}
        </button>
      ))}
      {PLANS.map((plan) => (
        <section key={plan} aria-label={plan}>
          <PlanPrices plan={plan} />
        </section>
      ))}
    </div>
  );
}

const screenIn = (locale: SupportedLocale) => (
  <LocaleProvider effectiveLocale={locale}>
    <PricingScreen />
  </LocaleProvider>
);

const lines = (card: string) =>
  Array.from(screen.getByRole("region", { name: card }).querySelectorAll("p"));

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Reads "169 EGP / month" with the period word of one language, back into minor units. */
const price = (period: string) => `(\\d+(?:\\.\\d{2})?) ([A-Z]{3}) / ${escape(period)}`;
const read = (amount: string, currency: string) => ({
  minor: Math.round(Number(amount) * 100),
  currency,
});

/**
 * Every line has to match from its first to its last character, so a word left from another
 * language, a missing period or an extra amount fails here.
 */
function shownPrices(card: string, locale: SupportedLocale) {
  const month = getUiString(locale, "pricing.price.month");
  const year = getUiString(locale, "pricing.price.year");
  const international = getUiString(locale, "pricing.price.international");
  const text = lines(card).map((line) => line.textContent ?? "");
  expect(text).toHaveLength(4);
  const match = (line: string, pattern: string) => {
    expect(line).toMatch(new RegExp(`^${pattern}$`));
    return new RegExp(`^${pattern}$`).exec(line)!;
  };
  const egMonth = match(text[0], price(month));
  const egYear = match(text[1], price(year));
  const intl = match(text[2], `${escape(international)}: ${price(month)} · ${price(year)}`);
  expect(text[3]).toBe(getUiString(locale, "pricing.price.taxExclusive"));
  return {
    EG: { month: read(egMonth[1], egMonth[2]), year: read(egYear[1], egYear[2]) },
    INTL: { month: read(intl[1], intl[2]), year: read(intl[3], intl[4]) },
  };
}

const expected = ({ EG, INTL }: PlanPriceValues) => ({
  EG: {
    month: { minor: EG.month, currency: EG.currencyCode },
    year: { minor: EG.year, currency: EG.currencyCode },
  },
  INTL: {
    month: { minor: INTL.month, currency: INTL.currencyCode },
    year: { minor: INTL.year, currency: INTL.currencyCode },
  },
});

const cataloguePrices = (plan: Plan): PlanPriceValues => {
  const { EG, INTL } = APPROVED_PRICES_MINOR;
  return {
    EG: { currencyCode: EG.currencyCode, month: EG[plan].month, year: EG[plan].year },
    INTL: { currencyCode: INTL.currencyCode, month: INTL[plan].month, year: INTL[plan].year },
  };
};

function expectCatalogue(locale: SupportedLocale) {
  expect(screen.getByTestId("screen")).toHaveAttribute("dir", LOCALE_META[locale].dir);
  for (const plan of PLANS)
    expect(shownPrices(plan, locale)).toEqual(expected(cataloguePrices(plan)));
}

/** The amounts and currencies exactly as written, whatever the language around them. */
const writtenPrices = () =>
  PLANS.map((plan) => lines(plan).map((line) => line.textContent!.match(/[\d.,]+ [A-Z]{3}/g)));

describe.each(SUPPORTED_LOCALES)("plan prices starting in %s", (first) => {
  it("shows each plan, market and period with its own catalogue price and the tax note", () => {
    render(screenIn(first));
    expectCatalogue(first);
  });

  it.each(SUPPORTED_LOCALES.filter((locale) => locale !== first))(
    "keeps every price when the learner switches to %s and back",
    (second) => {
      render(screenIn(first));
      const cards = PLANS.flatMap(lines);
      const written = writtenPrices();
      for (const locale of [second, first]) {
        fireEvent.click(screen.getByRole("button", { name: locale }));
        expectCatalogue(locale);
        expect(writtenPrices()).toEqual(written);
        PLANS.flatMap(lines).forEach((line, index) => expect(line).toBe(cards[index]));
      }
    },
  );

  it("keeps every price when the page language itself changes", () => {
    const { rerender } = render(screenIn(first));
    const written = writtenPrices();
    for (const locale of [...SUPPORTED_LOCALES, first]) {
      rerender(screenIn(locale));
      expectCatalogue(locale);
      expect(writtenPrices()).toEqual(written);
    }
  });
});

const prices = (egMonth: number, egYear: number, intlMonth: number, intlYear: number) =>
  ({
    EG: { currencyCode: "EGP", month: egMonth, year: egYear },
    INTL: { currencyCode: "USD", month: intlMonth, year: intlYear },
  }) satisfies PlanPriceValues;

/** Invented amounts, all different, so a value shown in another one's place cannot pass. */
const silver = prices(11_100, 222_200, 3_333, 44_440);
const gold = prices(55_505, 666_600, 7_777, 88_801);

function viewIn(locale: SupportedLocale, cards: Record<string, PlanPriceValues>) {
  return (
    <LocaleProvider effectiveLocale={locale}>
      {Object.entries(cards).map(([name, values]) => (
        <section key={name} aria-label={name}>
          <PlanPriceView prices={values} />
        </section>
      ))}
    </LocaleProvider>
  );
}

describe.each(SUPPORTED_LOCALES)("price view with invented prices in %s", (locale) => {
  it("puts every amount in its own market and period, card by card", () => {
    render(viewIn(locale, { silver, gold }));
    expect(shownPrices("silver", locale)).toEqual(expected(silver));
    expect(shownPrices("gold", locale)).toEqual(expected(gold));
  });

  it("accepts equal prices between periods, markets and plans", () => {
    const equal = prices(5_000, 5_000, 5_000, 5_000);
    render(viewIn(locale, { one: equal, two: equal }));
    for (const card of ["one", "two"]) expect(shownPrices(card, locale)).toEqual(expected(equal));
  });

  it("updates the same elements when the price changes, with or without the language", () => {
    const { rerender } = render(viewIn(locale, { card: silver }));
    const elements = lines("card");
    const other = SUPPORTED_LOCALES.find((next) => next !== locale)!;
    for (const [language, values] of [
      [locale, gold],
      [other, gold],
      [locale, silver],
    ] as const) {
      rerender(viewIn(language, { card: values }));
      expect(shownPrices("card", language)).toEqual(expected(values));
      lines("card").forEach((line, index) => expect(line).toBe(elements[index]));
    }
  });

  it("shows a plan that the catalogue does not have yet", () => {
    const future = prices(1, 1_234_567, 100, 99_999);
    render(viewIn(locale, { "future plan": future }));
    expect(shownPrices("future plan", locale)).toEqual(expected(future));
  });
});
