// @vitest-environment node
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("publishes current localized titles and falls back for versions without a projection", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
      CREATE SCHEMA curriculum_private;
      CREATE TABLE curriculum_private.courses(area text,id text,titles jsonb,locales text[],active_version text);
      CREATE TABLE curriculum_private.versions(area text,course text,version text,public_payload jsonb);
      INSERT INTO curriculum_private.courses VALUES ('academic','one','{"en":"One","ar-EG":"واحد"}','{en,ar-EG}','v1');
      INSERT INTO curriculum_private.versions VALUES ('academic','one','v1',
        '{"stations":[{"id":"s","title":{"en":"Station"},"steps":[{"id":"l","title":{"en":"First"}}]}]}');
    `);
    await db.transaction(async (tx) => {
      await tx.exec(readFileSync("drizzle/migrations/0076_published_curriculum_summaries.sql", "utf8"));
    });
    const lookup = async (locale = "en") => {
      const { rows: [row] } = await db.query<{ course: { title: string; stations: { steps: { title: string }[] }[] } | null; matches: boolean }>(
        "select c as course,c is not distinct from (public.curriculum_catalogue('academic',$1)->0) as matches from public.curriculum_course_summary('academic',$1,'one') c", [locale],
      );
      expect(row.matches).toBe(true);
      return row.course;
    };
    expect((await lookup())?.stations[0].steps[0].title).toBe("First");
    expect((await lookup("ar-EG"))?.title).toBe("واحد");
    expect(await lookup("ar-Gulf")).toBeNull();
    await db.exec(`INSERT INTO curriculum_private.versions(area,course,version,public_payload)
      SELECT area,course,'v2',jsonb_set(public_payload,'{stations,0,steps,0,title,en}','"Second"') FROM curriculum_private.versions;`);
    expect((await lookup())?.stations[0].steps[0].title).toBe("First");
    await db.exec("UPDATE curriculum_private.courses SET active_version='v2'");
    expect((await lookup())?.stations[0].steps[0].title).toBe("Second");
    await db.exec(`UPDATE curriculum_private.versions SET public_payload=jsonb_set(public_payload,'{stations,0,steps,0,title,en}','"Revised"') WHERE version='v2'`);
    const revised = await lookup();
    expect(revised?.stations[0].steps[0].title).toBe("Revised");
    await db.exec("UPDATE curriculum_private.versions SET catalogue_stations=NULL");
    expect(await lookup()).toEqual(revised);
    await db.exec("UPDATE curriculum_private.courses SET active_version=NULL");
    expect(await lookup()).toBeNull();
  } finally {
    await db.close();
  }
}, 30000);
