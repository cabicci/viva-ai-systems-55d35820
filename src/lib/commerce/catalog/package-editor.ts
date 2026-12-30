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
export const packageDraft = z
  .object({
    name: z.string().trim().min(1).max(100),
    description: z.string().trim().min(1).max(800),
    lines: z.array(line).max(4).refine(unique),
    courses: z.array(course).max(250).refine(unique),
    prices: z
      .array(price)
      .max(4)
      .refine((ps) => unique(ps.map((p) => p.market + "/" + p.term))),
    rights: z
      .object({
        videos: z.boolean(),
        reviews: z.boolean(),
        monthlyQuestions: z.number().int().min(0).max(2147483647),
      })
      .strict(),
  })
  .strict()
  .refine((d) =>
    d.courses.every(
      (c) => !d.lines.some((l) => c.startsWith(l + ":") || c.startsWith("curriculum:" + l + ":")),
    ),
  );
export type PackageDraft = z.infer<typeof packageDraft>;
export function canSchedule(d: PackageDraft) {
  if (!d.prices.length) return false;
  const content = d.lines.length + d.courses.length > 0;
  if (!content)
    return (
      !d.rights.videos &&
      !d.rights.reviews &&
      d.rights.monthlyQuestions > 0 &&
      d.prices.every((p) => p.term === "month")
    );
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
