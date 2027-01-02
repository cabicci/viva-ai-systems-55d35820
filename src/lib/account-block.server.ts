import { assertAdminRole } from "@/lib/admin-role.server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

type Client = SupabaseClient<Database>;
type Caller = { userId: string; claims: { aal?: unknown }; supabase: Client };

const unavailable = () => new Error("ACCOUNT_ACTION_UNAVAILABLE");
export async function changeAccountAccess(
  caller: Caller,
  input: { target: string; action: "ban" | "unban"; expectedUntil: string | null },
  service: () => Promise<Client>,
) {
  const { target, action, expectedUntil } = input;
  if (caller.claims?.aal !== "aal2" || caller.userId.toLowerCase() === target) throw unavailable();
  await assertAdminRole(caller);
  const identity = await caller.supabase.auth.getUser();
  if (identity.error || identity.data.user?.id !== caller.userId) throw unavailable();

  const admin = await service();
  const roles = await admin.from("user_roles").select("role").eq("user_id", target);
  if (roles.error || !roles.data || roles.data.some((r) => r.role !== "user")) throw unavailable();
  const current = await admin.auth.admin.getUserById(target);
  const user = current.data?.user;
  if (current.error || !user || user.id !== target) throw unavailable();
  const until = user.banned_until ?? null;
  if (until !== expectedUntil || (until && !Number.isFinite(Date.parse(until))))
    throw unavailable();
  const blocked = !!until && Date.parse(until) > Date.now();
  if ((action === "ban") === blocked) throw unavailable();

  // One Auth write. Only the service can set app_metadata. A new login is
  // required even if the learner missed both the ban and the release.
  const clock = await caller.supabase.rpc("masaarat_account_access" as never);
  const cutoff: unknown = clock.data;
  if (clock.error || typeof cutoff !== "string" || !Number.isFinite(Date.parse(cutoff)))
    throw unavailable();
  const result = await admin.auth.admin.updateUserById(target, {
    ban_duration: action === "ban" ? "876000h" : "none",
    app_metadata: { masaarat_access_after: cutoff },
  });
  const updated = result.data?.user;
  if (
    result.error ||
    !updated ||
    updated.id !== target ||
    updated.app_metadata?.masaarat_access_after !== cutoff
  )
    throw unavailable();
  const end = updated.banned_until;
  if (action === "ban" ? !end || !(Date.parse(end) > Date.now()) : !!end) throw unavailable();
  console.info("account-access", { actor: caller.userId, target, action, at: cutoff });
  if (action === "ban") {
    // A broadcast only asks the learner's existing watcher to verify with the server.
    // Failure to deliver cannot change the persisted decision.
    try {
      const channel = admin.channel("uad:" + target);
      try {
        await channel.send(
          { type: "broadcast", event: "account-access-changed", payload: {} },
          { timeout: 2000 },
        );
      } finally {
        await admin.removeChannel(channel);
      }
    } catch {
      /* The foreground recheck is independent of Realtime. */
    }
  }
  return { blocked: action === "ban", until: end ?? null };
}
