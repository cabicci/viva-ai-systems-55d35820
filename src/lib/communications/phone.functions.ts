import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { accountPhoneStart, accountPhoneCheck } from "./phone-contracts";
import type { PhoneAction, PhoneDatabase } from "./phone.server";
import { isSupportedLocale } from "@/lib/locale/resolve-locale";
import type { SupportedLocale } from "@/lib/locale/types";

async function databaseForActor(context: {
  userId: string;
  supabase: {
    auth: {
      getUser: () => PromiseLike<{
        data: {
          user: {
            id: string;
            email_confirmed_at?: string;
            user_metadata?: Record<string, unknown>;
          } | null;
        };
        error: unknown;
      }>;
    };
  };
}): Promise<{ db: PhoneDatabase; locale?: SupportedLocale } | null> {
  // getUser checks the current Auth account, not stale/user-editable JWT metadata.
  const current = await context.supabase.auth.getUser();
  if (current.error || !current.data.user || current.data.user.id !== context.userId)
    throw new Error("PHONE_ACCOUNT_UNAVAILABLE");
  if (!current.data.user.email_confirmed_at) return null;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const db: PhoneDatabase = async (action: PhoneAction, data: object = {}) => {
    const r = await supabaseAdmin.rpc(
      "account_phone_command" as never,
      {
        p_actor: context.userId,
        p_action: action,
        p_data: data,
      } as never,
    );
    if (r.error) {
      // Do not send database/provider details or any telephone number to callers.
      const safe = r.error.message.match(/COMMUNICATIONS_STARTS_PAUSED|(?:PHONE|EMAIL)_[A-Z_]+/)?.[0];
      throw new Error(safe ?? "PHONE_STORAGE_UNAVAILABLE");
    }
    return r.data;
  };
  const savedLocale = current.data.user.user_metadata?.preferred_locale;
  return { db, locale: isSupportedLocale(savedLocale) ? savedLocale : undefined };
}
export const getAccountPhone = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { loadAccountPhone } = await import("./phone.server");
    const actor = await databaseForActor(context);
    if (!actor) return { ok: false, error: "email" } as const;
    const { db } = actor;
    return loadAccountPhone(db);
  });
export const sendAccountPhoneCode = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => accountPhoneStart.parse(input))
  .handler(async ({ context, data }) => {
    const { beginAccountPhone } = await import("./phone.server");
    const actor = await databaseForActor(context);
    if (!actor) return { ok: false, error: "email" } as const;
    const { db, locale } = actor;
    // Signup's saved language wins over the current page or telephone country.
    // Legacy accounts without a valid preference use the explicit page choice.
    return beginAccountPhone({ ...data, locale: locale ?? data.locale }, db, process.env);
  });
export const verifyAccountPhoneCode = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => accountPhoneCheck.parse(input))
  .handler(async ({ context, data }) => {
    const { confirmAccountPhone } = await import("./phone.server");
    const actor = await databaseForActor(context);
    if (!actor) return { ok: false, error: "email" } as const;
    const { db } = actor;
    return confirmAccountPhone(data, db, process.env);
  });
