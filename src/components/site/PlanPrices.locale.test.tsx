import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { APPROVED_PRICES_MINOR } from "@/lib/billing/catalogue/prices";
import { LocaleProvider, useLocale } from "@/lib/locale/locale-context";
import { LOCALE_META, SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import { getUiString } from "@/lib/locale/ui-strings";
import { PlanPrices } from "./PlanPrices";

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

const lines = (plan: Plan) =>
  Array.from(screen.getByRole("region", { name: plan }).querySelectorAll("p"));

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
function shownPrices(plan: Plan, locale: SupportedLocale) {
  const month = getUiString(locale, "pricing.price.month");
  const year = getUiString(locale, "pricing.price.year");
  const international = getUiString(locale, "pricing.price.international");
  const text = lines(plan).map((line) => line.textContent ?? "");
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

function cataloguePrices(plan: Plan) {
  const { EG, INTL } = APPROVED_PRICES_MINOR;
  return {
    EG: {
      month: { minor: EG[plan].month, currency: EG.currencyCode },
      year: { minor: EG[plan].year, currency: EG.currencyCode },
    },
    INTL: {
      month: { minor: INTL[plan].month, currency: INTL.currencyCode },
      year: { minor: INTL[plan].year, currency: INTL.currencyCode },
    },
  };
}

function expectCatalogue(locale: SupportedLocale) {
  expect(screen.getByTestId("screen")).toHaveAttribute("dir", LOCALE_META[locale].dir);
  for (const plan of PLANS) expect(shownPrices(plan, locale)).toEqual(cataloguePrices(plan));
}

/** The amounts and currencies exactly as written, whatever the language around them. */
const writtenPrices = () =>
  PLANS.map((plan) => lines(plan).map((line) => line.textContent!.match(/[\d.,]+ [A-Z]{3}/g)));

it("compares eight different catalogue amounts, so any mix-up between them shows", () => {
  const amounts = PLANS.flatMap((plan) =>
    Object.values(cataloguePrices(plan)).flatMap(({ month, year }) => [month.minor, year.minor]),
  );
  expect(amounts).toHaveLength(8);
  expect(new Set(amounts).size).toBe(8);
  expect(APPROVED_PRICES_MINOR.EG.currencyCode).not.toBe(APPROVED_PRICES_MINOR.INTL.currencyCode);
});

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
