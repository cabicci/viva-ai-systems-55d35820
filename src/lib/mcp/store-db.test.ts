// @vitest-environment node
import { beforeAll, afterAll, describe, it, expect } from "vitest";
import { PGlite } from "@electric-sql/pglite";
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
