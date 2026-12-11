// @vitest-environment node
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { expect, it } from "vitest";

it("keeps grading and review scheduling available when the native migration restricts client writes", async () => {
  const db = new PGlite();
  const folder = mkdtempSync(join(tmpdir(), "masaarat-quiz-grants-"));
  try {
    await db.exec(`
      CREATE ROLE anon;
      CREATE ROLE authenticated;
      CREATE ROLE service_role BYPASSRLS;
      CREATE SCHEMA auth;
      GRANT USAGE ON SCHEMA auth TO authenticated, service_role;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
        $$ SELECT nullif(current_setting('fixture.uid', true), '')::uuid $$;
      CREATE FUNCTION public.update_updated_at_column() RETURNS trigger LANGUAGE plpgsql AS
        $$ BEGIN NEW.updated_at = now(); RETURN NEW; END $$;
    `);
    for (const file of [
      "supabase/migrations/20260520201444_9de74f71-3ab1-4408-811f-c96177dfdf75.sql",
      "supabase/migrations/20260529092642_ce343dca-daa2-409a-ad22-853465d8c232.sql",
      "drizzle/migrations/0081_review_schedule_privileges.sql",
    ]) await db.exec(readFileSync(file, "utf8"));
    await db.exec("GRANT ALL ON public.lesson_quiz_attempts TO anon, authenticated, service_role");
    await db.exec(`CREATE POLICY lc09_active_account ON public.lesson_quiz_attempts AS RESTRICTIVE
      FOR ALL TO authenticated USING (true) WITH CHECK (true)`);
    const tags = ["0088_trusted_quiz_writer", "0089_trusted_quiz_writer_postcondition"];
    const journal = JSON.parse(readFileSync("drizzle/migrations/meta/_journal.json", "utf8"));
    const entries = journal.entries.filter((entry: { tag: string }) => tags.includes(entry.tag));
    expect(entries.map((entry: { tag: string }) => entry.tag)).toEqual(tags);
    mkdirSync(join(folder, "meta"));
    writeFileSync(join(folder, "meta/_journal.json"), JSON.stringify({ ...journal, entries }));
    for (const tag of tags) {
      copyFileSync(`drizzle/migrations/${tag}.sql`, join(folder, `${tag}.sql`));
    }
    await migrate(drizzle(db), { migrationsFolder: folder });
    for (const role of ["anon", "authenticated"]) {
      const rights = await db.query(`SELECT
        has_any_column_privilege($1,'public.lesson_quiz_attempts','INSERT') AS insert,
        has_any_column_privilege($1,'public.lesson_quiz_attempts','UPDATE') AS update,
        has_table_privilege($1,'public.lesson_quiz_attempts','DELETE') AS delete,
        has_table_privilege($1,'public.lesson_quiz_attempts','TRUNCATE') AS truncate,
        has_any_column_privilege($1,'public.lesson_quiz_attempts','SELECT') AS read`, [role]);
      expect(rights.rows).toEqual([{ insert: false, update: false, delete: false, truncate: false, read: role === "authenticated" }]);
    }
    const accounts = [
      { id: "00000000-0000-4000-8000-000000000001", correct: true },
      { id: "00000000-0000-4000-8000-000000000002", correct: false },
    ];
    await db.exec("SET ROLE service_role");
    for (const { id, correct } of accounts) {
      await db.query(`INSERT INTO public.lesson_quiz_attempts
        (user_id,lesson_id,question_id,selected_index,is_correct) VALUES ($1,'lesson','question',0,$2)`, [id, correct]);
    }
    await db.exec("RESET ROLE; SET ROLE authenticated");
    for (const { id, correct } of accounts) {
      await db.query("SELECT set_config('fixture.uid',$1,false)", [id]);
      expect((await db.query("SELECT user_id,is_correct FROM public.lesson_quiz_attempts")).rows)
        .toEqual([{ user_id: id, is_correct: correct }]);
      expect((await db.query("SELECT user_id,reviews,lapses FROM public.lesson_review_schedule")).rows)
        .toEqual([{ user_id: id, reviews: correct ? 1 : 0, lapses: correct ? 0 : 1 }]);
    }
  } finally {
    await db.close();
    rmSync(folder, { recursive: true, force: true });
  }
}, 20000);
