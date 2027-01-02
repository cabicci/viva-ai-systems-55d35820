import { scopes, type Store } from "./contracts";
import { hash } from "./crypto.server";

type ConnectionEvent =
  | { event: "connection.linked"; via: "authorization" }
  | { event: "connection.revoked"; via: "account" | "client" };

// Record only a completed transition. Never copy a grant or request into an audit row.
export async function recordConnection(
  store: Store,
  grantId: string,
  owner: string,
  grant: { clientId?: unknown; scopes?: unknown },
  change: ConnectionEvent,
  now = Date.now(),
) {
  try {
    const selected = grant.scopes;
    if (typeof grant.clientId !== "string" || !Array.isArray(selected)) return;
    // A concurrent account/client revoke shares one insert-only key.
    const key = await hash(`mcp.connection:${change.event}:${grantId}`);
    await store.create(
      "audit",
      key,
      owner,
      {
        event: change.event,
        via: change.via,
        client: grant.clientId,
        scopes: scopes.filter((scope) => selected.includes(scope)),
        occurredAt: new Date(now).toISOString(),
      },
      now + 30 * 86400_000,
    );
  } catch {
    // A duplicate or storage outage must not undo a completed link or revocation.
    console.warn("MCP_CONNECTION_AUDIT_NOT_INSERTED");
  }
}
