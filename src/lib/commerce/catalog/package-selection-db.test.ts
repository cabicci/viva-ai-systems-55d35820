// @vitest-environment node
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { beforeAll, afterAll, describe, it, expect } from "vitest";
import { openDatabase } from "../connected-month-database";
import { packagePrice, type PackageDraft } from "./package-editor";
import { selectPackages, type PackageChoice } from "./package-selection";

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
describe("one private selection from the current catalogue", () => {
  beforeAll(async () => {
    db = await openDatabase(user, admin, sibling);
    await db.exec(read("editor"));
    await db.exec(read("selection"));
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
          expect(
            (await db.query("SELECT source_line FROM billing.package_line_terms")).rows,
          ).toEqual([]);
        }
        await pin(randomUUID(), [a, { ...a, beneficiaryId: sibling }]);
        expect(await selected()).toHaveLength(2);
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
      await db.exec(read("selection.rollback"));
      await db.exec(read("editor.rollback"));
      expect(
        (await db.query("SELECT to_regclass('billing.package_selections') AS selections")).rows,
      ).toEqual([{ selections: null }]);
    }));
});
