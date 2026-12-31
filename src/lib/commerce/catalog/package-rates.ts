import { z } from "zod";
import type { Context, Item, Rule, Coupon } from "./quote";

const id = z.string().uuid();
const epoch = z.number().int().safe();
const rule = z
  .object({
    id,
    revision: z.number().int().positive(),
    market: z.enum(["EG", "INTL"]),
    term: z.enum(["month", "year", "permanent"]),
    packageIds: z
      .array(id)
      .min(1)
      .refine((x) => new Set(x).size === x.length),
    startsAtMs: epoch,
    endsAtMs: epoch,
    bps: z.number().int().min(1).max(10000),
    kind: z.enum(["bundle", "coupon", "invitation"]),
    code: z.string().trim().min(1).nullable(),
    person: id.nullable(),
    payments: z.number().int().positive(),
  })
  .strict()
  .refine(
    (r) =>
      r.startsAtMs < r.endsAtMs &&
      (r.kind === "bundle"
        ? r.bps < 10000 && r.packageIds.length > 1 && !r.code && !r.person && r.payments === 1
        : !!r.code &&
          (r.kind !== "invitation" ||
            (!!r.person && r.bps === 10000 && r.packageIds.length === 1 && r.payments === 1))),
  );
const free = z
  .object({ targets: z.array(z.string()).min(1), startsAtMs: epoch, endsAtMs: epoch })
  .strict();
export const packagePolicy = z
  .object({
    // The trusted reader checks the existing family entitlement again at confirmation.
    familyActive: z.boolean().optional(),
    rules: z.array(rule),
    owned: z.array(z.object({ beneficiaryId: id, course: z.string().min(1) }).strict()),
    windows: z.array(free),
  })
  .strict();
export type PackagePolicy = z.infer<typeof packagePolicy>;
export const emptyPolicy: PackagePolicy = { rules: [], owned: [], windows: [] };
export const requestedDiscount = z
  .object({
    code: z
      .string()
      .trim()
      .min(1)
      .transform((x) => x.toUpperCase()),
    group: z.string().min(1),
  })
  .strict();
export type RequestedDiscount = z.input<typeof requestedDiscount>;

export function rulesForGroup(
  policy: PackagePolicy,
  items: Item[],
  ctx: Context,
  requested?: string,
) {
  const bundles: Rule[] = [],
    coupons: Coupon[] = [];
  for (const r of policy.rules) {
    if (
      r.market !== ctx.market ||
      r.term !== items[0].term ||
      r.startsAtMs > ctx.nowMs ||
      ctx.nowMs >= r.endsAtMs
    )
      continue;
    const eligibleIds = items.filter((i) => r.packageIds.includes(i.productId)).map((i) => i.id);
    const base = { id: r.id, revision: r.revision, bps: r.bps, eligibleIds };
    if (r.kind === "bundle") {
      if (eligibleIds.length > 1) bundles.push(base);
    } else if (r.code === requested) {
      coupons.push({
        ...base,
        code: r.code!,
        person: r.person,
        payments: r.payments,
        startsAtMs: r.startsAtMs,
        endsAtMs: r.endsAtMs,
      });
    }
  }
  return { bundles, coupons };
}
export const courseKey = (id: string) => id.replace(/^curriculum:/, "");
export type FreeCoverage = { target: string; throughMs: number };
// Merge overlapping and adjacent windows only for this particular right.
// A free course does not make its entire track free.
export function currentCoverage(windows: PackagePolicy["windows"], targets: string[], now: number) {
  const result: FreeCoverage[] = [];
  for (const target of targets) {
    const track = target.startsWith("line:") ? target.slice(5) : courseKey(target).split(":")[0];
    let end = now;
    for (const w of [...windows].sort((a, b) => a.startsAtMs - b.startsAtMs)) {
      if (w.startsAtMs > end || w.endsAtMs <= end) continue;
      if (
        w.targets.some(
          (t) =>
            t === "platform" ||
            t === target ||
            (target.startsWith("line:") && t === track) ||
            t === "line:" + track ||
            (t === "ai" && track === "ai"),
        )
      )
        end = w.endsAtMs;
    }
    if (end > now) result.push({ target, throughMs: end });
  }
  return result;
}
