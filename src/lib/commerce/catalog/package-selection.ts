import { z } from "zod";
import { canSchedule, packageDraft, type PackageDraft } from "./package-editor";
import { priceSelection, type Context, type Item, type Quote } from "./quote";

import {
  courseKey,
  currentCoverage,
  packagePolicy,
  rulesForGroup,
  requestedDiscount,
  emptyPolicy,
  type PackagePolicy,
  type RequestedDiscount,
  type FreeCoverage,
} from "./package-rates";
const id = z
  .string()
  .uuid()
  .transform((x) => x.toLowerCase());
const revision = z.number().int().positive().max(2147483647);
const choice = z
  .object({
    packageId: id,
    revision,
    beneficiaryId: id,
    term: z.enum(["month", "year", "permanent"]),
  })
  .strict();
export const packageChoices = z.array(choice).min(1);
export type PackageChoice = z.infer<typeof choice>;
export const packageCatalogue = z.array(
  z.object({ packageId: id, revision, draft: packageDraft }).strict(),
);
export const pathTitle = z
  .string()
  .trim()
  .max(48)
  .refine((s) => !/\p{Cc}/u.test(s));
export function personalTitle(name: string, locale: string) {
  return pathTitle.parse(name) || (locale === "en" ? "My own path" : "مساري الخاص");
}
export type SelectedPackage = {
  choice: PackageChoice;
  draft: PackageDraft;
  item: Item;
  free: FreeCoverage[];
};
type PackageGroup = { key: string; quote: Quote; selections: SelectedPackage[] };
export type SelectionResult =
  | {
      ok: true;
      groups: PackageGroup[];
      alreadyOwned: PackageChoice[];
      paths: { beneficiaryId: string; courses: string[] }[];
      totalMinor: number;
    }
  | { ok: false; reason: string };
const denied = (reason: string) => ({ ok: false as const, reason });

export function packageKind(d: PackageDraft, term: PackageChoice["term"]) {
  if (term === "permanent") return "course";
  return d.lines.length || d.courses.length ? "track" : "assistant";
}
export const coverageTargets = (d: PackageDraft) => [
  ...d.lines.map((line) => "line:" + line),
  ...d.courses,
];
// Only the requested identifiers come from the learner. Context is resolved
// by the server; rows are the current editions returned by package_catalog.
export function selectPackages(
  rows: unknown,
  input: unknown,
  ctx: Context,
  source: PackagePolicy = emptyPolicy,
  discount?: RequestedDiscount,
): SelectionResult {
  const validated = packagePolicy.safeParse(source);
  if (!validated.success) return denied("invalid_catalog");
  const policy = validated.data;
  const requested = requestedDiscount.optional().safeParse(discount);
  if (!requested.success) return denied("invalid_coupon");
  const alreadyOwned: PackageChoice[] = [];
  const offers = packageCatalogue.safeParse(rows);
  const selected = packageChoices.safeParse(input);
  if (!offers.success) return denied("invalid_catalog");
  if (!selected.success) return denied("invalid_selection");
  const byId = new Map(offers.data.map((o) => [o.packageId, o]));
  if (byId.size !== offers.data.length) return denied("invalid_catalog");
  const groups = new Map<string, SelectedPackage[]>();
  const coverage = new Map<
    string,
    { tracks: Set<string>; courses: Set<string>; assistant: boolean; permanent: string[] }
  >();
  const seen = new Set<string>();
  for (const c of selected.data) {
    const who = c.beneficiaryId;
    if (!ctx.authorizedBeneficiaries.includes(who)) return denied("invalid_beneficiary");
    const offer = byId.get(c.packageId);
    if (!offer || offer.revision !== c.revision || !canSchedule(offer.draft))
      return denied("offer_changed");
    const d = offer.draft;
    const price = d.prices.find(
      (p) => p.market === ctx.market && p.currency === ctx.currency && p.term === c.term,
    );
    if (!price) return denied("unavailable_item");
    const kind = packageKind(d, c.term);
    const product = who + "/" + c.packageId;
    if (seen.has(product)) {
      if (kind === "course") continue;
      return denied("duplicate_product");
    }
    seen.add(product);
    if (kind === "course") {
      const owned = d.courses.filter((course) =>
        policy.owned.some(
          (r) => r.beneficiaryId === who && courseKey(r.course) === courseKey(course),
        ),
      );
      if (owned.length === d.courses.length) {
        alreadyOwned.push(c);
        continue;
      }
      if (owned.length) return denied("partly_owned_package");
    }
    const state = coverage.get(who) ?? {
      tracks: new Set<string>(),
      courses: new Set<string>(),
      assistant: false,
      permanent: [] as string[],
    };
    if (kind === "assistant") {
      if (state.assistant) return denied("duplicate_product");
      state.assistant = true;
    }
    for (const track of d.lines) {
      if (state.tracks.has(track) || [...state.courses].some((k) => k.startsWith(track + ":")))
        return denied("duplicate_product");
      state.tracks.add(track);
    }
    for (const course of d.courses) {
      const key = courseKey(course);
      if (state.courses.has(key) || state.tracks.has(key.split(":")[0]))
        return denied("duplicate_product");
      state.courses.add(key);
      if (kind === "course") state.permanent.push(course);
    }
    coverage.set(who, state);
    const item: Item = {
      id: [c.packageId, c.revision, c.term, price.market].join("/"),
      productId: c.packageId,
      kind,
      ...price,
      revision: c.revision,
      rightsRevision: c.revision,
      enabled: true,
    };
    const key = [kind, c.term, price.market, kind === "assistant" ? who : ""].join("/");
    const group = groups.get(key) ?? [];
    const free = currentCoverage(policy.windows, coverageTargets(d), ctx.nowMs);
    group.push({ choice: c, draft: d, item, free });
    groups.set(key, group);
  }
  if (!groups.size) return denied("already_owned");
  if (requested.data && !groups.has(requested.data.group)) return denied("invalid_coupon");
  const priced: PackageGroup[] = [];
  let totalMinor = 0;
  for (const key of [...groups.keys()].sort()) {
    const selections = groups.get(key)!;
    const items = [...new Map(selections.map((s) => [s.item.id, s.item])).values()];
    const lines = selections.map((s) => ({
      itemId: s.item.id,
      beneficiaryId: s.choice.beneficiaryId,
    }));
    const code = requested.data?.group === key ? requested.data.code : undefined;
    const quote = priceSelection(
      { items, ...rulesForGroup(policy, items, ctx, code) },
      { lines, code },
      ctx,
    );
    if (!quote.ok) return quote;
    if (
      quote.coupon &&
      (groups.size !== 1 || selections.length !== 1) &&
      policy.rules.some(
        (r) =>
          r.id === quote.coupon?.id &&
          r.revision === quote.coupon?.revision &&
          r.kind === "invitation",
      )
    )
      return denied("invitation_only");
    totalMinor += quote.totalMinor;
    if (!Number.isSafeInteger(totalMinor)) return denied("invalid_total");
    priced.push({ key, selections, quote });
  }
  const paths = [...coverage]
    .filter(([, s]) => s.permanent.length > 1)
    .map(([beneficiaryId, s]) => ({ beneficiaryId, courses: s.permanent }));
  return { ok: true, groups: priced, totalMinor, paths, alreadyOwned };
}

// Private evidence for the transaction. Never accept these amounts or rule revisions
// from a browser. Join by recipient and item because quote lines sort independently.
export function confirmedTerms(result: Extract<SelectionResult, { ok: true }>) {
  return result.groups.flatMap((g) =>
    g.selections.map((s) => {
      const line = g.quote.lines.find(
        (l) => l.beneficiaryId === s.choice.beneficiaryId && l.itemId === s.item.id,
      );
      if (!line) throw new Error("MISSING_QUOTE_LINE");
      const evidence = (r: { id: string; revision: number } | null) =>
        r ? { id: r.id, revision: r.revision } : null;
      return {
        ...s.choice,
        original: line.originalMinor,
        bundle: evidence(line.bundle),
        bundleOff: line.bundleDiscountMinor,
        coupon: evidence(g.quote.coupon),
        couponOff: line.couponDiscountMinor,
        final: line.finalMinor,
        renewal: line.renewalMinor,
        afterCoupon: line.afterCouponMinor,
      };
    }),
  );
}
