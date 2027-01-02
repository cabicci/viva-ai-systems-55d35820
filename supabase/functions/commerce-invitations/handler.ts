import { invitationContent } from "../_shared/masaarat-mail.ts";
import type { ResendResult, TransactionalEmail } from "../_shared/resend.ts";
type Db = {
  auth: {
    getClaims(token: string): PromiseLike<{
      data: { claims: { sub: string; aal?: unknown } } | null;
      error: unknown;
    }>;
    getUser(token: string): PromiseLike<{ data: { user: { id: string } | null }; error: unknown }>;
  };
  rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }>;
};
type ClientOptions = {
  auth: { persistSession: false; autoRefreshToken: false };
  global?: { headers: { Authorization: string } };
};
type Clients = { session(token: string): Db; service(): Pick<Db, "rpc"> };

// Keep the factory independent of the Edge runtime so tests exercise the actual client wiring.
export function invitationClients(
  config: { url: string; anonKey: string; serviceKey: string },
  create: (url: string, key: string, options: ClientOptions) => Db,
): Clients {
  const { url, anonKey, serviceKey } = config;
  const auth = { persistSession: false, autoRefreshToken: false } as const;
  return {
    session(token) {
      if (!anonKey || anonKey === serviceKey) throw new Error("Session client unavailable");
      return create(url, anonKey, {
        auth,
        global: { headers: { Authorization: `Bearer ${token}` } },
      });
    },
    service: () => create(url, serviceKey, { auth }),
  };
}

function unavailable() {
  return Response.json({ error: "commerce_mail_unavailable" }, { status: 503 });
}

/** Explicit admin batch only. No new job secret, credential, cron or implicit send. */
export async function handleCommerceInvitations(
  request: Request,
  clients: Clients,
  send: (message: TransactionalEmail) => Promise<ResendResult>,
) {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  const bearer = request.headers.get("Authorization");
  if (!bearer?.startsWith("Bearer ")) return new Response(null, { status: 401 });
  let actor: string;
  try {
    const token = bearer.slice(7);
    const session = clients.session(token);
    const verified = await session.auth.getUser(token);
    if (verified.error || !verified.data.user) return new Response(null, { status: 401 });
    actor = verified.data.user.id;
    const { data, error } = await session.auth.getClaims(token);
    if (error || !data?.claims || data.claims.sub !== actor)
      return new Response(null, { status: 401 });
    if (data.claims.aal !== "aal2") return new Response(null, { status: 403 });
    const role = await session.rpc("has_role", { _user_id: actor, _role: "admin" });
    if (role.error !== null || typeof role.data !== "boolean") return unavailable();
    if (!role.data) return new Response(null, { status: 403 });
  } catch {
    return unavailable();
  }
  if (Number(request.headers.get("content-length")) > 2000)
    return new Response(null, { status: 413 });
  let group: string;
  try {
    const text = await request.text();
    if (text.length > 2000) throw new Error();
    const body = JSON.parse(text);
    if (
      typeof body.group_id !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.group_id)
    )
      throw new Error();
    group = body.group_id;
  } catch {
    return new Response(null, { status: 400 });
  }
  try {
    // Only the verified role can start the existing outbox claim.
    const db = clients.service();
    const rpc = async (action: string, data: Record<string, unknown>) => {
      const result = await db.rpc("commerce_mail", { p_action: action, p_data: data });
      if (result.error) throw new Error("Commerce mail step failed");
      return result.data;
    };
    const rows = (await rpc("claim", { actor, group_id: group })) as {
      id: string;
      invitation_id: string;
      recipient: string;
      payload: Omit<Parameters<typeof invitationContent>[0], "id">;
    }[];
    let accepted = 0,
      pending = 0;
    for (const row of rows) {
      if ((await rpc("authorize_attempt", { id: row.id })) !== true) {
        pending++;
        continue;
      }
      const content = invitationContent({ id: row.invitation_id, ...row.payload });
      const result = await send({
        to: row.recipient,
        ...content,
        idempotencyKey: `commerce-invitation/${row.id}`,
      });
      await rpc("result", {
        id: row.id,
        provider_id: result.ok ? result.emailId : null,
        retryable: !result.ok && result.retryable,
      });
      if (result.ok) accepted++;
      else pending++;
    }
    return Response.json({ accepted, pending, claimed: rows.length });
  } catch {
    return unavailable();
  }
}
