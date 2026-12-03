/** @vitest-environment node */
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("binds public titles to all current approvals, storage revisions and the Kids release gate", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
      CREATE SCHEMA curriculum_private; CREATE SCHEMA storage;
      CREATE TABLE public.kids_content_approvals(level_id text,locale text,lesson_number int,approved_sha256 text);
      CREATE TABLE storage.objects(id uuid default gen_random_uuid(),bucket_id text,name text,version text,archived_at timestamptz,is_delete_marker bool);
      CREATE TABLE public.gate(open bool); INSERT INTO public.gate VALUES(true);
      CREATE FUNCTION public.kids_public_launch_open() RETURNS boolean LANGUAGE sql AS $$ SELECT open FROM public.gate $$;
      INSERT INTO public.kids_content_approvals SELECT 'level-3','en',n,repeat('a',64) FROM generate_series(1,12) n;
      INSERT INTO storage.objects(bucket_id,name,version) SELECT 'kids-lesson-content','level-3/lesson-'||lpad(n::text,2,'0')||'/en.json','v1' FROM generate_series(1,12) n;`);
    await db.exec(readFileSync("drizzle/migrations/0079_kids_public_level_titles.sql", "utf8"));
    const read = async () =>
      (
        await db.query<{ s: { revision?: string; titles?: unknown[] } | null }>(
          "select public.kids_catalogue_title_snapshot('level-3','en') as s",
        )
      ).rows[0].s;
    const titles = Array.from({ length: 12 }, (_, i) => ({
      lessonNumber: i + 1,
      title: "Public " + i,
    }));
    const write = async (revision: string, t: unknown) =>
      (
        await db.query<{ ok: boolean }>(
          "select public.remember_kids_catalogue_titles('level-3','en',$1,$2) as ok",
          [revision, JSON.stringify(t)],
        )
      ).rows[0].ok;
    const revision = (await read())!.revision!;
    expect(revision).toMatch(/^[a-f0-9]{64}$/);
    await db.exec("SET ROLE anon");
    await expect(write(revision, titles)).rejects.toThrow(/permission denied/);
    await db.exec("RESET ROLE; SET ROLE service_role");
    expect(
      await write(
        revision,
        titles.map((t) => ({ ...t, body: "private" })),
      ),
    ).toBe(false);
    expect(await write(revision, titles)).toBe(true);
    await db.exec("RESET ROLE; SET ROLE anon");
    expect(await read()).toEqual({ levelId: "level-3", locale: "en", titles });
    await db.exec("RESET ROLE; UPDATE public.gate SET open=false");
    expect(await read()).toBeNull();
    await db.exec(
      "UPDATE public.gate SET open=true; UPDATE storage.objects SET version='v2' WHERE name LIKE '%lesson-12/%'",
    );
    expect(await read()).not.toHaveProperty("titles");
    expect(await write(revision, titles)).toBe(false);
    const second = (await read())!.revision!;
    await db.exec(
      "UPDATE public.kids_content_approvals SET approved_sha256=repeat('b',64) WHERE lesson_number=2",
    );
    expect((await read())!.revision).not.toBe(second);
    await db.exec("DELETE FROM public.kids_content_approvals WHERE lesson_number=2");
    expect(await read()).toBeNull();
  } finally {
    await db.close();
  }
}, 20000);
