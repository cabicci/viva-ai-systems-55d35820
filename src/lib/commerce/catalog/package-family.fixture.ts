// Isolated test helpers only. No hosted connection, activation or production imports.
import { randomUUID } from "node:crypto";
import { expect } from "vitest";
import type { openDatabase } from "../connected-month-database";
type DB = Awaited<ReturnType<typeof openDatabase>>;
export async function setupChild(db: DB, user: string) {
  const policyId = randomUUID();
  await db.query(
    "SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role','authenticated',true)",
    [user],
  );
  await db.exec(
    "UPDATE public.kids_release_control SET accepts_child_data=true,lesson_access_enabled=true; UPDATE public.kids_market_release SET accepts_child_data=true,reviewed_at=now(),review_reference='synthetic-only' WHERE country_code='EG'",
  );
  await db.query(
    "INSERT INTO public.kids_consent_policies(id,country_code,version,locale,notice_text,consent_text,review_reference,enabled) VALUES($1,'EG','synthetic','en',repeat('x',80),repeat('x',20),'synthetic-only',true)",
    [policyId],
  );
  await db.query(
    "INSERT INTO public.kids_parent_access_requests(parent_id,parent_email,status,country_code,adult_confirmed) VALUES($1,'member@example.test','approved','EG',true)",
    [user],
  );
  await db.query(
    "INSERT INTO public.kids_parent_attestations(parent_id,policy_id,country_code) VALUES($1,$2,'EG')",
    [user, policyId],
  );
  const child = (
    await db.query<{ id: string }>(
      "SELECT public.kids_parent_create_consented_profile('Synthetic','level-1',$1,true) AS id",
      [policyId],
    )
  ).rows[0].id;
  await db.exec(`INSERT INTO curriculum_private.courses(area,id,active_version) VALUES('kids','K-ONE',repeat('e',64));
 INSERT INTO curriculum_private.versions VALUES('kids','K-ONE',repeat('e',64));
 INSERT INTO curriculum_private.lessons VALUES('kids','K-ONE',repeat('e',64),'first','en')`);

  return child;
}
export async function allowAssistant(db: DB, profile: string) {
  const notice = randomUUID();
  const { rows } = await db.query<{ hash: string }>(
    `INSERT INTO public.kids_ai_consent_notices(id,country_code,version,texts,review_reference,enabled,published_at)
 VALUES($1,'EG','synthetic-only','{"en":"Test","ar-EG":"اختبار","ar-MSA":"اختبار","ar-Gulf":"اختبار"}'::jsonb,'synthetic-only',true,now()) RETURNING text_hashes->>'en' AS hash`,
    [notice],
  );
  const event = (
    await db.query<{ event: string }>(
      "SELECT public.kids_parent_accept_ai_consent($1,$2,'en',$3,$4,true)->>'recorded_event_id' AS event",
      [profile, notice, rows[0].hash, randomUUID()],
    )
  ).rows[0].event;
  expect(event).toBeTruthy();
  return { notice, rows, event };
}

export function questionFixture(connection: () => DB, user: string) {
  const questionCall = async (body: string, args: unknown[]) => {
    const db = connection();
    await db.exec("SAVEPOINT package_call");
    try {
      const role = (
        await db.query<{ role: string | null }>(
          "SELECT current_setting('request.jwt.claim.role',true) AS role",
        )
      ).rows[0].role;
      await db.exec("SELECT set_config('request.jwt.claim.role','service_role',true)");
      const v = (await db.query<{ v: unknown }>("SELECT billing.package_" + body + " AS v", args))
        .rows[0].v;
      await db.query("SELECT set_config('request.jwt.claim.role',$1,true)", [role ?? ""]);
      await db.exec("RELEASE SAVEPOINT package_call");
      return v;
    } catch (error) {
      await db.exec("ROLLBACK TO SAVEPOINT package_call; RELEASE SAVEPOINT package_call");
      throw error;
    }
  };
  const hold = (
    id: string,
    area = "academic",
    course: string | null = "AC-FUTURE",
    lesson: string | null = "first",
    target: string = user,
  ) =>
    questionCall("reserve_question($1,$2,$3,$4,$5,'en',$6,repeat('b',64))", [
      user,
      target,
      area,
      course,
      lesson,
      id,
    ]);
  const record = (id: string, attempt: string, stage: string) =>
    questionCall("question_attempt($1,$2,repeat('b',64),'synthetic-only',$3,$4)", [
      user,
      id,
      attempt,
      stage,
    ]);
  const simulateAnswer = async (id: string) => {
    const attempt = randomUUID();
    for (const stage of ["started", "succeeded"])
      expect(await record(id, attempt, stage)).toEqual({ ok: true });
  };
  const validAnswer = { status: 200, body: { answer: "synthetic" } };
  const settle = (id: string, outcome = "answered", result: unknown = validAnswer) =>
    questionCall("settle_question($1,$2,repeat('b',64),$3,$4::jsonb)", [
      user,
      id,
      outcome,
      JSON.stringify(result),
    ]);
  const receive = (id: string, actor: string = user) =>
    questionCall("question_delivery($1,$2,repeat('b',64))", [actor, id]);

  return { questionCall, hold, record, simulateAnswer, validAnswer, settle, receive };
}
