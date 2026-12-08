// @vitest-environment node
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { accountDeletionTestDb } from "./fixtures/account-deletion-db";

it("enforces session assurance for admin RPCs and RLS while retaining ordinary learner access", async () => {
  const db = await accountDeletionTestDb();
  const admin = "00000000-0000-4000-8000-000000000001";
  const student = "00000000-0000-4000-8000-000000000002";
  try {
    await db.exec(`
      CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$
        SELECT jsonb_build_object('role',current_setting('request.jwt.claim.role',true),
                                  'aal',current_setting('request.jwt.claim.aal',true))
      $$;
      INSERT INTO public.user_roles VALUES ('${admin}','admin'),('${student}','user');
    `);
    await db.exec(readFileSync("drizzle/proposed/admin_session_mfa.sql", "utf8"));
    await db.exec("SET ROLE authenticated; SET request.jwt.claim.role = 'authenticated'");
    async function access(user: string, aal: string) {
      await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.aal',$2,false)", [user, aal]);
      const result = await db.query(`SELECT public.has_role(auth.uid(),'admin') AS admin,
        public.has_role(auth.uid(),'user') AS learner, EXISTS(SELECT FROM public.lc09_policy_probe) AS dashboard`);
      return result.rows[0];
    }
    expect(await access(admin, "aal1")).toEqual({ admin: false, learner: false, dashboard: false });
    expect(await access(admin, "")).toEqual({ admin: false, learner: false, dashboard: false });
    expect(await access(admin, "aal2")).toEqual({ admin: true, learner: false, dashboard: true });
    expect(await access(student, "aal1")).toEqual({ admin: false, learner: true, dashboard: false });
    expect(await access(student, "aal2")).toEqual({ admin: false, learner: true, dashboard: false });
  } finally {
    await db.close();
  }
}, 60000);
