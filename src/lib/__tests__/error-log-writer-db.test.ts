// @vitest-environment node
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { expect, it } from "vitest";

it("keeps diagnostic reports available to the server-side admin report and closes direct inserts", async () => {
  const db = new PGlite();
  const folder = mkdtempSync(join(tmpdir(), "masaarat-error-log-test-"));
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
    // The hosted admin report reads through the service after verifying the
    // admin. Later hardening revoked direct authenticated SELECT.
    await db.exec(`
      REVOKE SELECT ON public.client_error_logs FROM authenticated;
      CREATE POLICY lc09_active_account ON public.client_error_logs AS RESTRICTIVE
        FOR ALL TO authenticated USING (true) WITH CHECK (true);
      INSERT INTO public.client_error_logs(message) VALUES ('existing fixture');
    `);
    const grants = `SELECT has_table_privilege('anon','public.client_error_logs','INSERT') AS visitor,
      has_table_privilege('authenticated','public.client_error_logs','INSERT') AS learner,
      has_table_privilege('service_role','public.client_error_logs','INSERT') AS service`;
    expect((await db.query(grants)).rows).toEqual([{ visitor: true, learner: true, service: true }]);
    // Start at the verified 0085 watermark so the installed migrator executes
    // the pending file with production statement boundaries and records it.
    await db.exec(`
      CREATE SCHEMA drizzle;
      CREATE TABLE drizzle.__drizzle_migrations (id serial PRIMARY KEY, hash text NOT NULL, created_at bigint);
      INSERT INTO drizzle.__drizzle_migrations(hash, created_at)
      VALUES ('b00db180767524be8647b91640e129ff748245f520201f93d052208006246a74', 1796940342868);
    `);
    const tags = ["0086_error_report_writer_privacy", "0087_error_report_writer_postcondition"];
    const journal = JSON.parse(readFileSync("drizzle/migrations/meta/_journal.json", "utf8"));
    const entries = journal.entries.filter((entry: { tag: string }) => tags.includes(entry.tag));
    expect(entries.map((entry: { tag: string }) => entry.tag)).toEqual(tags);
    mkdirSync(join(folder, "meta"));
    writeFileSync(join(folder, "meta/_journal.json"), JSON.stringify({ ...journal, entries }));
    for (const tag of tags) copyFileSync(`drizzle/migrations/${tag}.sql`, join(folder, `${tag}.sql`));
    await migrate(drizzle(db), { migrationsFolder: folder });
    expect((await db.query("SELECT created_at::text FROM drizzle.__drizzle_migrations ORDER BY id")).rows)
      .toEqual([{ created_at: "1796940342868" }, { created_at: "1796949522886" }, { created_at: "1796951559036" }]);
    expect((await db.query(grants)).rows).toEqual([{ visitor: false, learner: false, service: true }]);
    expect((await db.query("SELECT has_any_column_privilege('authenticated','public.client_error_logs','SELECT') AS can_read")).rows)
      .toEqual([{ can_read: false }]);
    await db.exec("SET ROLE service_role; INSERT INTO public.client_error_logs(message) VALUES ('new fixture')");
    expect((await db.query("SELECT message FROM public.client_error_logs ORDER BY message")).rows)
      .toEqual([{ message: "existing fixture" }, { message: "new fixture" }]);
  } finally {
    await db.close();
    rmSync(folder, { recursive: true, force: true });
  }
}, 20000);
