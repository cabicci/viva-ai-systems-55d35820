import { z } from "zod";

const common = {
  key: z.string().uuid(),
  code: z.string().trim().max(64).optional(),
  phone: z
    .string()
    .regex(/^\+[1-9][0-9]{7,14}$/)
    .optional(),
};
export const paymobSelection = z.union([
  z
    .object({
      ...common,
      package: z.enum(["pro", "pro_plus", "kids", "academic", "technical"]),
      market: z.literal("EG"),
      billing_interval: z.enum(["month", "year"]),
      renewal: z.boolean().optional(),
      academicAssistant: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      ...common,
      kind: z.enum(["lifetime_course", "question_topup"]),
      area: z.enum(["ai", "academic", "technical", "kids"]).optional(),
      course: z.string().min(1).max(120).optional(),
      child_id: z.string().uuid().optional(),
      wallet_scope: z.enum(["account", "family"]),
    })
    .strict(),
]);
export const paymobCheckoutSchema = z
  .object({
    selection: paymobSelection,
    billing: z
      .object({
        first_name: z.string().trim().min(1).max(80),
        last_name: z.string().trim().min(1).max(80),
        phone_number: z.string().regex(/^\+[1-9][0-9]{7,14}$/),
      })
      .strict(),
  })
  .strict();
export type PaymobCheckoutInput = z.infer<typeof paymobCheckoutSchema>;

export const paymobStatusSchema = z
  .object({
    orderId: z.string().uuid(),
    reference: z.string(),
    state: z.enum(["new", "creating", "bound", "ambiguous", "pending", "failed", "paid", "held"]),
    amountMinor: z.number().int().positive(),
    currency: z.literal("EGP"),
  })
  .strict();
export type PaymobStatus = z.infer<typeof paymobStatusSchema>;
