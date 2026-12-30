import { z } from "zod";
import { canSchedule, packageDraft, type PackageDraft } from "./package-editor";
import { priceSelection, type Context, type Item, type Quote } from "./quote";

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
const catalog = z.array(z.object({ packageId: id, revision, draft: packageDraft }).strict());
export const pathTitle = z
  .string()
  .trim()
  .max(48)
  .refine((s) => !/\p{Cc}/u.test(s));
export function personalTitle(name: string, locale: string) {
  return pathTitle.parse(name) || (locale === "en" ? "My own path" : "مساري الخاص");
}
export type SelectedPackage = { choice: PackageChoice; draft: PackageDraft; item: Item };
type PackageGroup = { key: string; quote: Quote; selections: SelectedPackage[] };
export type SelectionResult =
  | {
      ok: true;
      groups: PackageGroup[];
      paths: { beneficiaryId: string; courses: string[] }[];
      totalMinor: number;
    }
  | { ok: false; reason: string };
const denied = (reason: string) => ({ ok: false as const, reason });
const canonical = (course: string) => course.replace(/^curriculum:/, "");

// Only the requested identifiers come from the learner. Context is resolved
// by the server; rows are the current editions returned by package_catalog.
export function selectPackages(rows: unknown, input: unknown, ctx: Context): SelectionResult {
  const offers = catalog.safeParse(rows);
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
    const kind =
      c.term === "permanent" ? "course" : d.lines.length + d.courses.length ? "track" : "assistant";
    const product = who + "/" + c.packageId;
    if (seen.has(product)) {
      if (kind === "course") continue;
      return denied("duplicate_product");
    }
    seen.add(product);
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
      const key = canonical(course);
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
    group.push({ choice: c, draft: d, item });
    groups.set(key, group);
  }
  const priced: PackageGroup[] = [];
  let totalMinor = 0;
  for (const key of [...groups.keys()].sort()) {
    const selections = groups.get(key)!;
    const items = [...new Map(selections.map((s) => [s.item.id, s.item])).values()];
    const lines = selections.map((s) => ({
      itemId: s.item.id,
      beneficiaryId: s.choice.beneficiaryId,
    }));
    const quote = priceSelection({ items, bundles: [], coupons: [] }, { lines }, ctx);
    if (!quote.ok) return quote;
    totalMinor += quote.totalMinor;
    if (!Number.isSafeInteger(totalMinor)) return denied("invalid_total");
    priced.push({ key, selections, quote });
  }
  const paths = [...coverage]
    .filter(([, s]) => s.permanent.length > 1)
    .map(([beneficiaryId, s]) => ({ beneficiaryId, courses: s.permanent }));
  return { ok: true, groups: priced, totalMinor, paths };
}
