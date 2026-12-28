import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LOCALE_META, SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import { checkoutFeedbackCopy } from "./CheckoutFeedbackCopy";
import { CheckoutReviewStatus, type CheckoutReviewState } from "./CheckoutReviewStatus";
import { CouponEntryFeedback, type CouponEntryState } from "./CouponEntryFeedback";

afterEach(cleanup);

type View = { locale: SupportedLocale; coupon: CouponEntryState; review: CheckoutReviewState };

/** Both messages on one screen, fed by the real copy the way a caller would. */
function CheckoutScreen({ locale, coupon, review }: View) {
  const copy = checkoutFeedbackCopy[locale];
  const { lang, dir } = LOCALE_META[locale];
  return (
    <div data-testid="screen" lang={lang} dir={dir}>
      <input aria-label="coupon" aria-describedby="coupon-feedback" />
      <CouponEntryFeedback id="coupon-feedback" state={coupon} messages={copy.coupon} />
      <section aria-label="order" aria-describedby="order-review">
        <CheckoutReviewStatus id="order-review" state={review} messages={copy.review} />
      </section>
    </div>
  );
}

const accessPromises = SUPPORTED_LOCALES.map(
  (locale) => checkoutFeedbackCopy[locale].review.reviewWithAccess,
);

/**
 * Exact text of the whole screen, so nothing from an earlier state or language can remain,
 * and each message describes its own field only.
 */
function expectScreen({ locale, coupon, review }: View) {
  const copy = checkoutFeedbackCopy[locale];
  const couponText = coupon === "idle" ? "" : copy.coupon[coupon];
  const reviewText = review === "idle" ? "" : copy.review[review];
  const page = screen.getByTestId("screen");

  expect(page.textContent).toBe(couponText + reviewText);
  expect(page).toHaveAttribute("dir", LOCALE_META[locale].dir);
  expect(screen.getByRole("textbox", { name: "coupon" })).toHaveAccessibleDescription(couponText);
  expect(screen.getByRole("region", { name: "order" })).toHaveAccessibleDescription(reviewText);
  if (review !== "reviewWithAccess")
    for (const promise of accessPromises) expect(page).not.toHaveTextContent(promise);
}

/** Shows each view in turn on one screen and checks that both messages stay the same elements. */
function walk(views: View[]) {
  const [first, ...rest] = views;
  const { rerender } = render(<CheckoutScreen {...first} />);
  const elements = screen.getAllByRole("status");
  expect(elements).toHaveLength(2);
  expectScreen(first);
  for (const view of rest) {
    rerender(<CheckoutScreen {...view} />);
    expectScreen(view);
    const current = screen.getAllByRole("status");
    expect(current).toHaveLength(2);
    current.forEach((element, index) => expect(element).toBe(elements[index]));
  }
}

const couponError = { coupon: "unavailable", review: "idle" } as const;
const couponConnection = { coupon: "connectionError", review: "idle" } as const;
const withAccess = { coupon: "idle", review: "reviewWithAccess" } as const;
const unconfirmed = { coupon: "idle", review: "reviewUnconfirmed" } as const;

const languageChanges = SUPPORTED_LOCALES.flatMap((from) =>
  SUPPORTED_LOCALES.filter((to) => to !== from).map((to) => ({ from, to })),
);

describe.each(SUPPORTED_LOCALES)("checkout feedback in %s", (locale) => {
  it("moves between a coupon error and an order review without keeping the earlier text", () => {
    walk(
      [
        couponError,
        withAccess,
        couponConnection,
        unconfirmed,
        couponError,
        unconfirmed,
        withAccess,
        unconfirmed,
      ].map((state) => ({ locale, ...state })),
    );
  });
});

describe.each(languageChanges)("checkout feedback from $from to $to", ({ from, to }) => {
  it.each([
    ["an unusable coupon", couponError],
    ["a failed coupon check", couponConnection],
    ["a review with access", withAccess],
    ["a review without confirmed access", unconfirmed],
  ])("translates %s in place", (_name, state) => {
    walk([
      { locale: from, ...state },
      { locale: to, ...state },
    ]);
  });

  it("drops the access promise when language and state change together", () => {
    walk([
      { locale: from, ...withAccess },
      { locale: to, ...unconfirmed },
      { locale: from, ...withAccess },
      { locale: to, ...couponError },
    ]);
  });

  it("replaces a coupon error with the review text of the new language", () => {
    walk([
      { locale: from, ...couponError },
      { locale: to, ...withAccess },
      { locale: from, ...couponConnection },
      { locale: to, ...unconfirmed },
    ]);
  });
});
