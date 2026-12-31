import { z } from "zod";
import { catalogAt, type PackageRevision } from "./package-editor";

// Release only after the approved database migration and the student confirmation have both shipped.
export const PACKAGE_CARDS_ENABLED = false;
const id = z.string().uuid();
const positive = z.number().int().positive().max(2147483647);
const scope = {
  packageId: id,
  market: z.enum(["EG", "INTL"]),
  term: z.enum(["month", "year", "permanent"]),
};
const limits = { bps: positive.max(10000), maxUses: positive };
export const discountAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("list") }).strict(),
  z
    .object({
      action: z.literal("issue"),
      requestId: id,
      revision: positive,
      ...scope,
      ...limits,
      endsAt: z.string().datetime(),
    })
    .strict(),
  z.object({ action: z.literal("stop"), requestId: id, id, revision: positive }).strict(),
]);
export type DiscountAction = z.infer<typeof discountAction>;
export const cardList = z.array(
  z
    .object({
      id,
      revision: positive,
      ...scope,
      ...limits,
      name: z.string(),
      code: z.string().regex(/^[A-F0-9]{32}$/),
      enabled: z.boolean(),
      editionChanged: z.boolean(),
      expired: z.boolean(),
      used: z.number().int().nonnegative(),
      endsAt: z.string().datetime({ offset: true }),
    })
    .strict(),
);
export type CardRow = z.infer<typeof cardList>[number];
export const cardReceipt = z.object({ id, revision: positive }).strict();
export function issueOptions(rows: PackageRevision[], now: number) {
  return [...new Set(rows.map((r) => r.packageId))].flatMap((packageId) => {
    const live = catalogAt(rows, packageId, now);
    if (!live) return [];
    return live.draft.prices.map((price) => ({
      packageId,
      revision: live.revision,
      name: live.draft.name,
      price,
    }));
  });
}
