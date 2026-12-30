// @vitest-environment node
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { beforeAll, afterAll, describe, it, expect } from "vitest";
import { openDatabase } from "../connected-month-database";
import { packagePrice, type PackageDraft } from "./package-editor";
import type { PackagePolicy } from "./package-rates";
import { confirmedTerms, selectPackages, type PackageChoice } from "./package-selection";

const user = randomUUID(),
  sibling = randomUUID(),
  admin = randomUUID();
const ctx = {
  person: user,
  authorizedBeneficiaries: [user, sibling],
  market: "EG",
  currency: "EGP",
  nowMs: 123,
};
const car = "curriculum:academic:AC-FUTURE",
  tech = "curriculum:technical:TECH-NEW";
const read = (path: string) => readFileSync("drizzle/proposed/package_" + path + ".sql", "utf8");
let db: Awaited<ReturnType<typeof openDatabase>>;
async function isolated<T>(f: () => Promise<T>) {
  await db.exec("SAVEPOINT pick_scenario");
  try {
    return await f();
  } finally {
    await db.exec("ROLLBACK TO SAVEPOINT pick_scenario; RELEASE SAVEPOINT pick_scenario");
  }
}
const price = packagePrice("EGP", "month", "200");
async function seed(
  lines: PackageDraft["lines"],
  courses: string[] = [],
  status = "schedule",
  amounts?: PackageDraft["prices"],
) {
  const packageId = randomUUID();
  const permanent = courses.length > 0;
  const draft: PackageDraft = {
    name: "Selection",
    description: "Trial",
    lines,
    courses,
    rights: {
      videos: permanent || !!lines.length,
      reviews: false,
      monthlyQuestions: permanent ? 0 : 20,
    },
    prices: amounts ?? (permanent ? [packagePrice("EGP", "permanent", "70")] : [price]),
  };
  const add = async (revision: number, action: string, when: number | null) =>
    db.query(
      "INSERT INTO billing.package_editor_events(package_id,revision,action,document,effective_at,author_id,request_id) VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7)",
      [
        packageId,
        revision,
        action,
        JSON.stringify(draft),
        when === null ? null : new Date(Date.now() + when * 86400000).toISOString(),
        admin,
        randomUUID(),
      ],
    );
  await add(1, "save", null);
  if (status !== "draft") await add(2, "schedule", status === "future" ? 2 : -2);
  if (status === "stop") await add(3, "stop", -1);
  const row: PackageChoice = {
    packageId,
    revision: 2,
    term: draft.prices[0].term,
    beneficiaryId: user,
  };
  return row;
}
const catalog = async () =>
  (await db.query<{ v: unknown[] }>("SELECT billing.package_catalog('EG') v")).rows[0].v;
const pin = (sid: string, rows: unknown[], region = "EG") =>
  db.query("SELECT billing.pin_package_selection($1,$2,$3,ARRAY[$2::uuid,$4::uuid],$5::jsonb)", [
    sid,
    user,
    region,
    sibling,
    JSON.stringify(rows),
  ]);
const selected = async () =>
  (
    await db.query(
      "SELECT source_line,beneficiary,document,price,course_versions FROM billing.package_chosen_terms ORDER BY source_line",
    )
  ).rows;
const policy = async (choices: PackageChoice[], code: string | null = null) =>
  (
    await db.query<{ v: { nowMs: number; policy: PackagePolicy } }>(
      "SELECT billing.package_pricing_context($1,ARRAY[$1::uuid],'EG',$2::jsonb,$3) v",
      [user, JSON.stringify(choices), code],
    )
  ).rows[0].v;
const accept = async (sid: string, proof: unknown) =>
  (
    await db.query<{ v: number }>(
      "SELECT billing.confirm_package_price($1,$2,'EG',ARRAY[$2::uuid],$3::jsonb)::integer v",
      [sid, user, JSON.stringify(proof)],
    )
  ).rows[0].v;
async function offerRule(kind: string, choices: PackageChoice[], code: string | null, bps: number) {
  const ruleId = randomUUID();
  await db.query(
    "INSERT INTO billing.package_deals(id,revision,kind,package_ids,term,region,bps,code,recipient,starts_at,ends_at,max_uses) VALUES ($1,1,$2,ARRAY(SELECT value::uuid FROM jsonb_array_elements_text($3::jsonb)),$4,'EG',$5,$6,$7,clock_timestamp()-interval '1 day',clock_timestamp()+interval '1 day',$8)",
    [
      ruleId,
      kind,
      JSON.stringify(choices.map((x) => x.packageId)),
      choices[0].term,
      bps,
      code,
      kind === "invitation" ? user : null,
      kind === "invitation" ? 1 : null,
    ],
  );
  return ruleId;
}
async function review(choices: PackageChoice[], code?: string) {
  const r = await policy(choices, code);
  const rows = await catalog();
  const result = selectPackages(
    rows,
    choices,
    { ...ctx, nowMs: r.nowMs },
    r.policy,
    code ? { code, group: "track/month/EG/" } : undefined,
  );
  if (!result.ok) throw new Error(result.reason);
  return result;
}
describe("one private selection from the current catalogue", () => {
  beforeAll(async () => {
    db = await openDatabase(user, admin, sibling);
    await db.exec(read("editor"));
    await db.exec(read("selection"));
    await db.exec(read("pricing"));
    await db.exec(`INSERT INTO curriculum_private.courses(area,id,active_version) VALUES
 ('academic','AC-FUTURE',repeat('a',64)),('technical','TECH-NEW',repeat('b',64));
 INSERT INTO curriculum_private.versions SELECT area,id,active_version FROM curriculum_private.courses WHERE id IN ('AC-FUTURE','TECH-NEW');`);
  }, 90000);
  afterAll(async () => {
    if (db)
      try {
        await db.exec("ROLLBACK");
      } finally {
        await db.close();
      }
  });
  it("hides drafts, future and stopped editions, and keeps the other market off the page", () =>
    isolated(async () => {
      const live = await seed(["kids"], [], "schedule", [price, packagePrice("USD", "year", "25")]);
      await seed(["academic"], [], "draft");
      const future = await seed(["technical"], [], "future");
      const stopped = await seed(["ai"], [], "stop");
      expect(await catalog()).toEqual([
        expect.objectContaining({
          packageId: live.packageId,
          draft: expect.objectContaining({ prices: [price] }),
        }),
      ]);
      for (const item of [future, stopped])
        await expect(isolated(() => pin(randomUUID(), [item]))).rejects.toThrow("OFFER_CHANGED");
      expect(await selected()).toEqual([]);
    }));
  it(
    "pins the independent choices together with a single clock and preserves the original course editions",
    () =>
      isolated(async () => {
        const sid = randomUUID();
        const choices = [
          await seed(["ai"]),
          await seed(["kids"], [], "schedule", [packagePrice("EGP", "year", "750")]),
          await seed([]),
          await seed([], [car]),
          await seed([], [tech]),
        ];
        const result = selectPackages(await catalog(), choices, ctx);
        if (!result.ok) throw new Error(result.reason);
        expect(result.totalMinor).toEqual(129000);
        expect(result.groups).toHaveLength(4);
        const accepted = result.groups.flatMap((g) => g.selections.map((s) => s.choice));
        await pin(sid, accepted);
        await pin(sid, accepted.slice().reverse());
        const before = await selected();
        expect(before).toHaveLength(5);
        expect(before).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ course_versions: { [car]: "a".repeat(64) } }),
            expect.objectContaining({ course_versions: { [tech]: "b".repeat(64) } }),
          ]),
        );
        expect(
          (
            await db.query(
              "SELECT count(DISTINCT pinned_at)::int AS n,sum((price->>'amountMinor')::integer)::int AS total FROM billing.package_chosen_terms",
            )
          ).rows,
        ).toEqual([{ n: 1, total: result.totalMinor }]);
        const titles = async () =>
          (await db.query("SELECT label FROM billing.package_path_labels")).rows;
        expect(await titles()).toEqual([{ label: null }]);
        const rename = (actor: string, label: string) =>
          db.query("SELECT billing.rename_package_path($1,$2,$3)", [sid, actor, label]);
        await expect(isolated(() => rename(sibling, "other"))).rejects.toThrow("PATH_UNAVAILABLE");
        await rename(user, "  خطتي  ");
        expect(await titles()).toEqual([{ label: "خطتي" }]);
        await pin(sid, accepted);
        expect(await titles()).toEqual([{ label: "خطتي" }]);
        await db.exec(
          "UPDATE curriculum_private.courses SET active_version=NULL WHERE id='TECH-NEW'",
        );
        expect(await catalog()).toHaveLength(4);
        expect(await selected()).toEqual(before);
        await expect(isolated(() => pin(sid, [choices[0]]))).rejects.toThrow("SELECTION_CHANGED");
        await expect(
          isolated(() => db.exec("UPDATE billing.package_line_terms SET term='year'")),
        ).rejects.toThrow("PACKAGE_HISTORY_IMMUTABLE");
        await expect(isolated(() => db.exec(read("selection.rollback")))).rejects.toThrow(
          "PRESERVE_SELECTIONS",
        );
      }),
    20000,
  );
  it(
    "refuses forged selection data and rolls back every line on a conflict",
    () =>
      isolated(async () => {
        const a = await seed(["technical"]),
          b = await seed(["ai", "technical"]),
          c = await seed([], [tech]),
          d = await seed([], [tech]),
          foreign = await seed(["academic"], [], "schedule", [packagePrice("USD", "month", "15")]);
        for (const items of [
          [a, b],
          [a, c],
          [c, d],
          [a, a],
          [a, { ...b, revision: 3 }],
          [a, foreign],
          [{ ...a, beneficiaryId: randomUUID() }],
          [{ ...a, amountMinor: 1 }],
          [{ ...a, market: "INTL" }],
        ]) {
          await expect(isolated(() => pin(randomUUID(), items))).rejects.toThrow(
            /DUPLICATE_RIGHT|OFFER_CHANGED|PRICE_UNAVAILABLE|INVALID_SELECTION/,
          );
          expect(await selected()).toHaveLength(0);
          expect((await db.query("SELECT id FROM billing.package_selections")).rows).toEqual([]);
          expect(
            (await db.query("SELECT source_line FROM billing.package_line_terms")).rows,
          ).toEqual([]);
        }
        await pin(randomUUID(), [a, { ...a, beneficiaryId: sibling }]);
        expect(await selected()).toHaveLength(2);
      }),
    20000,
  );
  it("rejects a repriced basket as a unit and never reserves the other item", () =>
    isolated(async () => {
      const t = await seed(["ai"]),
        helper = await seed([]);
      const original = selectPackages(await catalog(), [t, helper], ctx);
      if (!original.ok) throw new Error(original.reason);
      expect(original.totalMinor).toBe(40000);
      await db.query(
        "INSERT INTO billing.package_editor_events(package_id,revision,action,document,effective_at,author_id,request_id) SELECT package_id,3,'schedule',jsonb_set(document,'{prices,0,amountMinor}','30000'),clock_timestamp()-interval '1 hour',author_id,gen_random_uuid() FROM billing.package_editor_events WHERE package_id=$1 AND revision=2",
        [t.packageId],
      );
      await expect(isolated(() => pin(randomUUID(), [t, helper]))).rejects.toThrow("OFFER_CHANGED");
      expect((await db.query("SELECT id FROM billing.package_selections")).rows).toEqual([]);
      expect((await db.query("SELECT source_line FROM billing.package_line_terms")).rows).toEqual(
        [],
      );
      const updated = [{ ...t, revision: 3 }, helper];
      const current = selectPackages(await catalog(), updated, ctx);
      if (!current.ok) throw new Error(current.reason);
      expect(current.totalMinor).toBe(50000);
      await pin(randomUUID(), updated);
      expect(await selected()).toHaveLength(2);
    }));
  it("normalizes identical permanent courses once at the same boundary as the quote", () =>
    isolated(async () => {
      const course = await seed([], [car]),
        sid = randomUUID();
      await pin(sid, [course, course]);
      await pin(sid, [course]);
      expect(await selected()).toHaveLength(1);
    }));
  it(
    "locks 500 to 400 to 360 with one coupon use despite a second term and a repeated acceptance",
    () =>
      isolated(async () => {
        const pair = [
          await seed(["ai"]),
          await seed(["academic"], [], "schedule", [packagePrice("EGP", "month", "300")]),
        ];
        const annual = await seed(["technical"], [], "schedule", [
          packagePrice("EGP", "year", "900"),
        ]);
        const bundle = await offerRule("bundle", pair, null, 2000);
        const coupon = await offerRule("coupon", pair, "SAVE", 1000);
        const sid = randomUUID();
        const result = await review([...pair, annual], "SAVE");
        const proof = confirmedTerms(result);
        const monthly = proof.filter((l) => l.term === "month");
        expect(monthly.map((l) => l.final)).toEqual([14400, 21600]);
        expect(monthly.map((l) => l.renewal)).toEqual([16000, 24000]);
        expect(monthly.every((l) => l.bundle?.id === bundle && l.coupon?.id === coupon)).toBe(true);
        expect(proof.find((x) => x.term === "year")?.final).toBe(90000);
        expect(await accept(sid, proof)).toBe(126000);
        expect(await accept(sid, proof.slice().reverse())).toBe(126000);
        expect(
          (await db.query("SELECT coupon_id,coupon_revision FROM billing.package_confirmed_prices"))
            .rows,
        ).toEqual([{ coupon_id: coupon, coupon_revision: 1 }]);
        await expect(
          isolated(() =>
            accept(
              randomUUID(),
              proof.map((r) => ({ ...r, final: 0 })),
            ),
          ),
        ).rejects.toThrow("INVALID_ALLOCATION");
        await expect(isolated(() => db.exec(read("pricing.rollback")))).rejects.toThrow(
          "PRESERVE_PRICING",
        );
      }),
    20000,
  );
  it(
    "rounds the group only once and never increases an exact line by a cent",
    () =>
      isolated(async () => {
        const small = packagePrice("EGP", "month", "1.06");
        const rows = [
          await seed(["ai"], [], "schedule", [small]),
          await seed(["technical"], [], "schedule", [small]),
          await seed(["academic"], [], "schedule", [packagePrice("EGP", "month", "10")]),
        ];
        await offerRule("bundle", rows, null, 1250);
        const proof = confirmedTerms(await review(rows));
        expect(proof.find((l) => l.original === 1000)?.bundleOff).toBe(125);
        expect(proof.map((l) => l.bundleOff).sort((x, y) => x - y)).toEqual([13, 14, 125]);
        expect(await accept(randomUUID(), proof)).toBe(1060);
      }),
    20000,
  );
  it(
    "accepts a published AI path while respecting existing whole-library ownership",
    () =>
      isolated(async () => {
        const id = (
          await db.query<{ path_id: string }>(
            "SELECT path_id FROM billing.commerce_lesson_catalog ORDER BY path_id LIMIT 1",
          )
        ).rows[0].path_id;
        const course = "ai:" + id;
        const row = await seed([], [course]);
        const proof = confirmedTerms(await review([row]));
        expect(await accept(randomUUID(), proof)).toBe(7000);
        expect((await selected())[0]).toMatchObject({ document: { lines: [], courses: [course] } });
        await db.query(
          "INSERT INTO billing.commercial_purchases(user_id,kind,area,course,wallet_scope,amount_minor,currency,request_id,parameters,paid_at,state) VALUES($1,'lifetime_course','ai','ai','account',0,'EGP',$2,'{}',now(),'fulfilled')",
          [user, randomUUID()],
        );
        await expect(review([row])).rejects.toThrow("already_owned");
        await expect(
          isolated(() =>
            db.query("SELECT billing.package_owned($1,$1,'ai:no-such-published-path')", [user]),
          ),
        ).rejects.toThrow("COURSE_UNAVAILABLE");
      }),
    20000,
  );
  it("reading an invitation uses nothing; only one confirmed selection can use it", () =>
    isolated(async () => {
      const row = await seed(["ai"]);
      await offerRule("invitation", [row], "PRIVATE", 10000);
      const proof = confirmedTerms(await review([row], "PRIVATE"));
      await review([row], "PRIVATE");
      expect(await selected()).toHaveLength(0);
      expect(proof[0]).toMatchObject({ final: 0, renewal: null, afterCoupon: null });
      const sid = randomUUID();
      expect(await accept(sid, proof)).toBe(0);
      expect(await accept(sid, proof)).toBe(0);
      await expect(isolated(() => accept(randomUUID(), proof))).rejects.toThrow(
        "COUPON_UNAVAILABLE",
      );
      expect(await selected()).toHaveLength(1);
      await expect(review([row], "PRIVATE")).rejects.toThrow("invalid_coupon");
    }));
  it(
    "uses the established campaign targets without confusing a free window with ownership",
    () =>
      isolated(async () => {
        const a = await seed([], [car]),
          b = await seed([], [tech]);
        const before = await review([a, b]);
        expect(before.totalMinor).toBe(14000);
        await db.query(
          "SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claim.aal','aal2',true)",
          [admin],
        );
        await db.query("SELECT public.free_access_window_command('create',$1::jsonb)", [
          JSON.stringify({
            key: randomUUID(),
            title: "Selection trial",
            targets: [car],
            starts_at: new Date(Date.now() - 3600000).toISOString(),
            ends_at: new Date(Date.now() + 86400000).toISOString(),
            enabled: true,
            assistant_questions: 0,
            email_notices: false,
          }),
        ]);
        const during = await review([a, b]);
        expect(during.totalMinor).toBe(14000);
        expect(during.groups[0].selections.map((l) => l.free.map((f) => f.target))).toEqual([
          [car],
          [],
        ]);
        await db.query(
          "INSERT INTO billing.commercial_purchases(user_id,kind,area,course,wallet_scope,amount_minor,currency,request_id,parameters,paid_at,state) VALUES($1,'lifetime_course','academic','AC-FUTURE','account',0,'EGP',$2,'{}',now(),'fulfilled')",
          [user, randomUUID()],
        );
        await expect(isolated(() => accept(randomUUID(), confirmedTerms(during)))).rejects.toThrow(
          "ALREADY_OWNED",
        );
        const after = await review([a, b]);
        expect(after.alreadyOwned).toEqual([a]);
        expect(after.totalMinor).toBe(7000);
        expect(await accept(randomUUID(), confirmedTerms(after))).toBe(7000);
      }),
    20000,
  );
  it("keeps the new reader and writer private and reverses an unused installation", () =>
    isolated(async () => {
      expect(
        (
          await db.query(
            "SELECT has_function_privilege('anon','billing.package_catalog(text)','EXECUTE') AS read, has_function_privilege('authenticated','billing.pin_package_selection(uuid,uuid,text,uuid[],jsonb)','EXECUTE') AS write, has_table_privilege('authenticated','billing.package_path_labels','UPDATE') AS rename",
          )
        ).rows,
      ).toEqual([{ read: false, write: false, rename: false }]);
      await db.exec(read("pricing.rollback"));
      await db.exec(read("selection.rollback"));
      await db.exec(read("editor.rollback"));
      expect(
        (await db.query("SELECT to_regclass('billing.package_selections') AS selections")).rows,
      ).toEqual([{ selections: null }]);
    }));
});
