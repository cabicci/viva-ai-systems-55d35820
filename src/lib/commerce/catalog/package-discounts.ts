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
      bps: positive.refine((value) => value === 10000),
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

export const PACKAGE_REDEMPTION_ENABLED = false;
export const redemptionRequest = z
  .object({
    expectedAccountId: id,
    code: z
      .string()
      .trim()
      .regex(/^[a-fA-F0-9]{32}$/),
    recipient: id.nullable(),
  })
  .strict();
export const redemptionConfirmation = z.object({ expectedAccountId: id, quoteId: id }).strict();
const amount = z.number().int().safe().positive();
const person = z.object({ id, name: z.string().trim().min(1) }).strict();
const names = z
  .object({
    "ar-EG": z.string().optional(),
    "ar-MSA": z.string().optional(),
    "ar-Gulf": z.string().optional(),
    en: z.string().optional(),
  })
  .strict();
export const cardPreview = z.union([
  z
    .object({ kind: z.literal("choose"), children: z.array(person), allowSelf: z.boolean() })
    .strict(),
  z
    .object({
      kind: z.enum(["preview", "activated"]),
      quoteId: id,
      activated: z.boolean(),
      name: z.string().trim().min(1),
      names,
      term: scope.term,
      beneficiaryId: id,
      recipientName: person.shape.name.nullable(),
      family: z.boolean(),
      originalMinor: amount,
      discountMinor: amount,
      totalMinor: z.literal(0),
      currency: z.enum(["EGP", "USD"]),
      expiresAt: z.string().datetime({ offset: true }).nullable(),
    })
    .strict()
    .refine(
      (x) =>
        x.activated === (x.kind === "activated") &&
        x.discountMinor === x.originalMinor &&
        x.activated === (x.expiresAt === null),
    ),
]);
export type CardPreview = z.infer<typeof cardPreview>;
