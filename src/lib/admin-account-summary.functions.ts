import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertVerifiedAdmin } from "@/lib/admin-role.server";
import { sourceKinds } from "@/lib/billing/subscription-display";

const date = z
  .string()
  .refine((v) => Number.isFinite(Date.parse(v)))
  .nullable();
export const accountSummary = z
  .object({
    email: z.string(),
    status: z.enum(["registered", "blocked", "unconfirmed"]),
    packagesLimited: z.boolean(),
    sources: z.array(
      z
        .object({
          kind: z.enum([...sourceKinds, "package", "discount_card"]),
          product: z.string(),
          targets: z.array(z.string()),
          status: z.enum([
            "ended",
            "revoked",
            "scheduled",
            "pending",
            "inactive",
            "active",
            "held",
            "paused",
          ]),
          startsAt: date,
          endsAt: date,
          permanent: z.boolean(),
          child: z.boolean(),
        })
        .strict(),
    ),
  })
  .strict();
export type AccountSummary = z.infer<typeof accountSummary>;

export const findCustomer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((raw: unknown) =>
    z
      .object({ email: z.string().trim().max(320).email(), expectedAdmin: z.string().uuid() })
      .strict()
      .parse(raw),
  )
  .handler(async ({ data, context }) => {
    if (context.userId !== data.expectedAdmin) throw new Error("ACCOUNT_CHANGED");
    await assertVerifiedAdmin(context);
    const r: { data: unknown; error: unknown } = await context.supabase.rpc(
      "admin_account_summary" as never,
      { p_email: data.email } as never,
    );
    if (r.error) throw new Error("ACCOUNT_SUMMARY_UNAVAILABLE");
    if (r.data === null) return null;
    const result = accountSummary.safeParse(r.data);
    if (!result.success || result.data.email.toLowerCase() !== data.email.toLowerCase())
      throw new Error("ACCOUNT_SUMMARY_UNAVAILABLE");
    return result.data;
  });

// The invitation picker only needs email addresses, never account history.
export const listRegisteredEmails = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((value: unknown) =>
    z
      .object({ page: z.number().int().min(1).max(10000), pageSize: z.literal(100) })
      .strict()
      .parse(value),
  )
  .handler(async ({ data, context }) => {
    await assertVerifiedAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const result = await supabaseAdmin.auth.admin.listUsers({
      page: data.page,
      perPage: data.pageSize,
    });
    if (result.error) throw new Error("EMAIL_DIRECTORY_UNAVAILABLE");
    const { users, total } = result.data;
    return {
      page: data.page,
      hasMore:
        typeof total === "number"
          ? data.page * data.pageSize < total
          : users.length === data.pageSize,
      users: users.map(({ email }) => ({ email: email ?? null })),
    };
  });
