import { getLineCopy } from "@/lib/learning-lines";
import type { SupportedLocale } from "@/lib/locale/types";
import {
  canSchedule,
  isFamilyPackage,
  packageAudience,
  packageText,
  type PackagePrice,
} from "./package-editor";
import { coverageTargets, packageCatalogue, packageKind } from "./package-selection";
import { currentCoverage, packagePolicy, type PackagePolicy } from "./package-rates";

export type DisplayMarket = PackagePrice["market"];
export type PublishedOffers = {
  rows: unknown;
  market: DisplayMarket;
  nowMs: number;
  // The guest reader may not have a verified answer about free campaigns.
  windows: PackagePolicy["windows"] | null;
  courses: Readonly<Record<string, Partial<Record<SupportedLocale, string>>>>;
};
export const formatPackageAmount = (
  price: Pick<PackagePrice, "amountMinor" | "currency">,
  locale: SupportedLocale,
) =>
  new Intl.NumberFormat(locale === "en" ? "en" : "ar-EG-u-nu-latn", {
    style: "currency",
    currency: price.currency,
    currencyDisplay: "code",
    minimumFractionDigits: price.amountMinor % 100 ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(price.amountMinor / 100);

export function visiblePackages(data: PublishedOffers, locale: SupportedLocale) {
  const parsed = packageCatalogue.safeParse(data.rows);
  const windows = packagePolicy.shape.windows.nullable().safeParse(data.windows);
  if (
    !parsed.success ||
    !windows.success ||
    !Number.isSafeInteger(data.nowMs) ||
    (data.market !== "EG" && data.market !== "INTL") ||
    new Set(parsed.data.map((r) => r.packageId)).size !== parsed.data.length
  )
    return null;
  const lines = getLineCopy(locale);
  let incomplete = false;
  const cards = parsed.data.flatMap(({ packageId, revision, draft }) => {
    if (!canSchedule(draft)) return [];
    const prices = draft.prices.filter((p) => p.market === data.market);
    const first = prices[0];
    if (!first) return [];
    const translated = packageText(draft, locale);
    if (!translated && draft.sourceLocale) {
      incomplete = true;
      return [];
    }
    const copy = translated ?? draft;
    const targets = coverageTargets(draft);
    const coverage = windows.data && currentCoverage(windows.data, targets, data.nowMs);
    if (coverage?.some((x) => !Number.isFinite(new Date(x.throughMs).getTime()))) {
      incomplete = true;
      return [];
    }
    const components = targets.map((target) => {
      const line = draft.lines.find((l) => "line:" + l === target);
      const name = line ? lines[line] : data.courses[target]?.[locale]?.trim();
      const throughMs = coverage?.find((c) => c.target === target)?.throughMs;
      return { target, name, throughMs };
    });
    if (components.some((c) => !c.name)) {
      incomplete = true;
      return [];
    }
    const terms = prices.map((price) => ({
      term: price.term,
      amount: formatPackageAmount(price, locale),
    }));
    return [
      {
        packageId,
        revision,
        terms,
        audience: isFamilyPackage(draft) ? ("family" as const) : packageAudience(draft),
        kind: packageKind(draft, first.term),
        name: copy.name,
        description: copy.description,
        lines: draft.lines,
        components,
        rights: { monthlyQuestions: draft.rights.monthlyQuestions },
        original: !translated,
        partial: !!coverage?.length && coverage.length < components.length,
      },
    ];
  });
  return { cards, incomplete };
}
export type DisplayPackage = NonNullable<ReturnType<typeof visiblePackages>>["cards"][number];
