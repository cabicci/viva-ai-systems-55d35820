import { invitationContent } from "../_shared/masaarat-mail.ts";
import type { ResendResult, TransactionalEmail } from "../_shared/resend.ts";
type Db = {
  auth: {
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

function invalidSession(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const { status, code } = error as { status?: unknown; code?: unknown };
  if (typeof status === "number" && status >= 500) return false;
  return (
    status === 401 ||
    code === "bad_jwt" ||
    code === "invalid_token" ||
    code === "session_expired" ||
    code === "session_not_found" ||
    code === "user_not_found"
  );
}

// Only classify a denial after getUser verified this exact token. This never grants access.
function denied(token: string) {
  const parts = token.split(".");
  if (parts.length !== 3 || !parts.every((part) => /^[A-Za-z0-9_-]+$/.test(part)))
    return unavailable();
  const encoded = parts[1].replace(/-/g, "+").replace(/_/g, "/");
  const bytes = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
  const { aal } = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  if (aal !== "aal1" && aal !== "aal2") return unavailable();
  const error = aal === "aal1" ? "INVITATION_MFA_REQUIRED" : "INVITATION_FORBIDDEN";
  return Response.json({ error }, { status: 403 });
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Explicit admin batch only. No new job secret, credential, cron or implicit send. */
export async function handleCommerceInvitations(
  request: Request,
  clients: Clients,
  send: (message: TransactionalEmail) => Promise<ResendResult>,
) {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  // Fetch combines duplicate Authorization headers with a comma. Accept one credential only.
  const token = /^Bearer ([A-Za-z0-9._~+/-]+=*)$/i.exec(
    request.headers.get("Authorization") ?? "",
  )?.[1];
  if (!token) return new Response(null, { status: 401 });
  let session: Db;
  let actor: string;
  try {
    session = clients.session(token);
    const { data, error } = await session.auth.getUser(token);
    if (error !== null) {
      if (data?.user === null && invalidSession(error)) return new Response(null, { status: 401 });
      return unavailable();
    }
    if (typeof data?.user?.id !== "string" || !uuid.test(data.user.id)) return unavailable();
    actor = data.user.id;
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
    if (typeof body.group_id !== "string" || !uuid.test(body.group_id)) throw new Error();
    group = body.group_id;
  } catch {
    return new Response(null, { status: 400 });
  }
  try {
    const role = await session.rpc("has_role", { _user_id: actor, _role: "admin" });
    if (role.error !== null || typeof role.data !== "boolean") return unavailable();
    if (!role.data) return denied(token);

    // The existing claim still checks the actor at reservation time.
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
    return Response.json({ accepted, pending, claimed: rows.length, revision: "iv-f8c27b" });
  } catch {
    return unavailable();
  }
}
