// @vitest-environment node
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { changeAccountAccess } from "../account-block.server";
import { describe, expect, it, vi } from "vitest";
import { assertAdminRole } from "@/lib/admin-role.server";

describe("shared administrator role boundary", () => {
  it("checks the verified caller and accepts only a successful boolean grant", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: true, error: null });
    await expect(
      assertAdminRole({ userId: "verified-admin", supabase: { rpc } }),
    ).resolves.toBeUndefined();
    expect(rpc).toHaveBeenCalledExactlyOnceWith("has_role", {
      _user_id: "verified-admin",
      _role: "admin",
    });
  });

  it.each([false, null, undefined, 0, 1, "true", "false", [], {}])(
    "denies a non-grant response %#",
    async (data) => {
      const rpc = vi.fn().mockResolvedValue({ data, error: null });
      await expect(
        assertAdminRole({ userId: "verified-member", supabase: { rpc } }),
      ).rejects.toThrow("Forbidden: admin role required");
    },
  );

  it("rejects backend errors even if data is true without disclosing their contents", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: true, error: { message: "PRIVATE_DETAIL" } });
    await expect(assertAdminRole({ userId: "verified-admin", supabase: { rpc } })).rejects.toThrow(
      /^Authorization check failed$/,
    );
  });

  it("rechecks each request and observes a role withdrawal", async () => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({ data: true, error: null })
      .mockResolvedValueOnce({ data: false, error: null });
    const context = { userId: "verified-admin", supabase: { rpc } };
    await assertAdminRole(context);
    await expect(assertAdminRole(context)).rejects.toThrow("Forbidden: admin role required");
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it("keeps concurrent caller identities and results separate", async () => {
    const rpc = vi.fn((_name, args) =>
      Promise.resolve({ data: args._user_id === "admin", error: null }),
    );
    const results = await Promise.allSettled([
      assertAdminRole({ userId: "member", supabase: { rpc } }),
      assertAdminRole({ userId: "admin", supabase: { rpc } }),
    ]);
    expect(results.map((result) => result.status)).toEqual(["rejected", "fulfilled"]);
    expect(rpc).toHaveBeenCalledTimes(2);
  });
});

const owner = "10000000-0000-4000-8000-000000000001";
const learner = "10000000-0000-4000-8000-000000000002";

function fixture(aal = "aal2", role = "user", adminRole = true) {
  const rpc = vi.fn(async (name: string) => ({
    data: name === "has_role" ? adminRole : "2027-01-01T00:00:00Z",
    error: null,
  }));
  const context = {
    userId: owner,
    claims: { aal },
    supabase: {
      rpc,
      auth: { getUser: async () => ({ data: { user: { id: owner } }, error: null }) },
    },
  };
  const update = vi.fn(
    async (id: string, attrs: { ban_duration: string; app_metadata: Record<string, string> }) => ({
      data: {
        user: {
          id,
          app_metadata: attrs.app_metadata,
          banned_until: attrs.ban_duration === "none" ? null : "2190-01-01T00:00:00Z",
        },
      },
      error: null,
    }),
  );
  const current = { id: learner, banned_until: null as string | null };
  const service = vi.fn(async () => ({
    from: () => ({ select: () => ({ eq: async () => ({ data: [{ role }], error: null }) }) }),
    auth: {
      admin: {
        getUserById: async () => ({ data: { user: current }, error: null }),
        updateUserById: update,
      },
    },
    channel: () => ({ send: async () => "ok" }),
    removeChannel: async () => "ok",
  }));
  const run = (target = learner, expectedUntil: string | null = null) =>
    changeAccountAccess(
      context as unknown as Parameters<typeof changeAccountAccess>[0],
      { target, expectedUntil, action: expectedUntil ? "unban" : "ban" },
      service as unknown as Parameters<typeof changeAccountAccess>[2],
    );
  return { run, update, service, current };
}
describe("administrator account actions", () => {
  it("uses the verified second factor and refuses self or privileged targets", async () => {
    for (const case1 of [
      fixture("aal1"),
      fixture("aal2", "user", false),
      fixture("aal2", "admin"),
      fixture("aal2", "moderator"),
    ]) {
      await expect(case1.run()).rejects.toThrow();
      expect(case1.update).not.toHaveBeenCalled();
    }
    const actor = fixture();
    await expect(actor.run(owner)).rejects.toThrow();
    expect(actor.service).not.toHaveBeenCalled();
  });
  it("issues one scoped update per transition and rejects stale state", async () => {
    const { run, update, current } = fixture();
    const first = await run();
    expect(first.blocked).toBe(true);
    expect(update).toHaveBeenCalledWith(learner, {
      ban_duration: "876000h",
      app_metadata: { masaarat_access_after: expect.any(String) },
    });
    current.banned_until = first.until;
    await expect(run()).rejects.toThrow();
    expect(update).toHaveBeenCalledTimes(1);
    expect((await run(learner, first.until)).blocked).toBe(false);
    expect(update).toHaveBeenLastCalledWith(learner, {
      ban_duration: "none",
      app_metadata: { masaarat_access_after: expect.any(String) },
    });
  });
  it("does not repeat an uncertain provider operation", async () => {
    const { run, update } = fixture();
    update.mockRejectedValueOnce(new Error("offline"));
    await expect(run()).rejects.toThrow();
    expect(update).toHaveBeenCalledTimes(1);
  });
});
it("applies and rolls back the account guard, retaining the sign-in boundary after release", async () => {
  const db = new PGlite();
  try {
    const sid = "10000000-0000-4000-8000-000000000003";
    await db.exec(`
 CREATE ROLE anon; CREATE ROLE service_role; CREATE ROLE authenticated; CREATE ROLE authenticator;
 CREATE SCHEMA auth;
 CREATE TABLE auth.users(id uuid primary key,banned_until timestamptz,raw_app_meta_data jsonb);
 CREATE TABLE auth.sessions(id uuid primary key,user_id uuid,created_at timestamptz);
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$select '${learner}'::uuid$$;
 CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql AS $$select jsonb_build_object('session_id','${sid}')$$;
 CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$select current_setting('test.actor',true)$$;
 INSERT INTO auth.users VALUES ('${learner}',NULL,'{}');
 INSERT INTO auth.sessions VALUES ('${sid}','${learner}','2025-01-01T00:00:00Z');
 SET test.actor='authenticated';
 `);
    await db.exec(readFileSync("drizzle/proposed/account_access_100.sql", "utf8"));
    const check = () => db.query("SELECT public.masaarat_account_access() IS NOT NULL AS allowed");
    expect((await check()).rows).toEqual([{ allowed: true }]);
    await db.exec(
      "UPDATE auth.users SET banned_until=now()+interval '1 day', raw_app_meta_data=jsonb_build_object('masaarat_access_after','2026-01-01T00:00:00Z')",
    );
    await expect(check()).rejects.toThrow("ACCOUNT_ACCESS_CLOSED");
    await db.exec("SET test.actor='service_role'");
    expect((await check()).rows).toEqual([{ allowed: true }]);
    await db.exec("SET test.actor='anon'");
    expect((await check()).rows).toEqual([{ allowed: true }]);
    await db.exec("SET test.actor='authenticated'; UPDATE auth.users SET banned_until=NULL");
    await expect(check()).rejects.toThrow("ACCOUNT_ACCESS_CLOSED");
    await db.exec("UPDATE auth.sessions SET created_at='2026-02-01T00:00:00Z'");
    expect((await check()).rows).toEqual([{ allowed: true }]);
    await db.exec(readFileSync("drizzle/proposed/account_access_100.rollback.sql", "utf8"));
    expect(
      (
        await db.query(
          "select not exists(select 1 from pg_db_role_setting s where s.setrole='authenticator'::regrole and 'pgrst.db_pre_request=public.masaarat_account_access'=any(s.setconfig)) as reset",
        )
      ).rows,
    ).toEqual([{ reset: true }]);
    await db.exec("DROP FUNCTION public.masaarat_account_access()");
    expect(
      (
        await db.query(
          "select to_regprocedure('public.masaarat_account_access()') is null as removed",
        )
      ).rows,
    ).toEqual([{ removed: true }]);
  } finally {
    await db.close();
  }
}, 30000);
