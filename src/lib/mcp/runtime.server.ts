import { createClient } from "@supabase/supabase-js";
import type { RenewSession, GrantChange } from "./renewal.server";
import { z } from "zod";
import {
  McpFailure,
  type Store,
  type Entry,
  type JsonObject,
  type NativeIdentity,
} from "./contracts";

// MCP credentials are never sent to PostgREST. These clients use the original
// verified user's session or the private coordination-store service boundary.
export function userClient(token: string) {
  const url = process.env.SUPABASE_URL,
    key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new McpFailure("MCP_CONFIGURATION", 503);
  return createClient(url, key, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
async function privateRpc(
  name: "mcp_store" | "mcp_session_active" | "mcp_change_connection",
  args: JsonObject,
): Promise<unknown> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin.rpc(name as never, args as never);
  if (error) throw new McpFailure("MCP_STORE_UNAVAILABLE", 503);
  return data;
}
export async function verifyNative(token: string): Promise<NativeIdentity> {
  const client = userClient(token);
  const [claims, user] = await Promise.all([
    client.auth.getClaims(token),
    client.auth.getUser(token),
  ]);
  if (
    [claims.error, user.error].some(
      (error) => error && (!error.status || error.status >= 500 || error.status === 429),
    )
  )
    throw new McpFailure("MCP_AUTH_UNAVAILABLE", 503);
  if (claims.error || user.error || !user.data.user) throw new McpFailure("invalid_token", 401);
  const parsed = z
    .object({
      sub: z.string().uuid(),
      session_id: z.string().uuid(),
      exp: z.number(),
      role: z.literal("authenticated"),
      aal: z.enum(["aal1", "aal2"]),
      is_anonymous: z.boolean().optional(),
    })
    .safeParse(claims.data?.claims);
  if (
    !parsed.success ||
    parsed.data.is_anonymous ||
    parsed.data.sub !== user.data.user.id ||
    parsed.data.exp * 1000 <= Date.now()
  )
    throw new McpFailure("invalid_token", 401);
  if (
    (await privateRpc("mcp_session_active", {
      p_user: parsed.data.sub,
      p_session: parsed.data.session_id,
    })) !== true
  )
    throw new McpFailure("invalid_token", 401);
  const role =
    parsed.data.aal === "aal2"
      ? await client.rpc("has_role", { _user_id: parsed.data.sub, _role: "admin" })
      : null;
  if (role?.error) throw new McpFailure("MCP_ROLE_UNAVAILABLE", 503);
  return {
    userId: parsed.data.sub,
    sessionId: parsed.data.session_id,
    expires: parsed.data.exp,
    token,
    admin: role?.error == null && role?.data === true,
  };
}
export const renewNative: RenewSession = async (refresh) => {
  const url = process.env.SUPABASE_URL,
    key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new McpFailure("MCP_CONFIGURATION", 503);
  const provider = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await provider.auth.refreshSession({ refresh_token: refresh });
  if (error && (!error.status || error.status >= 500 || error.status === 429))
    throw new McpFailure("MCP_AUTH_UNAVAILABLE", 503);
  if (error || !data.session) throw new McpFailure("invalid_grant");
  return { access: data.session.access_token, refresh: data.session.refresh_token };
};
export const changeGrant: GrantChange = async (action, id, owner, generation, payload) =>
  (await privateRpc("mcp_change_connection", {
    p_action: action,
    p_key: id,
    p_user: owner,
    p_generation: generation,
    p_payload: payload,
  })) === true;

export const databaseStore: Store = {
  async create(namespace, key, owner, payload, expires) {
    await privateRpc("mcp_store", {
      p_action: "create",
      p_namespace: namespace,
      p_key: key,
      p_user: owner,
      p_payload: payload,
      p_expires: new Date(expires).toISOString(),
    });
  },
  async read(namespace, key) {
    return (await privateRpc("mcp_store", {
      p_action: "read",
      p_namespace: namespace,
      p_key: key,
    })) as Entry | null;
  },
  async consume(namespace, key, owner) {
    return (await privateRpc("mcp_store", {
      p_action: "consume",
      p_namespace: namespace,
      p_key: key,
      p_user: owner,
    })) as JsonObject | null;
  },
  async approve(key, owner) {
    return (
      (await privateRpc("mcp_store", {
        p_action: "approve",
        p_namespace: "approval",
        p_key: key,
        p_user: owner,
      })) === true
    );
  },
  async revoke(namespace, key, owner) {
    return (
      (await privateRpc("mcp_store", {
        p_action: "revoke",
        p_namespace: namespace,
        p_key: key,
        p_user: owner,
      })) === true
    );
  },
  async grants(owner) {
    return privateRpc("mcp_store", {
      p_action: "list",
      p_namespace: "grant",
      p_key: "owner-grants-list-0000000000000000",
      p_user: owner,
    });
  },
  async rate(key, owner) {
    return (
      (await privateRpc("mcp_store", {
        p_action: "rate",
        p_namespace: "rate",
        p_key: key,
        p_user: owner,
      })) === true
    );
  },
};
