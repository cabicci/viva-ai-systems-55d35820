// @vitest-environment node
import { beforeAll, afterAll, describe, it, expect } from "vitest";
import { Operations } from "./operations.server";
import { z } from "zod";
import { PGlite } from "@electric-sql/pglite";
import { RenewableGrants, renewableClient, type GrantChange } from "./renewal.server";
import { Authorization } from "./oauth.server";
import { randomToken, hash } from "./crypto.server";
import type { Config, Entry, NativeIdentity, Store } from "./contracts";
import { readFile } from "node:fs/promises";
let db: PGlite;
const owner = "00000000-0000-4000-8000-000000000001",
  session = "00000000-0000-4000-8000-000000000002";
async function command(
  action: string,
  n = "approval",
  key = "a".repeat(43),
  user: string | null = owner,
  payload: unknown = { approved: false },
) {
  return (
    await db.query<{ value: unknown }>(
      "select public.mcp_store($1,$2,$3,$4,$5::jsonb,now()+interval '5 minutes') value",
      [action, n, key, user, JSON.stringify(payload)],
    )
  ).rows[0].value;
}
beforeAll(async () => {
  db = new PGlite();
  await db.exec(`create role anon;create role authenticated;create role service_role;
 create schema billing;create schema auth;
 create table auth.users(id uuid primary key);
 insert into auth.users values('${owner}');
 create table auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz);
 create function billing.is_service_role_caller() returns boolean language sql as $$select current_setting('request.jwt.claim.role',true)='service_role'$$;
 create function billing.commercial_account_allowed(uuid) returns boolean language sql as $$select coalesce(current_setting('test.account_blocked',true),'false')<>'true'$$;
 select set_config('request.jwt.claim.role','service_role',false);`);
  await db.exec(
    await readFile(
      new URL("../../../drizzle/migrations/0097_masaarat_mcp_authorization.sql", import.meta.url),
      "utf8",
    ),
  );
  await db.exec(
    await readFile(
      new URL(
        "../../../drizzle/migrations/0098_mcp_authorization_postcondition.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  await db.exec(
    await readFile(
      new URL("../../../drizzle/migrations/0099_mcp_renewable_connections.sql", import.meta.url),
      "utf8",
    ),
  );
}, 30000);
afterAll(async () => db?.close());
describe("actual MCP store migration", () => {
  it("rejects a postcondition check if anonymous schema access is introduced", async () => {
    await db.exec("begin; grant usage on schema mcp_private to anon;");
    try {
      await expect(
        db.exec(
          await readFile(
            new URL(
              "../../../drizzle/migrations/0098_mcp_authorization_postcondition.sql",
              import.meta.url,
            ),
            "utf8",
          ),
        ),
      ).rejects.toThrow(/Client access to MCP storage/);
    } finally {
      await db.exec("rollback");
    }
  });
  it("is private and authenticated users cannot invoke its privileged operations", async () => {
    await db.exec("set role authenticated");
    try {
      await expect(command("create")).rejects.toThrow(/permission denied/);
      await expect(db.query("select * from mcp_private.entries")).rejects.toThrow(
        /permission denied/,
      );
    } finally {
      await db.exec("reset role");
    }
  });
  it("atomically takes one approved request and cannot take it as another user", async () => {
    await command("create");
    expect(
      await command("consume", "approval", "a".repeat(43), "00000000-0000-4000-8000-000000000099"),
    ).toBeNull();
    expect(await command("approve")).toBe(true);
    const replies = await Promise.all([command("consume"), command("consume")]);
    expect(replies.filter(Boolean)).toHaveLength(1);
    expect(await command("approve")).toBe(false);
  });
  it("revokes only the owning user's connection and returns no encrypted session in lists", async () => {
    await command("create", "grant", "g".repeat(43), owner, {
      clientId: "codex",
      scopes: ["admin:read"],
      encryptedSession: "secret-ciphertext",
    });
    const list = await command("list", "grant");
    expect(JSON.stringify(list)).not.toContain("ciphertext");
    expect(
      await command("revoke", "grant", "g".repeat(43), "00000000-0000-4000-8000-000000000099"),
    ).toBe(false);
    expect(await command("revoke", "grant", "g".repeat(43))).toBe(true);
    expect(await command("list", "grant")).toEqual([]);
  });
  it("checks the exact active native session and account lifecycle", async () => {
    const query = () =>
      db.query<{ value: boolean }>("select public.mcp_session_active($1,$2) value", [
        owner,
        session,
      ]);
    expect((await query()).rows[0].value).toBe(false);
    await db.query("insert into auth.sessions values($1,$2,now()+interval '1 hour')", [
      session,
      owner,
    ]);
    expect((await query()).rows[0].value).toBe(true);
    await db.exec("select set_config('test.account_blocked','true',false)");
    expect((await query()).rows[0].value).toBe(false);
    await db.exec(
      "select set_config('test.account_blocked','false',false);delete from auth.sessions",
    );
    expect((await query()).rows[0].value).toBe(false);
  });
  it("has an atomic bounded rate counter", async () => {
    const values = [];
    for (let i = 0; i < 61; i++) values.push(await command("rate", "rate", "r".repeat(43)));
    expect(values.filter(Boolean)).toHaveLength(60);
    expect(values.at(-1)).toBe(false);
  });
  it("erases account-bound grants, approval payloads and audit when the account is deleted", async () => {
    await db.query("delete from auth.users where id=$1", [owner]);
    expect(
      (
        await db.query<{ n: number }>(
          "select count(*)::int n from mcp_private.entries where user_id=$1",
          [owner],
        )
      ).rows[0].n,
    ).toBe(0);
  });
});
it("rotates an owner grant beyond the browser expiry and closes only its own family", async () => {
  await db.query("insert into auth.users(id) values($1) on conflict do nothing", [owner]);
  let clock = Date.now();
  const redirect = "http://127.0.0.1/callback";
  const cfg: Config = {
    origin: "https://masaarat.ai",
    resource: "https://masaarat.ai/api/mcp",
    encryptionKey: "e".repeat(64),
    clients: { [renewableClient]: { name: "Codex", redirectUris: [redirect] } },
  };
  const read = async (ns: string, id: string) => (await command("read", ns, id)) as Entry | null;
  const store: Store = {
    approve: async (key, uid) => !!(await command("approve", "approval", key, uid)),
    revoke: async (ns, key, uid) => !!(await command("revoke", ns, key, uid)),
    grants: async (uid) => command("list", "grant", "l".repeat(43), uid),
    rate: async (key, uid) => !!(await command("rate", "rate", key, uid)),
    read,
    create: async (ns, key, uid, value) => {
      await command("create", ns, key, uid, value);
    },
    consume: async (ns, key, uid) =>
      (await command("consume", ns, key, uid)) as Record<string, unknown> | null,
  };
  const change: GrantChange = async (action, id, uid, gen, value) =>
    (
      await db.query<{ ok: boolean }>(
        "select public.mcp_change_connection($1,$2,$3,$4,$5::jsonb) ok",
        [action, id, uid, gen, JSON.stringify(value)],
      )
    ).rows[0].ok;
  let admin = true;
  const identity = async (token: string): Promise<NativeIdentity> => ({
    token,
    userId: owner,
    sessionId: token === "browser" ? session : "00000000-0000-4000-8000-000000000003",
    expires: Math.floor(clock / 1000) + 3600,
    admin,
  });
  const r = new RenewableGrants(
    cfg,
    store,
    identity,
    async (refresh) => ({
      access: refresh === "shared" ? "browser" : "isolated",
      refresh: "rotated-native",
    }),
    change,
    () => clock,
  );
  const auth = new Authorization(cfg, store, identity, () => clock, r);
  const selected = "platform:read admin:write";
  const verifier = randomToken();
  const start = async (scope = selected) =>
    new URL(
      await auth.begin({
        client_id: renewableClient,
        resource: cfg.resource,
        scope,
        state: randomToken(),
        redirect_uri: redirect,
        response_type: "code",
        code_challenge: await hash(verifier),
        code_challenge_method: "S256",
      }),
    ).searchParams.get("request")!;
  const browser = await identity("browser");
  const id = await start();
  await auth.ownedRequest(id, browser, true);
  await expect(auth.approve(id, browser, true, "shared")).rejects.toThrow("invalid_grant");
  const login = async (id: string, mobile = false) => {
    const currentBrowser = await identity("browser");
    let callback: string;
    if (mobile) {
      const pair = await auth.startPairing(id, currentBrowser);
      const ticket = new URL(pair.url).searchParams.get("mobile")!;
      const raw = await auth.openPairing(ticket, pair.match);
      await auth.approve(raw, currentBrowser, true, "dedicated", true);
      callback = (await auth.pollPairing(id, currentBrowser)).redirect!;
    } else {
      await auth.ownedRequest(id, currentBrowser, true);
      callback = await auth.approve(id, currentBrowser, true, "dedicated");
    }
    const code = new URL(callback).searchParams.get("code");
    const result = await auth.exchange({
      grant_type: "authorization_code",
      client_id: renewableClient,
      code,
      code_verifier: verifier,
      resource: cfg.resource,
      redirect_uri: redirect,
    });
    if (!("refresh_token" in result)) throw Error("Missing refresh token");
    return result;
  };
  const one = await login(id, true),
    two = await login(await start());
  const access = (token: string) =>
    auth.authenticate(new Request(cfg.resource, { headers: { Authorization: "Bearer " + token } }));
  const rotate = (refresh: string, fields = {}) =>
    r.rotate({
      grant_type: "refresh_token",
      client_id: renewableClient,
      refresh_token: refresh,
      ...fields,
    });
  const before = await access(one.access_token);
  clock += 3600001;
  await expect(access(one.access_token)).rejects.toThrow("invalid_token");
  await expect(rotate(one.refresh_token, { client_id: "another" })).rejects.toThrow(
    "invalid_grant",
  );
  await expect(rotate(one.refresh_token, { scope: "admin:read" })).rejects.toThrow("invalid_scope");
  const rotated = await rotate(one.refresh_token);
  const after = await access(rotated.access_token);
  expect(after.grantId).toBe(before.grantId);
  expect(after.scopes).toEqual(selected.split(" "));
  let executions = 0;
  const operations = new Operations(
    [
      {
        id: "edit",
        title: "Edit fixture",
        description: "",
        scope: "admin:write",
        write: true,
        input: z.object({}),
        run: async () => ++executions,
      },
    ],
    store,
    cfg.origin,
    () => clock,
  );
  const proposed = await operations.call("edit", {}, after);
  expect(proposed.status).toBe("confirmation_required");
  const approval = proposed.approvalId!;
  await expect(operations.call("edit", {}, after, approval)).rejects.toThrow(
    "MCP_APPROVAL_REQUIRED",
  );
  expect(executions).toBe(0);
  expect(await store.approve(await hash(approval), owner)).toBe(true);
  await operations.call("edit", {}, after, approval);
  await expect(operations.call("edit", {}, after, approval)).rejects.toThrow(
    "MCP_ALREADY_ATTEMPTED",
  );
  expect((await operations.call("edit", {}, after)).status).toBe("confirmation_required");
  expect(executions).toBe(1);
  await expect(rotate(one.refresh_token)).rejects.toThrow("invalid_grant");
  await expect(access(rotated.access_token)).rejects.toThrow("invalid_token");
  const sibling = await rotate(two.refresh_token);
  const other = await access(sibling.access_token);
  expect(other.grantId).not.toBe(before.grantId);
  expect(await change("close", other.grantId, "00000000-0000-4000-8000-000000000098", 0, {})).toBe(
    false,
  );
  const readOnly = await login(await start("platform:read"));
  admin = false;
  await expect(access(readOnly.access_token)).rejects.toThrow("invalid_token");
  await expect(rotate(readOnly.refresh_token)).rejects.toThrow("invalid_grant");
  await expect(access(sibling.access_token)).rejects.toThrow("invalid_token");
  await expect(rotate(sibling.refresh_token)).rejects.toThrow("invalid_grant");
  admin = true;
  const third = await login(await start());
  await r.revokeToken(third.refresh_token, renewableClient);
  await r.revokeToken(third.refresh_token, renewableClient);
  const lifecycle = await db.query<{ event: string; via: string }>(
    "select payload->>'event' as event, payload->>'via' as via from mcp_private.entries where namespace='audit' and user_id=$1 and payload ? 'event' order by event",
    [owner],
  );
  expect(lifecycle.rows).toEqual([
    ...Array.from({ length: 4 }, () => ({ event: "connection.linked", via: "authorization" })),
    { event: "connection.revoked", via: "client" },
  ]);
  await expect(access(third.access_token)).rejects.toThrow("invalid_token");
  await expect(rotate(third.refresh_token)).rejects.toThrow("invalid_grant");
});
