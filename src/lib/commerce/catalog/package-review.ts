import { packageTiming, type CalendarRow } from "./package-calendar";
import { quotedLine, type SelectionResult } from "./package-selection";
// Map only the reviewed selection. No drafts, deal identifiers, coupon codes,
// eligibility lists, recipients of invitations or private evidence are sent.
export function packageReview(result: SelectionResult, calendar?: readonly CalendarRow[]) {
  if (!result.ok)
    return {
      ok: false as const,
      reason: result.reason,
      ...(result.indices ? { indices: result.indices } : {}),
    };
  const currency = result.groups[0].selections[0].item.currency;
  if (currency !== "EGP" && currency !== "USD") throw new Error("INVALID_CURRENCY");
  const groups = result.groups.map((g) => {
    const first = g.selections[0];
    return {
      key: g.key,
      kind: first.item.kind,
      term: first.choice.term,
      first: first.index,
      totalMinor: g.quote.totalMinor,
      applied: g.quote.coupon !== null,
      lines: g.selections.map((s) => {
        const line = quotedLine(g, s);
        return {
          ...(calendar
            ? {
                timing: packageTiming(
                  s.choice,
                  s.draft,
                  calendar.filter(
                    (row) =>
                      row.package_id === s.choice.packageId &&
                      row.recipient_id === s.choice.beneficiaryId,
                  ),
                  { estimate: true, renewalMinor: line.renewalMinor },
                  currency,
                ),
              }
            : {}),
          index: s.index,
          originalMinor: line.originalMinor,
          bundleDiscountMinor: line.bundleDiscountMinor,
          couponDiscountMinor: line.couponDiscountMinor,
          finalMinor: line.finalMinor,
          renewalMinor: line.renewalMinor,
          afterCouponMinor: line.afterCouponMinor,
        };
      }),
    };
  });
  return {
    ok: true as const,
    alreadyOwned: result.alreadyOwned,
    paths: result.paths,
    groups,
    currency: currency === "EGP" ? ("EGP" as const) : ("USD" as const),
    totalMinor: result.totalMinor,
  };
}
export type PackageReview = ReturnType<typeof packageReview>;
export type ReviewedPrice = Extract<PackageReview, { ok: true }>;
export type PriceGroup = ReviewedPrice["groups"][number];
export type PriceLine = PriceGroup["lines"][number];
