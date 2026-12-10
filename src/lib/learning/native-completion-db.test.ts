// @vitest-environment node
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { beforeAll, afterAll, beforeEach, it, expect } from "vitest";
import { fixture, a, b } from "./test-fixture";

let db: PGlite;
const complete = (lesson = "gated", mission: string | null = "mission") =>
  db.query("SELECT public.complete_native_lesson($1,$2,$3)", [a, lesson, mission]);
const submission = (status: string, metadata: object = {}, owner = a, mission = "mission") =>
  db.query(
    "INSERT INTO mission_submissions(user_id,lesson_id,mission_id,status,submission_metadata) VALUES($1,'gated',$2,$3,$4)",
    [owner, mission, status, metadata],
  );

beforeAll(async () => {
  db = new PGlite();
  await db.exec(fixture);
  await db.exec(`ALTER TABLE public.lesson_progress ADD UNIQUE(user_id,lesson_id);
    ALTER TABLE public.mission_submissions ADD submission_metadata jsonb NOT NULL DEFAULT '{}';
    CREATE TABLE billing.commerce_lesson_catalog(lesson_id text PRIMARY KEY);
    INSERT INTO billing.commerce_lesson_catalog VALUES('gated'),('ungated'),('L1');
    GRANT SELECT,INSERT,UPDATE ON lesson_progress TO authenticated;
    ALTER TABLE lesson_progress ENABLE ROW LEVEL SECURITY;
    CREATE POLICY owner ON lesson_progress TO authenticated USING(user_id=auth.uid()) WITH CHECK(user_id=auth.uid());`);
  await db.exec(readFileSync("drizzle/migrations/0084_native_lesson_completion_guard.sql", "utf8"));
}, 30000);
afterAll(() => db?.close());
beforeEach(async () => {
  await db.exec(
    "RESET ROLE; DELETE FROM lesson_progress WHERE lesson_id<>'L1'; TRUNCATE mission_submissions; SELECT set_config('test.service','yes',false),set_config('test.blocked','no',false)",
  );
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [a]);
});

it("preserves historical completion and makes retries idempotent", async () => {
  expect((await db.query("SELECT status FROM lesson_progress WHERE lesson_id='L1'")).rows).toEqual([
    { status: "completed" },
  ]);
  await complete("L1", "unavailable-old-mission");
  await complete("ungated", null);
  await complete("ungated", null);
  expect(
    (await db.query("SELECT * FROM lesson_progress WHERE lesson_id='ungated'")).rows,
  ).toHaveLength(1);
});
it("rejects missing, failed, pending, other-account and wrong-mission evidence", async () => {
  await expect(complete()).rejects.toThrow("LESSON_MISSION_REQUIRED");
  await submission("failed");
  await submission("pending");
  await submission("passed", {}, b);
  await submission("passed", {}, a, "another-mission");
  await expect(complete()).rejects.toThrow("LESSON_MISSION_REQUIRED");
  expect(
    (await db.query("SELECT * FROM lesson_progress WHERE lesson_id='gated'")).rows,
  ).toHaveLength(0);
});
it.each([
  ["passed", {}],
  ["passed", { skipped: true }],
] as const)(
  "accepts a genuine pass or existing intentional skip: %j %j",
  async (status, metadata) => {
    await submission(status, metadata);
    await complete();
    expect(
      (await db.query("SELECT status FROM lesson_progress WHERE lesson_id='gated'")).rows,
    ).toEqual([{ status: "completed" }]);
  },
);
it("blocks direct client completion without blocking ordinary progress or owner isolation", async () => {
  await db.exec("SET ROLE authenticated");
  await db.query("INSERT INTO lesson_progress VALUES($1,'gated','in-progress')", [a]);
  await expect(
    db.query("UPDATE lesson_progress SET status='completed' WHERE lesson_id='gated'"),
  ).rejects.toThrow("LESSON_COMPLETION_SERVER_REQUIRED");
  await expect(
    db.query("INSERT INTO lesson_progress VALUES($1,'ungated','completed')", [a]),
  ).rejects.toThrow("LESSON_COMPLETION_SERVER_REQUIRED");
  await expect(
    db.query("INSERT INTO lesson_progress VALUES($1,'ungated','in-progress')", [b]),
  ).rejects.toThrow(/row-level security/);
  await expect(complete()).rejects.toThrow(/permission denied/);
  await db.exec("RESET ROLE; SET ROLE anon");
  await expect(complete()).rejects.toThrow(/permission denied/);
});
it("rejects non-service invocations, unavailable content, and accounts under deletion", async () => {
  await db.exec("SELECT set_config('test.service','no',false)");
  await expect(complete("ungated", null)).rejects.toThrow("SERVICE_ONLY");
  await db.exec("SELECT set_config('test.service','yes',false)");
  await expect(complete("invented", null)).rejects.toThrow("LESSON_CONTENT_UNAVAILABLE");
  await db.exec("SELECT set_config('test.blocked','yes',false)");
  await expect(complete("ungated", null)).rejects.toThrow("LEARNING_ACCOUNT_REQUIRED");
});
