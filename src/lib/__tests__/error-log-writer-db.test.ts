// @vitest-environment node
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";

it("keeps diagnostic inserts service-only and preserves admin reads and stored reports", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE ROLE anon;
      CREATE ROLE authenticated;
      CREATE ROLE service_role BYPASSRLS;
      CREATE SCHEMA auth;
      CREATE TYPE public.app_role AS ENUM ('admin');
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
        $$ SELECT nullif(current_setting('fixture.uid', true),'')::uuid $$;
      CREATE FUNCTION public.has_role(uuid, public.app_role) RETURNS boolean LANGUAGE sql STABLE AS
        $$ SELECT $1 = '00000000-0000-0000-0000-000000000001'::uuid AND $2 = 'admin' $$;
      CREATE TABLE public.roadmap_items (id integer);
    `);
    for (const file of [
      "supabase/migrations/20260527121043_b2b5118f-cf55-49e4-a84b-110c12e5dab4.sql",
      "supabase/migrations/20260531130313_3f6ad194-d203-4fd3-9298-2dba35e66664.sql",
    ]) await db.exec(readFileSync(file, "utf8"));
    await db.exec("INSERT INTO public.client_error_logs(message) VALUES ('existing fixture')");
    const grants = `SELECT has_table_privilege('anon','public.client_error_logs','INSERT') AS visitor,
      has_table_privilege('authenticated','public.client_error_logs','INSERT') AS learner,
      has_table_privilege('service_role','public.client_error_logs','INSERT') AS service`;
    expect((await db.query(grants)).rows).toEqual([{ visitor: true, learner: true, service: true }]);
    await db.exec(readFileSync("drizzle/migrations/0086_error_report_writer_privacy.sql", "utf8"));
    expect((await db.query(grants)).rows).toEqual([{ visitor: false, learner: false, service: true }]);
    await db.exec("SET ROLE service_role; INSERT INTO public.client_error_logs(message) VALUES ('new fixture'); RESET ROLE;");
    await db.exec("SET ROLE authenticated");
    expect((await db.query("SELECT message FROM public.client_error_logs")).rows).toEqual([]);
    await db.exec("SET fixture.uid = '00000000-0000-0000-0000-000000000001'");
    expect((await db.query("SELECT message FROM public.client_error_logs ORDER BY message")).rows)
      .toEqual([{ message: "existing fixture" }, { message: "new fixture" }]);
  } finally {
    await db.close();
  }
}, 20000);
