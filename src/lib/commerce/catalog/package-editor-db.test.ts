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
const texts = {
  sourceLocale: "ar-EG",
  translations: {
    "ar-MSA": { name: "اشتراك", description: "مسار واحد" },
    "ar-Gulf": { name: "باقة", description: "مسار واحد" },
    en: { name: "Subscription", description: "One track" },
  },
};
const draft = {
  ...texts,
  name: "اشتراك",
  description: "مسار واحد",
  lines: ["ai"],
  courses: [],
  prices: [packagePrice("EGP", "month", "160"), packagePrice("EGP", "year", "1720")],
  rights: { videos: true, reviews: true, monthlyQuestions: 50 },
};
const visibleDraft = { ...draft, rights: { monthlyQuestions: 50 } };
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
  it(
    "isolates the admin-only installation and preserves saved drafts on rollback",
    async () =>
      isolated(async () => {
        const before = await snapshot();
        await db.exec(file(".rollback"));
        const blocks = file("").split("-- END PACKAGE ADMINISTRATION");
        expect(blocks).toHaveLength(2);
        const adminOnly = blocks[0];
        expect(adminOnly).not.toContain("package_line_terms");
        expect(blocks[1]).toContain("CREATE TABLE billing.package_line_terms");
        expect(adminOnly.indexOf("DO $package_owner$")).toBeGreaterThanOrEqual(0);
        expect(adminOnly.indexOf("DO $package_owner$")).toBeLessThan(
          adminOnly.indexOf("CREATE TABLE"),
        );
        await expect(
          isolated(async () => {
            await db.exec("SET LOCAL ROLE authenticated");
            await db.exec(adminOnly);
          }),
        ).rejects.toThrow("PACKAGE_OWNER_REQUIRED");
        expect(
          (await db.query("SELECT to_regclass('billing.package_editor_events') AS events")).rows,
        ).toEqual([{ events: null }]);
        const revert = file(".admin.rollback");
        await db.exec(adminOnly);
        expect(await heads()).toEqual([]);
        await expect(
          isolated(async () => {
            await db.exec("SET LOCAL ROLE anon");
            await db.query("SELECT public.package_editor_command($1::jsonb)", [
              JSON.stringify(list),
            ]);
          }),
        ).rejects.toThrow(/permission denied/i);
        for (const op of [list, save]) {
          await expect(send(op, user)).rejects.toThrow("ADMIN_REQUIRED");
          await expect(send(op, admin, "aal1")).rejects.toThrow("ADMIN_REQUIRED");
        }
        await db.exec(revert);
        expect(
          (
            await db.query(
              "SELECT to_regclass('billing.package_editor_events') AS events, to_regprocedure('public.package_editor_command(jsonb)') AS command",
            )
          ).rows,
        ).toEqual([{ events: null, command: null }]);
        await db.exec(adminOnly);
        expect(await send(save)).toEqual({ revision: 1 });
        const saved = await heads();
        expect(saved).toHaveLength(1);
        expect(await send(list)).toMatchObject([{ draft }]);
        expect(saved[0].draft).toEqual(visibleDraft);
        await expect(isolated(() => db.exec(revert))).rejects.toThrow("PRESERVE_PACKAGE_HISTORY");
        expect(await heads()).toEqual(saved);
        expect(await snapshot()).toEqual(before);
      }),
    20000,
  );
  it("keeps mixed drafts and stops existing mixed editions but never schedules a new one", () =>
    isolated(async () => {
      await db.exec(`INSERT INTO curriculum_private.courses(area,id,active_version) VALUES ('academic','AC-FUTURE',repeat('b',64));
 INSERT INTO curriculum_private.versions VALUES('academic','AC-FUTURE',repeat('b',64))`);
      const mixed = { ...draft, lines: ["ai", "kids"] };
      await send({ ...save, draft: mixed });
      const schedule = {
        action: "schedule",
        packageId,
        expected: 1,
        requestId: randomUUID(),
        effectiveAt: clock(2),
      };
      await expect(send(schedule)).rejects.toThrow("MIXED_PACKAGE_AUDIENCE");
      expect((await heads())[0].draft.lines).toEqual(["ai", "kids"]);
      await send({
        ...save,
        draft: { ...draft, lines: ["kids"], courses: ["curriculum:academic:AC-FUTURE"] },
        expected: 1,
        requestId: randomUUID(),
      });
      await expect(send({ ...schedule, expected: 2 })).rejects.toThrow("MIXED_PACKAGE_AUDIENCE");
      await db.query(
        "INSERT INTO billing.package_editor_events(package_id,revision,action,document,effective_at,author_id,request_id) VALUES($1,3,'schedule',$2::jsonb,now()-interval '1 day',$3,gen_random_uuid())",
        [packageId, JSON.stringify(mixed), admin],
      );
      expect((await heads())[0].draft.lines).toEqual(["ai", "kids"]);
      await send({
        action: "stop",
        packageId,
        expected: 3,
        requestId: randomUUID(),
        effectiveAt: clock(1),
      });
      expect((await heads())[0].action).toBe("stop");
    }));
  it("permits incomplete drafts and independently requires localized text for new schedules", () =>
    isolated(async () => {
      const schedule = {
        action: "schedule",
        packageId,
        expected: 1,
        requestId: randomUUID(),
        effectiveAt: clock(2),
      };
      for (const translations of [
        { ...texts.translations, fr: { name: "test", description: "test" } },
        { ...texts.translations, "ar-EG": { name: "extra", description: "x" } },
        { ...texts.translations, en: { name: false, description: "y" } },
        { ...texts.translations, en: { name: "x", description: "z", unused: true } },
      ])
        await expect(send({ ...save, draft: { ...draft, translations } })).rejects.toThrow(
          "INVALID_PACKAGE_TEXT",
        );
      const partial = {
        ...draft,
        translations: { ...texts.translations, en: { name: "Intro", description: " " } },
      };
      await send({ ...save, draft: partial });
      await expect(send(schedule)).rejects.toThrow("INCOMPLETE_PACKAGE_TEXT");
      expect((await heads()).map((r) => r.revision)).toEqual([1]);
      await send({ ...save, expected: 1, requestId: randomUUID() });
      await send({ ...schedule, expected: 2 });
      expect((await heads())[0].draft.translations?.en).toEqual(texts.translations.en);
    }));
  it("reads a previous edition with no declared language, pins its terms and permits stopping it", () =>
    isolated(async () => {
      const previous = { ...draft, sourceLocale: undefined, translations: undefined };
      await db.query(
        "INSERT INTO billing.package_editor_events(package_id,revision,action,document,effective_at,author_id,request_id) VALUES($1,1,'save',$2::jsonb,NULL,$3,gen_random_uuid()),($1,2,'schedule',$2::jsonb,now()-interval '1 day',$3,gen_random_uuid())",
        [packageId, JSON.stringify(previous), admin],
      );
      expect((await heads())[0].draft.sourceLocale).toBeUndefined();
      const pinned = await db.query<{ r: number }>(
        "SELECT billing.pin_package_terms($1,$2,$3,2,'EG','month') AS r",
        [randomUUID(), user, packageId],
      );
      expect(pinned.rows[0].r).toBe(2);
      await send({
        action: "stop",
        packageId,
        requestId: randomUUID(),
        expected: 2,
        effectiveAt: clock(1),
      });
      expect((await heads())[0].action).toBe("stop");
    }));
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
      expect((await heads())[0].draft).toEqual(visibleDraft);
      await expect(
        isolated(() => db.exec("TRUNCATE billing.package_editor_events")),
      ).rejects.toThrow(/foreign key|PACKAGE_HISTORY_IMMUTABLE/i);
      for (const statement of [
        "UPDATE billing.package_editor_events SET revision=2",
        "DELETE FROM billing.package_editor_events",
        "TRUNCATE billing.package_editor_events, billing.package_line_terms",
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
        expect(active(Date.parse(next) - 1)).toEqual({ ...previous, rights: visibleDraft.rights });
        expect(active(Date.parse(next))).toEqual(visibleDraft);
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
      expect(rows[1].draft).toEqual({ ...editing, rights: visibleDraft.rights });
      expect(rows[2].action).toBe("schedule");
      expect(await send(save)).toEqual({ revision: 1 });
      expect(rows[0].draft).toEqual(visibleDraft);
    }));
  it("cancels only the last pending event, then reuses the original time without rewriting history", () =>
    isolated(async () => {
      await send(save);
      const start = {
        action: "schedule",
        packageId,
        requestId: randomUUID(),
        expected: 1,
        effectiveAt: clock(1),
      };
      await send(start);
      const scheduled = (await heads())[0];
      await send({
        ...start,
        action: "stop",
        requestId: randomUUID(),
        expected: 2,
        effectiveAt: clock(2),
      });
      const stop = (await heads())[0];
      const cancel = {
        action: "cancel",
        packageId,
        requestId: randomUUID(),
        expected: 3,
        targetRevision: 3,
      };
      await expect(send({ ...cancel, targetRevision: 2 })).rejects.toThrow("NOT_PENDING");
      expect(await send(cancel)).toEqual({ revision: 4 });
      expect(await send(cancel)).toEqual({ revision: 4 });
      await expect(send({ ...cancel, targetRevision: 2 })).rejects.toThrow("REQUEST_CHANGED");
      const active = await heads();
      expect(active.map((r) => r.revision)).toEqual([4, 2, 1]);
      expect(catalogAt([...active, stop], packageId, Date.parse(clock(4)))?.revision).toBe(2);
      await send({ ...cancel, requestId: randomUUID(), expected: 4, targetRevision: 2 });
      const removed = await heads();
      expect(removed.map((r) => r.revision)).toEqual([5, 1]);
      expect(catalogAt([...removed, scheduled], packageId, Date.parse(clock(4)))).toBeUndefined();
      await expect(
        send({ ...cancel, requestId: randomUUID(), expected: 5, targetRevision: 2 }),
      ).rejects.toThrow("NOT_PENDING");
      await send({ ...start, requestId: randomUUID(), expected: 5 });
      expect((await heads()).map((r) => r.revision)).toEqual([6, 1]);
      expect(
        (await db.query("SELECT revision FROM billing.package_editor_events ORDER BY revision"))
          .rows,
      ).toHaveLength(6);
    }));
  it("rejects a cancellation whose deadline passes inside the statement", () =>
    isolated(async () => {
      await send(save);
      // One statement deliberately spans activation. Its start time is no longer authoritative.
      await db.exec(`DO $test$
      DECLARE x billing.package_editor_events%ROWTYPE;
      BEGIN
        SELECT * INTO STRICT x FROM billing.package_editor_events WHERE action='save';
        INSERT INTO billing.package_editor_events(package_id,revision,action,document,effective_at,author_id,request_id)
          VALUES(x.package_id,2,'schedule',x.document,clock_timestamp(),x.author_id,gen_random_uuid());
        BEGIN
          PERFORM public.package_editor_command(jsonb_build_object('action','cancel','packageId',x.package_id,'expected',2,'targetRevision',2,'requestId',gen_random_uuid()));
          RAISE EXCEPTION 'CANCEL_WAS_TOO_LATE';
        EXCEPTION WHEN raise_exception THEN
          IF SQLERRM<>'NOT_PENDING' THEN RAISE; END IF;
        END;
      END $test$;`);
      expect((await heads())[0].action).toBe("schedule");
    }));
  it(
    "pins a line to its accepted terms, including after a newer price and a stop",
    () =>
      isolated(async () => {
        const before = await snapshot();
        const source = randomUUID();
        const pin = async (id: string, seen: number, region = "EG") =>
          (
            await db.query<{ v: number }>(
              "SELECT billing.pin_package_terms($1,$2,$3,$4,$5,'month') AS v",
              [id, user, packageId, seen, region],
            )
          ).rows[0].v;
        // Backdate the fixture instead of sleeping or changing the server clock.
        const seed = async (revision: number, action: string, document: typeof draft) =>
          db.query(
            "INSERT INTO billing.package_editor_events(package_id,revision,action,document,effective_at,author_id,request_id) VALUES($1,$2,$3,$4::jsonb,$5,$6,$7)",
            [
              packageId,
              revision,
              action,
              JSON.stringify(document),
              clock(revision - 10),
              admin,
              randomUUID(),
            ],
          );
        await send(save);
        await expect(isolated(() => pin(source, 1))).rejects.toThrow("OFFER_CHANGED");
        await seed(2, "schedule", draft);
        await expect(
          send({
            action: "cancel",
            packageId,
            requestId: randomUUID(),
            expected: 2,
            targetRevision: 2,
          }),
        ).rejects.toThrow("NOT_PENDING");
        await expect(isolated(() => pin(source, 2, "INTL"))).rejects.toThrow("PRICE_UNAVAILABLE");
        expect(await pin(source, 2)).toBe(2);
        const revised = {
          ...draft,
          prices: [packagePrice("EGP", "month", "95")],
          rights: { ...draft.rights, monthlyQuestions: 10 },
        };
        await seed(3, "schedule", revised);
        await expect(isolated(() => pin(randomUUID(), 2))).rejects.toThrow("OFFER_CHANGED");
        expect(await pin(randomUUID(), 3)).toBe(3);
        await seed(4, "stop", revised);
        await expect(isolated(() => pin(randomUUID(), 3))).rejects.toThrow("OFFER_CHANGED");
        expect(await pin(source, 2)).toBe(2);
        await expect(isolated(() => pin(source, 3))).rejects.toThrow("LINE_CHANGED");
        expect(
          (
            await db.query(
              "SELECT revision,price,document FROM billing.package_original_terms WHERE source_line=$1",
              [source],
            )
          ).rows,
        ).toEqual([{ revision: 2, price: draft.prices[0], document: draft }]);
        for (const op of [
          "DELETE FROM billing.package_line_terms",
          "TRUNCATE billing.package_line_terms",
        ])
          await expect(isolated(() => db.exec(op))).rejects.toThrow("PACKAGE_HISTORY_IMMUTABLE");
        expect(
          (
            await db.query(
              "SELECT has_table_privilege('authenticated','billing.package_original_terms','SELECT') AS visible, has_function_privilege('authenticated','billing.pin_package_terms(uuid,uuid,uuid,integer,text,text)','EXECUTE') AS allowed",
            )
          ).rows,
        ).toEqual([{ visible: false, allowed: false }]);
        expect(await snapshot()).toEqual(before);
      }),
    20000,
  );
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
