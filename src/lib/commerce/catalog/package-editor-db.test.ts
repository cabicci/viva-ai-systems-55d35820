// @vitest-environment node
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { openDatabase } from "../connected-month-database";
import { packagePrice, catalogAt, editHistory } from "./package-editor";

const user = randomUUID(),
  admin = randomUUID(),
  packageId = randomUUID();
const file = (name: string) =>
  readFileSync("drizzle/proposed/package_editor" + name + ".sql", "utf8");
const draft = {
  name: "اشتراك",
  description: "مسار واحد",
  lines: ["ai"],
  courses: [],
  prices: [packagePrice("EGP", "month", "160"), packagePrice("EGP", "year", "1720")],
  rights: { videos: true, reviews: true, monthlyQuestions: 50 },
};
const save = { action: "save", draft, packageId, requestId: randomUUID(), expected: 0 };
const list = { action: "list" };
const clock = (days: number) => new Date(Date.now() + days * 86400000).toISOString();
let db: Awaited<ReturnType<typeof openDatabase>>;
async function isolated<T>(fn: () => Promise<T>) {
  await db.exec("SAVEPOINT editor_case");
  try {
    return await fn();
  } finally {
    await db.exec("ROLLBACK TO SAVEPOINT editor_case; RELEASE SAVEPOINT editor_case");
  }
}
async function send(input: object, actor = admin, aal = "aal2") {
  await db.exec("SAVEPOINT editor_command");
  try {
    await db.query(
      "SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claim.aal',$2,true)",
      [actor, aal],
    );
    await db.exec("SET LOCAL ROLE authenticated");
    const { rows } = await db.query<{ v: unknown }>(
      "SELECT public.package_editor_command($1::jsonb) AS v",
      [JSON.stringify(input)],
    );
    await db.exec("RESET ROLE; RELEASE SAVEPOINT editor_command");
    return rows[0].v;
  } catch (e) {
    await db.exec("ROLLBACK TO SAVEPOINT editor_command; RELEASE SAVEPOINT editor_command");
    throw e;
  }
}
const heads = async () => editHistory.parse(await send(list));
async function snapshot() {
  await db.query(
    "SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role','service_role',true),set_config('request.jwt.claim.aal','aal1',true)",
    [user],
  );
  return (
    await db.query(
      "SELECT billing.evaluate_access($1,'lesson','creator-m1-l2-attention-economy')->>'allowed' AS allowed, (SELECT count(*) FROM billing.plan_versions) AS plans, (SELECT jsonb_agg(to_jsonb(m) ORDER BY id) FROM billing.market_prices m) AS prices, (SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM billing.entitlement_policy_versions p) AS policies, (SELECT jsonb_agg(to_jsonb(e) ORDER BY id) FROM billing.commerce_entitlements e) AS grants",
      [user],
    )
  ).rows;
}
describe("private authoring in a disposable catalogue", () => {
  beforeAll(async () => {
    db = await openDatabase(user, admin, randomUUID());
    await db.exec(file(""));
  }, 90000);
  afterAll(async () => {
    if (db) {
      try {
        await db.exec("ROLLBACK");
      } finally {
        await db.close();
      }
    }
  });
  it("requires verified administrators even for reads", () =>
    isolated(async () => {
      for (const op of [list, save]) {
        await expect(send(op, user)).rejects.toThrow("ADMIN_REQUIRED");
        await expect(send(op, admin, "aal1")).rejects.toThrow("ADMIN_REQUIRED");
      }
      const { rows } = await db.query(
        "SELECT has_table_privilege('authenticated','billing.package_editor_events','SELECT') AS direct, has_function_privilege('anon','public.package_editor_command(jsonb)','EXECUTE') AS guest",
      );
      expect(rows).toEqual([{ direct: false, guest: false }]);
    }));
  it("replays identical commands, rejects changed requests and stale forms", () =>
    isolated(async () => {
      expect(await send(save)).toEqual({ revision: 1 });
      expect(await send(save)).toEqual({ revision: 1 });
      await expect(send({ ...save, draft: { ...draft, name: "Other" } })).rejects.toThrow(
        "REQUEST_CHANGED",
      );
      await expect(send({ ...save, requestId: randomUUID() })).rejects.toThrow("STALE_PACKAGE");
      expect((await heads())[0].draft).toEqual(draft);
      for (const statement of [
        "UPDATE billing.package_editor_events SET revision=2",
        "DELETE FROM billing.package_editor_events",
        "TRUNCATE billing.package_editor_events",
      ]) {
        await expect(isolated(() => db.exec(statement))).rejects.toThrow(
          "PACKAGE_HISTORY_IMMUTABLE",
        );
      }
    }));
  it("rejects invalid components, repeated prices, and forged currencies at the database", () =>
    isolated(async () => {
      for (const patch of [
        { lines: ["wrong"] },
        { courses: ["technical:missing-course-editor-test"] },
        { prices: [draft.prices[0], draft.prices[0]] },
        { prices: [{ ...draft.prices[0], currency: "USD" }] },
        { rights: { ...draft.rights, monthlyQuestions: -1 } },
      ]) {
        await expect(send({ ...save, draft: { ...draft, ...patch } })).rejects.toThrow(
          /INVALID_(COMPONENT|PRICE|RIGHTS)/,
        );
      }
      expect(await heads()).toEqual([]);
    }));
  it(
    "preserves the previous terms until the next boundary and never mutates access or live prices",
    () =>
      isolated(async () => {
        const before = await snapshot();
        expect(before[0]).toMatchObject({ allowed: expect.stringMatching(/^(true|false)$/) });
        const start = clock(1),
          next = clock(2),
          end = clock(3);
        const schedule = {
          action: "schedule",
          packageId,
          requestId: randomUUID(),
          expected: 1,
          effectiveAt: start,
        };
        const previous = {
          ...draft,
          prices: [packagePrice("EGP", "month", "120"), draft.prices[1]],
        };
        await send({ ...save, draft: previous });
        expect(await snapshot()).toEqual(before);
        await send(schedule);
        const first = (await heads())[0];
        await send({ ...save, expected: 2, requestId: randomUUID() });
        await expect(send({ ...schedule, expected: 3, requestId: randomUUID() })).rejects.toThrow(
          "INVALID_TIME",
        );
        await send({ ...schedule, expected: 3, requestId: randomUUID(), effectiveAt: next });
        const second = (await heads())[0];
        await send({
          ...schedule,
          expected: 4,
          requestId: randomUUID(),
          action: "stop",
          effectiveAt: end,
        });
        const events = [first, second, (await heads())[0]];
        const active = (ms: number) => catalogAt(events, packageId, ms)?.draft;
        expect(active(Date.parse(start) - 1)).toBeUndefined();
        expect(active(Date.parse(next) - 1)).toEqual(previous);
        expect(active(Date.parse(next))).toEqual(draft);
        expect(active(Date.parse(end))).toBeUndefined();
        expect(first.draft.prices[0].amountMinor).toBe(12000);
        expect(
          (await db.query("SELECT document FROM billing.package_editor_events WHERE revision=2"))
            .rows,
        ).toEqual([{ document: previous }]);
        expect(await snapshot()).toEqual(before);
        await expect(isolated(() => db.exec(file(".rollback")))).rejects.toThrow(
          "PRESERVE_PACKAGE_HISTORY",
        );
      }),
    20000,
  );
  it("stops the reviewed edition without losing a newer draft", () =>
    isolated(async () => {
      await send(save);
      await send({
        action: "schedule",
        packageId,
        requestId: randomUUID(),
        expected: 1,
        effectiveAt: clock(1),
      });
      const editing = { ...draft, name: "التعديل التالي" };
      await send({ ...save, requestId: randomUUID(), expected: 2, draft: editing });
      expect((await heads()).map((r) => r.action)).toEqual(["save", "schedule"]);
      await send({
        action: "stop",
        packageId,
        requestId: randomUUID(),
        expected: 3,
        effectiveAt: clock(2),
      });
      const rows = await heads();
      expect(rows.map((r) => r.action)).toEqual(["stop", "save", "schedule"]);
      expect(rows[1].draft).toEqual(editing);
      expect(rows[2].action).toBe("schedule");
      expect(await send(save)).toEqual({ revision: 1 });
      expect(rows[0].draft).toEqual(draft);
    }));
  it("can roll back an empty installation without touching the existing catalogue", () =>
    isolated(async () => {
      const before = await snapshot();
      await db.exec(file(".rollback"));
      expect(
        (await db.query("SELECT to_regclass('billing.package_editor_events') AS editor")).rows,
      ).toEqual([{ editor: null }]);
      expect(await snapshot()).toEqual(before);
    }));
});
