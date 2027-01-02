import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
export const accountAction = z
  .object({
    target: z
      .string()
      .uuid()
      .transform((value) => value.toLowerCase()),
    action: z.enum(["ban", "unban"]),
    expectedUntil: z.string().max(64).nullable(),
  })
  .strict();

export const setAccountBlock = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => accountAction.parse(input))
  .handler(async ({ context, data }) => {
    const { changeAccountAccess } = await import("@/lib/account-block.server");
    const result = await changeAccountAccess(context, data, async () => {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      return supabaseAdmin;
    });
    return result;
  });
