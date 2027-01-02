import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertVerifiedAdmin } from "@/lib/admin-role.server";
import type { AdminData } from "./contracts";
import { exportCommerce } from "./report";

const viewSchema = z.enum(["payments", "offers", "groups", "settings", "audit", "export"]);

// Keep the caller-scoped database command intact. Only return rows consumed by this view.
export const adminCommerceView = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ view: viewSchema, expectedAccountId: z.string().uuid() }).strict().parse(input),
  )
  .handler(async ({ data, context }) => {
    if (context.userId !== data.expectedAccountId) throw new Error("ACCOUNT_CHANGED");
    await assertVerifiedAdmin(context);
    const result: { data: unknown; error: unknown } = await context.supabase.rpc(
      "commerce_command" as never,
      { p_action: "admin_list", p_data: {} } as never,
    );
    if (result.error || !result.data) throw new Error("COMMERCE_ADMIN_UNAVAILABLE");
    const rows = result.data as unknown as AdminData;
    if (data.view === "export") return exportCommerce(rows);
    const payments = data.view === "payments";
    return {
      orders: payments ? rows.orders : [],
      payments: payments ? rows.payments : [],
      entitlements: payments ? rows.entitlements : [],
      grants: payments ? rows.grants : [],
      allocations: payments ? rows.allocations : [],
      refunds: payments ? rows.refunds : [],
      groups: data.view === "groups" ? rows.groups : [],
      invitations: data.view === "groups" ? rows.invitations : [],
      offers: data.view === "offers" ? rows.offers : [],
      methods: data.view === "settings" ? rows.methods : [],
      audit:
        data.view === "audit"
          ? (rows.audit ?? []).map(({ id, actor, action, target_id, created_at }) => ({
              id,
              actor,
              action,
              target_id,
              created_at,
              details: null,
            }))
          : [],
    } satisfies AdminData;
  });
