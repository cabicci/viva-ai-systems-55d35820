// @vitest-environment node
// Real HTTP + production MCP handler + actual PostgreSQL migrations on a local disk.
// Identity/session fixtures and a narrow PostgREST bridge replace hosted Supabase.
// This is not a production login or payment/provider acceptance test.
import { createServer, type Server } from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { beforeAll, afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createEndpoint } from "./endpoint.server";
import { buildOperations, capabilityCatalog } from "./adapters.server";
import { Operations } from "./operations.server";
import { hash, randomToken } from "./crypto.server";
import {
  McpFailure,
  scopes,
  type Config,
  type Entry,
  type JsonObject,
  type NativeIdentity,
  type Scope,
  type Store,
} from "./contracts";
import { fixture, monthFunction, a, b } from "../learning/test-fixture";

let db: PGlite, directory: string, server: Server, origin: string, config: Config;
let owner: NativeIdentity, other: NativeIdentity, recordId: string;
let handler: (request: Request) => Promise<Response>;
const originalFetch = globalThis.fetch;
const sessions = new Map<string, NativeIdentity>();
const clients: Client[] = [];
const forbidden: string[] = [];
const dispatch = vi.fn(async () => {
  throw new Error("Native app dispatch was not authorized by this fixture");
});

async function command(
  action: string,
  namespace: string,
  key: string,
  user: string | null = null,
  payload: JsonObject = {},
  expires?: number,
) {
  return db.transaction(async (tx) => {
    await tx.exec(
      "SET LOCAL ROLE service_role; SELECT set_config('request.jwt.claim.role','service_role',true)",
    );
    return (
      await tx.query<{ value: unknown }>(
        "SELECT public.mcp_store($1,$2,$3,$4,$5::jsonb,$6::timestamptz) value",
        [
          action,
          namespace,
          key,
          user,
          JSON.stringify(payload),
          expires ? new Date(expires).toISOString() : null,
        ],
      )
    ).rows[0].value;
  });
}
const store: Store = {
  async create(n, k, u, p, e) {
    await command("create", n, k, u, p, e);
  },
  async read(n, k) {
    return (await command("read", n, k)) as Entry | null;
  },
  async consume(n, k, u) {
    return (await command("consume", n, k, u)) as JsonObject | null;
  },
  async approve(k, u) {
    return (await command("approve", "approval", k, u)) === true;
  },
  async revoke(n, k, u) {
    return (await command("revoke", n, k, u)) === true;
  },
  async grants(u) {
    return command("list", "grant", "owner-grants-list-0000000000000000", u);
  },
  async rate(k, u) {
    return (await command("rate", "rate", k, u)) === true;
  },
};
async function verify(token: string) {
  const identity = sessions.get(token);
  if (!identity || identity.expires * 1000 <= Date.now())
    throw new McpFailure("invalid_token", 401);
  const active = await db.transaction(async (tx) => {
    await tx.exec(
      "SET LOCAL ROLE service_role; SELECT set_config('request.jwt.claim.role','service_role',true)",
    );
    return (
      await tx.query<{ value: boolean }>("SELECT public.mcp_session_active($1,$2) value", [
        identity.userId,
        identity.sessionId,
      ])
    ).rows[0].value;
  });
  if (!active) throw new McpFailure("invalid_token", 401);
  return identity;
}
async function learning(token: string, data: JsonObject) {
  const identity = await verify(token);
  return db.transaction(async (tx) => {
    await tx.query("SELECT set_config('request.jwt.claim.sub',$1,true)", [identity.userId]);
    await tx.exec("SET LOCAL ROLE authenticated");
    return (
      await tx.query<{ value: unknown }>("SELECT public.learning_command($1,$2::jsonb) value", [
        data.p_action,
        JSON.stringify(data.p_data),
      ])
    ).rows[0].value;
  });
}
async function consent(data: JsonObject, who = owner) {
  return originalFetch(origin + "/api/mcp/consent", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${who.token}`,
      Origin: origin,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(data),
  });
}
async function connection(selected: readonly Scope[] = scopes, who = owner) {
  const verifier = randomToken();
  const query = new URLSearchParams({
    response_type: "code",
    client_id: "isolated",
    redirect_uri: origin + "/callback",
    resource: config.resource,
    code_challenge: await hash(verifier),
    code_challenge_method: "S256",
    state: randomToken(),
    scope: selected.join(" "),
  });
  const start = await originalFetch(origin + "/api/mcp/oauth/authorize?" + query, {
    redirect: "manual",
  });
  expect(start.status).toBe(302);
  const request = new URL(start.headers.get("location")!).searchParams.get("request")!;
  const preview = await originalFetch(origin + "/api/mcp/consent?request=" + request, {
    headers: { Authorization: "Bearer " + who.token, "User-Agent": "X11 Linux Firefox/123" },
  });
  expect(await preview.json()).toMatchObject({
    needsAdminVerification: false,
    clientName: "Isolated test",
    device: { kind: "computer", system: "Linux", browser: "Firefox" },
  });
  const approval = await consent({ kind: "authorization", id: request, approve: true }, who);
  expect(approval.status).toBe(200);
  const redirect = new URL(((await approval.json()) as { redirect: string }).redirect);
  const exchange = await originalFetch(origin + "/api/mcp/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: redirect.searchParams.get("code")!,
      client_id: "isolated",
      redirect_uri: origin + "/callback",
      resource: config.resource,
      code_verifier: verifier,
    }),
  });
  expect(exchange.status).toBe(200);
  const token = ((await exchange.json()) as { access_token: string }).access_token;
  expect(token).not.toBe(who.token);
  const client = new Client({ name: "masaarat-isolated-acceptance", version: "1.0.0" });
  clients.push(client);
  await client.connect(
    new StreamableHTTPClientTransport(new URL(config.resource), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  );
  return { client, token };
}
async function call(
  client: Client,
  name: string,
  input: JsonObject = {},
  approvalId?: string,
): Promise<JsonObject> {
  const result = await client.callTool({
    name,
    arguments: { input, ...(approvalId ? { approvalId } : {}) },
  });
  const content = result.content as Array<{ type: string; text?: string }>;
  if (result.isError) throw new Error(content.map((x) => x.text).join("\n"));
  return JSON.parse(content[0].text!);
}

beforeAll(async () => {
  const root = path.resolve(".unified-test-cache/mcp-acceptance");
  mkdirSync(root, { recursive: true });
  directory = mkdtempSync(path.join(root, "database-"));
  db = new PGlite();
  await db.exec(fixture);
  await db.exec(monthFunction);
  await db.exec(readFileSync("drizzle/migrations/0031_student_learning_records.sql", "utf8"));
  await db.exec(`CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid,not_after timestamptz);
    CREATE FUNCTION billing.is_service_role_caller() RETURNS boolean LANGUAGE sql AS $$SELECT current_setting('request.jwt.claim.role',true)='service_role'$$;`);
  await db.exec(readFileSync("drizzle/migrations/0097_masaarat_mcp_authorization.sql", "utf8"));
  owner = {
    userId: a,
    sessionId: crypto.randomUUID(),
    token: randomToken(),
    admin: true,
    expires: Math.floor(Date.now() / 1000) + 3600,
  };
  other = {
    ...owner,
    userId: b,
    sessionId: crypto.randomUUID(),
    token: randomToken(),
    admin: false,
  };
  for (const identity of [owner, other]) {
    sessions.set(identity.token, identity);
    await db.query("INSERT INTO auth.sessions VALUES($1,$2,now()+interval '1 hour')", [
      identity.sessionId,
      identity.userId,
    ]);
  }
  recordId = (
    await db.query<{ value: string }>("SELECT learning_private.record($1,'ai','ai',NULL) value", [
      a,
    ])
  ).rows[0].value;
  server = createServer(async (req, res) => {
    try {
      const parts: Buffer[] = [];
      for await (const part of req) parts.push(Buffer.from(part));
      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers))
        if (value) headers.set(key, Array.isArray(value) ? value.join(",") : value);
      const response = await handler(
        new Request(origin + req.url, {
          method: req.method,
          headers,
          ...(parts.length ? { body: Buffer.concat(parts).toString("utf8") } : {}),
        }),
      );
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch {
      res.writeHead(500);
      res.end("Isolated test handler failure");
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Local listen failed");
  origin = `http://127.0.0.1:${address.port}`;
  config = {
    origin,
    resource: origin + "/api/mcp",
    encryptionKey: randomToken()
      .slice(0, 32)
      .split("")
      .map((c) => c.charCodeAt(0).toString(16).padStart(2, "0"))
      .join(""),
    clients: {
      isolated: { name: "Isolated test", redirectUris: [origin + "/callback"] },
      "masaarat-codex": { name: "Codex", redirectUris: [origin + "/callback"] },
    },
  };
  // Inject local configuration; production readConfig still requires HTTPS.
  handler = createEndpoint({ config, store, verifyNative: verify, dispatch });
  vi.stubEnv("SUPABASE_URL", "http://127.0.0.1:9");
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "isolated-no-hosted-credentials");
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init),
      url = new URL(request.url);
    if (url.origin === origin) return originalFetch(request, { redirect: "error" });
    if (
      url.origin === "http://127.0.0.1:9" &&
      url.pathname === "/rest/v1/rpc/learning_command" &&
      request.method === "POST"
    ) {
      try {
        return Response.json(
          await learning(
            request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "",
            (await request.json()) as JsonObject,
          ),
        );
      } catch (error) {
        return Response.json(
          {
            message: error instanceof Error ? error.message : "Rejected",
            code: "LOCAL_SQL_DENIED",
          },
          { status: 403 },
        );
      }
    }
    forbidden.push(url.origin + url.pathname);
    throw new Error("Outbound request blocked in isolated MCP acceptance");
  });
}, 60000);
beforeEach(async () => {
  // Only test rate counters are cleared between independent scenarios.
  await db.exec("DELETE FROM mcp_private.entries WHERE namespace='rate'");
});
afterAll(async () => {
  for (const client of clients) await client.close().catch(() => {});
  if (server)
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  await db?.close();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("real local HTTP against the MCP review branch", () => {
  it("delivers mobile consent only to the initiating desktop and still requires a separate write approval", async () => {
    const clientId = "masaarat-codex";
    const verifier = randomToken(),
      state = randomToken();
    const query = new URLSearchParams({
      client_id: clientId,
      state,
      resource: config.resource,
      scope: "learning:read learning:write admin:read",
      response_type: "code",
      redirect_uri: origin + "/callback",
      code_challenge_method: "S256",
      code_challenge: await hash(verifier),
    });
    const begin = await originalFetch(origin + "/api/mcp/oauth/authorize?" + query, {
      redirect: "manual",
    });
    const desktop = new URL(begin.headers.get("location")!);
    expect(desktop.searchParams.get("pair")).toBe("qr");
    const requestId = desktop.searchParams.get("request")!;
    const device = (action: string, id = requestId, token = owner.token) =>
      originalFetch(origin + "/api/mcp/device", {
        method: "POST",
        headers: {
          Origin: origin,
          "Content-Type": "application/json",
          "User-Agent": "Windows NT 10.0 Chrome/120 Edg/120 PrivateString",
          ...(token ? { Authorization: "Bearer " + token } : {}),
        },
        body: JSON.stringify({ action, requestId: id }),
      });
    expect((await device("start", requestId, "")).status).toBe(401);
    expect((await device("start", requestId, other.token)).status).toBe(403);
    const pairing = await (await device("start")).json();
    expect(pairing.clientName).toBe("Codex");
    expect(JSON.stringify(pairing)).not.toContain("PrivateString");
    const ticket = new URL(pairing.url).searchParams.get("mobile")!;
    expect(pairing.url).not.toContain(requestId);
    expect(pairing.url).not.toContain(pairing.match);
    const phone = (match: string, token: string, post = false) =>
      originalFetch(origin + "/api/mcp/consent" + (post ? "" : "?mobile=" + ticket), {
        method: post ? "POST" : "GET",
        headers: {
          Origin: origin,
          Authorization: "Bearer " + token,
          "User-Agent": "iPhone Version/17 Mobile Safari/605",
          "X-Mcp-Match": match,
          "Content-Type": "application/json",
        },
        ...(post
          ? { body: JSON.stringify({ kind: "authorization", id: ticket, approve: true }) }
          : {}),
      });
    expect(await (await device("poll")).json()).toEqual({ pending: true });
    expect((await device("poll", ticket)).ok).toBe(false);
    expect((await device("poll", randomToken())).ok).toBe(false);
    const wrong = pairing.match === "00000000" ? "00000001" : "00000000";
    expect((await phone(wrong, owner.token)).status).toBe(400);
    expect((await phone(pairing.match, other.token, true)).status).toBe(403);
    other.admin = true;
    try {
      expect((await device("start", requestId, other.token)).status).toBe(403);
      expect((await phone(pairing.match, other.token)).status).toBe(403);
      expect((await phone(pairing.match, other.token, true)).status).toBe(403);
    } finally {
      other.admin = false;
    }
    const unverified = await phone(pairing.match, other.token);
    expect(await unverified.json()).not.toHaveProperty("device");
    const view = await phone(pairing.match, owner.token);
    expect(view.status).toBe(200);
    const details = await view.json();
    expect(details).toMatchObject({
      clientName: pairing.clientName,
      device: { kind: "computer", system: "Windows", browser: "Edge" },
    });
    expect(JSON.stringify(details)).not.toContain("PrivateString");
    expect(await (await phone(pairing.match, owner.token, true)).json()).toEqual({
      mobileComplete: true,
    });
    expect((await phone(pairing.match, owner.token, true)).status).toBe(410);
    other.admin = true;
    try {
      expect((await device("poll", requestId, other.token)).status).toBe(403);
    } finally {
      other.admin = false;
    }
    const { redirect } = await (await device("poll")).json();
    const callback = new URL(redirect);
    expect(callback.origin + callback.pathname).toBe(origin + "/callback");
    expect(callback.searchParams.get("state")).toBe(state);
    const exchange = (proof: string) =>
      originalFetch(origin + "/api/mcp/oauth/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          client_id: clientId,
          resource: config.resource,
          code: callback.searchParams.get("code")!,
          code_verifier: proof,
          redirect_uri: origin + "/callback",
        }),
      });
    expect((await exchange(randomToken())).ok).toBe(false);
    const { access_token } = await (await exchange(verifier)).json();
    expect(access_token).toBeTruthy();
    expect((await exchange(verifier)).ok).toBe(false);
    expect((await device("poll")).status).toBe(410);
    const client = new Client({ name: "desktop", version: "1" });
    clients.push(client);
    await client.connect(
      new StreamableHTTPClientTransport(new URL(config.resource), {
        requestInit: { headers: { Authorization: "Bearer " + access_token } },
      }),
    );
    const before = await call(client, "lrn_note_read", { recordId, lesson: "L1" });
    const pending = await call(client, "lrn_note_save", {
      recordId,
      lesson: "L1",
      locale: "en",
      content: "Proposed change",
      revision: (before.value as JsonObject).revision,
      requestId: crypto.randomUUID(),
    });
    expect(pending.status).toBe("confirmation_required");
    expect((await call(client, "lrn_note_read", { recordId, lesson: "L1" })).value).toEqual(
      before.value,
    );
  });
  it("lists all 228 public operations and excludes all 42 internal primitives", async () => {
    const { client } = await connection();
    const listed = await client.listTools();
    const names = listed.tools.map((x) => x.name).sort();
    expect(names).toEqual(
      [
        "masaarat_capabilities",
        ...capabilityCatalog
          .filter((x) => x.type !== "internal")
          .map((x) => x.id.toLowerCase().replaceAll("-", "_")),
      ].sort(),
    );
    expect(names).toHaveLength(229);
  });
  it.each(scopes)("exposes only tools granted by %s", async (scope) => {
    const { client } = await connection([scope]);
    const listed = await client.listTools();
    expect(listed.tools.map((x) => x.name).sort()).toEqual(
      [
        "masaarat_capabilities",
        ...capabilityCatalog
          .filter((x) => x.type !== "internal" && x.scope === scope)
          .map((x) => x.id.toLowerCase().replaceAll("-", "_")),
      ].sort(),
    );
  });
  it("runs all 48 browser helpers without falsely performing an action", async () => {
    const { client } = await connection();
    for (const binding of capabilityCatalog.filter((x) => x.type === "browser")) {
      const result = await call(client, binding.id.toLowerCase().replaceAll("-", "_"));
      expect(result.status, binding.id).toBe("returned");
      expect(result.value, binding.id).toMatchObject({
        performed: false,
        kind: "browser_step",
        url: new URL(binding.path!, origin).href,
      });
    }
    expect(dispatch).not.toHaveBeenCalled();
  }, 60000);
  it("uses native note SQL: approval, owner isolation, one attempt, persistence and revocation", async () => {
    const { client, token } = await connection();
    const note = await call(client, "lrn_note_read", { recordId, lesson: "L1" });
    const input = {
      recordId,
      lesson: "L1",
      locale: "en",
      content: "Local-only acceptance note",
      revision: (note.value as JsonObject).revision,
      requestId: crypto.randomUUID(),
    };
    const pending = await call(client, "lrn_note_save", input);
    expect(pending.status).toBe("confirmation_required");
    expect((await call(client, "lrn_note_read", { recordId, lesson: "L1" })).value).toEqual(
      note.value,
    );
    const approvalId = String(pending.approvalId);
    expect(
      (await consent({ kind: "operation", id: approvalId, approve: true }, other)).status,
    ).toBe(404);
    await expect(call(client, "lrn_note_save", input, approvalId)).rejects.toThrow(
      "MCP_APPROVAL_REQUIRED",
    );
    expect((await consent({ kind: "operation", id: approvalId, approve: true })).status).toBe(200);
    await expect(
      call(client, "lrn_note_save", { ...input, content: "tampered" }, approvalId),
    ).rejects.toThrow("MCP_APPROVAL_REQUIRED");
    const attempts = await Promise.allSettled([
      call(client, "lrn_note_save", input, approvalId),
      call(client, "lrn_note_save", input, approvalId),
    ]);
    expect(attempts.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect((await call(client, "lrn_note_read", { recordId, lesson: "L1" })).value).toMatchObject({
      content: input.content,
    });
    other.admin = true;
    try {
      const otherConnection = await connection(["learning:read"], other);
      await expect(
        call(otherConnection.client, "lrn_note_read", { recordId, lesson: "L1" }),
      ).rejects.toThrow("MCP_NATIVE_UNAVAILABLE");
    } finally {
      other.admin = false;
    }
    // Portable persistence on exFAT: store the real PostgreSQL data image on disk,
    // then initialize a new database from that file, not from cached JS objects.
    const image = path.join(directory, "postgres-data.tar.gz");
    writeFileSync(image, Buffer.from(await (await db.dumpDataDir()).arrayBuffer()));
    await db.close();
    db = new PGlite({ loadDataDir: new Blob([readFileSync(image)]) });
    expect((await call(client, "lrn_note_read", { recordId, lesson: "L1" })).value).toMatchObject({
      content: input.content,
    });
    const audit = await db.query("SELECT payload FROM mcp_private.entries WHERE namespace='audit'");
    expect(JSON.stringify(audit.rows)).not.toContain(input.content);
    expect(JSON.stringify(audit.rows)).not.toContain(owner.token);
    expect((await consent({ kind: "revoke", id: await hash(token), approve: true })).status).toBe(
      200,
    );
    await expect(client.listTools()).rejects.toThrow();
  }, 60000);
  it("cancels a pending write and executes the existing pure calculator", async () => {
    const { client } = await connection();
    const current = await call(client, "lrn_note_read", { recordId, lesson: "L1" });
    const input = {
      recordId,
      lesson: "L1",
      locale: "en",
      content: "Must never be saved",
      revision: (current.value as JsonObject).revision,
      requestId: crypto.randomUUID(),
    };
    const pending = await call(client, "lrn_note_save", input);
    await consent({ kind: "operation", id: pending.approvalId, approve: false });
    await expect(
      call(client, "lrn_note_save", input, String(pending.approvalId)),
    ).rejects.toThrow();
    expect((await call(client, "lrn_note_read", { recordId, lesson: "L1" })).value).toEqual(
      current.value,
    );
    expect(
      (
        await call(client, "ext_furniture", {
          width: 600,
          height: 600,
          depth: 300,
          thickness: 18,
          backThickness: 6,
        })
      ).value,
    ).toHaveProperty("innerWidth");
  });
  it.each(["admin role removed", "connection revoked"])(
    "blocks an approved admin operation before execution with %s",
    async (reason) => {
      const { client, token } = await connection(["admin:write"]);
      const input = { parentId: crypto.randomUUID(), reference: "isolated approval check" };
      const pending = await call(client, "adm_parent_approve", input);
      expect(pending.status).toBe("confirmation_required");
      const approvalId = String(pending.approvalId);
      const key = await hash(approvalId);
      const confirmation = await consent({ kind: "operation", id: approvalId, approve: true });
      expect(confirmation.status).toBe(200);
      expect(await confirmation.json()).toEqual({ approved: true });
      expect((await store.read("approval", key))?.consumed).toBe(false);

      try {
        if (reason === "admin role removed") owner.admin = false;
        else {
          const revoke = await consent({ kind: "revoke", id: await hash(token), approve: true });
          expect(revoke.status).toBe(200);
          expect(await revoke.json()).toEqual({ revoked: true });
        }
        const denied = await fetch(config.resource, {
          method: "POST",
          headers: {
            Authorization: "Bearer " + token,
            Accept: "application/json, text/event-stream",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name: "adm_parent_approve", arguments: { input, approvalId } },
          }),
        });
        expect(denied.status).toBe(401);
        expect(await denied.json()).toEqual({ error: "invalid_token" });
        expect((await store.read("approval", key))?.consumed).toBe(false);
        expect(dispatch).not.toHaveBeenCalled();
        expect(forbidden).toEqual([]);
      } finally {
        owner.admin = true;
      }
    },
  );
  it("rechecks removed admin rights and ended native sessions", async () => {
    const { client } = await connection();
    owner.admin = false;
    try {
      await expect(client.listTools()).rejects.toThrow();
    } finally {
      owner.admin = true;
    }
    await db.query("UPDATE auth.sessions SET not_after=now()-interval '1 second' WHERE id=$1", [
      owner.sessionId,
    ]);
    try {
      await expect(client.listTools()).rejects.toThrow();
    } finally {
      await db.query("UPDATE auth.sessions SET not_after=now()+interval '1 hour' WHERE id=$1", [
        owner.sessionId,
      ]);
    }
  });
  it("rejects invalid input for every exposed tool before native execution", async () => {
    const operations = buildOperations(origin, dispatch);
    const engine = new Operations(operations, store, origin);
    const principal = {
      ...owner,
      grantId: randomToken(),
      clientId: "isolated",
      scopes: [...scopes],
    };
    for (const op of operations) {
      await expect(engine.call(op.id, null, principal), op.id).rejects.toThrow();
      await expect(engine.call(op.id, {}, { ...principal, scopes: [] }), op.id).rejects.toThrow(
        "insufficient_scope",
      );
      if (op.scope.startsWith("admin:"))
        await expect(engine.call(op.id, {}, { ...principal, admin: false }), op.id).rejects.toThrow(
          "MCP_ADMIN_MFA_REQUIRED",
        );
    }
    expect(dispatch).not.toHaveBeenCalled();
    expect(forbidden).toEqual([]);
  });
});
