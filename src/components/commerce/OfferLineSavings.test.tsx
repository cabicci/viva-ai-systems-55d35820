import "@testing-library/jest-dom/vitest";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LocaleProvider } from "@/lib/locale/locale-context";
import { LOCALE_META, SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import { OfferLineSavings } from "./OfferLineSavings";

const words: Record<SupportedLocale, [string, string, string]> = {
  "ar-EG": ["خصم التجميع", "خصم الكوبون", "سعر التجديد"],
  "ar-MSA": ["خصم التجميع", "خصم الكوبون", "سعر التجديد"],
  "ar-Gulf": ["خصم التجميع", "خصم الكوبون", "سعر التجديد"],
  en: ["Bundle discount", "Coupon discount", "Renewal price"],
};

// Invented texts. The component never reads them, so they need not look like money.
const BUNDLE = "bundle-text-A";
const COUPON = "coupon-text-B";
const RENEWAL = "renewal-text-C per period";

type Props = Parameters<typeof OfferLineSavings>[0];

function show(props: Props, locale: SupportedLocale = "ar-EG") {
  return render(
    <LocaleProvider effectiveLocale={locale}>
      <ul>
        <li data-testid="line">
          <OfferLineSavings {...props} />
        </li>
      </ul>
    </LocaleProvider>,
  );
}

function lines(container: HTMLElement) {
  return [...container.querySelectorAll("p")].map((p) => p.textContent);
}

afterEach(cleanup);

describe("OfferLineSavings", () => {
  it.each([undefined, "", "   ", "\n\t"])("shows nothing when every text is %j", (empty) => {
    const { getByTestId } = show({
      bundleDiscountText: empty,
      couponDiscountText: empty,
      renewalPriceText: empty,
    });
    expect(getByTestId("line")).toBeEmptyDOMElement();
  });

  it("shows nothing when no text is passed at all", () => {
    expect(show({}).getByTestId("line")).toBeEmptyDOMElement();
  });

  const present = [false, true];
  const combinations = present.flatMap((b) =>
    present.flatMap((c) => present.map((r) => [b, c, r] as const)),
  );

  describe.each(SUPPORTED_LOCALES)("in %s", (locale) => {
    it.each(combinations.filter((c) => c.some(Boolean)))(
      "shows exactly the passed lines, in order (bundle %s, coupon %s, renewal %s)",
      (b, c, r) => {
        const { container } = show(
          {
            bundleDiscountText: b ? BUNDLE : undefined,
            couponDiscountText: c ? COUPON : "  ",
            renewalPriceText: r ? RENEWAL : "",
          },
          locale,
        );
        const [bundle, coupon, renewal] = words[locale];
        expect(lines(container)).toEqual(
          [
            b && `${bundle}: ${BUNDLE}`,
            c && `${coupon}: ${COUPON}`,
            r && `${renewal}: ${RENEWAL}`,
          ].filter(Boolean),
        );
      },
    );

    it("follows the language's direction and isolates each value", () => {
      const { container } = show(
        { bundleDiscountText: BUNDLE, couponDiscountText: COUPON, renewalPriceText: RENEWAL },
        locale,
      );
      expect(container.querySelector("li > div")).toHaveAttribute("dir", LOCALE_META[locale].dir);
      expect([...container.querySelectorAll("bdi")].map((b) => b.textContent)).toEqual([
        BUNDLE,
        COUPON,
        RENEWAL,
      ]);
    });
  });

  it("shows the renewal once, exactly as passed, and only when it is passed", () => {
    const withRenewal = show({ renewalPriceText: RENEWAL });
    expect(withRenewal.container.textContent?.split(RENEWAL)).toHaveLength(2);
    expect(lines(withRenewal.container)).toEqual([`سعر التجديد: ${RENEWAL}`]);
    cleanup();
    const without = show({ bundleDiscountText: BUNDLE, couponDiscountText: COUPON });
    expect(without.container.textContent).not.toContain("سعر التجديد");
  });

  it("shows each text once and trims only the outer spaces", () => {
    const { container } = show({
      bundleDiscountText: `  ${BUNDLE}  `,
      couponDiscountText: COUPON,
      renewalPriceText: RENEWAL,
    });
    for (const text of [BUNDLE, COUPON, RENEWAL])
      expect(container.textContent?.split(text)).toHaveLength(2);
    expect(container.querySelector("bdi")).toHaveTextContent(BUNDLE, {
      normalizeWhitespace: false,
    });
  });

  it("does not read or change the texts: equal or odd values are shown as given", () => {
    const { container } = show({
      bundleDiscountText: "same",
      couponDiscountText: "same",
      renewalPriceText: "<b>0</b> -5 NaN",
    });
    expect(lines(container)).toEqual([
      "خصم التجميع: same",
      "خصم الكوبون: same",
      "سعر التجديد: <b>0</b> -5 NaN",
    ]);
    expect(container.querySelector("b")).toBeNull();
  });

  it("offers nothing to press, fill or follow, and no struck-out price", () => {
    const { container } = show({
      bundleDiscountText: BUNDLE,
      couponDiscountText: COUPON,
      renewalPriceText: RENEWAL,
    });
    expect(
      container.querySelector(
        "button, a, input, select, textarea, form, del, s, [role], [tabindex], [onclick]",
      ),
    ).toBeNull();
  });

  it("lets long texts wrap on a narrow screen", () => {
    const { container } = show({ bundleDiscountText: "x".repeat(200) });
    const box = container.querySelector("li > div");
    expect(box).toHaveClass("break-words");
    expect(box?.className).not.toMatch(/truncate|whitespace-nowrap|overflow-hidden|line-clamp/);
  });
});
