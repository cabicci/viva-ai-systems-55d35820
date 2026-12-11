// @vitest-environment node
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";

const owner = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";

it("preserves learner reads, personal mission sync and server streak writes with restricted client grants", async () => {
  const db = new PGlite();
  const asLearner = async (id: string) => {
    await db.exec("RESET ROLE; SET ROLE authenticated");
    await db.query("SELECT set_config('fixture.user', $1, false)", [id]);
  };
  try {
    await db.exec(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
      CREATE SCHEMA auth;
      GRANT USAGE ON SCHEMA auth TO authenticated, service_role;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
        $$ SELECT nullif(current_setting('fixture.user',true),'')::uuid $$;
      CREATE FUNCTION public.update_updated_at_column() RETURNS trigger LANGUAGE plpgsql AS
        $$ BEGIN NEW.updated_at = now(); RETURN NEW; END $$;
    `);
    for (const migration of [
      "20260511203303_c68e200d-6663-4d38-bec1-54fdfa31ab1f",
      "20260523194940_e4a7093d-929e-4b35-bc85-407d15fec605",
      "20260524091619_697b072e-0ef5-4276-8164-e48d0cadc565",
    ]) await db.exec(readFileSync(`supabase/migrations/${migration}.sql`, "utf8"));
    await db.exec(`
      DROP POLICY uat_insert_own ON user_activity_time;
      DROP POLICY uat_update_own ON user_activity_time;
      DROP POLICY ustk_insert_own ON user_streaks;
      DROP POLICY ustk_update_own ON user_streaks;
      GRANT ALL ON user_mission_state, user_streaks, user_activity_time TO anon, authenticated, service_role;
    `);
    await db.query("INSERT INTO user_activity_time(user_id,total_seconds) VALUES ($1,60)", [owner]);
    await db.exec(readFileSync("drizzle/migrations/0090_learner_activity_client_grants.sql", "utf8"));

    const { rows: writers } = await db.query(`SELECT
      has_function_privilege('anon','increment_user_activity_time(integer)','EXECUTE') AS visitor,
      has_function_privilege('authenticated','increment_user_activity_time(integer)','EXECUTE') AS learner,
      has_function_privilege('service_role','increment_user_activity_time(integer)','EXECUTE') AS service`);
    expect(writers).toEqual([{ visitor: false, learner: false, service: true }]);
    for (const table of ["user_mission_state", "user_activity_time", "user_streaks"]) {
      const { rows } = await db.query(`SELECT
        has_table_privilege('anon',$1,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES') AS visitor,
        has_table_privilege('authenticated',$1,'TRUNCATE,TRIGGER,REFERENCES') AS extra,
        has_any_column_privilege('authenticated',$1,'INSERT') AS insertable,
        has_any_column_privilege('authenticated',$1,'UPDATE') AS updatable,
        has_table_privilege('authenticated',$1,'DELETE') AS deletable`, [table]);
      const personal = table === "user_mission_state";
      expect(rows).toEqual([{ visitor: false, extra: false, insertable: personal, updatable: personal, deletable: personal }]);
    }

    await asLearner(owner);
    await db.exec("SELECT public.record_user_activity()");
    expect((await db.query("SELECT current_streak FROM user_streaks")).rows).toEqual([{ current_streak: 1 }]);
    expect((await db.query("SELECT total_seconds::int AS total FROM user_activity_time")).rows).toEqual([{ total: 60 }]);
    await db.query("INSERT INTO user_mission_state(user_id,mission_id) VALUES ($1,'fixture')", [owner]);
    await db.exec("UPDATE user_mission_state SET state='completed'");
    expect((await db.query("SELECT state FROM user_mission_state")).rows).toEqual([{ state: "completed" }]);
    await asLearner(other);
    for (const table of ["user_mission_state", "user_streaks", "user_activity_time"]) {
      expect((await db.query(`SELECT user_id FROM public.${table}`)).rows).toEqual([]);
    }
    await asLearner(owner);
    expect((await db.query("DELETE FROM user_mission_state WHERE mission_id='fixture' RETURNING mission_id")).rows)
      .toEqual([{ mission_id: "fixture" }]);
  } finally {
    await db.close();
  }
}, 20_000);
