import { SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import { z } from "zod";
import { COURSE_AREAS } from "@/lib/course-system/contract";
import { moneyToMinor } from "../admin-ui";

const price = z
  .object({
    market: z.enum(["EG", "INTL"]),
    currency: z.enum(["EGP", "USD"]),
    term: z.enum(["month", "year", "permanent"]),
    amountMinor: z.number().int().positive().max(1_000_000_000),
  })
  .strict()
  .refine((p) => p.currency === (p.market === "EG" ? "EGP" : "USD"));
export type PackagePrice = z.infer<typeof price>;
export function packagePrice(
  currency: PackagePrice["currency"],
  term: PackagePrice["term"],
  amount: string,
): PackagePrice {
  return price.parse({
    currency,
    term,
    market: currency === "EGP" ? "EG" : "INTL",
    amountMinor: moneyToMinor(amount),
  });
}
const line = z.enum(COURSE_AREAS);
const course = z
  .string()
  .trim()
  .max(128)
  .regex(/^(curriculum:)?(ai|kids|technical|academic):[A-Za-z0-9_.:-]+$/);
const unique = (a: readonly string[]) => new Set(a).size === a.length;
const translation = z
  .object({
    name: z.string().trim().max(100),
    description: z.string().trim().max(800),
  })
  .strict()
  .optional();
// Accept the deployed catalogue shape, but expose only the question allowance.
const allowance = z.object({ monthlyQuestions: z.number().int().min(0).max(2147483647) }).strict();
const storedAllowance = allowance.extend({ videos: z.boolean(), reviews: z.boolean() }).strict();
const fields = z
  .object({
    name: z.string().trim().min(1).max(100),
    description: z.string().trim().min(1).max(800),
    sourceLocale: z.enum(["ar-EG", "ar-MSA", "ar-Gulf", "en"]).optional(),
    translations: z
      .object({
        "ar-EG": translation,
        "ar-MSA": translation,
        "ar-Gulf": translation,
        en: translation,
      })
      .strict()
      .optional(),
    lines: z.array(line).max(4).refine(unique),
    courses: z.array(course).max(250).refine(unique),
    prices: z
      .array(price)
      .max(4)
      .refine((ps) => unique(ps.map((p) => p.market + "/" + p.term))),
    rights: z
      .union([allowance, storedAllowance])
      .transform(({ monthlyQuestions }) => ({ monthlyQuestions })),
  })
  .strict();
export const publicPackageFields = fields.omit({ courses: true });
export const packageDraft = fields
  .refine((d) => !d.translations || (!!d.sourceLocale && !d.translations[d.sourceLocale]))
  .refine((d) =>
    d.courses.every(
      (c) => !d.lines.some((l) => c.startsWith(l + ":") || c.startsWith("curriculum:" + l + ":")),
    ),
  );
export type PackageDraft = z.infer<typeof packageDraft>;

export function isFamilyPackage(d: PackageDraft) {
  return d.lines.length === 1 && d.lines[0] === "kids" && d.courses.length === 0;
}
// A legacy document has no declared language. It stays readable and pinnable.
// Only scheduling a new edition requires all four versions of the text.
export function packageText(
  d: Pick<PackageDraft, "name" | "description" | "sourceLocale" | "translations">,
  locale: SupportedLocale,
) {
  const pair = d.sourceLocale === locale ? d : d.translations?.[locale];
  if (!pair?.name.trim() || !pair.description.trim()) return undefined;
  return { name: pair.name, description: pair.description };
}
export const missingPackageText = (d: PackageDraft) =>
  SUPPORTED_LOCALES.filter((l) => !packageText(d, l));
// Mirrors the database audience. Account and child eligibility remain server checks.
export type PackageAudience = "self" | "child" | "either" | "mixed";
export function packageAudience(d: PackageDraft): PackageAudience {
  const areas = new Set<string>(d.lines);
  for (const course of d.courses) areas.add(course.replace(/^curriculum:/, "").split(":")[0]);
  if (!areas.size) return "either";
  if (!areas.has("kids")) return "self";
  return areas.size === 1 ? "child" : "mixed";
}
// Match package_recipient_ok after the server filters to authorized people.
export function canReceivePackage(audience: PackageAudience, principal: string, recipient: string) {
  return audience === "either" || audience === (principal === recipient ? "self" : "child");
}
export function canSchedule(d: PackageDraft) {
  if (packageAudience(d) === "mixed") return false;
  if (!d.prices.length) return false;
  const content = d.lines.length + d.courses.length > 0;
  if (!content) return d.rights.monthlyQuestions > 0 && d.prices.every((p) => p.term === "month");
  if (d.prices.some((p) => p.term === "permanent"))
    return (
      d.lines.length === 0 &&
      d.courses.length > 0 &&
      !d.rights.monthlyQuestions &&
      d.prices.every((p) => p.term === "permanent")
    );
  return true;
}
const version = z.object({
  packageId: z.string().uuid(),
  requestId: z.string().uuid(),
  expected: z.number().int().min(0).max(2147483646),
});
export const editCommand = z.discriminatedUnion("action", [
  z.object({ action: z.literal("list") }).strict(),
  version
    .extend({
      action: z.literal("cancel"),
      targetRevision: z.number().int().positive().max(2147483647),
    })
    .strict(),
  version.extend({ action: z.literal("save"), draft: packageDraft }).strict(),
  version
    .extend({ action: z.literal("schedule"), effectiveAt: z.string().datetime({ precision: 3 }) })
    .strict(),
  version
    .extend({ action: z.literal("stop"), effectiveAt: z.string().datetime({ precision: 3 }) })
    .strict(),
]);
export type EditCommand = z.infer<typeof editCommand>;
// Migration 0101 requires these two keys on storage only. A caller cannot set them.
export function editorStorageCommand(cmd: EditCommand) {
  if (cmd.action !== "save") return cmd;
  const { draft } = cmd;
  const lessons = draft.lines.length > 0 || draft.courses.length > 0;
  return {
    ...cmd,
    draft: {
      ...draft,
      rights: {
        monthlyQuestions: draft.rights.monthlyQuestions,
        videos: lessons,
        reviews: lessons,
      },
    },
  };
}
export const editHistory = z.array(
  z
    .object({
      packageId: z.string().uuid(),
      revision: z.number().int().positive(),
      action: z.enum(["save", "schedule", "stop", "cancel"]),
      cancels: z.number().int().positive().nullish(),
      effectiveAt: z.string().datetime({ offset: true }).nullable(),
      draft: packageDraft,
    })
    .strict(),
);
export type PackageRevision = z.infer<typeof editHistory>[number];
// The event log is ordered independently of the clock. Saving never publishes.
export function catalogAt(rows: readonly PackageRevision[], packageId: string, at: number) {
  const cancelled = new Set(
    rows.filter((r) => r.packageId === packageId && r.action === "cancel").map((r) => r.cancels),
  );
  const event = rows
    .filter(
      (r) =>
        r.packageId === packageId &&
        (r.action === "schedule" || r.action === "stop") &&
        !cancelled.has(r.revision) &&
        r.effectiveAt &&
        Date.parse(r.effectiveAt) <= at,
    )
    .sort((a, b) => b.revision - a.revision)[0];
  return event?.action === "schedule" ? event : undefined;
}
