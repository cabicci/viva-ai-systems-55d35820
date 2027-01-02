// @vitest-environment node
import {
  recordedQuestionProvider,
  questionRpcFailure,
  runMeteredQuestion,
} from "../../../../supabase/functions/assistant-runtime/question-metering";
import { curriculumQuestionRpc } from "../../billing/curriculum-question-rpc";
import { createHash, randomUUID } from "node:crypto";
import { parseCommand } from "../contracts";
import { readFileSync } from "node:fs";
import { beforeAll, afterAll, describe, it, expect, vi } from "vitest";
import { cardInstallation, withdrawCardExecution } from "./package-cards.fixture";
import { cardList, cardReceipt, discountAction } from "./package-discounts";
import { openDatabase } from "../connected-month-database";
import { setupChild, allowAssistant, questionFixture } from "./package-family.fixture";
import { packagePrice, type PackageDraft } from "./package-editor";
import type { PackagePolicy } from "./package-rates";
import { confirmedTerms, selectPackages, type PackageChoice } from "./package-selection";
import { packageReview } from "./package-review";
import { accountQuotations } from "./package-quote-rpc.server";
const sales = vi.hoisted(() => ({ paused: false }));
vi.mock("../purchase-policy", async (original) => ({
  ...(await original<typeof import("../purchase-policy")>()),
  get PACKAGE_PURCHASES_PAUSED() {
    return sales.paused;
  },
}));
import { quotationsForSession } from "./package-quotation.server";
import { membershipsForSession } from "./package-memberships.server";
import { accountRequest, accountView, managedAccountView } from "./package-account";
import {
  accountInstallation,
  accountLayers,
  isolatedMemberships,
  sessionView,
} from "./package-memberships.fixture";
import { packageTiming, type CalendarRow } from "./package-calendar";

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
  const permanent = courses.length > 0 && (!amounts || amounts[0].term === "permanent");
  const draft = {
    name: "Selection",
    description: "Trial",
    lines,
    courses,
    rights: {
      videos: courses.length > 0 || !!lines.length,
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
    await db.query<{ source_line: string }>(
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
async function offerRule(
  kind: "coupon" | "bundle",
  choices: PackageChoice[],
  code: string | null,
  bps: number,
  periods = 1,
  limit: number | null = null,
  recipient: string | null = null,
) {
  const ruleId = randomUUID();
  await db.query(
    "INSERT INTO billing.package_deals(id,revision,kind,package_ids,term,region,bps,code,recipient,starts_at,ends_at,max_uses,periods) VALUES ($1,1,$2,ARRAY(SELECT value::uuid FROM jsonb_array_elements_text($3::jsonb)),$4,'EG',$5,$6,$7,clock_timestamp()-interval '1 day',clock_timestamp()+interval '1 day',$8,$9)",
    [
      ruleId,
      kind,
      JSON.stringify(choices.map((x) => x.packageId)),
      choices[0].term,
      bps,
      code,
      recipient,
      limit,
      periods,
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
const currentReaders = async () =>
  (
    await db.query(`SELECT p.oid::int, p.proowner::int, p.proacl::text, pg_get_functiondef(p.oid) AS definition
     FROM pg_proc p WHERE p.oid IN (
       'curriculum_private.access(uuid,text,text,text,text,uuid)'::regprocedure,
       'billing.assistant_content_allowed(uuid,text,text,text,text,uuid)'::regprocedure,
       'billing.assistant_source_specs(uuid,text,text,uuid,timestamptz)'::regprocedure,
       'public.settle_assistant_question(uuid,uuid,text,text,jsonb)'::regprocedure
     ) ORDER BY p.oid`)
  ).rows;
let previousReaders: unknown[];
describe("one private selection from the current catalogue", () => {
  beforeAll(async () => {
    db = await openDatabase(user, admin, sibling);
    previousReaders = await currentReaders();
    await db.exec(read("editor"));
    await db.exec(read("selection"));
    await db.exec(read("pricing"));
    await db.exec(read("balances"));
    await db.exec(read("renewals"));
    await db.exec(read("access"));
    await db.exec(read("questions"));
    await db.exec(read("memberships"));
    await db.exec(read("account"));
    await db.exec(read("checkout"));
    expect(await currentReaders()).toEqual(previousReaders);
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
  async function cardCommand(cmd: object, actor = admin, aal = "aal2") {
    await db.query(
      "SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claim.aal',$2,true)",
      [actor, aal],
    );
    const { rows } = await db.query<{ v: unknown }>(
      "SELECT public.package_discount_command($1::jsonb) AS v",
      [JSON.stringify(cmd)],
    );
    return rows[0].v;
  }
  // Use the real lesson runtime, service role and proposed routing, with a synthetic provider.
  async function exerciseQuestionRoute() {
    await db.exec(read("question_route"));
    const functions = [
      "public.package_assistant_question_balance(uuid,text,text,text,text,uuid)",
      "public.package_reserve_assistant_question(uuid,text,text,text,text,uuid,uuid,text)",
      "public.package_assistant_question_provider_attempt(uuid,uuid,text,text,uuid,text)",
      "public.package_settle_assistant_question(uuid,uuid,text,text,jsonb)",
      "public.package_assistant_question_delivery(uuid,uuid,text)",
    ];
    const rights = async () =>
      (
        await db.query(
          `SELECT r, f FROM unnest(ARRAY['anon','authenticated','service_role']) t(r)
        CROSS JOIN unnest($1::text[]) s(f) WHERE has_function_privilege(r,f,'EXECUTE') ORDER BY f`,
          [functions],
        )
      ).rows;
    expect(await rights()).toEqual([]);
    await db.exec("GRANT EXECUTE ON FUNCTION " + functions.join(",") + " TO service_role");
    expect(await rights()).toEqual([...functions].sort().map((f) => ({ r: "service_role", f })));
    const balance = (who: string) =>
      asService(
        "SELECT public.package_assistant_question_balance($1,'academic','AC-FUTURE','first','en',NULL) AS v",
        [who],
      );
    expect(await balance(sibling)).toEqual(
      await asService(
        "SELECT public.assistant_question_balance($1,'academic','AC-FUTURE',NULL) AS v",
        [sibling],
      ),
    );
    expect(await balance(user)).toMatchObject({
      access_allowed: true,
      monthly_remaining: 20,
      package_source: true,
    });
    const call = curriculumQuestionRpc(async (name, a) => {
      let output: unknown;
      const ids = [a.p_user_id, a.p_request_id, a.p_fingerprint];
      if (name === "package_reserve_assistant_question") {
        output = await asService(
          "SELECT public.package_reserve_assistant_question($1,$2,$3,$4,$5,$6,$7,$8) AS v",
          [
            a.p_user_id,
            a.p_area,
            a.p_course,
            a.p_lesson,
            a.p_locale,
            a.p_child_id,
            a.p_request_id,
            a.p_fingerprint,
          ],
        );
      } else if (name === "package_assistant_question_provider_attempt") {
        output = await asService(
          "SELECT public.package_assistant_question_provider_attempt($1,$2,$3,$4,$5,$6) AS v",
          [...ids, a.p_model, a.p_attempt_id, a.p_status],
        );
      } else if (name === "package_settle_assistant_question") {
        output = await asService(
          "SELECT public.package_settle_assistant_question($1,$2,$3,$4,$5::jsonb) AS v",
          [...ids, a.p_outcome, JSON.stringify(a.p_response)],
        );
      } else if (name === "kids_ai_consent_context") {
        output = await asService("SELECT public.kids_ai_consent_context($1,$2) AS v", [
          a.p_user,
          a.p_profile,
        ]);
      } else if (name === "package_assistant_question_delivery") {
        try {
          output = await asService(
            "SELECT public.package_assistant_question_delivery($1,$2,$3) AS v",
            ids,
          );
        } catch (error) {
          return questionRpcFailure(error);
        }
      } else throw new Error("Unexpected routing " + name);
      return { ok: true, data: output as Record<string, unknown> };
    });
    const identity = {
      userId: user,
      area: "academic" as const,
      course: "AC-FUTURE",
      lesson: "first",
      locale: "en",
      childId: null,
      query: "Example",
      requestId: randomUUID(),
    };
    let runs = 0;
    const ask = (
      requestId: string,
      fail = false,
      childId: string | null = null,
      beforeSettlement?: () => Promise<unknown>,
    ) =>
      runMeteredQuestion(
        childId
          ? { ...identity, requestId, childId, area: "kids", course: "K-ONE" }
          : { ...identity, requestId },
        call,
        async (fingerprint) => {
          runs++;
          const answer = await recordedQuestionProvider(
            call,
            { userId: user, requestId, fingerprint },
            "synthetic-only",
            async () => {
              if (fail) throw new Error("offline");
              return "synthetic";
            },
          );
          await beforeSettlement?.();
          return {
            status: 200,
            body: { answer },
            outcome: "answered",
            proof: [{ lessonId: "first" }],
          };
        },
        async (response) => response.body.answer === "synthetic",
      );
    const reply = await ask(identity.requestId);
    expect(reply).toMatchObject({
      status: 200,
      body: { answer: "synthetic", chargedUnits: 1, balance: { monthly_remaining: 19 } },
    });
    expect(await ask(identity.requestId)).toMatchObject({
      status: 200,
      body: { answer: "synthetic", replay: true, balance: { monthly_remaining: 19 } },
    });
    expect(runs).toBe(1);
    expect(await ask(randomUUID(), true)).toMatchObject({ status: 503, body: { chargedUnits: 0 } });
    expect(await balance(user)).toMatchObject({ monthly_remaining: 19 });
    expect(await usage()).toEqual([{ used: 1, reserved: 0, unit_limit: 20 }]);
    // Reuse the credited academic question. A free window may not spend the other 19.
    await isolated(async () => {
      const beginFree = () =>
        db.exec(`INSERT INTO billing.free_access_windows(title,targets,starts_at,ends_at,enabled,assistant_questions,created_at,updated_at)
          VALUES ('Free questions',ARRAY['line:academic'],now()-interval '1 hour',now()+interval '1 day',true,2,now()-interval '1 hour',now()-interval '1 hour')`);
      const interrupted = await ask(randomUUID(), false, null, beginFree);
      expect(interrupted).toMatchObject({ status: 403, body: { chargedUnits: 0 } });
      expect(interrupted.body).not.toHaveProperty("answer");
      expect(await questionSources()).toMatchObject([{ origin: "campaign", remaining: 2 }]);
      expect(await ask(identity.requestId)).toMatchObject({ status: 200, body: { replay: true } });
      expect(await ask(randomUUID())).toMatchObject({ status: 200, body: { chargedUnits: 1 } });
      expect(await questionSources()).toMatchObject([{ origin: "campaign", remaining: 1 }]);
      expect(await usage()).toEqual([{ used: 1, reserved: 0, unit_limit: 20 }]);
    });
    await isolated(async () => {
      const first = await setupChild(db, user);
      const second = (
        await db.query<{ id: string }>(
          "SELECT public.kids_parent_create_consented_profile('Second','level-1',id,true) AS id FROM public.kids_consent_policies WHERE country_code='EG' AND version='synthetic'",
        )
      ).rows[0].id;
      const issued = cardReceipt.parse(await cardCommand(issueInput(await seed(["kids"]))));
      const card = cardList
        .parse(await cardCommand({ action: "list" }))
        .find((x) => x.id === issued.id)!;
      const parent = () =>
        db.query(
          "SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claim.aal','aal1',true)",
          [user],
        );
      await parent();
      const quote = (
        await db.query<{ v: { quoteId: string; family: boolean; totalMinor: number } }>(
          "SELECT public.package_discount_prepare($1,NULL) AS v",
          [card.code],
        )
      ).rows[0].v;
      expect(quote).toMatchObject({ family: true, totalMinor: 0 });
      await db.query("SELECT public.package_discount_confirm($1)", [quote.quoteId]);
      const { event, notice, rows } = await allowAssistant(db, first);
      await db.query("SELECT public.kids_parent_accept_ai_consent($1,$2,'en',$3,$4,true)", [
        second,
        notice,
        rows[0].hash,
        randomUUID(),
      ]);
      const askChild = (requestId: string) => ask(requestId, false, first);
      const id = randomUUID();
      const before = runs;
      expect(await askChild(id)).toMatchObject({
        status: 200,
        body: { answer: "synthetic", chargedUnits: 1 },
      });
      expect(await askChild(id)).toMatchObject({
        status: 200,
        body: { answer: "synthetic", replay: true },
      });
      expect(await questionSources(user, first, "kids", "K-ONE")).toMatchObject([
        { remaining: 19 },
      ]);
      expect(await questionSources(user, second, "kids", "K-ONE")).toMatchObject([
        { remaining: 20 },
      ]);
      const interrupted = await ask(randomUUID(), false, first, async () => {
        await parent();
        await db.query("SELECT public.kids_parent_withdraw_ai_consent($1,$2,$3)", [
          first,
          event,
          randomUUID(),
        ]);
      });
      expect(interrupted.status).toBe(403);
      expect(interrupted.body).not.toHaveProperty("answer");
      expect(await usage()).toEqual(Array(2).fill({ used: 1, reserved: 0, unit_limit: 20 }));
      for (const request of [id, randomUUID()]) {
        const denied = await askChild(request);
        expect(denied.status).toBe(403);
        expect(denied.body).not.toHaveProperty("answer");
      }
      expect(runs).toBe(before + 2);
      expect(await canRead(user, first, "kids", "K-ONE")).toBe(true);
      expect(await questionSources(user, first, "kids", "K-ONE")).toEqual([]);
      expect(await questionSources(user, second, "kids", "K-ONE")).toMatchObject([
        { remaining: 20 },
      ]);
      expect(await balance(user)).toMatchObject({ monthly_remaining: 19 });
    });
    await db.exec(read("question_route.rollback"));
    expect(await usage()).toEqual([{ used: 1, reserved: 0, unit_limit: 20 }]);
  }
  async function exerciseAccountActions() {
    const install = read("account_manage");
    await db.query(install);
    const manage = async (cmd: object) =>
      (
        await db.query<{ result: unknown }>(
          "SELECT public.package_account_manage($1::jsonb) AS result",
          [JSON.stringify(cmd)],
        )
      ).rows[0].result;
    const account = async (id = user) => {
      await db.query(
        "SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claim.aal','aal1',true)",
        [id],
      );
      await db.exec("SET LOCAL ROLE authenticated");
    };
    const view = async () => managedAccountView(await manage({ action: "read" }), user, "ar-EG");
    const current = async () => {
      const item = (await view()).groups[0]?.items[0];
      if (!item?.active) throw new Error("Expected an activated package");
      return item;
    };

    await isolated(async () => {
      await account();
      expect((await view()).groups).toEqual([]);
      await expect(isolated(() => manage({ action: "read", buyer: sibling }))).rejects.toThrow(
        "PACKAGE_ACCOUNT_COMMAND",
      );
      await expect(
        isolated(async () => {
          await db.exec("SET LOCAL request.jwt.claim.is_anonymous = 'true'");
          return manage({ action: "read" });
        }),
      ).rejects.toThrow("PACKAGE_ACCOUNT_REQUIRED");
      await expect(
        isolated(async () => {
          await db.exec("SET LOCAL ROLE anon");
          return manage({ action: "read" });
        }),
      ).rejects.toThrow(/permission denied/i);
    });
    // A waived multi-course path has an activation but never a paid order.
    await isolated(async () => {
      const plan = await seed([], [car, tech]);
      const issued = cardReceipt.parse(await cardCommand(issueInput(plan)));
      const ticket = cardList
        .parse(await cardCommand({ action: "list" }))
        .find((x) => x.id === issued.id)!;
      await account();
      const prepared = (
        await db.query<{ id: string }>(
          "SELECT public.package_discount_prepare($1,NULL)->>'quoteId' AS id",
          [ticket.code],
        )
      ).rows[0];
      expect((await view()).groups).toEqual([]);
      await db.query("SELECT public.package_discount_confirm($1)", [prepared.id]);
      const item = await current();
      expect(item).toMatchObject({ path: null, rename: true, accept: null, stop: null });
      const rename = accountRequest({
        decision: "rename",
        ref: item.ref,
        title: "طريقي",
        expectedPath: null,
      });
      await expect(
        isolated(async () => {
          await account(sibling);
          return manage(rename);
        }),
      ).rejects.toThrow("PATH_UNAVAILABLE");
      await expect(isolated(() => manage({ ...rename, title: "ا".repeat(49) }))).rejects.toThrow(
        "PATH_UNAVAILABLE",
      );
      expect(await manage({ ...rename, title: "\u00a0طريقي\u3000" })).toBe(true);
      expect(await current()).toEqual({ ...item, path: "طريقي" });
      await expect(isolated(() => manage({ ...rename, title: "stale" }))).rejects.toThrow(
        "PATH_CHANGED",
      );
      expect(await manage({ ...rename, expectedPath: "طريقي", title: "\u00a0\u3000" })).toBe(true);
      expect(await current()).toEqual(item);
    });

    await isolated(async () => {
      const selection = await confirm([await seed([], [car]), await seed([], [tech])]);
      const ref = (
        await db.query<{ id: string }>(
          "SELECT billing.package_membership_key($1,source_line,0,'line',NULL) AS id FROM billing.package_chosen_terms WHERE selection_id=$2 ORDER BY source_line LIMIT 1",
          [user, selection],
        )
      ).rows[0].id;
      const rename = accountRequest({
        decision: "rename",
        ref,
        title: "دراستي",
        expectedPath: null,
      });
      await expect(
        isolated(async () => {
          await account();
          return manage(rename);
        }),
      ).rejects.toThrow("PATH_UNAVAILABLE");
      await activate(selection);
      const prices = await selected();
      await account();
      expect(await manage(rename)).toBe(true);
      expect((await view()).groups[0].items.map((it) => it.path)).toEqual(["دراستي", "دراستي"]);
      await db.exec("RESET ROLE");
      expect(await selected()).toEqual(prices);
      await db.exec(read("account_manage.rollback"));
      expect(accountView(await sessionView(db, user), user, "en").groups[0].items[0].path).toBe(
        "دراستي",
      );
    });
    await isolated(async () => {
      const child = await childPlan();
      await account();
      const offered = await current();
      expect(offered.accept).toBeTruthy();
      const accept = accountRequest({
        decision: "accept",
        ref: offered.ref,
        actionKey: offered.accept!.key,
        requestId: randomUUID(),
      });
      expect(await manage(accept)).toBe(true);
      expect(await manage(accept)).toBe(true);
      const approved = await current();
      expect(approved.stop).toBeTruthy();
      expect(approved.timing.rights).toEqual(offered.timing.rights);
      await db.exec("RESET ROLE");
      await db.query("SELECT public.kids_parent_withdraw_consent($1)", [child]);
      await account();
      const prior = await view();
      expect(prior.groups).toEqual([]);
      expect(prior.previous).toHaveLength(1);
      expect(JSON.stringify(prior)).not.toContain(child);
      await expect(isolated(() => manage({ ...accept, requestId: randomUUID() }))).rejects.toThrow(
        "RENEWAL_UNAVAILABLE",
      );
      const old = prior.previous![0];
      expect(
        await manage(
          accountRequest({
            decision: "stop",
            ref: old.ref,
            actionKey: old.stop,
            requestId: randomUUID(),
          }),
        ),
      ).toBe(true);
      expect((await view()).previous).toEqual([]);
    });
    await db.exec(read("account_manage.rollback"));
    expect(
      (await db.query("SELECT to_regprocedure('public.package_account_manage(jsonb)') AS entry"))
        .rows,
    ).toEqual([{ entry: null }]);
  }
  async function exercisePackageRelease() {
    await db.exec(read("checkout.rollback"));
    await db.query(
      readFileSync("drizzle/migrations/0103_package_public_prices.sql", "utf8").replace(
        /\r\n/g,
        "\n",
      ),
    );
    const original = await currentReaders();
    const sql = readFileSync("drizzle/migrations/0104_package_commerce.sql", "utf8").replace(
      /\r\n/g,
      "\n",
    );
    const layers = [
      "access",
      "questions",
      "curriculum",
      "question_route",
      "discounts",
      "checkout",
      "month_order",
      "month_refunds",
      "quote_route",
      "stripe_risk",
    ];
    for (const layer of layers) {
      expect(sql).toContain(read(layer).replace(/\r\n/g, "\n").trim());
    }
    // Install the same single statement as the platform. Its final checks reject
    // any missing grant, excessive privilege or open paid order route.
    await db.query(sql);
    expect((await db.query("SELECT enabled FROM billing.package_order_control")).rows).toEqual([
      { enabled: false },
    ]);
    await isolated(async () => {
      await db.exec("SET LOCAL ROLE authenticated");
      expect(cardList.parse(await cardCommand({ action: "list" }))).toEqual([]);
    });
    await isolated(exerciseAccountActions);
    for (const layer of [...layers].reverse()) {
      await db.exec(read(layer + ".rollback"));
    }
    expect(await currentReaders()).toEqual(original);
    expect(
      (
        await db.query(
          "SELECT to_regclass('billing.package_order_control') AS control, to_regprocedure('public.package_discount_command(jsonb)') AS cards",
        )
      ).rows,
    ).toEqual([{ control: null, cards: null }]);
  }
  async function exerciseCardInstall() {
    // Account-only installation is already in place. Remove the isolated
    // confirmation stub and apply the exact release SQL with no private helpers.
    await db.exec(read("checkout.rollback"));
    await db.query(
      readFileSync("drizzle/migrations/0103_package_public_prices.sql", "utf8").replace(
        /\r\n/g,
        "\n",
      ),
    );
    const sql = cardInstallation();
    const rollback = withdrawCardExecution;
    const enabled = [
      "public.package_discount_command(jsonb)",
      "public.package_discount_prepare(text,uuid)",
      "public.package_discount_confirm(uuid)",
    ];
    const check = async (granted: boolean) => {
      const grants = await db.query(`SELECT r.name AS role,f.name AS entry
        FROM unnest(ARRAY['anon','authenticated','service_role']) AS r(name)
        CROSS JOIN unnest(ARRAY['public.package_discount_command(jsonb)',
          'public.package_discount_prepare(text,uuid)','public.package_discount_confirm(uuid)',
          'billing.confirm_package_checkout(uuid,uuid,text,uuid[])',
          'billing.require_issued_package_card(jsonb)']) AS f(name)
        WHERE has_function_privilege(r.name,f.name,'EXECUTE') ORDER BY f.name`);
      expect(grants.rows).toEqual(
        granted ? [...enabled].sort().map((entry) => ({ role: "authenticated", entry })) : [],
      );
      expect(
        (
          await db.query(`SELECT r FROM unnest(ARRAY['anon','authenticated','service_role']) t(r)
        WHERE has_table_privilege(r,'billing.package_discount_events','SELECT,INSERT,UPDATE,DELETE')`)
        ).rows,
      ).toEqual([]);
    };
    expect(sql).toContain(read("discounts").replace(/\r\n/g, "\n").trim());
    expect(sql).toContain(read("checkout").replace(/\r\n/g, "\n").trim());
    await isolated(async () => {
      const late = sql.replace(
        "\nEND;\n$install_package_cards_0104$",
        "\nRAISE EXCEPTION 'INSTALL_INTERRUPTED';\nEND;\n$install_package_cards_0104$",
      );
      expect(late).not.toBe(sql);
      await expect(isolated(() => db.query(late))).rejects.toThrow("INSTALL_INTERRUPTED");
      expect(
        (await db.query("SELECT to_regclass('billing.package_discount_events') AS events")).rows,
      ).toEqual([{ events: null }]);
    });
    await db.query(sql);
    await check(true);
    await academicLesson();
    const row = await seed(["academic"]);
    const command = issueInput(row);
    const anonymous = async (action: () => Promise<unknown>, failure: string) => {
      await expect(
        isolated(async () => {
          await db.exec("SET LOCAL request.jwt.claim.is_anonymous = 'true'");
          return action();
        }),
      ).rejects.toThrow(failure);
    };
    const permit = async (id: string) => {
      await db.query(
        "SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claim.aal','aal1',true)",
        [id],
      );
      await db.exec("SET LOCAL ROLE authenticated");
    };
    await permit(admin);
    await anonymous(() => cardCommand(command), "ADMIN_REQUIRED");
    await expect(isolated(() => cardCommand(command, admin, "aal1"))).rejects.toThrow(
      "ADMIN_REQUIRED",
    );
    await expect(isolated(() => cardCommand(command, user))).rejects.toThrow("ADMIN_REQUIRED");
    await expect(isolated(() => cardCommand({ ...command, bps: 5000 }))).rejects.toThrow(
      "INVALID_COMMAND",
    );
    const issued = cardReceipt.parse(await cardCommand(command));
    const [card] = cardList.parse(await cardCommand({ action: "list" }));
    expect(card.id).toBe(issued.id);
    await expect(
      isolated(async () => {
        await db.exec("SET LOCAL ROLE anon");
        return db.query("SELECT public.package_discount_prepare($1,NULL)", [card.code]);
      }),
    ).rejects.toThrow("permission denied");
    await permit(user);
    await expect(
      isolated(() => db.query("SELECT count(*) FROM billing.package_discount_events")),
    ).rejects.toThrow("permission denied");
    const prepare = () =>
      db.query<{ v: { quoteId: string; activated: boolean } }>(
        "SELECT public.package_discount_prepare($1,NULL) AS v",
        [card.code],
      );
    await anonymous(prepare, "PACKAGE_ACCOUNT_REQUIRED");
    const [{ v }] = (await prepare()).rows;
    expect(v.activated).toBe(false);
    const activate = () =>
      db.query("SELECT public.package_discount_confirm($1) AS id", [v.quoteId]);
    await expect(
      isolated(async () => {
        await permit(sibling);
        return activate();
      }),
    ).rejects.toThrow("QUOTE_UNAVAILABLE");
    await anonymous(activate, "PACKAGE_ACCOUNT_REQUIRED");
    await db.exec("RESET ROLE");
    const original = await currentReaders();
    const hasLesson = async (who: string = user, lang = "en") =>
      (
        await db.query<{ ok: boolean }>(
          "SELECT curriculum_private.access($1,'academic','AC-FUTURE','first',$2,NULL) AS ok",
          [who, lang],
        )
      ).rows[0].ok;
    expect(await hasLesson()).toBe(false);
    await db.exec(read("access"));
    await db.exec(read("questions"));
    await db.exec(read("curriculum"));
    expect(await hasLesson()).toBe(false);
    await permit(user);
    expect((await activate()).rows).toEqual([{ id: v.quoteId }]);
    expect((await prepare()).rows[0].v).toMatchObject({ activated: true, quoteId: v.quoteId });
    await permit(admin);
    expect(cardList.parse(await cardCommand({ action: "list" }))[0].used).toBe(1);
    await cardCommand({ action: "stop", requestId: randomUUID(), ...issued });
    await db.exec("RESET ROLE");
    expect(await hasLesson()).toBe(true);
    expect(await hasLesson(sibling)).toBe(false);
    await isolated(async () => {
      await db.exec(
        "INSERT INTO curriculum_private.lessons VALUES('academic','AC-FUTURE',repeat('a',64),'__course__','en')",
      );
      expect(
        (
          await db.query(
            "SELECT curriculum_private.access($1,'academic','AC-FUTURE','__course__','en',NULL) AS ok",
            [user],
          )
        ).rows,
      ).toEqual([{ ok: false }]);
    });
    expect(await hasLesson(user, "ar-EG")).toBe(false);
    await isolated(async () => {
      await db.exec(
        "INSERT INTO curriculum_private.password_locks(area,course) VALUES('academic','AC-FUTURE')",
      );
      expect(await hasLesson()).toBe(false);
      expect(await questionSources()).toEqual([]);
    });
    expect(await questionSources()).toMatchObject([{ origin: "package", remaining: 20 }]);
    await isolated(exerciseQuestionRoute);
    const request = randomUUID();
    expect(await hold(request)).toMatchObject({ allowed: true });
    await simulateAnswer(request);
    expect(await settle(request)).toMatchObject({ charged_units: 1 });
    expect(await receive(request)).toEqual(validAnswer);
    expect(await hold(request)).toMatchObject({ replay: true });
    expect(await questionSources()).toMatchObject([{ origin: "package", remaining: 19 }]);
    await db.exec(read("curriculum.rollback"));
    expect(await currentReaders()).toEqual(original);
    expect(await hasLesson()).toBe(false);
    expect(await usage()).toEqual([{ used: 1, reserved: 0, unit_limit: 20 }]);
    await db.exec(rollback);
    await check(false);
    await expect(
      isolated(async () => {
        await permit(user);
        return activate();
      }),
    ).rejects.toThrow("permission denied");
    expect(accountView(await sessionView(db, user), user, "en").groups).toHaveLength(1);
    expect(accountView(await sessionView(db, sibling), sibling, "en").groups).toHaveLength(0);
    expect(
      (await db.query("SELECT count(*)::int AS n FROM billing.package_discount_events")).rows,
    ).toEqual([{ n: 2 }]);
  }
  function issueInput(row: PackageChoice) {
    return {
      action: "issue" as const,
      requestId: randomUUID(),
      packageId: row.packageId,
      revision: row.revision,
      market: "EG" as const,
      term: row.term,
      bps: 10000,
      maxUses: 2,
      endsAt: new Date(Date.now() + 86400000).toISOString(),
    };
  }
  it(
    "resolves the issued plan and asks only for eligible beneficiaries before preparing a quote",
    () =>
      isolated(async () => {
        await db.exec(read("discounts"));
        const issue = async (row: PackageChoice) => {
          const issued = cardReceipt.parse(await cardCommand(issueInput(row)));
          return cardList
            .parse(await cardCommand({ action: "list" }))
            .find((x) => x.id === issued.id)!.code;
        };
        const prepare = async (code: string, who: string | null = null) => {
          await db.query(
            "SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claim.aal','aal1',true)",
            [user],
          );
          return (
            await db.query<{ item: { quoteId: string } }>(
              "SELECT public.package_discount_prepare($1,$2) AS item",
              [code, who],
            )
          ).rows[0].item;
        };
        const assistant = await issue(await seed([]));
        expect(await prepare(assistant)).toMatchObject({ beneficiaryId: user, family: false });
        const child = await setupChild(db, user);
        const family = await issue(await seed(["kids"]));
        expect(await prepare(family)).toMatchObject({ beneficiaryId: user, family: true });
        const course = await issue(await seed([], ["curriculum:kids:K-ONE"], "schedule", [price]));
        const before = (await db.query("SELECT id FROM billing.package_quotes ORDER BY id")).rows;
        const children = [{ id: child, name: "Synthetic" }];
        expect(await prepare(course)).toEqual({ kind: "choose", allowSelf: false, children });
        expect(await prepare(assistant)).toEqual({ kind: "choose", allowSelf: true, children });
        expect((await db.query("SELECT id FROM billing.package_quotes ORDER BY id")).rows).toEqual(
          before,
        );
        await expect(isolated(() => prepare(course, sibling))).rejects.toThrow(
          "INVALID_BENEFICIARY",
        );
        const chosen = await prepare(course, child);
        expect(chosen).toMatchObject({
          beneficiaryId: child,
          recipientName: "Synthetic",
          totalMinor: 0,
          family: false,
        });
        await db.query("SELECT public.kids_parent_withdraw_consent($1)", [child]);
        await expect(
          isolated(() => db.query("SELECT public.package_discount_confirm($1)", [chosen.quoteId])),
        ).rejects.toThrow("INVALID_SELECTION");
        expect(await selected()).toHaveLength(0);
        expect((await db.query("SELECT * FROM billing.package_activations")).rows).toHaveLength(0);
        expect(await prepare(course)).toEqual({ kind: "choose", allowSelf: false, children: [] });
        expect((await db.query("SELECT * FROM billing.package_confirmed_prices")).rows).toEqual([]);
      }),
    20000,
  );
  it("prepares the published zero price without taking a use and recovers the same confirmation", () =>
    isolated(async () => {
      await db.exec(read("discounts"));
      const row = await seed(["ai"]);
      await cardCommand(issueInput(row));
      const list = async () => cardList.parse(await cardCommand({ action: "list" }));
      const [card] = await list();
      const asBuyer = () =>
        db.query(
          "SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claim.aal','aal1',true)",
          [user],
        );
      const prepare = async (recipient: string, code = card.code) => {
        await asBuyer();
        const result = await db.query<{ offer: { quoteId: string; activated: boolean } }>(
          "SELECT public.package_discount_prepare($1,$2) AS offer",
          [code, recipient],
        );
        return result.rows[0].offer;
      };
      const privileges =
        await db.query(`SELECT r FROM unnest(ARRAY['anon','authenticated','service_role']) t(r)
          WHERE has_function_privilege(r,'public.package_discount_prepare(text,uuid)','EXECUTE')
          OR has_function_privilege(r,'public.package_discount_confirm(uuid)','EXECUTE')`);
      expect(privileges.rows).toEqual([]);
      await expect(isolated(() => prepare(sibling))).rejects.toThrow("INVALID_BENEFICIARY");
      await expect(isolated(() => prepare(user, "bad-code"))).rejects.toThrow("COUPON_UNAVAILABLE");
      const first = await prepare(user, card.code.toLowerCase());
      expect(first).toMatchObject({
        activated: false,
        originalMinor: 20000,
        discountMinor: 20000,
        totalMinor: 0,
        currency: "EGP",
        name: "Selection",
        beneficiaryId: user,
        term: "month",
      });
      expect(await prepare(user)).toEqual(first);
      expect((await list())[0].used).toBe(0);
      const session = quotationsForSession(db, { buyer: user, market: "EG", recipients: [user] });
      const reference = await session.prepare([row], { code: card.code, group: "track/month/EG/" });
      if (!reference.quoteId) throw new Error("Missing reference quote");
      const readTerms = async (id: string) =>
        (
          await db.query(
            "SELECT buyer,region,allocation,shown_minor FROM billing.package_quotes WHERE id=$1",
            [id],
          )
        ).rows;
      expect(await readTerms(first.quoteId)).toEqual(await readTerms(reference.quoteId));
      await asBuyer();
      await db.query("SELECT public.package_discount_confirm($1)", [first.quoteId]);
      // A second quote ID must not consume the remaining use.
      expect(reference.quoteId).not.toBe(first.quoteId);
      await expect(
        isolated(() => db.query("SELECT public.package_discount_confirm($1)", [reference.quoteId])),
      ).rejects.toThrow("COUPON_UNAVAILABLE");
      expect(
        (await db.query("SELECT public.package_discount_confirm($1) AS id", [first.quoteId])).rows,
      ).toEqual([{ id: first.quoteId }]);
      expect(
        (
          await db.query(
            "SELECT selection_id FROM billing.package_activations WHERE selection_id IN ($1,$2)",
            [first.quoteId, reference.quoteId],
          )
        ).rows,
      ).toEqual([{ selection_id: first.quoteId }]);
      expect(await prepare(user)).toMatchObject({
        activated: true,
        quoteId: first.quoteId,
        expiresAt: null,
      });
      expect((await list())[0].used).toBe(1);
      await cardCommand({ action: "stop", id: card.id, revision: 1, requestId: randomUUID() });
      expect(await prepare(user)).toMatchObject({ activated: true, quoteId: first.quoteId });
      expect((await list())[0].used).toBe(1);
    }));
  it(
    "issues one card from an actual published edition, confirms access once and stops the card without revoking access",
    () =>
      isolated(async () => {
        const row = await seed(["ai"]);
        await db.exec(read("discounts"));
        const issue = discountAction.parse(issueInput(row));
        const saved = cardReceipt.parse(await cardCommand(issue));
        expect(await cardCommand(issue)).toEqual(saved);
        await expect(isolated(() => cardCommand({ ...issue, maxUses: 9 }))).rejects.toThrow(
          "DISCOUNT_REQUEST_CONFLICT",
        );
        const list = async () => cardList.parse(await cardCommand({ action: "list" }));
        const cards = await list();
        expect(cards).toHaveLength(1);
        expect(cards[0]).toMatchObject({
          ...saved,
          bps: 10000,
          enabled: true,
          used: 0,
          maxUses: 2,
          expired: false,
          name: "Selection",
        });
        const session = quotationsForSession(db, { buyer: user, market: "EG", recipients: [user] });
        const discount = { code: cards[0].code, group: "track/month/EG/" };
        const { quoteId, view } = await session.prepare([row], discount);
        if (!quoteId || !view.ok) throw new Error("Missing card offer");
        expect(view.totalMinor).toBe(0);
        const pending = await session.prepare([row], discount);
        if (!pending.quoteId) throw new Error("Missing second offer");
        const accepted = await session.confirm(quoteId);
        expect((await list())[0].used).toBe(1);
        const stop = { ...saved, action: "stop", requestId: randomUUID() };
        const stopped = await cardCommand(stop);
        expect(stopped).toEqual({ id: saved.id, revision: 2 });
        expect(await cardCommand(stop)).toEqual(stopped);
        expect(await list()).toMatchObject([{ enabled: false, revision: 2, used: 1 }]);
        await expect(isolated(() => session.confirm(pending.quoteId))).rejects.toThrow(
          "COUPON_UNAVAILABLE",
        );
        expect(await session.confirm(quoteId)).toEqual(accepted);
        expect((await session.review([row], discount)).view.ok).toBe(false);
        expect(
          (await db.query("SELECT source_line FROM billing.package_activations")).rows,
        ).toHaveLength(1);
        await expect(isolated(() => db.exec(read("discounts.rollback")))).rejects.toThrow(
          "DISCOUNT_HISTORY_PRESENT",
        );
      }),
    20000,
  );
  it.each(["price", "content"])(
    "prevents moving a published card to a newer edition after a %s change",
    async (change) => {
      await isolated(async () => {
        const row = await seed(["ai"]);
        await db.exec(read("discounts"));
        await cardCommand(issueInput(row));
        const list = async () => cardList.parse(await cardCommand({ action: "list" }));
        const [card] = await list();
        expect(card.editionChanged).toBe(false);
        const session = quotationsForSession(db, { buyer: user, market: "EG", recipients: [user] });
        const offer = { code: card.code, group: "track/month/EG/" };
        const first = await session.prepare([row], offer);
        if (!first.quoteId) throw new Error("Missing original quote");
        const redeem = async (id: string) => {
          await db.query(
            "SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claim.aal','aal1',true)",
            [user],
          );
          return (await db.query("SELECT public.package_discount_confirm($1) AS id", [id])).rows;
        };
        const update = () =>
          db.query(
            `INSERT INTO billing.package_editor_events(package_id,revision,action,document,effective_at,author_id,request_id)
SELECT package_id,3,'schedule',CASE WHEN $2::text='price' THEN jsonb_set(document,'{prices,0,amountMinor}','30000') ELSE jsonb_set(document,'{lines}','["technical"]') END,clock_timestamp()-interval '1 hour',author_id,gen_random_uuid()
FROM billing.package_editor_events WHERE package_id=$1 AND revision=2`,
            [row.packageId, change],
          );
        const originalId = first.quoteId;
        await isolated(async () => {
          const receipt = await redeem(originalId);
          expect(receipt).toEqual([{ id: originalId }]);
          await update();
          await cardCommand({
            id: card.id,
            revision: card.revision,
            action: "stop",
            requestId: randomUUID(),
          });
          expect(await redeem(originalId)).toEqual(receipt);
          expect((await list())[0].used).toBe(1);
          expect((await db.query("SELECT * FROM billing.package_activations")).rows).toHaveLength(
            1,
          );
        });
        await update();
        expect((await list())[0]).toMatchObject({ editionChanged: true, used: 0 });
        await expect(
          isolated(async () => {
            await db.query("SELECT set_config('request.jwt.claim.sub',$1,true)", [user]);
            await db.query("SELECT public.package_discount_prepare($1,$2)", [card.code, user]);
          }),
        ).rejects.toThrow("DISCOUNT_EDITION_CHANGED");
        await expect(isolated(() => redeem(originalId))).rejects.toThrow("OFFER_CHANGED");
        const newer = await session.prepare([{ ...row, revision: 3 }], offer);
        if (!newer.quoteId) throw new Error("Missing private test quote");
        const changedId = newer.quoteId;
        await expect(isolated(() => redeem(changedId))).rejects.toThrow("DISCOUNT_EDITION_CHANGED");
        expect((await list())[0].used).toBe(0);
        expect((await db.query("SELECT * FROM billing.package_activations")).rows).toHaveLength(0);
      });
    },
    20000,
  );

  it(
    "requires a verified administrator and refuses altered, stale, expired or unsold card terms",
    () =>
      isolated(async () => {
        const row = await seed(["technical"]);
        await db.exec(read("discounts"));
        const cmd = issueInput(row);
        for (const op of [
          cmd,
          { action: "list" },
          { action: "stop", id: randomUUID(), requestId: randomUUID(), revision: 1 },
        ]) {
          await expect(isolated(() => cardCommand(op, user))).rejects.toThrow("ADMIN_REQUIRED");
          await expect(isolated(() => cardCommand(op, admin, "aal1"))).rejects.toThrow(
            "ADMIN_REQUIRED",
          );
        }
        for (const bad of [
          { kind: "invitation" },
          { code: "custom" },
          { maxUses: 0 },
          { bps: 10001 },
          { bps: 5000 },
          { endsAt: "infinity" },
          { bps: 0 },
        ]) {
          expect(discountAction.safeParse({ ...cmd, ...bad }).success).toBe(false);
          await expect(isolated(() => cardCommand({ ...cmd, ...bad }))).rejects.toThrow(
            "INVALID_COMMAND",
          );
        }
        await expect(
          isolated(() => cardCommand({ ...cmd, endsAt: "2020-01-01T00:00:00Z" })),
        ).rejects.toThrow("DISCOUNT_EXPIRED");
        await expect(isolated(() => cardCommand({ ...cmd, revision: 1 }))).rejects.toThrow(
          "OFFER_CHANGED",
        );
        for (const state of ["future", "stop", "draft"]) {
          const unavailable = issueInput(await seed(["ai"], [], state));
          await expect(isolated(() => cardCommand(unavailable))).rejects.toThrow("OFFER_CHANGED");
        }
        for (const mismatched of [{ market: "INTL" }, { term: "year" }]) {
          await expect(isolated(() => cardCommand({ ...cmd, ...mismatched }))).rejects.toThrow(
            "PRICE_UNAVAILABLE",
          );
        }
        expect(await cardCommand({ action: "list" })).toEqual([]);
        expect((await db.query("SELECT * FROM billing.package_discount_events")).rows).toEqual([]);
        expect(
          (
            await db.query(
              "SELECT r FROM unnest(ARRAY['anon','authenticated','service_role']) AS t(r) WHERE has_function_privilege(r,'public.package_discount_command(jsonb)','EXECUTE')",
            )
          ).rows,
        ).toEqual([]);
        await db.exec(read("discounts.rollback"));
        expect(
          (
            await db.query(
              "SELECT to_regprocedure('public.package_discount_command(jsonb)') AS command",
            )
          ).rows,
        ).toEqual([{ command: null }]);
      }),
    20000,
  );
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
        const shown = packageReview(result);
        if (!shown.ok) throw new Error(shown.reason);
        expect(shown.totalMinor).toBe(126000);
        expect(await accept(sid, proof)).toBe(126000);
        const saved = (
          await db.query<{ total: number; terms: typeof proof }>(
            "SELECT total_minor::integer AS total, terms FROM billing.package_confirmed_prices WHERE selection_id=$1",
            [sid],
          )
        ).rows[0];
        expect(saved.total).toBe(shown.totalMinor);
        const ordered = [...pair, annual];
        for (const line of shown.groups.flatMap((g) => g.lines)) {
          const choice = ordered[line.index];
          const stored = saved.terms.find(
            (t) => t.packageId === choice.packageId && t.beneficiaryId === choice.beneficiaryId,
          );
          expect(stored).toMatchObject({
            original: line.originalMinor,
            bundleOff: line.bundleDiscountMinor,
            couponOff: line.couponDiscountMinor,
            final: line.finalMinor,
            renewal: line.renewalMinor,
            afterCoupon: line.afterCouponMinor,
          });
        }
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
  it(
    "prepares without spending, checks the displayed amount atomically and replays only for this owner",
    () =>
      isolated(async () => {
        const row = await seed(["ai"]);
        await offerRule("coupon", [row], "PRIVATE", 10000, 1, 1, user);
        const deal = { code: "PRIVATE", group: "track/month/EG/" };
        const session = (buyer = user, market: "EG" | "INTL" = "EG") =>
          quotationsForSession(db, { buyer, recipients: [buyer], market });
        const counts = async () =>
          (
            await db.query(`SELECT
         (SELECT count(*)::int FROM billing.package_quotes) AS held,
         (SELECT count(*)::int FROM billing.package_selections) AS chosen,
         (SELECT count(*)::int FROM billing.package_confirmed_prices) AS accepted,
         (SELECT count(*)::int FROM billing.package_activations) AS activated`)
          ).rows[0];
        const quoted = await session().review([row], deal);
        expect(quoted.view).toMatchObject({ ok: true, totalMinor: 0 });
        expect(await counts()).toEqual({ held: 0, chosen: 0, accepted: 0, activated: 0 });
        const { quoteId, view } = await session().prepare([row], deal);
        if (!quoteId || !view.ok) throw new Error("Missing final offer");
        expect(view.totalMinor).toBe(0);
        expect(await counts()).toEqual({ held: 1, chosen: 0, accepted: 0, activated: 0 });
        await expect(isolated(() => session(sibling).confirm(quoteId))).rejects.toThrow(
          "QUOTE_UNAVAILABLE",
        );
        await expect(isolated(() => session(user, "INTL").confirm(quoteId))).rejects.toThrow(
          "QUOTE_UNAVAILABLE",
        );
        await expect(session().confirm({ quoteId, totalMinor: 0 })).rejects.toThrow(
          "QUOTE_UNAVAILABLE",
        );

        // Simulate selection at the exact expiry boundary after a lock wait, without sleeping.
        await expect(
          isolated(async () => {
            await db.exec(`CREATE FUNCTION pg_temp.pick_at_expiry() RETURNS trigger LANGUAGE plpgsql AS $$
              BEGIN
                NEW.selected_at := (SELECT expires_at FROM billing.package_quotes WHERE id=NEW.id);
                RETURN NEW;
              END $$;
              CREATE TRIGGER pick_at_expiry BEFORE INSERT ON billing.package_selections
              FOR EACH ROW EXECUTE FUNCTION pg_temp.pick_at_expiry();`);
            return session().confirm(quoteId);
          }),
        ).rejects.toThrow("QUOTE_EXPIRED");
        expect(await counts()).toEqual({ held: 1, chosen: 0, accepted: 0, activated: 0 });

        // Deliberately corrupt only the test server's snapshot, then check every write rolled back.
        await db.query("UPDATE billing.package_quotes SET shown_minor=1 WHERE id=$1", [quoteId]);
        await expect(isolated(() => session().confirm(quoteId))).rejects.toThrow("PRICE_CHANGED");
        expect(await counts()).toEqual({ held: 1, chosen: 0, accepted: 0, activated: 0 });
        expect(await selected()).toHaveLength(0);
        const expire = (id: string) =>
          db.query(
            "UPDATE billing.package_quotes SET created_at=clock_timestamp()-interval '20 minutes', expires_at=clock_timestamp()-interval '5 minutes' WHERE id=$1",
            [id],
          );
        await expire(quoteId);
        await expect(isolated(() => session().confirm(quoteId))).rejects.toThrow("QUOTE_EXPIRED");
        const fresh = await session().prepare([row], deal);
        if (!fresh.quoteId) throw new Error("Discount was spent prematurely");
        const competing = await session().prepare([row], deal);
        const otherId = competing.quoteId;
        if (!otherId) throw new Error("Holding a quote consumed a discount");
        const confirmed = await session().confirm(fresh.quoteId);
        await expect(isolated(() => session().confirm(otherId))).rejects.toThrow(
          "COUPON_UNAVAILABLE",
        );
        expect(confirmed).toEqual({ selectionId: fresh.quoteId, totalMinor: 0 });
        await expire(fresh.quoteId);
        expect(await session().confirm(fresh.quoteId)).toEqual(confirmed);
        await expect(isolated(() => session(sibling).confirm(fresh.quoteId))).rejects.toThrow(
          "QUOTE_UNAVAILABLE",
        );
        expect(await counts()).toEqual({ held: 3, chosen: 1, accepted: 1, activated: 1 });
        expect((await session().review([row], deal)).view).toMatchObject({ ok: false });
      }),
    20000,
  );
  it(
    "activates all fully discounted lines once or rolls back every write including the discount",
    () =>
      isolated(async () => {
        const choices = [await seed(["ai"]), await seed(["technical"])];
        await offerRule("coupon", choices, "FULL", 10000, 1, 1);
        const session = quotationsForSession(db, { buyer: user, market: "EG", recipients: [user] });
        const { quoteId, view } = await session.prepare(choices, {
          code: "FULL",
          group: "track/month/EG/",
        });
        expect(view).toMatchObject({ ok: true, totalMinor: 0 });
        if (!quoteId) throw new Error("Missing offer");
        const counts = async () =>
          (
            await db.query(`SELECT
        (SELECT count(*)::int FROM billing.package_confirmed_prices) AS used,
        (SELECT count(*)::int FROM billing.package_activations) AS granted`)
          ).rows[0];
        await expect(
          isolated(async () => {
            await db.exec(`CREATE FUNCTION billing.test_stop_grant() RETURNS trigger
        LANGUAGE plpgsql AS $$ BEGIN
          IF EXISTS (SELECT FROM billing.package_activations WHERE selection_id=NEW.selection_id)
          THEN RAISE EXCEPTION 'SECOND_LINE_FAILED'; END IF;
          RETURN NEW;
        END $$;
        CREATE TRIGGER stop_grant BEFORE INSERT ON billing.package_activations
        FOR EACH ROW EXECUTE FUNCTION billing.test_stop_grant();`);
            await session.confirm(quoteId);
          }),
        ).rejects.toThrow("SECOND_LINE_FAILED");
        expect(await counts()).toEqual({ used: 0, granted: 0 });
        const once = await session.confirm(quoteId);
        expect(once.totalMinor).toBe(0);
        expect(await session.confirm(quoteId)).toEqual(once);
        expect(await counts()).toEqual({ used: 1, granted: 2 });
        await db.exec(read("checkout.rollback"));
        expect(await counts()).toEqual({ used: 1, granted: 2 });
      }),
    20000,
  );
  it(
    "starts empty and shows only offered courses and permitted children to the current buyer",
    () =>
      isolated(async () => {
        await db.exec(read("month_order"));
        await db.exec(read("quote_route"));
        await db.exec(
          "GRANT EXECUTE ON FUNCTION public.package_quote_snapshot(uuid,text,jsonb,text) TO service_role",
        );
        const picker = (buyer: string) =>
          accountQuotations(
            async (name, args) => {
              expect(name).toBe("package_quote_snapshot");
              const data = await asService(
                "SELECT public.package_quote_snapshot($1,$2,$3::jsonb,$4) AS v",
                [args.principal, args.region_code, JSON.stringify(args.choices), args.entered_code],
              );
              return { data, error: null };
            },
            buyer,
            "EG",
          ).picker();
        const empty = await picker(user);
        expect(empty.source.rows).toEqual([]);
        expect(empty.methods).toEqual([]);
        await db.exec(
          "UPDATE billing.package_order_control SET enabled=true; UPDATE billing.commerce_methods SET enabled=false; UPDATE billing.commerce_methods SET enabled=true,destination='synthetic-private',instructions='private-test' WHERE code='instapay'",
        );
        const channels = async (region: string) =>
          await asService(
            "SELECT public.package_quote_snapshot($1,$2,'[]'::jsonb,NULL)->'methods' AS v",
            [user, region],
          );
        expect(await channels("EG")).toEqual(["instapay"]);
        expect((await picker(user)).methods).toEqual(["instapay"]);
        try {
          sales.paused = true;
          expect((await picker(user)).methods).toEqual([]);
        } finally {
          sales.paused = false;
        }
        expect(await channels("INTL")).toEqual([]);
        await db.exec("UPDATE billing.commerce_methods SET enabled=false WHERE code='instapay'");
        expect(await channels("EG")).toEqual([]);
        expect(empty.recipients).toEqual([{ id: user, name: "" }]);
        expect((await picker(user)).snapshot).toBe(empty.snapshot);
        const first = await setupChild(db, user);
        const another = async (name: string) =>
          (
            await db.query<{ id: string }>(
              "SELECT public.kids_parent_create_consented_profile($1,'level-1',id,true) AS id FROM public.kids_consent_policies WHERE country_code='EG' AND version='synthetic'",
              [name],
            )
          ).rows[0].id;
        const second = await another("Second");
        const third = await another("Withdrawn");
        await db.query("SELECT public.kids_parent_withdraw_consent($1)", [third]);
        const row = await seed([], [car]);
        await seed([], [tech], "draft");
        const rule = await offerRule("coupon", [row], "RESERVED", 5000, 1, 1, user);
        const result = await picker(user);
        expect(result.snapshot).not.toBe(empty.snapshot);
        expect(result.source.rows).toHaveLength(1);
        expect(Object.keys(result.source.courses)).toEqual([car]);
        expect(Object.keys(result.source.courses[car]).sort()).toEqual([
          "ar-EG",
          "ar-Gulf",
          "ar-MSA",
          "en",
        ]);
        expect(result.recipients).toHaveLength(3);
        expect(result.recipients).toEqual(
          expect.arrayContaining([
            { id: first, name: "Synthetic" },
            { id: second, name: "Second" },
          ]),
        );
        for (const hidden of [rule, "RESERVED", "policy", "owned", third, "Withdrawn"])
          expect(JSON.stringify(result)).not.toContain(hidden);
        expect((await picker(sibling)).recipients).toEqual([{ id: sibling, name: "" }]);
        await db.query("SELECT public.kids_parent_withdraw_consent($1)", [first]);
        const after = await picker(user);
        expect(after.snapshot).not.toBe(result.snapshot);
        expect(after.recipients).toEqual([
          { id: user, name: "" },
          { id: second, name: "Second" },
        ]);
      }),
    30000,
  );

  it(
    "returns the chosen account's discounted price and dates without spending or exposing private rules while paused",
    () =>
      isolated(async () => {
        const row = await seed(["technical"]);
        const rule = await offerRule("coupon", [row], "RESERVED", 5000, 1, 1, user);
        const discount = { code: "RESERVED", group: "track/month/EG/" };
        await db.exec(read("month_order"));
        await db.exec(read("quote_route"));
        const commands = [
          "public.package_quote_dates(uuid,text,jsonb)",
          "public.package_quote_save(uuid,text,uuid,jsonb,bigint)",
          "public.package_quote_snapshot(uuid,text,jsonb,text)",
        ];
        const rights = async () =>
          (
            await db.query(
              `SELECT r,f FROM unnest(ARRAY['anon','authenticated','service_role']) t(r)
        CROSS JOIN unnest($1::text[]) s(f) WHERE has_function_privilege(r,f,'EXECUTE') ORDER BY f`,
              [commands],
            )
          ).rows;
        expect(await rights()).toEqual([]);
        await db.exec("GRANT EXECUTE ON FUNCTION " + commands.join(",") + " TO service_role");
        expect(await rights()).toEqual(commands.map((f) => ({ r: "service_role", f })));
        let rejected: unknown;
        const account = accountQuotations(
          async (name, args) => {
            const base = [args.principal, args.region_code, JSON.stringify(args.choices)];
            try {
              const data =
                name === "package_quote_snapshot"
                  ? await asService(
                      "SELECT public.package_quote_snapshot($1,$2,$3::jsonb,$4) AS v",
                      [...base, args.entered_code],
                    )
                  : name === "package_quote_dates"
                    ? await asService(
                        "SELECT public.package_quote_dates($1,$2,$3::jsonb) AS v",
                        base,
                      )
                    : (() => {
                        throw new Error("Unexpected quote write");
                      })();
              return { data, error: null };
            } catch (error) {
              rejected = error;
              return { data: null, error };
            }
          },
          user,
          "EG",
        );
        const visible = await account.review([row], discount);
        expect(visible.view).toMatchObject({
          ok: true,
          totalMinor: 10000,
          currency: "EGP",
          groups: [
            { applied: true, lines: [{ couponDiscountMinor: 10000, timing: expect.any(Object) }] },
          ],
        });
        for (const hidden of [rule, discount.code, "policy", "recipients", "allocation", "maxUses"])
          expect(JSON.stringify(visible)).not.toContain(hidden);
        await expect(account.review([{ ...row, beneficiaryId: sibling }])).rejects.toThrow(
          "PACKAGE_QUOTE_UNAVAILABLE",
        );
        expect(rejected).toMatchObject({ message: "INVALID_BENEFICIARY" });
        expect(await account.reviewForPicker([{ ...row, beneficiaryId: sibling }])).toEqual({
          ok: false,
          reason: "invalid_beneficiary",
        });
        try {
          sales.paused = true;
          await expect(account.prepare([row], discount)).rejects.toThrow("PACKAGE_SALES_PAUSED");
        } finally {
          sales.paused = false;
        }
        const allocation = confirmedTerms(await review([row], "RESERVED"));
        const save = (terms: unknown) =>
          asService("SELECT public.package_quote_save($1,'EG',$2,$3::jsonb,10000) AS v", [
            user,
            randomUUID(),
            JSON.stringify(terms),
          ]);
        await expect(save(allocation)).rejects.toThrow("PACKAGE_SALES_PAUSED");
        await expect(save([{ ...allocation[0], beneficiaryId: sibling }])).rejects.toThrow(
          "INVALID_BENEFICIARY",
        );
        expect((await db.query("SELECT id FROM billing.package_quotes")).rows).toEqual([]);
        expect(await selected()).toEqual([]);
        await db.exec(read("quote_route.rollback"));
        await db.exec(read("month_order.rollback"));
      }),
    20000,
  );
  it(
    "requires current child AI consent for a new question pack but preserves orders and adult access",
    () =>
      isolated(async () => {
        await db.exec(read("month_order"));
        await db.exec(read("quote_route"));
        await db.exec(read("discounts"));
        await db.exec(
          "GRANT EXECUTE ON FUNCTION public.package_quote_snapshot(uuid,text,jsonb,text), public.package_quote_save(uuid,text,uuid,jsonb,bigint) TO service_role",
        );
        await db.exec(
          "UPDATE billing.package_order_control SET enabled=true; UPDATE billing.commerce_methods SET enabled=true,destination='synthetic',instructions='fixture' WHERE code='instapay'",
        );
        const child = await setupChild(db, user);
        const helper = await seed([]);
        const row = { ...helper, beneficiaryId: child };
        const issued = cardReceipt.parse(await cardCommand(issueInput(helper)));
        const code = cardList
          .parse(await cardCommand({ action: "list" }))
          .find((c) => c.id === issued.id)!.code;
        const parent = async () => {
          await db.query(
            "SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claim.aal','aal1',true)",
            [user],
          );
        };
        const preview = async (id: string | null) =>
          (
            await db.query<{ v: { quoteId: string } }>(
              "SELECT public.package_discount_prepare($1,$2) as v",
              [code, id],
            )
          ).rows[0].v;
        const lookup = (choices: PackageChoice[]) =>
          asService("SELECT public.package_quote_snapshot($1,'EG',$2::jsonb,NULL) AS v", [
            user,
            JSON.stringify(choices),
          ]);
        const result = selectPackages(await catalog(), [row], {
          ...ctx,
          authorizedBeneficiaries: [user, child],
        });
        if (!result.ok) throw new Error(result.reason);
        const save = async () => {
          const q = randomUUID();
          await asService("SELECT public.package_quote_save($1,'EG',$2,$3::jsonb,20000) AS v", [
            user,
            q,
            JSON.stringify(confirmedTerms(result)),
          ]);
          return q;
        };
        const send = async (q: string, key: string) => {
          await parent();
          return (
            await db.query<{ id: string }>(
              "SELECT public.package_transfer_order($1,'instapay',$2) AS id",
              [q, key],
            )
          ).rows[0].id;
        };
        // Before: profile consent alone offered a child who cannot ask a question.
        await parent();
        expect(await preview(null)).toMatchObject({ children: [{ id: child }] });
        await db.exec(read("child_questions"));
        await db.exec(read("child_questions.rollback"));
        expect(await preview(null)).toMatchObject({ children: [{ id: child }] });
        await db.exec(read("child_questions"));
        expect(await preview(null)).toEqual({ kind: "choose", allowSelf: true, children: [] });
        await expect(isolated(() => preview(child))).rejects.toThrow("INVALID_BENEFICIARY");
        expect(await preview(user)).toMatchObject({ beneficiaryId: user });
        expect(await lookup([])).toMatchObject({
          children: [{ id: child, assistantAllowed: false }],
        });
        await expect(lookup([row])).rejects.toThrow("INVALID_BENEFICIARY");
        await parent();
        const { event } = await allowAssistant(db, child);
        const free = await preview(child);
        expect(free).toMatchObject({ beneficiaryId: child, totalMinor: 0 });
        expect(await lookup([])).toMatchObject({
          children: [{ id: child, assistantAllowed: true }],
        });
        const withdraw = () =>
          db.query("SELECT public.kids_parent_withdraw_ai_consent($1,$2,$3)", [
            child,
            event,
            randomUUID(),
          ]);
        // A redeemed waiver remains recoverable and cannot grant another month.
        await isolated(async () => {
          await parent();
          const claim = async () =>
            (
              await db.query<{ id: string }>("SELECT public.package_discount_confirm($1) AS id", [
                free.quoteId,
              ])
            ).rows[0].id;
          const counts = async () =>
            (
              await db.query(
                "SELECT (SELECT count(*)::int FROM billing.package_confirmed_prices WHERE coupon_id=$1) AS uses, (SELECT count(*)::int FROM billing.package_activations WHERE selection_id=$2) AS grants, (SELECT count(*)::int FROM billing.commerce_orders WHERE package_selection_id=$2) AS orders",
                [issued.id, free.quoteId],
              )
            ).rows;
          expect(await claim()).toBe(free.quoteId);
          const once = [{ uses: 1, grants: 1, orders: 0 }];
          expect(await counts()).toEqual(once);
          await withdraw();
          expect(await preview(null)).toMatchObject({ kind: "choose", children: [{ id: child }] });
          expect(await preview(child)).toMatchObject({
            kind: "activated",
            quoteId: free.quoteId,
            beneficiaryId: child,
            activated: true,
            expiresAt: null,
          });
          expect(await claim()).toBe(free.quoteId);
          expect(await counts()).toEqual(once);
          expect(await questionSources(user, child, "kids", "K-ONE")).toEqual([]);
          const unused = cardReceipt.parse(await cardCommand(issueInput(helper)));
          const other = cardList
            .parse(await cardCommand({ action: "list" }))
            .find((x) => x.id === unused.id)!;
          expect(other.used).toBe(0);
          await parent();
          await expect(
            isolated(() =>
              db.query("SELECT public.package_discount_prepare($1,$2)", [other.code, child]),
            ),
          ).rejects.toThrow("INVALID_BENEFICIARY");
          expect(await counts()).toEqual(once);
        });
        // Isolated pre-gateway request only. No checkout session or provider event.
        await isolated(async () => {
          await db.exec(
            "GRANT EXECUTE ON FUNCTION public.package_stripe_order(uuid,uuid,jsonb) TO authenticated",
          );
          await db.exec(
            "UPDATE billing.commerce_methods SET enabled=true,currencies=ARRAY['EGP','USD'] WHERE code='stripe'",
          );
          const initial = await save(),
            another = await save(),
            key = randomUUID();
          const stripeOrder = async (q: string, k: string, recover = false) => {
            await parent();
            await db.exec("SET LOCAL ROLE authenticated");
            const { rows } = await db.query<{
              v: { order: string; session: string | null; amount: number };
            }>("SELECT public.package_stripe_order($1,$2,$3::jsonb) AS v", [
              q,
              k,
              recover ? null : "[]",
            ]);
            await db.exec("RESET ROLE");
            return rows[0].v;
          };
          const initialOrder = await stripeOrder(initial, key);
          expect(initialOrder).toMatchObject({
            order: expect.any(String),
            session: null,
            amount: 20000,
          });
          await withdraw();
          expect((await stripeOrder(initial, key, true)).order).toBe(initialOrder.order);
          await expect(isolated(() => stripeOrder(another, randomUUID()))).rejects.toThrow(
            "INVALID_BENEFICIARY",
          );
          expect(
            (
              await db.query(
                "SELECT id,review_status FROM billing.commerce_orders WHERE package_selection_id IN ($1,$2)",
                [initial, another],
              )
            ).rows,
          ).toEqual([{ id: initialOrder.order, review_status: "pending" }]);
          expect(
            (
              await db.query(
                "SELECT source_line FROM billing.package_activations WHERE selection_id IN ($1,$2)",
                [initial, another],
              )
            ).rows,
          ).toEqual([]);
        });
        const saved = await save(),
          fresh = await save(),
          request = randomUUID();
        // A price pinned before withdrawal still has no payment order to recover.
        await isolated(async () => {
          await parent();
          await db.query(
            "SELECT billing.confirm_package_price($1,$2,'EG',ARRAY[$2::uuid,$3::uuid],$4::jsonb)",
            [fresh, user, child, JSON.stringify(confirmedTerms(result))],
          );
          await withdraw();
          await expect(isolated(() => send(fresh, randomUUID()))).rejects.toThrow(
            "PACKAGE_ORDER_UNAVAILABLE",
          );
          expect(
            (
              await db.query(
                "SELECT id FROM billing.commerce_orders WHERE package_selection_id=$1",
                [fresh],
              )
            ).rows,
          ).toEqual([]);
        });
        const id = await send(saved, request);
        expect(id).toBeTruthy();
        await withdraw();
        expect(await send(saved, request)).toBe(id);
        await expect(isolated(() => send(fresh, randomUUID()))).rejects.toThrow(
          "INVALID_BENEFICIARY",
        );
        await expect(
          isolated(() => db.query("SELECT public.package_discount_confirm($1)", [free.quoteId])),
        ).rejects.toThrow("INVALID_BENEFICIARY");
        expect(await selected()).toHaveLength(1);
        expect(
          (await db.query("SELECT selection_id FROM billing.package_confirmed_prices")).rows,
        ).toEqual([{ selection_id: saved }]);
      }),
    30000,
  );
  it(
    "binds each transfer to the signed-in owner of a private quote and waits for receipt review",
    () =>
      isolated(async () => {
        await db.exec(read("month_order"));
        await db.exec(read("quote_route"));
        const signature = "public.package_transfer_order(uuid,text,uuid,jsonb)";
        const roles = async () =>
          (
            await db.query(
              `SELECT role FROM unnest(ARRAY['anon','authenticated','service_role']) x(role)
        WHERE has_function_privilege(role,$1::text,'EXECUTE')`,
              [signature],
            )
          ).rows;
        expect(await roles()).toEqual([]);
        await db.exec("GRANT EXECUTE ON FUNCTION " + signature + " TO authenticated");
        await db.exec(
          "GRANT EXECUTE ON FUNCTION public.package_quote_save(uuid,text,uuid,jsonb,bigint) TO service_role",
        );
        expect(await roles()).toEqual([{ role: "authenticated" }]);
        await db.exec(
          "UPDATE billing.commerce_methods SET enabled=true,destination='synthetic',instructions='fixture' WHERE code IN ('instapay','wallet','bank')",
        );
        await db.exec("UPDATE billing.package_order_control SET enabled=true WHERE singleton");
        const choice = await seed(["technical"]);
        const proof = confirmedTerms(await review([choice]));
        for (const method of ["instapay", "wallet", "bank"] as const) {
          await isolated(async () => {
            const quote = randomUUID(),
              key = randomUUID();
            const savedQuote = await asService(
              "SELECT public.package_quote_save($1,'EG',$2,$3::jsonb,20000) AS v",
              [user, quote, JSON.stringify(proof)],
            );
            const expiry = await db.query<{ expires_at: Date }>(
              "SELECT expires_at FROM billing.package_quotes WHERE id=$1",
              [quote],
            );
            expect(savedQuote).toEqual({
              quoteId: quote,
              expiresAtMs: expiry.rows[0].expires_at.getTime(),
            });
            const send = async (actor: string) => {
              await db.query(
                "SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claim.aal','aal1',true)",
                [actor],
              );
              await db.exec("SET LOCAL ROLE authenticated");
              const { rows } = await db.query<{ id: string }>(
                "SELECT public.package_transfer_order($1,$2,$3) AS id",
                [quote, method, key],
              );
              await db.exec("RESET ROLE");
              return rows[0].id;
            };
            await expect(isolated(() => send(sibling))).rejects.toThrow(
              "PACKAGE_ORDER_UNAVAILABLE",
            );
            await expect(
              isolated(async () => {
                await db.exec("SET LOCAL request.jwt.claim.is_anonymous = 'true'");
                return send(user);
              }),
            ).rejects.toThrow("PACKAGE_ACCOUNT_REQUIRED");
            await expect(
              isolated(async () => {
                await db.exec(
                  "UPDATE billing.package_order_control SET enabled=false WHERE singleton",
                );
                return send(user);
              }),
            ).rejects.toThrow("PACKAGE_SALES_PAUSED");
            expect(await selected()).toEqual([]);
            const order = await send(user);
            expect(await send(user)).toBe(order);
            const saved = await db.query(
              `SELECT id,user_id,method,review_status,final_minor::int AS amount
             FROM billing.commerce_orders WHERE package_selection_id=$1`,
              [quote],
            );
            expect(saved.rows).toEqual([
              {
                id: order,
                user_id: user,
                method,
                review_status: "awaiting_receipt",
                amount: 20000,
              },
            ]);
            expect(
              (
                await db.query(
                  "SELECT source_line FROM billing.package_activations WHERE selection_id=$1",
                  [quote],
                )
              ).rows,
            ).toEqual([]);
          });
        }
        await db.exec(read("quote_route.rollback"));
        expect(
          (await db.query("SELECT to_regprocedure($1)::text AS op", [signature])).rows,
        ).toEqual([{ op: null }]);
        await db.exec(read("month_order.rollback"));
      }),
    20000,
  );
  it(
    "names only the buyer's own multi-course path once, without changing the quote or receipt",
    () =>
      isolated(async () => {
        await db.exec(read("month_order"));
        await db.exec(read("quote_route"));
        await db.exec(`GRANT EXECUTE ON FUNCTION
        public.package_stripe_order(uuid,uuid,jsonb),
        public.package_transfer_order(uuid,text,uuid,jsonb) TO authenticated;
        GRANT EXECUTE ON FUNCTION public.package_bind_stripe(uuid,uuid,text,bigint,text),
          public.package_stripe_unpaid(uuid,uuid,text,bigint,text,timestamptz),
          public.package_stripe_paid(uuid,uuid,text,text,text,text,bigint,text,timestamptz) TO service_role;
        UPDATE billing.package_order_control SET enabled=true;
        UPDATE billing.commerce_methods SET enabled=true,destination='synthetic',instructions='fixture' WHERE code='bank'`);
        expect(
          (
            await db.query(`SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE (n.nspname='public' AND p.proname IN ('package_stripe_order','package_transfer_order'))
           OR (n.nspname='billing' AND p.proname='prepare_package_month_order')`)
          ).rows,
        ).toHaveLength(3);
        expect(
          (
            await db.query(
              "SELECT r FROM unnest(ARRAY['anon','authenticated','service_role']) t(r) WHERE has_function_privilege(r,'public.package_stripe_unpaid(uuid,uuid,text,bigint,text,timestamptz)','EXECUTE')",
            )
          ).rows,
        ).toEqual([{ r: "service_role" }]);
        const session = quotationsForSession(db, { buyer: user, market: "EG", recipients: [user] });
        const choices = [await seed([], [car]), await seed([], [tech])];
        const { quoteId, view } = await session.prepare(choices);
        if (!quoteId || !view.ok) throw new Error("Missing course quote");
        expect(view.paths).toHaveLength(1);
        expect(view.totalMinor).toBe(14000);
        const key = randomUUID();
        const title = { beneficiaryId: user, label: "تصميم وتنفيذ" };
        const request = async (
          entries: unknown,
          transfer = false,
          principal = user,
          field = "order",
        ) => {
          await db.query(
            "SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claim.aal','aal1',true)",
            [principal],
          );
          await db.exec("SET LOCAL ROLE authenticated");
          const { rows } = await db.query<{ id: string }>(
            transfer
              ? "SELECT public.package_transfer_order($1,'bank',$2,$3::jsonb) AS id"
              : field === "unresolved"
                ? "SELECT public.package_stripe_order($1,$2,$3::jsonb)->>'unresolved' AS id"
                : "SELECT public.package_stripe_order($1,$2,$3::jsonb)->>'order' AS id",
            [quoteId, key, entries === null ? null : JSON.stringify(entries)],
          );
          await db.exec("RESET ROLE");
          return rows[0].id;
        };
        await expect(isolated(() => request(null))).rejects.toThrow("PACKAGE_ATTEMPT_PENDING");
        await expect(isolated(() => request(null, true))).rejects.toThrow(
          "PACKAGE_ATTEMPT_PENDING",
        );
        await expect(isolated(() => request(null, false, sibling))).rejects.toThrow(
          "PACKAGE_ATTEMPT_CLOSED",
        );
        await isolated(async () => {
          await db.query(
            "UPDATE billing.package_quotes SET created_at=clock_timestamp()-interval '20 minutes', expires_at=clock_timestamp()-interval '5 minutes' WHERE id=$1",
            [quoteId],
          );
          await expect(isolated(() => request(null))).rejects.toThrow("PACKAGE_ATTEMPT_CLOSED");
        });
        await expect(isolated(() => request([title], false, sibling))).rejects.toThrow(
          "PACKAGE_ORDER_UNAVAILABLE",
        );
        for (const entries of [
          [{ ...title, beneficiaryId: sibling }],
          [title, title],
          [{ ...title, label: "x".repeat(49) }],
          [{ ...title, amount: 0 }],
        ]) {
          await expect(isolated(() => request(entries))).rejects.toThrow("PATH_UNAVAILABLE");
        }
        expect(await selected()).toEqual([]);
        const label = async () =>
          (
            await db.query("SELECT label FROM billing.package_path_labels WHERE selection_id=$1", [
              quoteId,
            ])
          ).rows;
        await isolated(async () => {
          const transfer = await request([title], true);
          expect(await request([{ ...title, label: "second" }], true)).toBe(transfer);
          await db.exec("UPDATE billing.package_order_control SET enabled=false");
          expect(await request(null, true)).toBe(transfer);
          expect(await label()).toEqual([{ label: title.label }]);
        });
        const order = await request([title]);
        expect(await request([{ ...title, label: "different" }])).toBe(order);
        expect(await label()).toEqual([{ label: title.label }]);
        expect(
          (
            await db.query(
              "SELECT final_minor::int AS amount,parameters::text LIKE $2 AS exposed FROM billing.commerce_orders WHERE id=$1",
              [order, "%" + title.label + "%"],
            )
          ).rows,
        ).toEqual([{ amount: 14000, exposed: false }]);
        expect(
          await asService(
            "SELECT public.package_bind_stripe($1,$2,'cs_live_path',14000,'EGP') AS v",
            [user, order],
          ),
        ).toBe(true);
        expect(await request(null)).toBe(order);
        await isolated(async () => {
          await db.exec("UPDATE billing.package_order_control SET enabled=false");
          expect(await request(null, false, user, "unresolved")).toBe("true");
          await db.query(
            "UPDATE billing.commerce_orders SET created_at=now()-interval '49 hours', expires_at=now()-interval '1 hour',review_status='expired' WHERE id=$1",
            [order],
          );
          expect(await request(null, false, user, "unresolved")).toBe("true");
          expect(await request(null)).toBe(order);
          const proofSql =
            "SELECT public.package_stripe_unpaid($1,$2,$3,$4,'EGP',$5::timestamptz) AS v";
          const time = (
            await db.query<{ cutoff: string }>(
              "SELECT expires_at::text AS cutoff FROM billing.commerce_orders WHERE id=$1",
              [order],
            )
          ).rows[0].cutoff;
          const expiredCard = [user, order, "cs_live_path", 14000, time];
          expect(await asService(proofSql, [sibling, ...expiredCard.slice(1)])).toBe(false);
          expect(await asService(proofSql, [user, order, "cs_live_wrong", 14000, time])).toBe(
            false,
          );
          expect(await asService(proofSql, [user, order, "cs_live_path", 1, time])).toBe(false);
          await isolated(async () => {
            await db.query(
              "INSERT INTO billing.commerce_audit(action,target_id,user_id) VALUES('package_stripe_review',$1,$2)",
              [order, user],
            );
            expect(await asService(proofSql, expiredCard)).toBe(false);
          });
          expect(await asService(proofSql, expiredCard)).toBe(true);
          expect(await asService(proofSql, expiredCard)).toBe(true);
          expect(
            (
              await db.query(
                "SELECT target_id FROM billing.commerce_audit WHERE target_id=$1 AND action='package_stripe_unpaid'",
                [order],
              )
            ).rows,
          ).toHaveLength(1);
          expect(
            await asService(
              "SELECT public.package_stripe_paid($1,$2,'cs_live_path','evt_late','pi_late','ch_late',14000,'EGP',$3::timestamptz-interval '1 second') AS v",
              [user, order, time],
            ),
          ).toBe("review");
          expect(
            (
              await db.query(
                "SELECT payment_id FROM billing.commerce_allocations WHERE order_id=$1",
                [order],
              )
            ).rows,
          ).toHaveLength(0);
          expect(
            (
              await db.query(
                "SELECT selection_id FROM billing.package_activations WHERE selection_id=$1",
                [quoteId],
              )
            ).rows,
          ).toHaveLength(0);
        });
        expect(
          await asService(
            "SELECT public.package_stripe_paid($1,$2,'cs_live_path','evt_path','pi_path','ch_path',14000,'EGP',date_trunc('second',clock_timestamp())) AS v",
            [user, order],
          ),
        ).toBe("confirmed");
        expect(await request(null)).toBe(order);
        expect(await request(null, false, user, "unresolved")).toBeNull();
        const account = accountView(await sessionView(db, user), user, "en");
        expect(account.groups[0].items.map((i) => i.path)).toEqual([title.label, title.label]);
        expect(accountView(await sessionView(db, sibling), sibling, "en").groups).toEqual([]);
      }),
    20000,
  );
  it(
    "keeps each confirmed term on yearly, permanent and mixed orders through activation and a full return",
    () =>
      isolated(async () => {
        await db.exec(read("month_order"));
        await db.exec(read("quote_route"));
        await db.exec(read("month_refunds"));
        await db.exec(read("stripe_risk"));
        await db.exec(`GRANT EXECUTE ON FUNCTION
        public.package_bind_stripe(uuid,uuid,text,bigint,text),
        public.package_stripe_paid(uuid,uuid,text,text,text,text,bigint,text,timestamptz),
        public.package_stripe_adjust(uuid,uuid,text,text,text,text,bigint,text,timestamptz,jsonb)
        TO service_role;
        UPDATE billing.package_order_control SET enabled=true;
        UPDATE billing.commerce_methods SET enabled=true,destination='synthetic',instructions='fixture' WHERE code='bank'`);
        await academicLesson();
        const month = await seed(["ai"]);
        const year = await seed(["technical"], [], "schedule", [
          packagePrice("EGP", "year", "900"),
        ]);
        const course = await seed([], [car]);
        const session = quotationsForSession(db, { buyer: user, market: "EG", recipients: [user] });
        for (const [choices, header, price, method] of [
          [[year], "year", 90000, "bank"],
          [[course], "custom", 7000, "bank"],
          [[month, year], "custom", 110000, "bank"],
          [[month, course], "custom", 27000, "bank"],
          [[month, year, course], "custom", 117000, "stripe"],
        ] as const) {
          await isolated(async () => {
            const { quoteId, view } = await session.prepare([...choices]);
            if (!view.ok || !quoteId) throw new Error("Expected a priced basket");
            expect(view.totalMinor).toBe(price);
            await db.query(
              "SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claim.aal','aal1',true)",
              [user],
            );
            const order = (
              await db.query<{ id: string }>(
                "SELECT billing.prepare_package_month_order($1,$2,$3) AS id",
                [quoteId, method, randomUUID()],
              )
            ).rows[0].id;
            const summary = await db.query<{
              period: string;
              items: { term: string }[];
              minor: number;
            }>(
              `SELECT billing_interval AS period,final_minor::int AS minor,
              billing.package_order_summary(id)->'package_summary'->'items' AS items
              FROM billing.commerce_orders WHERE id=$1`,
              [order],
            );
            const { period, minor, items } = summary.rows[0];
            expect([period, minor]).toEqual([header, price]);
            expect(items.map((i) => i.term).sort()).toEqual(choices.map((i) => i.term).sort());
            await expect(
              isolated(() =>
                db.query(
                  "UPDATE billing.commerce_orders SET billing_interval='month' WHERE id=$1",
                  [order],
                ),
              ),
            ).rejects.toThrow("PACKAGE_ORDER_MISMATCH");
            expect(await periods()).toEqual([]);
            if (method !== "stripe") return;
            const settledAt = (
              await db.query<{ t: string }>(
                "SELECT date_trunc('second',clock_timestamp())::text AS t",
              )
            ).rows[0].t;
            expect(
              await asService(
                "SELECT public.package_bind_stripe($1,$2,'cs_live_terms',$3,'EGP') AS v",
                [user, order, price],
              ),
            ).toBe(true);
            expect(
              await asService(
                "SELECT public.package_stripe_paid($1,$2,'cs_live_terms','evt_terms','pi_terms','ch_terms',$3,'EGP',$4) AS v",
                [user, order, price, settledAt],
              ),
            ).toBe("confirmed");
            const rights = await periods();
            expect(rights.find((r) => r.scope_key === car)).toMatchObject({
              permanent: true,
              ends_at: null,
            });
            expect(
              rights.find((r) => r.scope_key === "technical")?.local_seconds,
            ).toBeGreaterThanOrEqual(365 * 86400);
            expect(rights.find((r) => r.scope_key === "ai")?.local_seconds).toBeLessThanOrEqual(
              31 * 86400,
            );
            expect(rights.filter((r) => r.questions > 0)).toHaveLength(13);
            expect(await canRead()).toBe(true);

            // Spend from this order before buying the separate assistant plan.
            const {
              rows: [lesson],
            } = await db.query<{ lesson_id: string }>(
              "SELECT lesson_id FROM billing.commerce_lesson_catalog WHERE NOT billing.assistant_free_lesson(lesson_id) ORDER BY lesson_id LIMIT 1",
            );
            const question = randomUUID();
            const aiSource = () => questionSources(user, user, "ai", "ai", lesson.lesson_id);
            const [included] = await aiSource();
            expect(included).toMatchObject({ origin: "package", remaining: 20 });
            expect(await hold(question, "ai", "ai", lesson.lesson_id)).toMatchObject({
              allowed: true,
            });
            await simulateAnswer(question);
            const answer = { ...validAnswer, proof: [{ lessonId: lesson.lesson_id }] };
            expect(await settle(question, "answered", answer)).toMatchObject({ charged_units: 1 });
            expect(await receive(question)).toEqual(answer);
            const charged = async () =>
              (
                await db.query(
                  "SELECT r.id,r.charged_units,p.id AS pool,p.source_key,p.used,p.reserved FROM billing.assistant_requests r JOIN billing.assistant_allowance_periods p ON p.id=r.allowance_id WHERE r.user_id=$1 AND r.request_id=$2",
                  [user, question],
                )
              ).rows;
            const history = await charged();
            expect(history).toMatchObject([
              { source_key: included.source_key, charged_units: 1, used: 1, reserved: 0 },
            ]);
            await activate(await confirm([await seed([])]));
            const standalone = () => questionSources(user, user, "general", null, null);
            const separate = await standalone();
            expect(separate).toMatchObject([{ origin: "package", remaining: 20 }]);
            expect(separate[0].source_key).not.toBe(included.source_key);
            const unaffected = (await periods()).filter(
              (p) => p.scope_key === "questions:assistant",
            );
            expect(unaffected).toHaveLength(1);
            const adjustTerms = (
              event: string,
              state: "refund" | "open" | "lost",
              amount: number = price,
            ) =>
              asService(
                "SELECT public.package_stripe_adjust($1,$2,'cs_live_terms',$3,'pi_terms','ch_terms',$4,'EGP',$5,$6::jsonb) AS v",
                [
                  user,
                  order,
                  event,
                  price,
                  settledAt,
                  JSON.stringify([
                    {
                      id: state === "refund" ? "re_terms" : "dp_terms",
                      state,
                      amount,
                    },
                  ]),
                ],
              );
            const ownDefinition = async () =>
              (
                await db.query(
                  "SELECT pg_get_functiondef(oid) AS body,proacl::text AS acl FROM pg_proc WHERE oid='billing.package_owned(uuid,uuid,text)'::regprocedure",
                )
              ).rows;
            const earlier = await ownDefinition();
            // Reproduce the historical mismatch, then discard this test transaction.
            await isolated(async () => {
              expect(await adjustTerms("evt_baseline", "refund")).toBe("recorded");
              expect(await canRead()).toBe(false);
              await expect(review([course])).rejects.toThrow("already_owned");
            });
            await db.exec(read("returned_ownership"));
            await db.exec(read("returned_ownership.rollback"));
            expect(await ownDefinition()).toEqual(earlier);
            await db.exec(read("returned_ownership"));
            await expect(review([course])).rejects.toThrow("already_owned");
            await isolated(async () => {
              expect(await adjustTerms("evt_partial", "refund", 100)).toBe("recorded");
              expect(await canRead()).toBe(true);
              await expect(review([course])).rejects.toThrow("already_owned");
            });
            await isolated(async () => {
              expect(await adjustTerms("evt_open", "open")).toBe("recorded");
              expect(await canRead()).toBe(false);
              await expect(review([course])).rejects.toThrow("already_owned");
              expect(await adjustTerms("evt_lost", "lost")).toBe("recorded");
              expect((await review([course])).totalMinor).toBe(7000);
            });
            expect(await adjustTerms("evt_termsReturn", "refund")).toBe("recorded");
            expect(await periods()).toEqual(unaffected);
            expect(await canRead()).toBe(false);
            expect(await aiSource()).toEqual([]);
            await expect(receive(question)).rejects.toThrow("ASSISTANT_ACCESS_DENIED");
            expect(await charged()).toEqual(history);
            expect(await standalone()).toEqual(separate);
            const fresh = randomUUID();
            expect(await hold(fresh, "general", null, null)).toMatchObject({ allowed: true });
            await simulateAnswer(fresh);
            expect(await settle(fresh)).toMatchObject({ charged_units: 1 });
            expect(await standalone()).toMatchObject([
              { source_key: separate[0].source_key, remaining: 19 },
            ]);
            expect(await charged()).toEqual(history);
            // An independent lifetime purchase is still a valid reason to block duplicate billing.
            await isolated(async () => {
              await db.query(
                "INSERT INTO billing.commercial_purchases(user_id,kind,area,course,wallet_scope,amount_minor,currency,request_id,parameters,paid_at,state) VALUES($1,'lifetime_course','academic','AC-FUTURE','account',0,'EGP',$2,'{}',now(),'fulfilled')",
                [user, randomUUID()],
              );
              await expect(review([course])).rejects.toThrow("already_owned");
            });
            const again = await review([course]);
            expect(again.totalMinor).toBe(7000);
            const newSelection = randomUUID();
            expect(await accept(newSelection, confirmedTerms(again))).toBe(7000);
            await activate(newSelection);
            expect(await canRead()).toBe(true);
            expect(await adjustTerms("evt_replay", "refund")).toBe("recorded");
            expect(await canRead()).toBe(true);
            expect((await periods()).filter((p) => p.scope_key === car)).toHaveLength(1);
            await expect(review([course])).rejects.toThrow("already_owned");
            await expect(
              isolated(() => accept(randomUUID(), confirmedTerms(again))),
            ).rejects.toThrow("ALREADY_OWNED");
            expect(await charged()).toEqual(history);
          });
        }
      }),
    20000,
  );
  it(
    "settles a private monthly card order only once, without granting manual proof or trusting the browser",
    () =>
      isolated(async () => {
        const receiptDef = async () =>
          (
            await db.query(
              "SELECT pg_get_functiondef('public.commerce_receipt(uuid,text,jsonb)'::regprocedure) AS d",
            )
          ).rows;
        const before = await receiptDef();
        await db.exec(read("month_order"));
        await db.exec(read("quote_route"));
        await db.exec(read("month_refunds"));
        await db.exec(read("stripe_risk"));
        await db.exec(read("stripe_risk.rollback"));
        await db.exec(read("stripe_risk"));
        const adjustFn =
          "public.package_stripe_adjust(uuid,uuid,text,text,text,text,bigint,text,timestamptz,jsonb)";
        const orderFn = "public.package_stripe_order(uuid,uuid,jsonb)";
        const bindingFn = "public.package_bind_stripe(uuid,uuid,text,bigint,text)";
        const paidFn =
          "public.package_stripe_paid(uuid,uuid,text,text,text,text,bigint,text,timestamptz)";
        for (const signature of [orderFn, bindingFn, paidFn, adjustFn]) {
          expect(
            (
              await db.query(
                "SELECT role FROM unnest(ARRAY['anon','authenticated','service_role']) r(role) WHERE has_function_privilege(role,$1::text,'EXECUTE')",
                [signature],
              )
            ).rows,
          ).toEqual([]);
        }
        await db.exec(
          "GRANT EXECUTE ON FUNCTION " +
            orderFn +
            ",public.package_transfer_order(uuid,text,uuid,jsonb) TO authenticated",
        );
        await db.exec(
          "GRANT EXECUTE ON FUNCTION " +
            bindingFn +
            "," +
            paidFn +
            "," +
            adjustFn +
            " TO service_role",
        );
        const adjustDefinition = async () =>
          (
            await db.query(
              "SELECT pg_get_functiondef($1::regprocedure) AS definition,proacl::text AS acl FROM pg_proc WHERE oid=$1::regprocedure",
              [adjustFn],
            )
          ).rows;
        const baseAdjust = await adjustDefinition();
        await db.exec(read("stripe_return_review"));
        await db.exec(read("stripe_return_review.rollback"));
        expect(await adjustDefinition()).toEqual(baseAdjust);
        await db.exec(read("stripe_return_review"));
        const choice = await seed(["technical"]);
        const session = quotationsForSession(db, { buyer: user, market: "EG", recipients: [user] });
        const { quoteId } = await session.prepare([choice]);
        if (!quoteId) throw new Error("Missing offer");
        const key = randomUUID();
        const buy = async (actor = user, transfer = "") => {
          await db.query(
            "SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claim.aal','aal1',true)",
            [actor],
          );
          await db.exec("SET LOCAL ROLE authenticated");
          const data = await db.query<{
            v: { order: string; amount: number; currency: string; session: string | null };
          }>(
            transfer
              ? "SELECT public.package_transfer_order($1,$3,$2) AS v"
              : "SELECT public.package_stripe_order($1,$2) AS v",
            transfer ? [quoteId, key, transfer] : [quoteId, key],
          );
          await db.exec("RESET ROLE");
          return data.rows[0].v;
        };
        await expect(isolated(() => buy())).rejects.toThrow("PACKAGE_SALES_PAUSED");
        await db.exec("UPDATE billing.package_order_control SET enabled=true");
        await expect(isolated(() => buy(sibling))).rejects.toThrow("PACKAGE_ORDER_UNAVAILABLE");
        for (const method of ["stripe", "paymob"])
          await expect(isolated(() => buy(user, method))).rejects.toThrow(
            "COMMERCE_METHOD_UNAVAILABLE",
          );
        await isolated(async () => {
          const first = await buy();
          const id = first.order;
          expect(first).toMatchObject({ amount: 20000, currency: "EGP", session: null });
          expect(
            (
              await db.query(
                "SELECT expires_at=date_trunc('second',created_at+interval '23 hours') AS aligned FROM billing.commerce_orders WHERE id=$1",
                [id],
              )
            ).rows,
          ).toEqual([{ aligned: true }]);
          expect(await buy()).toEqual(first);
          const proof = async () =>
            (
              await db.query(
                `SELECT
          (SELECT count(*)::int FROM billing.package_activations WHERE selection_id=$1) AS active,
          (SELECT count(*)::int FROM billing.commerce_allocations WHERE order_id=$2) AS allocated,
          (SELECT count(*)::int FROM billing.commerce_payments WHERE method='stripe' AND transaction_reference='pi_package') AS paid`,
                [quoteId, id],
              )
            ).rows;
          const none = [{ active: 0, allocated: 0, paid: 0 }];
          expect(await proof()).toEqual(none);
          for (const action of ["authorize", "attach"]) {
            await expect(
              asService("SELECT public.commerce_receipt($1,$2,$3::jsonb) AS v", [
                user,
                action,
                JSON.stringify({ order_id: id }),
              ]),
            ).rejects.toThrow("CARD_RECEIPT_FORBIDDEN");
          }
          const checkout = "cs_live_syntheticPackage";
          const bind = (ref = checkout, sum = 20000) =>
            asService("SELECT public.package_bind_stripe($1,$2,$3,$4,'EGP') AS v", [
              user,
              id,
              ref,
              sum,
            ]);
          const time = (
            await db.query<{ paid: string }>(
              "SELECT date_trunc('second',clock_timestamp())::text AS paid",
            )
          ).rows[0].paid;
          const settle = (
            event = "evt_paid",
            ref = checkout,
            amount = 20000,
            currency = "EGP",
            paidAt = time,
            actor = user,
          ) =>
            asService(
              "SELECT public.package_stripe_paid($1,$2,$3,$4,'pi_package','ch_package',$5,$6,$7) AS v",
              [actor, id, ref, event, amount, currency, paidAt],
            );
          await expect(settle()).rejects.toThrow("PACKAGE_SESSION_UNBOUND");
          await expect(bind(checkout, 19999)).rejects.toThrow("PACKAGE_SESSION_MISMATCH");
          expect(await bind()).toBe(true);
          expect(await bind()).toBe(true);
          expect((await buy()).session).toBe(checkout);
          await expect(bind("cs_live_other")).rejects.toThrow("PACKAGE_SESSION_MISMATCH");
          expect(await settle("evt_wrong", "cs_live_other")).toBe("review");
          expect(await settle("evt_price", checkout, 19999)).toBe("review");
          expect(await settle("evt_price", checkout, 19999)).toBe("review");
          expect(await settle("evt_currency", checkout, 20000, "USD")).toBe("review");
          expect(await settle("evt_buyer", checkout, 20000, "EGP", time, sibling)).toBe("review");
          expect(await settle("evt_time", checkout, 20000, "EGP", "2099-01-01 00:00:00+00")).toBe(
            "review",
          );
          expect(
            (
              await db.query(
                "SELECT count(*)::int AS n FROM billing.commerce_audit WHERE target_id=$1 AND action='package_stripe_review'",
                [id],
              )
            ).rows,
          ).toEqual([{ n: 5 }]);
          await isolated(async () => {
            await db.query(
              "UPDATE billing.commerce_orders SET review_status='cancelled' WHERE id=$1",
              [id],
            );
            expect(await settle()).toBe("review");
            expect(await proof()).toEqual(none);
          });
          expect(await proof()).toEqual(none);
          await db.exec("UPDATE billing.package_order_control SET enabled=false");
          await isolated(async () => {
            const timing = await db.query<{ in_time: string; late: string }>(
              `UPDATE billing.commerce_orders SET created_at=now()-interval '49 hours',
                expires_at=now()-interval '1 hour',review_status='expired' WHERE id=$1
              RETURNING (expires_at-interval '1 second')::text AS in_time,expires_at::text AS late`,
              [id],
            );
            expect(await settle("evt_atExpiry", checkout, 20000, "EGP", timing.rows[0].late)).toBe(
              "review",
            );
            expect(await proof()).toEqual(none);
            expect(
              await settle("evt_delayed", checkout, 20000, "EGP", timing.rows[0].in_time),
            ).toBe("confirmed");
            expect(await proof()).toEqual([{ active: 1, allocated: 1, paid: 1 }]);
          });
          await expect(bind()).rejects.toThrow("PACKAGE_SALES_PAUSED");
          // Notification order must not affect access, even if the refund is seen first.
          const adjust = (notification: string, changes: unknown[]) =>
            asService(
              "SELECT public.package_stripe_adjust($1,$2,$3,$4,'pi_package','ch_package',20000,'EGP',$5,$6::jsonb) AS v",
              [user, id, checkout, notification, time, JSON.stringify(changes)],
            );
          const state = async () =>
            (
              await db.query(
                `SELECT o.review_status AS status,
             (SELECT coalesce(sum(amount_minor),0)::int FROM billing.commerce_refunds WHERE order_id=o.id) AS returned,
             (SELECT count(*)::int FROM billing.package_card_disputes WHERE order_id=o.id AND state='open') AS holds,
             EXISTS(SELECT FROM billing.package_usage_periods(o.user_id,o.user_id,'technical') p WHERE p.questions=0) AS lesson,
             EXISTS(SELECT FROM billing.package_usage_periods(o.user_id,o.user_id,'technical') p WHERE p.questions>0) AS questions
           FROM billing.commerce_orders o WHERE o.id=$1`,
                [id],
              )
            ).rows[0];
          const firstReturn = { id: "re_part", amount: 4000, state: "refund" };
          const objection = { id: "dp_first", amount: 16000, state: "open" };
          const lateReviews = async () =>
            (
              await db.query(
                "SELECT details->>'refund' AS refund FROM billing.commerce_audit WHERE target_id=$1 AND action='package_stripe_review' AND details->>'reason'='refund_failed_after_success'",
                [id],
              )
            ).rows;
          for (const [amount, terminal] of [
            [4000, "refund_failed"],
            [20000, "refund_canceled"],
          ] as const) {
            await isolated(async () => {
              const failed = { ...firstReturn, amount, state: terminal };
              expect(await adjust("evt_initialFailure", [failed])).toBe("ignored");
              expect(await proof()).toEqual(none);
              expect(await lateReviews()).toEqual([]);
              expect(await adjust("evt_posted", [{ ...firstReturn, amount }])).toBe("recorded");
              const paid = await proof();
              const posted = await state();
              expect(posted).toMatchObject({
                returned: amount,
                lesson: amount < 20000,
                questions: amount < 20000,
              });
              expect(await adjust("evt_unknown", [{ ...failed, id: "re_unknown" }])).toBe(
                "ignored",
              );
              await expect(adjust("evt_different", [{ ...failed, amount: 1 }])).rejects.toThrow(
                "PACKAGE_RISK_EVIDENCE",
              );
              await expect(adjust("evt_mixedFailure", [failed, firstReturn])).rejects.toThrow(
                "PACKAGE_RISK_EVIDENCE",
              );
              expect(await lateReviews()).toEqual([]);
              expect(await adjust("evt_late", [failed])).toBe("review");
              expect(await adjust("evt_late", [failed])).toBe("review");
              expect(await adjust("evt_delayedCopy", [failed])).toBe("review");
              expect(await lateReviews()).toEqual([{ refund: firstReturn.id }]);
              expect(await proof()).toEqual(paid);
              expect(await state()).toEqual(posted);
            });
          }
          await isolated(async () => {
            await expect(adjust("evt_bad", [{ ...firstReturn, amount: -1 }])).rejects.toThrow(
              "PACKAGE_RISK_EVIDENCE",
            );
            expect(await proof()).toEqual(none);
            expect(await adjust("evt_early", [firstReturn])).toBe("recorded");
            expect(await settle()).toBe("duplicate");
            expect(await adjust("evt_again", [firstReturn])).toBe("recorded");
            expect(await state()).toEqual({
              status: "confirmed",
              returned: 4000,
              holds: 0,
              lesson: true,
              questions: true,
            });
            expect(await adjust("evt_dispute", [objection])).toBe("recorded");
            expect(await state()).toEqual({
              status: "confirmed",
              returned: 4000,
              holds: 1,
              lesson: false,
              questions: false,
            });
            const terms = async () =>
              (await db.query("SELECT state,offer FROM billing.package_renewals($1,$1)", [user]))
                .rows;
            expect(await terms()).toEqual([{ state: "disputed", offer: null }]);
            expect(await adjust("evt_won", [{ ...objection, state: "won" }])).toBe("recorded");
            expect(await adjust("evt_old", [objection])).toBe("recorded");
            expect(await state()).toEqual({
              status: "confirmed",
              returned: 4000,
              holds: 0,
              lesson: true,
              questions: true,
            });
            expect((await terms())[0]).toMatchObject({ state: "needsConsent" });
            expect(
              await adjust("evt_over", [{ ...firstReturn, id: "re_big", amount: 18000 }]),
            ).toBe("review");
            expect(await state()).toMatchObject({ returned: 4000 });
            await isolated(async () => {
              const excess = { ...objection, id: "dp_excess", amount: 19000 };
              expect(await adjust("evt_excess", [{ ...excess, state: "lost" }])).toBe("review");
              expect(await adjust("evt_stale", [excess])).toBe("recorded");
              expect(await adjust("evt_repeatedLoss", [{ ...excess, state: "lost" }])).toBe(
                "recorded",
              );
              expect(await state()).toEqual({
                status: "refunded",
                returned: 20000,
                holds: 0,
                lesson: false,
                questions: false,
              });
              expect(
                (
                  await db.query(
                    "SELECT details#>>'{conflicts,0,applied}' AS applied FROM billing.commerce_audit WHERE target_id=$1 AND details->>'event'='evt_excess'",
                    [id],
                  )
                ).rows,
              ).toEqual([{ applied: "16000" }]);
            });
            await isolated(async () => {
              expect(
                await adjust("evt_mixed", [
                  { ...firstReturn, id: "re_big", amount: 18000 },
                  { ...objection, id: "dp_active" },
                ]),
              ).toBe("review");
              expect(await state()).toMatchObject({
                returned: 4000,
                holds: 1,
                lesson: false,
                questions: false,
              });
            });
            const lost = { ...objection, id: "dp_second", state: "lost" };
            expect(await adjust("evt_lost", [firstReturn, lost])).toBe("recorded");
            expect(await adjust("evt_lostAgain", [lost])).toBe("recorded");
            expect(await state()).toEqual({
              status: "refunded",
              returned: 20000,
              holds: 0,
              lesson: false,
              questions: false,
            });
            await expect(isolated(() => db.exec(read("stripe_risk.rollback")))).rejects.toThrow(
              "PACKAGE_ADJUSTMENTS_PRESENT",
            );
          });
          await isolated(async () => {
            expect(await settle()).toBe("confirmed");
            expect(
              await adjust("evt_two", [objection, { ...objection, id: "dp_other", amount: 4000 }]),
            ).toBe("recorded");
            expect(await adjust("evt_resolved", [{ ...objection, state: "won" }])).toBe("recorded");
            expect(await state()).toMatchObject({ holds: 1, lesson: false, questions: false });
            expect(
              await adjust("evt_secondClosed", [{ id: "dp_other", amount: 4000, state: "lost" }]),
            ).toBe("recorded");
            expect(await state()).toMatchObject({
              holds: 0,
              returned: 4000,
              lesson: true,
              questions: true,
            });
          });
          await isolated(async () => {
            expect(
              await adjust("evt_full", [{ id: "re_all", amount: 20000, state: "refund" }]),
            ).toBe("recorded");
            expect(await state()).toEqual({
              status: "refunded",
              returned: 20000,
              holds: 0,
              lesson: false,
              questions: false,
            });
            expect(await settle()).toBe("duplicate");
            expect(await state()).toMatchObject({ lesson: false, questions: false });
          });

          expect(await settle()).toBe("confirmed");
          expect(await settle()).toBe("duplicate");
          expect(await settle("evt_retry")).toBe("duplicate");
          expect(await proof()).toEqual([{ active: 1, allocated: 1, paid: 1 }]);
          expect(
            (
              await db.query(
                "SELECT review_status, instructions_snapshot FROM billing.commerce_orders WHERE id=$1",
                [id],
              )
            ).rows,
          ).toEqual([{ review_status: "confirmed", instructions_snapshot: {} }]);
        });
        await db.exec(read("stripe_return_review.rollback"));
        expect(await adjustDefinition()).toEqual(baseAdjust);
        await db.exec(read("stripe_risk.rollback"));
        await db.exec(read("month_refunds.rollback"));
        await db.exec(read("quote_route.rollback"));
        await db.exec(read("month_order.rollback"));
        expect(await receiptDef()).toEqual(before);
      }),
    20000,
  );
  it("keeps a partial discount pending payment and exposes no public activation", () =>
    isolated(async () => {
      const row = await seed(["technical"]);
      await offerRule("coupon", [row], "HALF", 5000);
      const session = quotationsForSession(db, { buyer: user, market: "EG", recipients: [user] });
      const { quoteId } = await session.prepare([row], { code: "HALF", group: "track/month/EG/" });
      if (!quoteId) throw new Error("Missing offer");
      await db.query(
        "SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claim.aal','aal1',true)",
        [user],
      );
      const redeem = () => db.query("SELECT public.package_discount_confirm($1)", [quoteId]);
      await expect(isolated(redeem)).rejects.toThrow("PACKAGE_SALES_PAUSED");
      await expect(
        isolated(async () => {
          await db.query("SELECT set_config('request.jwt.claim.sub',$1,true)", [admin]);
          return redeem();
        }),
      ).rejects.toThrow("QUOTE_UNAVAILABLE");
      await expect(
        isolated(async () => {
          await db.exec("SELECT set_config('request.jwt.claim.role','service_role',true)");
          return redeem();
        }),
      ).rejects.toThrow("PACKAGE_ACCOUNT_REQUIRED");
      expect((await db.query("SELECT * FROM billing.package_confirmed_prices")).rows).toEqual([]);
      expect(await selected()).toHaveLength(0);
      expect((await session.confirm(quoteId)).totalMinor).toBe(10000);
      expect((await db.query("SELECT * FROM billing.package_activations")).rows).toEqual([]);
      expect(
        (
          await db.query(
            "SELECT r FROM unnest(ARRAY['anon','authenticated','service_role']) AS t(r) WHERE has_function_privilege(r,'billing.confirm_package_checkout(uuid,uuid,text,uuid[])','EXECUTE') OR has_function_privilege(r,'public.package_discount_confirm(uuid)','EXECUTE')",
          )
        ).rows,
      ).toEqual([]);
    }));
  it("reading a personal discount uses nothing; only one confirmed selection can use it", () =>
    isolated(async () => {
      const row = await seed(["ai"]);
      await offerRule("coupon", [row], "PRIVATE", 10000, 1, 1, user);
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
  it("keeps the Cairo anniversary and queues early extensions after one union of free time", () =>
    isolated(async () => {
      const dates = async (start: string, term: string, pauses: string, repeat: string) =>
        (
          await db.query(
            `WITH first_span AS (
         SELECT * FROM billing.package_term_span(NULL,NULL,NULL,$2,$1::timestamptz,$3::tstzmultirange)
       )
       SELECT to_char(s.starts_at AT TIME ZONE 'Africa/Cairo','YYYY-MM-DD HH24:MI') AS opened,
         to_char(s.ends_at AT TIME ZONE 'Africa/Cairo','YYYY-MM-DD HH24:MI') AS first_end,
         to_char(n.starts_at AT TIME ZONE 'Africa/Cairo','YYYY-MM-DD HH24:MI') AS added,
         to_char(n.ends_at AT TIME ZONE 'Africa/Cairo','YYYY-MM-DD HH24:MI') AS last_end
       FROM first_span s CROSS JOIN LATERAL billing.package_term_span(
         s.ends_at,s.anchor_at,s.months,$4,$1::timestamptz,$3::tstzmultirange) n`,
            [start + " 10:00+02", term, pauses, repeat],
          )
        ).rows[0];
      expect(await dates("2027-01-31", "month", "{}", "month")).toMatchObject({
        first_end: "2027-02-28 10:00",
        added: "2027-02-28 10:00",
        last_end: "2027-03-31 10:00",
      });
      expect(await dates("2028-02-29", "year", "{}", "year")).toMatchObject({
        first_end: "2029-02-28 10:00",
        last_end: "2030-02-28 10:00",
      });
      const overlap =
        "{[2027-01-29 10:00+02,2027-02-08 10:00+02),[2027-02-03 10:00+02,2027-02-13 10:00+02)}";
      expect(await dates("2027-01-10", "month", overlap, "month")).toEqual({
        opened: "2027-01-10 10:00",
        first_end: "2027-02-25 10:00",
        added: "2027-02-25 10:00",
        last_end: "2027-03-25 10:00",
      });
      expect(
        await dates("2027-01-20", "month", "{[2027-01-19 10:00+02,2027-02-04 10:00+02)}", "month"),
      ).toMatchObject({
        opened: "2027-02-04 10:00",
        first_end: "2027-03-07 10:00",
        last_end: "2027-04-07 10:00",
      });
    }));
  it("clips the old version when disabled, uses line IDs and freezes only fully covered question scopes", () =>
    isolated(async () => {
      await db.exec(`
        WITH campaign AS (
          INSERT INTO billing.free_access_windows(title,targets,starts_at,ends_at,enabled,assistant_questions,created_at,updated_at)
          VALUES ('Edited',ARRAY['platform'],'2027-01-01 10:00+02','2027-02-20 10:00+02',false,0,'2027-01-01 10:00+02','2027-02-05 10:00+02')
          RETURNING *
        )
        INSERT INTO billing.free_access_window_audit(window_id,actor,action,details,created_at)
          SELECT c.id,NULL,'update',jsonb_build_object('before',to_jsonb(c)||jsonb_build_object(
          'enabled',true,'updated_at',c.created_at),'after',to_jsonb(c)),c.updated_at FROM campaign c;
        INSERT INTO billing.free_access_windows(title,targets,starts_at,ends_at,enabled,assistant_questions,created_at,updated_at)
          VALUES ('Line',ARRAY['line:ai'],'2027-02-03 10:00+02','2027-02-10 10:00+02',true,5,'2027-01-01','2027-01-01'),
          ('Course',ARRAY['curriculum:academic:AC-FUTURE'],'2027-02-04 10:00+02','2027-02-11 10:00+02',true,8,'2027-01-01','2027-01-01');`);
      const includes = async (scopes: string[], questions: boolean, at: string) =>
        (
          await db.query<{ yes: boolean }>(
            "SELECT billing.package_coverage(ARRAY(SELECT jsonb_array_elements_text($1::jsonb)),$2) @> $3::timestamptz AS yes",
            [JSON.stringify(scopes), questions, at + " 10:00+02"],
          )
        ).rows[0].yes;
      expect(await includes(["academic"], false, "2027-02-04")).toBe(true);
      expect(await includes(["academic"], false, "2027-02-05")).toBe(false);
      expect(await includes(["academic"], true, "2027-02-04")).toBe(false);
      expect(await includes([car], true, "2027-02-05")).toBe(true);
      expect(await includes(["ai"], true, "2027-02-08")).toBe(true);
      expect(await includes(["ai", "academic"], true, "2027-02-08")).toBe(false);
      expect(await includes(["ai", car], true, "2027-02-08")).toBe(true);
    }));
  // Test-only trusted boundary. No production import, RPC or public button.
  const activate = (sid: string) =>
    db.query(
      "INSERT INTO billing.package_activations(selection_id,source_line,evidence_id,activated_at) SELECT selection_id,source_line,gen_random_uuid(),'2001-01-01'::timestamptz FROM billing.package_chosen_terms WHERE selection_id=$1",
      [sid],
    );
  const periods = async (actor: string = user, recipient: string = user) =>
    (
      await db.query<{
        scope_key: string;
        cycle: number;
        questions: number;
        starts_at: Date | null;
        ends_at: Date | null;
        local_seconds: number;
        paused: boolean;
        permanent: boolean;
      }>(
        "SELECT *,extract(epoch FROM (ends_at AT TIME ZONE 'Africa/Cairo')-(starts_at AT TIME ZONE 'Africa/Cairo'))::int AS local_seconds FROM billing.package_periods($1,$2) ORDER BY scope_key,starts_at,cycle",
        [actor, recipient],
      )
    ).rows;
  const confirm = async (choices: PackageChoice[]) => {
    const sid = randomUUID();
    await accept(sid, confirmedTerms(await review(choices)));
    return sid;
  };
  it(
    "requires the exact confirmed line, grants once, queues the next month, and isolates accounts",
    () =>
      isolated(async () => {
        const item = await seed(["ai", "academic"]);
        const first = await confirm([item]);
        const second = await confirm([item]);
        expect(await periods()).toEqual([]);
        await expect(
          isolated(() =>
            db.query(
              "INSERT INTO billing.package_activations(selection_id,source_line,evidence_id) SELECT $1,source_line,gen_random_uuid() FROM billing.package_chosen_terms WHERE selection_id=$2",
              [second, first],
            ),
          ),
        ).rejects.toThrow("WRONG_SELECTION_LINE");
        await activate(first);
        const original = await periods();
        expect(original).toHaveLength(3);
        expect(original.filter((x) => x.questions > 0).map((x) => x.questions)).toEqual([20]);
        expect(new Date(original[0].starts_at!).getUTCFullYear()).toBeGreaterThan(2001);
        expect(await periods(sibling)).toEqual([]);
        expect(await periods(sibling, user)).toEqual([]);
        await expect(isolated(() => activate(first))).rejects.toThrow(/duplicate key/);
        expect(await periods()).toEqual(original);
        await activate(second);
        const twice = await periods();
        expect(twice).toHaveLength(6);
        for (const key of original.map((x) => x.scope_key)) {
          const rows = twice.filter((x) => x.scope_key === key);
          expect(rows[0].ends_at).toEqual(rows[1].starts_at);
        }
        await expect(isolated(() => db.exec(read("balances.rollback")))).rejects.toThrow(
          "PRESERVE_BALANCES",
        );
      }),
    20000,
  );
  it(
    "rejects even a permitted unrelated beneficiary at monthly and yearly price confirmation",
    () =>
      isolated(async () => {
        for (const term of ["month", "year"] as const) {
          const choice = await seed(["academic"], [], "schedule", [
            packagePrice("EGP", term, "60"),
          ]);
          const proof = confirmedTerms(await review([choice])).map((x) => ({
            ...x,
            beneficiaryId: sibling,
          }));
          await expect(
            isolated(() =>
              db.query(
                "SELECT billing.confirm_package_price($1,$2,'EG',ARRAY[$2::uuid,$3::uuid],$4::jsonb)",
                [randomUUID(), user, sibling, JSON.stringify(proof)],
              ),
            ),
          ).rejects.toThrow("INVALID_BENEFICIARY");
        }
        expect(await selected()).toEqual([]);
      }),
    20000,
  );
  it(
    "splits a joint annual package, keeps questions separate and never freezes a permanent course",
    () =>
      isolated(async () => {
        const joint = await seed(["ai", "academic"], [], "schedule", [
          packagePrice("EGP", "year", "500"),
        ]);
        const course = await seed([], [tech]);
        const sid = await confirm([joint, course]);
        await db.exec(`INSERT INTO billing.free_access_windows(title,targets,starts_at,ends_at,enabled,assistant_questions)
       VALUES ('One line',ARRAY['line:academic','curriculum:technical:TECH-NEW'],now()-interval '1 day',now()+interval '10 days',true,0)`);
        await activate(sid);
        const rows = await periods();
        expect(rows).toHaveLength(15);
        expect(rows.find((x) => x.scope_key === "academic")).toMatchObject({ paused: true });
        expect(rows.find((x) => x.scope_key === "ai")).toMatchObject({ paused: false });
        expect(rows.find((x) => x.scope_key === tech)).toMatchObject({
          permanent: true,
          ends_at: null,
          paused: false,
        });
        const allowance = rows.filter((x) => x.questions > 0);
        expect(allowance.map((x) => x.cycle)).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
        expect(allowance.every((x) => x.questions === 20 && !x.paused)).toBe(true);
        await expect(review([course])).rejects.toThrow("already_owned");
        expect(await periods()).toEqual(rows);
      }),
    20000,
  );
  it("keeps the full promised month of a second term even if only its predecessor was frozen", () =>
    isolated(async () => {
      const sequence = async (before: boolean) =>
        (
          await db.query(
            `
        WITH first_period AS (
          SELECT * FROM billing.package_term_span(NULL,NULL,NULL,'month','2026-12-20 10:00+02',
            '{[2027-01-01 10:00+02,2027-01-16 10:00+02)}'::tstzmultirange)
        )
        SELECT
          to_char(s.ends_at AT TIME ZONE 'Africa/Cairo','YYYY-MM-DD HH24:MI') AS first_end,
          to_char(n.starts_at AT TIME ZONE 'Africa/Cairo','YYYY-MM-DD HH24:MI') AS second_start,
          to_char(n.ends_at AT TIME ZONE 'Africa/Cairo','YYYY-MM-DD HH24:MI') AS second_end
        FROM first_period s CROSS JOIN LATERAL billing.package_term_span(
          s.ends_at,s.anchor_at,s.months,'month',CASE WHEN $1::boolean THEN '2026-12-23 10:00+02' ELSE '2027-01-23 10:00+02' END::timestamptz,
          '{[2027-01-01 10:00+02,2027-01-16 10:00+02)}'::tstzmultirange,
          CASE WHEN $1 THEN tstzrange('2027-01-20 10:00+02','2027-02-20 10:00+02','[)') END) n`,
            [before],
          )
        ).rows[0];
      expect(await sequence(true)).toEqual({
        first_end: "2027-02-04 10:00",
        second_start: "2027-02-04 10:00",
        second_end: "2027-03-07 10:00",
      });
      expect(await sequence(false)).toMatchObject({
        second_start: "2027-02-04 10:00",
        second_end: "2027-03-04 10:00",
      });
    }));
  it(
    "pins each duration once even for two activations received together",
    () =>
      isolated(async () => {
        const item = await seed(["ai"]);
        const a = await confirm([item]),
          b = await confirm([item]);
        await db.query(
          `INSERT INTO billing.package_activations(selection_id,source_line,evidence_id)
       SELECT selection_id,source_line,gen_random_uuid() FROM billing.package_chosen_terms
       WHERE selection_id IN ($1,$2) ORDER BY selection_id`,
          [a, b],
        );
        const lines = (await periods()).filter((r) => r.scope_key === "ai");
        expect(lines).toHaveLength(2);
        expect(lines[0].ends_at).toEqual(lines[1].starts_at);
        const saved = async () =>
          (
            await db.query(
              "SELECT promise::text AS span FROM billing.package_term_promises ORDER BY scope_key,cycle,promise",
            )
          ).rows;
        const original = await saved();
        expect(original).toHaveLength(4);
        await db.exec(`INSERT INTO billing.free_access_windows(title,targets,starts_at,ends_at,enabled,assistant_questions)
       VALUES ('After purchase',ARRAY['line:ai'],clock_timestamp()+interval '1 day',clock_timestamp()+interval '16 days',true,0)`);
        const after = (await periods()).filter((r) => r.scope_key === "ai");
        expect(after[0].ends_at).toEqual(after[1].starts_at);
        expect(await saved()).toEqual(original);
        expect(after[1].local_seconds).toBeGreaterThanOrEqual(lines[1].local_seconds);
        await expect(
          isolated(() => db.exec("DELETE FROM billing.package_term_promises")),
        ).rejects.toThrow("PACKAGE_HISTORY_IMMUTABLE");
      }),
    20000,
  );
  it("preserves the duration agreed after an earlier offer, not the original unadjusted anniversary", () =>
    isolated(async () => {
      const end = async (start: string, from: string, until: string, windows = "{}") =>
        (
          await db.query<{ v: string }>(
            `
 SELECT to_char(ends_at AT TIME ZONE 'Africa/Cairo','YYYY-MM-DD HH24:MI') AS v
 FROM billing.package_term_span(NULL,NULL,NULL,'month',
    $1::timestamp AT TIME ZONE 'Africa/Cairo',$4::tstzmultirange,
    tstzrange($2::timestamp AT TIME ZONE 'Africa/Cairo',$3::timestamp AT TIME ZONE 'Africa/Cairo','[)'))`,
            [start + " 10:00", from + " 10:00", until + " 10:00", windows],
          )
        ).rows[0].v;
      expect(await end("2027-04-01", "2027-03-01", "2027-04-01")).toBe("2027-05-02 10:00");
      expect(await end("2027-03-07", "2027-02-20", "2027-03-20")).toBe("2027-04-07 10:00");
      expect(
        await end(
          "2027-02-04",
          "2027-01-20",
          "2027-02-20",
          "{[2027-02-10 10:00+02,2027-02-13 10:00+02)}",
        ),
      ).toBe("2027-03-10 10:00");
    }));
  it("keeps a full March promised during a free offer even if the offer is later extended through March", () =>
    isolated(async () => {
      const choice = await seed(["ai"]);
      const sid = await confirm([choice]);
      const spring = (
        await db.query<{ yr: number }>(
          "SELECT extract(year from now() AT TIME ZONE 'Africa/Cairo')::int+1 AS yr",
        )
      ).rows[0].yr;
      const w = (
        await db.query<{ id: string }>(
          `INSERT INTO billing.free_access_windows(title,targets,starts_at,ends_at,enabled,assistant_questions)
 VALUES ('At activation',ARRAY['line:ai'],now()-interval '1 day',make_timestamptz($1,3,1,10,0,0,'Africa/Cairo'),true,0) RETURNING id`,
          [spring],
        )
      ).rows[0].id;
      await activate(sid);
      const snapshot = async () =>
        (
          await db.query(
            `SELECT to_char(lower(p.nominal) AT TIME ZONE 'Africa/Cairo','MM-DD HH24:MI') AS promised_start,
   to_char(upper(p.nominal) AT TIME ZONE 'Africa/Cairo','MM-DD HH24:MI') AS promised_end,
   to_char(p.starts_at AT TIME ZONE 'Africa/Cairo','MM-DD HH24:MI') AS actual_start,
   to_char(p.ends_at AT TIME ZONE 'Africa/Cairo','MM-DD HH24:MI') AS actual_end
   FROM billing.package_periods($1,$1) p WHERE scope_key='ai'`,
            [user],
          )
        ).rows[0];
      expect(await snapshot()).toEqual({
        promised_start: "03-01 10:00",
        promised_end: "04-01 10:00",
        actual_start: "03-01 10:00",
        actual_end: "04-01 10:00",
      });
      await db.query(
        "UPDATE billing.free_access_windows SET ends_at=make_timestamptz($1,4,1,10,0,0,'Africa/Cairo') WHERE id=$2",
        [spring, w],
      );
      expect(await snapshot()).toEqual({
        promised_start: "03-01 10:00",
        promised_end: "04-01 10:00",
        actual_start: "04-01 10:00",
        actual_end: "05-02 10:00",
      });
    }));
  type Schedule = {
    source_line: string;
    version: number;
    state: string;
    offer: null | {
      sourceLine: string;
      amountMinor: number;
      afterCouponMinor: number;
      currency: string;
      remainingDiscountedTerms: number;
      dueAt: string;
    };
    components: Array<{ right: string; startsAt: string; until: string }>;
  };
  const schedule = async (actor: string = user, recipient: string = user) =>
    (
      await db.query<Schedule>(
        "SELECT * FROM billing.package_renewals($1,$2) ORDER BY source_line",
        [actor, recipient],
      )
    ).rows;
  const decide = async (
    entry: Schedule,
    decision: "accept" | "stop",
    id: string = randomUUID(),
    actor = user,
    seen = entry.offer,
  ) =>
    (
      await db.query<{ v: number }>(
        "SELECT billing.package_renewal_choice($1,$2,$3,$4,$5,$6::jsonb) AS v",
        [
          actor,
          entry.source_line,
          entry.version,
          id,
          decision,
          decision === "stop" ? null : JSON.stringify(seen),
        ],
      )
    ).rows[0].v;
  it(
    "rejects renewal changes even when the purchase amount is intact and counts the first coupon period",
    () =>
      isolated(async () => {
        const row = await seed(["ai"]);
        await offerRule("coupon", [row], "TWICE", 1000, 2);
        const proof = confirmedTerms(await review([row], "TWICE"));
        expect(proof[0]).toMatchObject({ final: 18000, renewal: 18000, afterCoupon: 20000 });
        for (const key of ["renewal", "afterCoupon"]) {
          await expect(
            isolated(() => accept(randomUUID(), [{ ...proof[0], [key]: 1 }])),
          ).rejects.toThrow("INVALID_RENEWAL_TERMS");
        }
        expect(await selected()).toEqual([]);
        const sid = randomUUID();
        await accept(sid, proof);
        expect(await schedule()).toEqual([]);
        await activate(sid);
        const [pending] = await schedule();
        expect(pending.offer).toMatchObject({
          amountMinor: 18000,
          afterCouponMinor: 20000,
          remainingDiscountedTerms: 1,
          currency: "EGP",
          term: "month",
        });
        await expect(
          isolated(() => decide(pending, "accept", randomUUID(), sibling)),
        ).rejects.toThrow("RENEWAL_UNAVAILABLE");
        await expect(
          isolated(() =>
            decide(pending, "accept", randomUUID(), user, { ...pending.offer!, amountMinor: 1 }),
          ),
        ).rejects.toThrow("RENEWAL_OFFER_CHANGED");
        expect(await schedule(sibling, user)).toEqual([]);
        expect((await schedule())[0].version).toBe(0);
      }),
    20000,
  );
  it(
    "keeps each discounted track independent and never revives a stopped agreement by replaying an old request",
    () =>
      isolated(async () => {
        const pair = [
          await seed(["academic"]),
          await seed(["ai"], [], "schedule", [packagePrice("EGP", "month", "300")]),
        ];
        await offerRule("bundle", pair, null, 2000);
        await offerRule("coupon", pair, "FIRST", 1000);
        const sid = randomUUID();
        await accept(sid, confirmedTerms(await review(pair, "FIRST")));
        await activate(sid);
        const entries = await schedule();
        expect(entries).toHaveLength(2);
        const a = entries.find((x) => x.offer?.amountMinor === 16000)!;
        const b = entries.find((x) => x.offer?.amountMinor === 24000)!;
        expect(a.state).toBe("needsConsent");
        expect(b.offer?.remainingDiscountedTerms).toBe(0);
        const key = randomUUID();
        expect(await decide(a, "accept", key)).toBe(1);
        expect(await decide(a, "accept", key)).toBe(1);
        expect(await decide(b, "accept")).toBe(1);
        const old = await periods();
        const first = (await schedule()).find((x) => x.source_line === a.source_line)!;
        expect(first.state).toBe("confirmed");
        expect(await decide(first, "stop")).toBe(2);
        expect(await decide(a, "accept", key)).toBe(1);
        await expect(isolated(() => decide(a, "accept"))).rejects.toThrow("STALE_RENEWAL");
        const updated = await schedule();
        expect(updated.find((x) => x.source_line === a.source_line)).toMatchObject({
          state: "stopped",
          version: 2,
        });
        expect(updated.find((x) => x.source_line === b.source_line)).toMatchObject({
          state: "confirmed",
          offer: { amountMinor: 24000 },
        });
        expect(await periods()).toEqual(old);
        await expect(isolated(() => db.exec(read("renewals.rollback")))).rejects.toThrow(
          "PRESERVE_RENEWALS",
        );
      }),
    20000,
  );
  it(
    "defers one choice behind a second month of credit and prevents two agreements for that balance",
    () =>
      isolated(async () => {
        const row = await seed(["technical"]);
        await activate(await confirm([row]));
        const [first] = await schedule();
        await decide(first, "accept");
        await activate(await confirm([row]));
        const schedules = await schedule();
        expect(schedules).toHaveLength(2);
        const original = schedules.find((x) => x.source_line === first.source_line)!;
        const second = schedules.find((x) => x.source_line !== first.source_line)!;
        expect(original.state).toBe("confirmed");
        expect(Date.parse(original.offer!.dueAt)).toBeGreaterThan(Date.parse(first.offer!.dueAt));
        expect(second).toMatchObject({ state: "covered", offer: null });
        await expect(isolated(() => decide(second, "accept"))).rejects.toThrow(
          "RENEWAL_OFFER_CHANGED",
        );
        expect(await decide(original, "stop")).toBe(2);
        const stopped = (await schedule()).find((x) => x.source_line === first.source_line)!;
        expect(stopped.state).toBe("stopped");
        expect(await decide(stopped, "accept")).toBe(3);
        expect((await schedule()).filter((x) => x.state === "confirmed")).toHaveLength(1);
      }),
    20000,
  );
  it(
    "quotes an annual package once, holds all twelve question cycles and never gives split rights a single earlier due date",
    () =>
      isolated(async () => {
        const joint = await seed(["ai", "academic"], [], "schedule", [
          packagePrice("EGP", "year", "500"),
        ]);
        await activate(await confirm([joint]));
        const entries = await schedule();
        expect(entries).toHaveLength(1);
        const [annual] = entries;
        expect(annual.components).toHaveLength(3);
        expect(annual.offer).toMatchObject({ amountMinor: 50000, term: "year" });
        await decide(annual, "accept");
        await db.exec(`INSERT INTO billing.free_access_windows(title,targets,starts_at,ends_at,enabled,assistant_questions)
       VALUES ('Pause one track',ARRAY['line:academic'],now()-interval '1 day',now()+interval '10 days',true,0)`);
        const [split] = await schedule();
        expect(split).toMatchObject({ state: "separateDates", offer: null });
        expect(new Set(split.components.map((x) => x.until)).size).toBeGreaterThan(1);
        expect(await decide(split, "stop")).toBe(2);
        expect((await periods()).filter((x) => x.questions > 0)).toHaveLength(12);
      }),
    20000,
  );
  it(
    "does not offer renewal for a permanent course or a full discount",
    () =>
      isolated(async () => {
        await activate(await confirm([await seed([], [tech])]));
        const row = await seed(["technical"]);
        await offerRule("coupon", [row], "WELCOME", 10000, 1, 1, user);
        const sid = randomUUID();
        await accept(sid, confirmedTerms(await review([row], "WELCOME")));
        await activate(sid);
        expect(await schedule()).toEqual([]);
        for (const line of await selected()) {
          await expect(
            isolated(() =>
              db.query("SELECT billing.package_renewal_choice($1,$2,0,$3,'accept','{}'::jsonb)", [
                user,
                line.source_line,
                randomUUID(),
              ]),
            ),
          ).rejects.toThrow(/RENEWAL_UNAVAILABLE|RENEWAL_OFFER_CHANGED/);
        }
      }),
    20000,
  );
  const readDates = async (
    choice: PackageChoice | null,
    actor: string = user,
    recipient: string = user,
  ) =>
    (
      await db.query<CalendarRow>("SELECT * FROM billing.package_dates($1,$2,'EG',$3::jsonb)", [
        actor,
        recipient,
        choice ? JSON.stringify(choice) : null,
      ])
    ).rows;
  const counts = async () =>
    (
      await db.query(
        "SELECT (SELECT count(*) FROM billing.package_selections) AS selections,(SELECT count(*) FROM billing.package_confirmed_prices) AS prices,(SELECT count(*) FROM billing.package_activations) AS activations,(SELECT count(*) FROM billing.package_term_promises) AS promises",
      )
    ).rows;
  it(
    "projects a second term without writes and matches its activated dates to the millisecond",
    () =>
      isolated(async () => {
        const row = await seed(["ai"]);
        await activate(await confirm([row]));
        const before = await counts();
        const estimate = await readDates(row);
        expect(estimate).toHaveLength(2);
        const selection = await review([row]);
        const summary = packageReview(selection, estimate);
        if (!summary.ok) throw new Error("missing review");
        const timing = summary.groups[0].lines[0].timing!;
        expect(timing.rights).toHaveLength(2);
        expect(timing.rights.every((r) => r.afterCredit)).toBe(true);
        expect(timing.renewal).toMatchObject({
          state: "estimate",
          due: timing.rights[0].ends,
          amountMinor: 20000,
        });
        expect(JSON.stringify(timing)).not.toContain(row.packageId);
        expect(JSON.stringify(timing)).not.toContain(user);
        expect(await counts()).toEqual(before);
        await activate(await confirm([row]));
        const actual = await readDates(null);
        expect(actual).toHaveLength(4);
        for (const r of estimate) {
          const pinned = actual.find((a) => a.after_credit && a.scope_key === r.scope_key);
          expect(pinned?.starts_at?.getTime()).toBe(r.starts_at?.getTime());
          expect(pinned?.ends_at?.getTime()).toBe(r.ends_at?.getTime());
        }
      }),
    20000,
  );
  it("rejects stale or foreign date lookups and keeps the calendar routines private", () =>
    isolated(async () => {
      const row = await seed(["ai"]);
      expect(await readDates({ ...row, revision: 1 })).toEqual([]);
      expect(await readDates({ ...row, term: "year" })).toEqual([]);
      expect(await readDates({ ...row, beneficiaryId: sibling })).toEqual([]);
      expect(await readDates(row, sibling, user)).toEqual([]);
      expect(await readDates(row, user, sibling)).toEqual([]);
      const kids = await seed(["kids"]);
      expect(await readDates({ ...kids, beneficiaryId: sibling }, user, sibling)).toEqual([]);
      expect(await readDates(kids)).toHaveLength(2);
      const periods = await readDates(row);
      expect(periods.length).toBe(2);
      const selection = await review([row]);
      for (const tampered of [
        [],
        periods.slice(1),
        periods.map((p) => ({ ...p, recipient_id: sibling })),
        periods.map((p) => ({ ...p, selected_term: "year" })),
      ]) {
        expect(() => packageReview(selection, tampered)).toThrow("INCOMPLETE_PACKAGE_DATES");
      }
      expect(
        (
          await db.query(
            "SELECT p.proname FROM pg_proc p CROSS JOIN unnest(ARRAY['anon','authenticated','service_role']) actor WHERE p.pronamespace='billing'::regnamespace AND p.proname IN ('package_calendar','package_components','package_periods','package_dates') AND has_function_privilege(actor,p.oid,'EXECUTE')",
          )
        ).rows,
      ).toEqual([]);
    }));
  it(
    "presents a permanent right without renewal, preserves an independent free delay and folds annual questions",
    () =>
      isolated(async () => {
        const row = await seed(["ai", "academic"], [], "schedule", [
          packagePrice("EGP", "year", "500"),
        ]);
        const course = await seed([], [tech]);
        await db.exec(
          "INSERT INTO billing.free_access_windows(title,targets,starts_at,ends_at,enabled,assistant_questions) VALUES('Pause',ARRAY['line:academic'],now()-interval '1 day',now()+interval '10 days',true,0)",
        );
        const before = await counts();
        const estimate = await readDates(row);
        expect(estimate).toHaveLength(14);
        const courseDates = await readDates(course);
        const summary = packageReview(await review([row, course]), [...estimate, ...courseDates]);
        if (!summary.ok) throw new Error("missing dates");
        const timings = summary.groups
          .flatMap((g) => g.lines)
          .sort((a, b) => a.index - b.index)
          .map((l) => l.timing!);
        expect(timings[0].renewal).toMatchObject({
          state: "separateDates",
          due: null,
          amountMinor: null,
        });
        expect(timings[0].rights).toHaveLength(3);
        const [ai, academic, questions] = timings[0].rights;
        expect(ai.freeDelay).toBe(false);
        expect(academic.freeDelay).toBe(true);
        expect(academic.starts!).toBeGreaterThan(ai.starts!);
        expect(questions).toMatchObject({
          questions: 20,
          component: null,
          nextCycle: estimate.find((p) => p.cycle === 2)!.starts_at!.getTime(),
        });
        expect(questions.ends).toBe(estimate.find((p) => p.cycle === 12)!.ends_at!.getTime());
        expect(timings[1].rights[0]).toMatchObject({ status: "permanent", ends: null });
        expect(timings[1].renewal.state).toBe("none");
        expect(await counts()).toEqual(before);
      }),
    20000,
  );
  it(
    "uses the actual renewal agreement after activation and keeps access dates when stopped",
    () =>
      isolated(async () => {
        const item = await seed(["academic"]);
        const selection = await review([item]);
        const draft = selection.groups[0].selections[0].draft;
        await activate(await confirm([item]));
        const [entry] = await schedule();
        const read = async () => {
          const [renewal] = await schedule();
          return packageTiming(
            item,
            draft,
            await readDates(null),
            { estimate: false, line: entry.source_line, renewal },
            "EGP",
          );
        };
        const initial = await read();
        expect(initial.renewal).toMatchObject({
          state: "needsConsent",
          amountMinor: 20000,
          due: Date.parse(entry.offer!.dueAt),
        });
        await decide(entry, "accept");
        const active = await read();
        expect(active.renewal.state).toBe("confirmed");
        expect(active.rights[0].status).toBe("active");
        await decide((await schedule())[0], "stop");
        const stopped = await read();
        expect(stopped.renewal).toMatchObject({ state: "stopped", amountMinor: null, due: null });
        expect(stopped.rights).toEqual(active.rights);
      }),
    20000,
  );
  it(
    "previews only one renewal agreement for contiguous credit and respects a later stop",
    () =>
      isolated(async () => {
        const row = await seed(["technical"]);
        await activate(await confirm([row]));
        const [first] = await schedule();
        const next = async () => {
          const summary = packageReview(await review([row]), await readDates(row));
          if (!summary.ok) throw new Error("missing review");
          return summary.groups[0].lines[0].timing!;
        };
        expect((await next()).renewal.state).toBe("estimate");
        await decide(first, "accept");
        const occupied = await next();
        expect(occupied.renewal).toMatchObject({ state: "covered", due: null, amountMinor: null });
        expect(occupied.rights[0].starts).toBe(Date.parse(first.offer!.dueAt));
        const other = await seed(["academic"]);
        expect((await readDates(other)).some((x) => x.existing_agreement)).toBe(false);
        await decide((await schedule())[0], "stop");
        const released = await next();
        expect(released.renewal.state).toBe("estimate");
        expect(released.rights).toEqual(occupied.rights);
      }),
    20000,
  );
  it(
    "shows the next future question allowance in a free gap and never the first past cycle",
    () =>
      isolated(async () => {
        const row = await seed(["technical"], [], "schedule", [packagePrice("EGP", "year", "500")]);
        const selection = await review([row]);
        const draft = selection.groups[0].selections[0].draft;
        await activate(await confirm([row]));
        const [agreement] = await schedule();
        const dates = await readDates(null);
        const first = dates.find((r) => r.questions > 0 && r.cycle === 1)!;
        const second = dates.find((r) => r.cycle === 2)!;
        const start = second.starts_at!.getTime();
        const inGap = new Date(start + 3600000);
        const resume = new Date(start + 7200000);
        // Advance the reader's snapshot only, keeping the first cycle in the past.
        const delayed = dates.map((r) => ({
          ...r,
          as_of: inGap,
          ...(r.cycle === 2 ? { starts_at: resume, paused: true, free_delay: true } : {}),
        }));
        const projected = packageTiming(
          row,
          draft,
          delayed,
          { estimate: false, line: agreement.source_line, renewal: null },
          "EGP",
        );
        const questions = projected.rights.find((x) => x.questions > 0)!;
        expect(questions.status).toBe("paused");
        expect(questions.nextCycle).toBe(resume.getTime());
        expect(questions.nextCycle).not.toBe(first.starts_at!.getTime());
      }),
    20000,
  );
  const academicLesson = async () =>
    db.exec(
      "INSERT INTO curriculum_private.lessons VALUES('academic','AC-FUTURE',repeat('a',64),'first','en')",
    );
  const canRead = async (
    actor: string = user,
    recipient: string = actor,
    area = "academic",
    course = "AC-FUTURE",
    lesson = "first",
    locale = "en",
  ) =>
    (
      await db.query<{ ok: boolean }>(
        "SELECT billing.package_lesson_open($1,$2,$3,$4,$5,$6) AS ok",
        [actor, recipient, area, course, lesson, locale],
      )
    ).rows[0].ok;
  it(
    "uses the published edition without rewriting the purchase, and preserves the lock and locale",
    () =>
      isolated(async () => {
        await academicLesson();
        const row = await seed([], [car]);
        const sid = await confirm([row]);
        expect(await canRead()).toBe(false);
        await activate(sid);
        expect(await canRead()).toBe(true);
        expect(await canRead(sibling)).toBe(false);
        expect(await canRead(user, sibling)).toBe(false);
        expect(await canRead(user, user, "academic", "AC-FUTURE", "first", "ar-EG")).toBe(false);
        const proof = await selected();
        expect(proof[0]).toMatchObject({ course_versions: { [car]: "a".repeat(64) } });
        await db.exec(`INSERT INTO curriculum_private.versions VALUES('academic','AC-FUTURE',repeat('c',64));
 INSERT INTO curriculum_private.lessons VALUES('academic','AC-FUTURE',repeat('c',64),'second','en');
 UPDATE curriculum_private.courses SET active_version=repeat('c',64) WHERE area='academic' AND id='AC-FUTURE'`);
        const current = () => canRead(user, user, "academic", "AC-FUTURE", "second");
        expect(await canRead()).toBe(false);
        expect(await current()).toBe(true);
        await db.exec(
          "INSERT INTO curriculum_private.password_locks(area,course) VALUES('academic','AC-FUTURE')",
        );
        expect(await current()).toBe(false);
        await db.query(
          "INSERT INTO curriculum_private.password_unlocks(account_id,area,course) VALUES($1,'academic','AC-FUTURE')",
          [user],
        );
        expect(await current()).toBe(true);
        expect(await selected()).toEqual(proof);
      }),
    20000,
  );
  it("honors the exact last instant and distinguishes a pending term from permanent ownership", () =>
    isolated(async () => {
      const bounds = await db.query(`SELECT
 billing.package_period_open(statement_timestamp(),statement_timestamp()+interval '1 month',false,false) AS begun,
 billing.package_period_open(statement_timestamp()-interval '1 month',statement_timestamp(),false,false) AS expired,
 billing.package_period_open(statement_timestamp(),NULL,false,false) AS unknown,
 billing.package_period_open(statement_timestamp(),NULL,false,true) AS owned,
 billing.package_period_open(statement_timestamp(),statement_timestamp()+interval '1 day',true,false) AS paused,
 billing.package_period_open(statement_timestamp()+interval '1 hour',statement_timestamp()+interval '1 month',false,false) AS future`);
      expect(bounds.rows).toEqual([
        { begun: true, expired: false, unknown: false, owned: true, paused: false, future: false },
      ]);
    }));
  it(
    "requires a lesson right separately from assistant credit and preserves the existing access reader",
    () =>
      isolated(async () => {
        await academicLesson();
        await activate(await confirm([await seed([])]));
        expect(await canRead()).toBe(false);
        await activate(await confirm([await seed(["academic"])]));
        expect(await canRead()).toBe(true);
        expect(
          (
            await db.query(
              "SELECT curriculum_private.access($1,'academic','AC-FUTURE','first','en',NULL) AS old_access",
              [user],
            )
          ).rows,
        ).toEqual([{ old_access: false }]);
        expect(await canRead(user, user, "technical", "TECH-NEW")).toBe(false);
        expect(await canRead(user, user, "academic", "AC-FUTURE", "absent")).toBe(false);
      }),
    20000,
  );
  it("uses an active campaign without creating a paid entitlement or overriding a password", () =>
    isolated(async () => {
      await academicLesson();
      expect(await canRead()).toBe(false);
      await db.exec(`INSERT INTO billing.free_access_windows(title,targets,starts_at,ends_at,enabled,assistant_questions)
 VALUES ('Open one course',ARRAY['curriculum:academic:AC-FUTURE'],now()-interval '1 hour',now()+interval '1 day',true,0)`);
      expect(await canRead()).toBe(true);
      expect(await periods()).toEqual([]);
      await db.exec(
        "INSERT INTO curriculum_private.password_locks(area,course) VALUES('academic','AC-FUTURE')",
      );
      expect(await canRead()).toBe(false);
    }));
  it(
    "rechecks a child's authorization for pending and confirmed quotes without granting access",
    () =>
      isolated(async () => {
        const child = await setupChild(db, user);
        const choices = [
          {
            ...(await seed([], ["curriculum:kids:K-ONE"], "schedule", [price])),
            beneficiaryId: child,
          },
        ];
        const forHousehold = (ids: string[]) =>
          quotationsForSession(db, { buyer: user, recipients: ids, market: "EG" });
        const stale = forHousehold([user, child]);
        const old = await stale.prepare(choices);
        const pending = await stale.prepare(choices);
        if (!old.quoteId || !pending.quoteId) throw new Error("Missing child quote");
        const accepted = await forHousehold([child]).confirm(old.quoteId);
        expect(await forHousehold([child, user]).confirm(old.quoteId)).toEqual(accepted);
        const before = await selected();
        expect(before).toHaveLength(1);
        await db.query("SELECT public.kids_parent_withdraw_consent($1)", [child]);
        for (const id of [old.quoteId, pending.quoteId]) {
          await expect(isolated(() => stale.confirm(id))).rejects.toThrow("INVALID_BENEFICIARY");
        }
        expect(await selected()).toEqual(before);
        expect(
          (await db.query("SELECT selection_id FROM billing.package_confirmed_prices")).rows,
        ).toEqual([{ selection_id: accepted.selectionId }]);
        expect(
          (await db.query("SELECT selection_id FROM billing.package_activations")).rows,
        ).toEqual([]);
      }),
    20000,
  );
  it("refuses activation if family access starts after confirmation", () =>
    isolated(async () => {
      const sid = await confirm([await seed(["kids"])]);
      await db.query(
        "INSERT INTO public.kids_family_entitlements(parent_id,active_from,active_until,entitlement_reference) VALUES ($1,now()-interval '1 day',now()+interval '2 days','synthetic-only')",
        [user],
      );
      await expect(isolated(() => activate(sid))).rejects.toThrow("ALREADY_OWNED");
      expect((await db.query("SELECT FROM billing.package_activations")).rows).toEqual([]);
    }));
  it("blocks duplicate family purchases even if the earlier right appears after quoting", () =>
    isolated(async () => {
      const row = await seed(["kids"]);
      const session = quotationsForSession(db, { buyer: user, recipients: [user], market: "EG" });
      const { quoteId } = await session.prepare([row]);
      if (!quoteId) throw new Error("Missing family quote");
      await db.query(
        "INSERT INTO public.kids_family_entitlements(parent_id,active_from,active_until,entitlement_reference) VALUES ($1,now()-interval '1 day',now()+interval '2 days','synthetic-only')",
        [user],
      );
      expect((await session.review([row])).view).toMatchObject({
        ok: false,
        reason: "already_owned",
      });
      await expect(isolated(() => session.confirm(quoteId))).rejects.toThrow("ALREADY_OWNED");
      expect(await selected()).toEqual([]);
    }));
  it(
    "activates one family package for a parent's full discount without starting paid renewal",
    () =>
      isolated(async () => {
        const child = await setupChild(db, user);
        const row = await seed(["kids"]);
        await offerRule("coupon", [row], "FAMILYFULL", 10000, 1, 1, user);
        const session = quotationsForSession(db, {
          buyer: user,
          recipients: [user, child],
          market: "EG",
        });
        const { quoteId, view } = await session.prepare([row], {
          code: "FAMILYFULL",
          group: "track/month/EG/family",
        });
        if (!quoteId || !view.ok) throw new Error("Missing family offer");
        expect(view.totalMinor).toBe(0);
        const confirmed = await session.confirm(quoteId);
        expect(await session.confirm(quoteId)).toEqual(confirmed);
        expect(await selected()).toHaveLength(1);
        expect(await canRead(user, child, "kids", "K-ONE")).toBe(true);
        expect(await canRead(sibling, child, "kids", "K-ONE")).toBe(false);
        expect(await schedule(user, user)).toEqual([]);
      }),
    20000,
  );

  it(
    "quotes the whole family once and isolates each child's lessons and question usage",
    () =>
      isolated(async () => {
        const first = await setupChild(db, user);
        const add = async (name: string) =>
          (
            await db.query<{ id: string }>(
              "SELECT public.kids_parent_create_consented_profile($1,'level-1',id,true) AS id FROM public.kids_consent_policies WHERE country_code='EG' AND version='synthetic'",
              [name],
            )
          ).rows[0].id;
        const second = await add("Second");
        const third = await add("Third");
        const children = [first, second, third];
        const row = await seed(["kids"]);
        await offerRule("coupon", [row], "FAMILY", 1000);
        const session = quotationsForSession(db, {
          buyer: user,
          recipients: [user, ...children],
          market: "EG",
        });
        const { quoteId, view } = await session.prepare([row], {
          code: "FAMILY",
          group: "track/month/EG/family",
        });
        if (!quoteId || !view.ok) throw new Error("Missing family quote");
        expect(view.totalMinor).toBe(18000);
        const saved = await session.confirm(quoteId);
        expect(await session.confirm(quoteId)).toEqual(saved);
        expect(await selected()).toHaveLength(1);
        await activate(saved.selectionId);
        expect(await schedule(user, user)).toHaveLength(1);
        const open = (id: string) => canRead(user, id, "kids", "K-ONE");
        for (const id of children) {
          expect(await open(id)).toBe(true);
          expect(await schedule(user, id)).toEqual([]);
        }
        expect(await open(user)).toBe(false);
        expect(await open(sibling)).toBe(false);
        expect(await canRead(sibling, first, "kids", "K-ONE")).toBe(false);
        const family = async () => {
          const internal = await memberReader().read("en");
          const raw = await sessionView(db, user);
          expect(JSON.stringify(raw)).not.toContain(user);
          for (const id of children) expect(JSON.stringify(raw)).not.toContain(id);
          const snapshot = accountView(raw, user, "en");
          const original = internal.groups[0].items[0];
          if (!original.active) throw new Error("Expected activated family plan");
          expect(snapshot.groups[0].items[0]).toEqual({ ...original, stop: null, accept: null });
          expect(snapshot.groups).toHaveLength(1);
          expect(snapshot.groups[0].items).toHaveLength(1);
          const plan = snapshot.groups[0].items[0];
          if (!plan.active || !plan.children) throw new Error("Missing family");
          expect(plan.balance).toBeNull();
          for (const id of children) expect(JSON.stringify(plan)).not.toContain(id);
          return Object.fromEntries(plan.children.map((c) => [c.name, c.balance?.remaining]));
        };
        expect(await family()).toEqual({ Synthetic: 20, Second: 20, Third: 20 });
        await allowAssistant(db, first);
        const id = randomUUID();
        expect(await hold(id, "kids", "K-ONE", "first", first)).toMatchObject({ allowed: true });
        await simulateAnswer(id);
        expect(await settle(id)).toMatchObject({ charged_units: 1 });
        expect(await questionSources(user, second, "kids", "K-ONE")).toEqual([]);
        expect(await family()).toEqual({ Synthetic: 19, Second: 20, Third: 20 });
        await db.query("SELECT public.kids_parent_withdraw_consent($1)", [second]);
        expect(await open(second)).toBe(false);
        expect(await open(first)).toBe(true);
        expect(await open(third)).toBe(true);
        expect(await family()).toEqual({ Synthetic: 19, Third: 20 });
        expect(await schedule()).toHaveLength(1);
      }),
    20000,
  );
  const childPlan = async () => {
    const sid = randomUUID();
    const child = await setupChild(db, user);
    const row = await seed([], ["curriculum:kids:K-ONE"], "schedule", [price]);
    const result = selectPackages(await catalog(), [{ ...row, beneficiaryId: child }], {
      ...ctx,
      authorizedBeneficiaries: [child],
    });
    if (!result.ok) throw new Error(result.reason);
    await db.query("SELECT billing.confirm_package_price($1,$2,'EG',ARRAY[$3::uuid],$4::jsonb)", [
      sid,
      user,
      child,
      JSON.stringify(confirmedTerms(result)),
    ]);
    await activate(sid);
    return child;
  };
  it(
    "checks the guardian again after withdrawal without deleting the child's credit",
    () =>
      isolated(async () => {
        const child = await childPlan();
        const open = (actor: string) => canRead(actor, child, "kids", "K-ONE");
        expect(await open(user)).toBe(true);
        expect(await open(sibling)).toBe(false);
        const [offer] = await schedule(user, child);
        expect(offer.state).toBe("needsConsent");
        expect(await schedule(user, sibling)).toEqual([]);
        expect(await schedule(sibling, child)).toEqual([]);
        expect(await canRead(user, user, "kids", "K-ONE")).toBe(false);
        const records = async () =>
          (
            await db.query(
              "SELECT source_line,scope_key,cycle,promise::text FROM billing.package_term_promises ORDER BY scope_key",
            )
          ).rows;
        const before = await records();
        expect(before).toHaveLength(2);
        await db.query("SELECT public.kids_parent_withdraw_consent($1)", [child]);
        expect(await open(user)).toBe(false);
        expect(await periods(user, child)).toEqual([]);
        expect(await schedule(user, child)).toEqual([]);
        await expect(isolated(() => decide(offer, "accept"))).rejects.toThrow(
          "RENEWAL_OFFER_CHANGED",
        );
        expect(await records()).toEqual(before);
      }),
    20000,
  );
  it(
    "binds an original AI path to its own lessons and leaves anonymous execution disabled",
    () =>
      isolated(async () => {
        const [owned, other] = (
          await db.query<{ path_id: string; lesson_id: string }>(
            "SELECT path_id,min(lesson_id) AS lesson_id FROM billing.commerce_lesson_catalog WHERE NOT billing.assistant_free_lesson(lesson_id) GROUP BY path_id ORDER BY path_id LIMIT 2",
          )
        ).rows;
        expect(other.path_id).not.toBe(owned.path_id);
        const readLesson = (lesson: string) => canRead(user, user, "ai", "ai", lesson);
        // The installed AI reader requires service identity. Only this savepoint sets the claim.
        await db.query(
          "SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role','service_role',true)",
          [user],
        );
        expect(await readLesson(owned.lesson_id)).toBe(false);
        expect(await readLesson(other.lesson_id)).toBe(false);
        await activate(await confirm([await seed([], ["ai:" + owned.path_id])]));
        expect(await readLesson(owned.lesson_id)).toBe(true);
        expect(await readLesson(other.lesson_id)).toBe(false);
        expect(await canRead(user, user, "ai", "ai", "__course__")).toBe(false);
        expect(await canRead(user, user, "ai", "ai", "missing-lesson-for-test")).toBe(false);
        expect(
          (
            await db.query(
              "SELECT has_function_privilege('authenticated','billing.package_lesson_open(uuid,uuid,text,text,text,text)','EXECUTE') AS member, has_function_privilege('anon','billing.package_lesson_open(uuid,uuid,text,text,text,text)','EXECUTE') AS anon",
            )
          ).rows,
        ).toEqual([{ member: false, anon: false }]);
      }),
    20000,
  );
  const questionSources = async (
    actor: string = user,
    recipient: string = actor,
    area = "academic",
    course: string | null = "AC-FUTURE",
    lesson: string | null = "first",
  ) =>
    (
      await db.query<{
        source_key: string;
        anchor: Date;
        valid_until: Date;
        units: number;
        remaining: number;
        origin: string;
      }>("SELECT * FROM billing.package_question_sources($1,$2,$3,$4,$5,'en')", [
        actor,
        recipient,
        area,
        course,
        lesson,
      ])
    ).rows;
  it(
    "keeps a general assistant plan separate from a locked course and counts each bundle cycle just once",
    () =>
      isolated(async () => {
        await academicLesson();
        await activate(await confirm([await seed([])]));
        expect(await questionSources()).toEqual([]);
        expect(await questionSources(user, user, "general", null, null)).toMatchObject([
          { origin: "package", remaining: 20 },
        ]);
        expect(await questionSources(user, sibling, "general", null, null)).toEqual([]);
        await activate(
          await confirm([
            await seed(["academic", "ai"], [], "schedule", [packagePrice("EGP", "year", "500")]),
          ]),
        );
        const sources = await questionSources();
        expect(sources).toHaveLength(2);
        expect(new Set(sources.map((s) => s.source_key)).size).toBe(2);
        expect(sources.reduce((n, s) => n + s.remaining, 0)).toBe(40);
        expect(await questionSources(sibling)).toEqual([]);
        expect(await questionSources(user, user, "academic", "AC-FUTURE", "hidden")).toEqual([]);
      }),
    20000,
  );
  it(
    "extends a cycle without losing spent or held questions and never falls back when campaign credit runs out",
    () =>
      isolated(async () => {
        await academicLesson();
        await activate(await confirm([await seed(["academic"])]));
        const [a] = await questionSources();
        expect(a).toMatchObject({ origin: "package", units: 20, remaining: 20 });
        await db.query(
          "INSERT INTO billing.assistant_allowance_periods(user_id,source_key,starts_at,ends_at,unit_limit,used,reserved) VALUES($1,$2,$3,$4,20,4,1)",
          [user, a.source_key, a.anchor, a.valid_until],
        );
        const id = randomUUID();
        await db.query(
          "INSERT INTO billing.free_access_windows(id,title,targets,starts_at,ends_at,enabled,assistant_questions) VALUES($1,'Future',ARRAY['line:academic'],now()+interval '1 day',now()+interval '4 days',true,2)",
          [id],
        );
        const [b] = await questionSources();
        expect(b).toMatchObject({ source_key: a.source_key, remaining: 15 });
        expect(b.valid_until.getTime()).toBeGreaterThan(a.valid_until.getTime());
        await db.query(
          "UPDATE billing.free_access_windows SET starts_at=now()-interval '1 day' WHERE id=$1",
          [id],
        );
        const [c] = await questionSources();
        expect(c).toMatchObject({ origin: "campaign", remaining: 2 });
        await db.query(
          "INSERT INTO billing.assistant_allowance_periods(user_id,source_key,starts_at,ends_at,unit_limit,used,reserved) SELECT $1,$2,created_at,ends_at,2,2,0 FROM billing.free_access_windows WHERE id=$3",
          [user, c.source_key, id],
        );
        expect(await questionSources()).toMatchObject([{ origin: "campaign", remaining: 0 }]);
        await db.query("UPDATE billing.free_access_windows SET assistant_questions=5 WHERE id=$1", [
          id,
        ]);
        expect(await questionSources()).toMatchObject([
          { origin: "campaign", units: 5, remaining: 3 },
        ]);
      }),
    20000,
  );
  // Private routines execute only inside this disposable owner session, never via a client grant.
  const { questionCall, hold, record, simulateAnswer, validAnswer, settle, receive } =
    questionFixture(() => db, user);
  const usage = async () =>
    (
      await db.query(
        "SELECT used,reserved,unit_limit FROM billing.assistant_allowance_periods WHERE user_id=$1 AND source_key LIKE 'package:%:questions:%'",
        [user],
      )
    ).rows;
  const startQuota = async () => {
    await academicLesson();
    await activate(await confirm([await seed(["academic"])]));
  };
  const installedBalances = async () =>
    (
      await db.query(
        "SELECT billing.assistant_balance(p,'academic','AC-FUTURE',NULL) AS current_balance FROM unnest(ARRAY[$1::uuid,$2::uuid]) p ORDER BY p",
        [user, sibling],
      )
    ).rows;
  it(
    "charges a delivered question once despite replays, rejects other sources and preserves prior readers",
    () =>
      isolated(async () => {
        await startQuota();
        const prior = await installedBalances();
        const exposed = await db.query(
          "SELECT p.proname FROM pg_proc p CROSS JOIN unnest(ARRAY['anon','authenticated','service_role']) actor WHERE p.pronamespace='billing'::regnamespace AND p.proname IN ('package_question_fingerprint','package_hold_cycle','package_check_question','package_reserve_question','package_question_attempt','package_settle_question','package_question_delivery') AND has_function_privilege(actor,p.oid,'EXECUTE')",
        );
        expect(exposed.rows).toEqual([]);
        const id = randomUUID();
        expect(await hold(id)).toMatchObject({ allowed: true });
        expect(await hold(id)).toMatchObject({ allowed: false, status: "in_progress" });
        await expect(
          questionCall(
            "reserve_question($1,$1,'academic','AC-FUTURE','first','en',$2,repeat('c',64))",
            [user, id],
          ),
        ).rejects.toThrow("ASSISTANT_REQUEST_CONFLICT");
        expect(await usage()).toEqual([{ used: 0, reserved: 1, unit_limit: 20 }]);
        await expect(settle(id)).rejects.toThrow("ASSISTANT_NO_SUCCESSFUL_ATTEMPT");
        await simulateAnswer(id);
        for (const empty of [
          {},
          { proof: [{ lessonId: "first" }] },
          { status: 200, body: { answer: "  \t\n" } },
          { status: 503, body: { answer: "Unavailable" } },
          { status: 200, body: { answer: "No", answerGrounding: "insufficient" } },
        ]) {
          await expect(settle(id, "answered", empty)).rejects.toThrow("ASSISTANT_ANSWER_REQUIRED");
        }
        expect(await usage()).toEqual([{ used: 0, reserved: 1, unit_limit: 20 }]);
        await expect(
          settle(id, "answered", {
            ...validAnswer,
            proof: [{ lessonId: "first" }, { lessonId: "hidden" }],
          }),
        ).rejects.toThrow("ASSISTANT_PROOF_ACCESS_DENIED");
        for (const replay of [false, true])
          expect(await settle(id)).toEqual({ status: "settled", charged_units: 1, replay });
        expect(await receive(id)).toEqual(validAnswer);
        await expect(receive(id, sibling)).rejects.toThrow("ASSISTANT_REQUEST_UNAVAILABLE");
        expect(await hold(id)).toEqual({ allowed: false, status: "replay", replay: true });
        expect(await usage()).toEqual([{ used: 1, reserved: 0, unit_limit: 20 }]);
        expect(await questionSources()).toMatchObject([{ remaining: 19 }]);
        expect(await currentReaders()).toEqual(previousReaders);
        expect(await installedBalances()).toEqual(prior);
        await expect(isolated(() => db.exec(read("questions.rollback")))).rejects.toThrow(
          "PRESERVE_QUESTION_HISTORY",
        );
      }),
    20000,
  );
  it(
    "keeps a late success and failure from consuming or releasing the replacement hold",
    () =>
      isolated(async () => {
        await startQuota();
        const late = randomUUID(),
          fresh = randomUUID();
        expect(await hold(late)).toMatchObject({ allowed: true });
        await simulateAnswer(late);
        await db.query(
          "UPDATE billing.assistant_requests SET lease_until=now()-interval '1 second' WHERE user_id=$1 AND request_id=$2",
          [user, late],
        );
        await db.query("SELECT billing.assistant_expire_requests($1)", [user]);
        expect(await usage()).toEqual([{ used: 0, reserved: 0, unit_limit: 20 }]);
        expect(await hold(late)).toMatchObject({ allowed: false, replay: true, status: "expired" });
        expect(await hold(fresh)).toMatchObject({ allowed: true });
        for (const outcome of ["answered", "system_failure"])
          expect(await settle(late, outcome)).toMatchObject({ replay: true, charged_units: 0 });
        await expect(receive(late)).rejects.toThrow("ASSISTANT_REQUEST_UNAVAILABLE");
        expect(await usage()).toEqual([{ used: 0, reserved: 1, unit_limit: 20 }]);
        await simulateAnswer(fresh);
        for (const replay of [false, true])
          expect(await settle(fresh)).toMatchObject({ charged_units: 1, replay });
        expect(await usage()).toEqual([{ used: 1, reserved: 0, unit_limit: 20 }]);
      }),
    20000,
  );
  it(
    "protects the same cycle across a rescheduled start, failure and free campaign",
    () =>
      isolated(async () => {
        await startQuota();
        const a = randomUUID(),
          b = randomUUID();
        await hold(a);
        await simulateAnswer(a);
        await settle(a);
        const [source] = await questionSources();
        await db.query(
          "UPDATE billing.assistant_allowance_periods SET starts_at=starts_at-interval '1 day',ends_at=ends_at-interval '1 day' WHERE user_id=$1",
          [user],
        );
        expect(await hold(b)).toMatchObject({ allowed: true });
        expect(await usage()).toEqual([{ used: 1, reserved: 1, unit_limit: 20 }]);
        expect(
          (
            await db.query(
              "SELECT starts_at,ends_at FROM billing.assistant_allowance_periods WHERE user_id=$1",
              [user],
            )
          ).rows,
        ).toEqual([{ starts_at: source.anchor, ends_at: source.valid_until }]);
        await simulateAnswer(b);
        const legacyFinish = (request: string) =>
          asService(
            "SELECT public.settle_assistant_question($1,$2,repeat('b',64),'answered','{}'::jsonb) AS v",
            [user, request],
          );
        await expect(legacyFinish(b)).rejects.toThrow("ASSISTANT_REQUEST_CONFLICT");
        expect(await usage()).toEqual([{ used: 1, reserved: 1, unit_limit: 20 }]);
        await db.exec(
          "INSERT INTO billing.free_access_windows(title,targets,starts_at,ends_at,enabled,assistant_questions) VALUES('Open',ARRAY['line:academic'],now()-interval '1 hour',now()+interval '1 day',true,2)",
        );
        await expect(legacyFinish(a)).rejects.toThrow("ASSISTANT_REQUEST_CONFLICT");
        await expect(
          asService("SELECT public.assistant_question_delivery($1,$2,repeat('b',64)) AS v", [
            user,
            a,
          ]),
        ).rejects.toThrow("ASSISTANT_REQUEST_CONFLICT");
        await expect(
          asService(
            "SELECT public.reserve_assistant_question($1,'academic','AC-FUTURE','first','en',NULL,$2,repeat('b',64)) AS v",
            [user, a],
          ),
        ).rejects.toThrow("ASSISTANT_REQUEST_CONFLICT");
        expect(await receive(a)).toEqual(validAnswer);
        expect(await settle(a)).toMatchObject({ charged_units: 1, replay: true });
        await expect(settle(b)).rejects.toThrow("ASSISTANT_ACCESS_DENIED");
        expect(await settle(b, "system_failure")).toMatchObject({ charged_units: 0 });
        expect(await hold(randomUUID())).toMatchObject({
          allowed: false,
          status: "campaign_first",
        });
        expect(await usage()).toEqual([{ used: 1, reserved: 0, unit_limit: 20 }]);
      }),
    20000,
  );
  it(
    "keeps the general assistant independent of locked lessons and disallows private citations",
    () =>
      isolated(async () => {
        await academicLesson();
        await activate(await confirm([await seed([])]));
        const id = randomUUID();
        await expect(hold(id)).rejects.toThrow("ASSISTANT_ACCESS_DENIED");
        expect(await hold(id, "general", null, null)).toMatchObject({ allowed: true });
        await simulateAnswer(id);
        await expect(
          settle(id, "answered", { ...validAnswer, proof: [{ lessonId: "first" }] }),
        ).rejects.toThrow("ASSISTANT_PROOF_ACCESS_DENIED");
        expect(await settle(id)).toMatchObject({ charged_units: 1 });
        expect(await receive(id)).toEqual(validAnswer);
        expect(await canRead()).toBe(false);
      }),
    20000,
  );
  it(
    "ties an AI answer to every cited lesson and the reserved question source",
    () =>
      isolated(async () => {
        const [own, other] = (
          await db.query<{ path_id: string; lesson_id: string }>(
            "SELECT path_id,min(lesson_id) AS lesson_id FROM billing.commerce_lesson_catalog WHERE NOT billing.assistant_free_lesson(lesson_id) GROUP BY path_id ORDER BY path_id LIMIT 2",
          )
        ).rows;
        await activate(await confirm([await seed([], ["ai:" + own.path_id])]));
        await activate(await confirm([await seed([])]));
        const id = randomUUID();
        expect(await hold(id, "ai", "ai", own.lesson_id)).toMatchObject({ allowed: true });
        await simulateAnswer(id);
        await expect(settle(id)).rejects.toThrow("ASSISTANT_PROOF_REQUIRED");
        const evidence = { ...validAnswer, proof: [{ lessonId: own.lesson_id }] };
        await expect(
          settle(id, "answered", {
            ...validAnswer,
            proof: [...evidence.proof, { lessonId: other.lesson_id }],
          }),
        ).rejects.toThrow("ASSISTANT_PROOF_ACCESS_DENIED");
        expect(await settle(id, "answered", evidence)).toMatchObject({ charged_units: 1 });
        expect(await receive(id)).toEqual(evidence);
        expect(await usage()).toEqual([{ used: 1, reserved: 0, unit_limit: 20 }]);
      }),
    20000,
  );
  it(
    "requires every source again at delivery even after charging a valid academic answer",
    () =>
      isolated(async () => {
        await startQuota();
        await db.exec(
          "INSERT INTO curriculum_private.lessons VALUES('academic','AC-FUTURE',repeat('a',64),'ref','en')",
        );
        const request = randomUUID();
        expect(await hold(request)).toMatchObject({ allowed: true });
        await simulateAnswer(request);
        const packet = {
          ...validAnswer,
          proof: [{ lesson_id: "ref", course_id: "AC-FUTURE", locale: "en" }],
        };
        expect(await settle(request, "answered", packet)).toMatchObject({ charged_units: 1 });
        expect(await receive(request)).toEqual(packet);
        await db.exec(
          "INSERT INTO curriculum_private.versions VALUES('academic','AC-FUTURE',repeat('c',64)); INSERT INTO curriculum_private.lessons VALUES('academic','AC-FUTURE',repeat('c',64),'first','en'); UPDATE curriculum_private.courses SET active_version=repeat('c',64) WHERE area='academic' AND id='AC-FUTURE'",
        );
        expect(await canRead()).toBe(true);
        await expect(receive(request)).rejects.toThrow("ASSISTANT_PROOF_ACCESS_DENIED");
        await db.exec(
          "INSERT INTO curriculum_private.password_locks(area,course) VALUES('academic','AC-FUTURE')",
        );
        await expect(receive(request)).rejects.toThrow("ASSISTANT_ACCESS_DENIED");
        expect(await usage()).toEqual([{ used: 1, reserved: 0, unit_limit: 20 }]);
      }),
    20000,
  );
  it(
    "drops the answer with the existing 24-hour cache without issuing a second question",
    () =>
      isolated(async () => {
        await startQuota();
        const id = randomUUID();
        expect(await hold(id)).toMatchObject({ allowed: true });
        await simulateAnswer(id);
        expect(await settle(id)).toMatchObject({ charged_units: 1 });
        await db.query(
          "UPDATE billing.assistant_requests SET settled_at=now()-interval '25 hours' WHERE user_id=$1 AND request_id=$2",
          [user, id],
        );
        await expect(receive(id)).rejects.toThrow("ASSISTANT_REQUEST_UNAVAILABLE");
        await asService("SELECT public.prune_assistant_response_cache(10) v", []);
        expect(
          (
            await db.query(
              "SELECT response,charged_units FROM billing.assistant_requests WHERE user_id=$1 AND request_id=$2",
              [user, id],
            )
          ).rows,
        ).toEqual([{ response: null, charged_units: 1 }]);
        expect(await hold(id)).toMatchObject({
          allowed: false,
          replay: true,
          status: "replay_expired",
        });
        expect(await usage()).toEqual([{ used: 1, reserved: 0, unit_limit: 20 }]);
      }),
    20000,
  );
  // Exercise the installed reservation and settlement path in the disposable database.
  // A real campaign pays for these questions, never a second copy of the package quota.
  const asService = async (sql: string, args: unknown[]) => {
    await db.exec("SAVEPOINT package_service_rpc");
    try {
      await db.query(
        "SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role','service_role',true),set_config('request.jwt.claim.aal','aal1',true)",
        [user],
      );
      await db.exec("SET LOCAL ROLE service_role");
      const { rows } = await db.query<{ v: unknown }>(sql, args);
      await db.exec("RESET ROLE; RELEASE SAVEPOINT package_service_rpc");
      return rows[0].v;
    } catch (error) {
      await db.exec(
        "ROLLBACK TO SAVEPOINT package_service_rpc; RELEASE SAVEPOINT package_service_rpc",
      );
      throw error;
    }
  };
  it(
    "uses the existing free question once, returns a failed reservation and never doubles the learner's balance",
    () =>
      isolated(async () => {
        await academicLesson();
        await activate(await confirm([await seed(["academic"])]));
        const id = randomUUID();
        await db.query(
          `INSERT INTO billing.free_access_windows(id,title,targets,starts_at,ends_at,enabled,assistant_questions,created_at,updated_at)
 VALUES ($1,'Questions',ARRAY['line:academic'],now()-interval '1 hour',now()+interval '1 day',true,2,now()-interval '1 hour',now()-interval '1 hour')`,
          [id],
        );
        const kept = await periods();
        expect(kept.filter((p) => p.questions > 0)).toMatchObject([
          { paused: true, questions: 20 },
        ]);
        const create = (request: string) =>
          asService(
            "SELECT public.reserve_assistant_question($1,'academic','AC-FUTURE','first','en',NULL,$2,repeat('b',64)) v",
            [user, request],
          );
        const finish = (request: string, outcome: string) =>
          asService(
            "SELECT public.settle_assistant_question($1,$2,repeat('b',64),$3,'{}'::jsonb) v",
            [user, request, outcome],
          );
        const ledger = async () =>
          (
            await db.query(
              "SELECT source_key,used,reserved,unit_limit FROM billing.assistant_allowance_periods WHERE user_id=$1 AND source_key=$2",
              [user, "free-window:" + id],
            )
          ).rows;
        const failed = randomUUID(),
          answered = randomUUID(),
          attempt = randomUUID();
        expect(await create(failed)).toMatchObject({ allowed: true });
        expect(await finish(failed, "system_failure")).toMatchObject({ charged_units: 0 });
        expect(await ledger()).toEqual([
          { source_key: "free-window:" + id, used: 0, reserved: 0, unit_limit: 2 },
        ]);
        expect(await create(answered)).toMatchObject({ allowed: true });
        expect(await create(answered)).toMatchObject({ allowed: false, status: "in_progress" });
        expect(await ledger()).toEqual([
          { source_key: "free-window:" + id, used: 0, reserved: 1, unit_limit: 2 },
        ]);
        for (const status of ["started", "succeeded"]) {
          expect(
            await asService(
              "SELECT public.assistant_question_provider_attempt($1,$2,repeat('b',64),'synthetic',$3,$4) v",
              [user, answered, attempt, status],
            ),
          ).toEqual({ ok: true });
        }
        for (const replay of [false, true]) {
          expect(await finish(answered, "answered")).toMatchObject({ charged_units: 1, replay });
        }
        expect(await ledger()).toEqual([
          { source_key: "free-window:" + id, used: 1, reserved: 0, unit_limit: 2 },
        ]);
        expect(await questionSources()).toMatchObject([{ origin: "campaign", remaining: 1 }]);
        expect(await periods()).toEqual(kept);
      }),
    20000,
  );
  it(
    "checks AI consent separately from the child's valid lesson access",
    () =>
      isolated(async () => {
        const profile = await childPlan();
        const permitted = async () =>
          (
            await db.query<{ ok: boolean }>(
              "SELECT (billing.kids_ai_consent_state($1,$2)->>'allowed')::boolean AS ok",
              [user, profile],
            )
          ).rows[0].ok;
        const open = () => canRead(user, profile, "kids", "K-ONE");
        expect(await open()).toBe(true);
        expect(await permitted()).toBe(false);
        const questions = () => questionSources(user, profile, "kids", "K-ONE");
        expect(await questions()).toEqual([]);
        const { notice, rows, event } = await allowAssistant(db, profile);
        expect(await permitted()).toBe(true);
        expect(await questions()).toMatchObject([{ origin: "package", remaining: 20 }]);
        const ask = (id: string) => hold(id, "kids", "K-ONE", "first", profile);
        const first = randomUUID(),
          pending = randomUUID(),
          inFlight = randomUUID();
        expect(await ask(first)).toMatchObject({ allowed: true });
        await simulateAnswer(first);
        expect(await settle(first)).toMatchObject({ charged_units: 1 });
        expect(await receive(first)).toEqual(validAnswer);
        expect(await ask(pending)).toMatchObject({ allowed: true });
        expect(await ask(inFlight)).toMatchObject({ allowed: true });
        await simulateAnswer(inFlight);
        const before = await periods(user, profile);
        await db.query("SELECT public.kids_parent_withdraw_ai_consent($1,$2,$3)", [
          profile,
          event,
          randomUUID(),
        ]);
        expect(await permitted()).toBe(false);
        expect(await open()).toBe(true);
        expect(await questions()).toEqual([]);
        expect(await periods(user, profile)).toEqual(before);
        await expect(record(pending, randomUUID(), "started")).rejects.toThrow(
          "ASSISTANT_AI_CONSENT_REQUIRED",
        );
        await expect(settle(inFlight)).rejects.toThrow("ASSISTANT_AI_CONSENT_REQUIRED");
        await expect(receive(first)).rejects.toThrow("ASSISTANT_AI_CONSENT_REQUIRED");
        await expect(ask(first)).rejects.toThrow("ASSISTANT_AI_CONSENT_REQUIRED");
        for (const key of [pending, inFlight])
          expect(await settle(key, "system_failure")).toMatchObject({ charged_units: 0 });
        expect(await usage()).toEqual([{ used: 1, reserved: 0, unit_limit: 20 }]);
        await db.query(
          "SELECT public.kids_parent_accept_ai_consent($1,$2,'en',$3,$4,true,(billing.kids_ai_consent_state($5,$1)->>'current_event_id')::uuid)",
          [profile, notice, rows[0].hash, randomUUID(), user],
        );
        expect(await permitted()).toBe(true);
        expect(await questions()).toMatchObject([{ origin: "package", remaining: 19 }]);
        await expect(receive(first)).rejects.toThrow("ASSISTANT_AI_CONSENT_CHANGED");
      }),
    20000,
  );
  function memberReader(
    people: { id: string; name: string }[] = [{ id: user, name: "Parent" }],
    actor: string = user,
  ) {
    return membershipsForSession(isolatedMemberships(db), actor, people, {}, true);
  }
  it(
    "keeps a parent and child separate across reload, replay and withdrawal",
    () =>
      isolated(async () => {
        const child = await childPlan();
        await activate(await confirm([await seed(["technical"])]));
        await confirm([await seed(["academic"])]);
        const roster = [
          { id: user, name: "Parent" },
          { id: child, name: "Child" },
          { id: sibling, name: "Other" },
        ];
        const family = memberReader(roster);
        const view = await family.read("en");
        expect(view.groups.map((p) => p.name)).toEqual(["Parent", "Child"]);
        const pending = view.groups[0].items.find((i) => !i.active)!;
        expect(pending.active).toBe(false);
        expect(pending).not.toHaveProperty("timing");
        expect(pending).not.toHaveProperty("balance");
        expect(pending).not.toHaveProperty("stop");
        const liveView = await membershipsForSession(
          isolatedMemberships(db),
          user,
          roster,
          {},
        ).read("en");
        expect(liveView.groups[0].items).toHaveLength(1);
        const direct = accountView(await sessionView(db, user), user, "en");
        expect(direct.groups.map((g) => g.name)).toEqual(["Myself", "Synthetic"]);
        expect(direct.groups.map((g) => g.items.length)).toEqual([1, 1]);
        expect(JSON.stringify(direct)).not.toContain(child);
        expect(accountView(await sessionView(db, sibling), sibling, "en").groups).toEqual([]);
        expect(JSON.stringify(view.groups)).not.toContain(child);
        for (const line of await selected())
          expect(JSON.stringify(view.groups)).not.toContain(line.source_line);
        const plan = view.groups[1].items[0];
        if (!plan.active || !plan.accept) throw new Error("Expected child offer");
        const enable = {
          ref: plan.ref,
          decision: "accept",
          actionKey: plan.accept.key,
          requestId: randomUUID(),
        };
        const stranger = memberReader(roster, sibling);
        expect((await stranger.read("en")).groups).toEqual([]);
        await expect(isolated(() => stranger.change(enable))).rejects.toThrow(
          "RENEWAL_UNAVAILABLE",
        );
        expect(await family.change(enable)).toBe(1);
        const active = (await family.read("en")).groups[1].items[0];
        if (!active.active || !active.stop) throw new Error("Expected stop");
        const stop = {
          ref: active.ref,
          decision: "stop",
          actionKey: active.stop,
          requestId: randomUUID(),
        };
        const parent = view.groups[0].items.find((x) => x.active)!;
        expect(await family.change(stop)).toBe(2);
        expect(await family.change(stop)).toBe(2);
        await expect(isolated(() => family.change({ ...stop, ref: parent.ref }))).rejects.toThrow(
          "REQUEST_CHANGED",
        );
        await expect(
          isolated(() => family.change({ ...stop, requestId: randomUUID() })),
        ).rejects.toThrow("STALE_RENEWAL");
        expect(
          (await db.query("SELECT count(*)::int AS n FROM billing.package_renewal_events")).rows[0],
        ).toEqual({ n: 2 });
        const reloaded = await memberReader(roster).read("en");
        expect(reloaded.groups[0]).toEqual(view.groups[0]);
        const stopped = reloaded.groups[1].items[0];
        if (!stopped.active || !stopped.accept) throw new Error("Expected fresh offer");
        expect(stopped.timing.rights).toEqual(active.timing.rights);
        expect(stopped.timing.renewal.state).toBe("stopped");
        expect(stopped.accept.amountMinor).toBe(plan.accept.amountMinor);
        expect(
          await family.change({
            ...enable,
            requestId: randomUUID(),
            actionKey: stopped.accept.key,
          }),
        ).toBe(3);
        expect(await family.change(stop)).toBe(2);
        expect((await schedule(user, child))[0].state).toBe("confirmed");
        await db.query("SELECT public.kids_parent_withdraw_consent($1)", [child]);
        const afterWithdrawal = await sessionView(db, user);
        expect(JSON.stringify(afterWithdrawal)).not.toContain("Synthetic");
        expect(accountView(afterWithdrawal, user, "en").groups).toHaveLength(1);
        const hidden = await memberReader().read("en");
        expect(hidden.groups.map((g) => g.name)).toEqual(["Parent"]);
        expect((await family.read("en")).groups).toEqual(hidden.groups);
        expect(hidden.previous).toHaveLength(1);
        const [prior] = hidden.previous!;
        expect(Object.keys(prior).sort()).toEqual(["approvedAt", "ref", "stop"]);
        expect(JSON.stringify(hidden)).not.toContain(child);
        const remove = {
          ref: prior.ref,
          actionKey: prior.stop,
          decision: "stop",
          requestId: randomUUID(),
        };
        await expect(isolated(() => stranger.change(remove))).rejects.toThrow(
          "RENEWAL_UNAVAILABLE",
        );
        await expect(
          isolated(() => family.change({ ...remove, decision: "accept" })),
        ).rejects.toThrow("STALE_RENEWAL");
        expect(await family.change(remove)).toBe(4);
        expect(await family.change(remove)).toBe(4);
        expect((await memberReader().read("en")).previous).toEqual([]);
        expect(await periods(user, child)).toEqual([]);
      }),
    30000,
  );
  it(
    "rejects an obsolete offer and never takes the buyer or terms from the button",
    () =>
      isolated(async () => {
        const item = await seed(["ai"]);
        await activate(await confirm([item]));
        const account = memberReader();
        const plan = (await account.read("en")).groups[0].items[0];
        if (!plan.active || !plan.accept) throw new Error("Expected offer");
        const command = {
          ref: plan.ref,
          actionKey: plan.accept.key,
          decision: "accept",
          requestId: randomUUID(),
        };
        await expect(account.change({ ...command, amountMinor: 1 })).rejects.toThrow();
        await expect(account.change({ ...command, buyer: sibling })).rejects.toThrow();
        await activate(await confirm([item]));
        await expect(isolated(() => account.change(command))).rejects.toThrow("STALE_RENEWAL");
        expect((await schedule()).every((s) => s.state === "needsConsent")).toBe(true);
        const fresh = (await account.read("en")).groups[0].items.find((p) => p.ref === plan.ref)!;
        if (!fresh.active || !fresh.accept) throw new Error("Expected changed offer");
        expect(fresh.accept.due).toBeGreaterThan(plan.accept.due);
        expect(fresh.accept.key).not.toBe(plan.accept.key);
      }),
    20000,
  );
  it(
    "reads reservations, delivery, release and frozen credit from the same ledger without allocating rows",
    () =>
      isolated(async () => {
        await startQuota();
        const remaining = async () => {
          const row = (await memberReader().read("en")).groups[0].items[0];
          if (!row.active) throw new Error("Expected credit");
          return row.balance;
        };
        expect(await remaining()).toMatchObject({
          used: 0,
          reserved: 0,
          remaining: 20,
          status: "active",
        });
        expect(await usage()).toEqual([]);
        const id = randomUUID();
        await hold(id);
        expect(await remaining()).toMatchObject({ used: 0, reserved: 1, remaining: 19 });
        await simulateAnswer(id);
        await settle(id);
        expect(await remaining()).toMatchObject({ used: 1, reserved: 0, remaining: 19 });
        const cancelled = randomUUID();
        await hold(cancelled);
        expect(await remaining()).toMatchObject({ used: 1, reserved: 1, remaining: 18 });
        await settle(cancelled, "system_failure");
        expect(await remaining()).toMatchObject({ used: 1, reserved: 0, remaining: 19 });
        await db.exec(
          "INSERT INTO billing.free_access_windows(title,targets,starts_at,ends_at,enabled,assistant_questions) VALUES('Account freeze',ARRAY['line:academic'],now()-interval '1 hour',now()+interval '1 day',true,2)",
        );
        expect(await remaining()).toMatchObject({
          used: 1,
          reserved: 0,
          remaining: 19,
          status: "paused",
        });
        expect(await usage()).toEqual([{ used: 1, reserved: 0, unit_limit: 20 }]);
      }),
    20000,
  );
  it(
    "defers the second allowance exactly at a database cycle boundary and shields permanent rights",
    () =>
      isolated(async () => {
        const row = await seed(["ai"], [], "schedule", [packagePrice("EGP", "year", "500")]);
        await activate(await confirm([row]));
        await activate(await confirm([await seed([], [tech])]));
        await db.query(
          `INSERT INTO billing.free_access_windows(title,targets,starts_at,ends_at,enabled,assistant_questions)
 SELECT 'At boundary',ARRAY['line:ai'],ends_at,ends_at+interval '10 days',true,2
 FROM billing.package_periods($1,$1) WHERE questions>0 AND cycle=1`,
          [user],
        );
        const parts = await readDates(null);
        const first = parts.find((r) => r.questions > 0 && r.cycle === 1)!;
        const second = parts.find((r) => r.cycle === 2)!;
        expect(second.starts_at!.getTime()).toBeGreaterThan(first.ends_at!.getTime());
        const view = await memberReader().read("en");
        const direct = accountView(await sessionView(db, user), user, "en");
        expect(direct.groups[0].items).toHaveLength(2);
        for (const r of direct.groups[0].items) {
          const original = view.groups[0].items.find((i) => i.ref === r.ref);
          if (!original?.active || !r.active) throw new Error("Expected active term");
          expect(r.timing).toEqual(original.timing);
          expect(r.balance).toEqual(original.balance);
          expect(r.accept).toBeNull();
          expect(r.stop).toBeNull();
        }
        const annual = view.groups[0].items.find((i) => i.term === "year")!;
        const permanent = view.groups[0].items.find((i) => i.term === "permanent")!;
        if (!annual.active || !permanent.active) throw new Error("Expected activated plans");
        expect(annual.timing.rights.find((r) => r.questions > 0)?.nextCycle).toBe(
          second.starts_at!.getTime(),
        );
        expect(permanent.timing.rights[0]).toMatchObject({ status: "permanent", ends: null });
        expect(permanent.accept).toBeNull();
        expect(permanent.stop).toBeNull();
        expect(permanent.balance).toBeNull();
        expect(
          (
            await db.query(
              "SELECT p.proname FROM pg_proc p CROSS JOIN unnest(ARRAY['anon','authenticated','service_role']) actor WHERE p.pronamespace='billing'::regnamespace AND p.proname IN ('package_membership_key','package_memberships','package_membership_change','package_previous_approvals') AND has_function_privilege(actor,p.oid,'EXECUTE')",
            )
          ).rows,
        ).toEqual([]);
      }),
    20000,
  );
  it(
    "shows only the requested account summary and reverses its reader without losing rights",
    () =>
      isolated(async () => {
        const install = readFileSync("drizzle/proposed/admin_account_summary.sql", "utf8");
        const rollback = readFileSync(
          "drizzle/proposed/admin_account_summary.rollback.sql",
          "utf8",
        );
        await db.exec(
          "ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS banned_until timestamptz, ADD COLUMN IF NOT EXISTS deleted_at timestamptz",
        );
        await db.exec(install);
        const lookup = async (email: string, actor = admin, aal = "aal2") => {
          await db.exec("SAVEPOINT summary_read");
          try {
            await db.query(
              "SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claim.aal',$2,true)",
              [actor, aal],
            );
            await db.exec("SET LOCAL ROLE authenticated");
            const r = await db.query<{ summary: unknown }>(
              "SELECT public.admin_account_summary($1) AS summary",
              [email],
            );
            return r.rows[0].summary;
          } finally {
            await db.exec("ROLLBACK TO SAVEPOINT summary_read; RELEASE SAVEPOINT summary_read");
          }
        };
        const email = "member@example.test";
        expect(await lookup("missing@example.test")).toBeNull();
        await expect(lookup(email, admin, "aal1")).rejects.toThrow("ADMIN_REQUIRED");
        await expect(lookup(email, user)).rejects.toThrow("ADMIN_REQUIRED");
        const before = await lookup(email);
        expect(before).toMatchObject({ email, status: "registered", sources: expect.any(Array) });
        await activate(await confirm([await seed(["ai"])]));
        const result = await lookup(" MEMBER@example.test ");
        const { accountSummary } = await import("../../admin-account-summary.functions");
        const resultCard = accountSummary.parse(result);
        expect(resultCard.sources).toContainEqual(
          expect.objectContaining({
            kind: "package",
            product: "Selection",
            targets: ["ai"],
            child: false,
          }),
        );
        expect(resultCard.sources).toContainEqual(
          expect.objectContaining({ kind: "package", targets: ["questions:assistant"] }),
        );
        expect(resultCard.packagesLimited).toBe(false);
        await db.query("UPDATE auth.users SET banned_until=now()+interval '1 day' WHERE id=$1", [
          user,
        ]);
        expect(await lookup(email)).toMatchObject({ status: "blocked", packagesLimited: true });
        await db.query("UPDATE auth.users SET banned_until=NULL WHERE id=$1", [user]);
        await db.exec(rollback);
        await db.exec(install);
        expect(await lookup(email)).toEqual(result);
      }),
    30000,
  );
  it(
    "reads only activated memberships for the session and refuses guests and raw access",
    () =>
      isolated(async () => {
        const writes = async () =>
          (
            await db.query(
              "SELECT coalesce(sum(n_tup_ins+n_tup_upd+n_tup_del),0)::text AS changed FROM pg_stat_xact_user_tables WHERE schemaname IN ('billing','public')",
            )
          ).rows;
        const before = await writes();
        expect(accountView(await sessionView(db, user), user, "en").groups).toEqual([]);
        expect(await writes()).toEqual(before);
        await expect(sessionView(db, user, "anon")).rejects.toThrow(/permission denied/i);
        expect(
          (
            await db.query(
              "SELECT r FROM unnest(ARRAY['anon','authenticated','service_role']) r WHERE has_function_privilege(r,'billing.package_account_snapshot(uuid)','EXECUTE') OR (r<>'authenticated' AND has_function_privilege(r,'public.package_account_read()','EXECUTE'))",
            )
          ).rows,
        ).toEqual([]);
        const choice = await seed(["ai"]);
        const id = await confirm([choice]);
        expect(accountView(await sessionView(db, user), user, "en").groups).toEqual([]);
        await activate(id);
        const start = await writes();
        const raw = await sessionView(db, user);
        const view = accountView(raw, user, "en");
        expect(view.groups).toHaveLength(1);
        expect(view.groups[0].items).toHaveLength(1);
        expect(view.groups[0].items[0]).toMatchObject({
          name: "Selection",
          active: true,
          accept: null,
          stop: null,
        });
        const json = JSON.stringify(raw);
        for (const secret of [
          user,
          choice.packageId,
          id,
          (await selected())[0].source_line,
          "Trial",
        ])
          expect(json).not.toContain(secret);
        expect(json).not.toMatch(
          /"(document|buyer|beneficiaryId|packageId|revision|stop|accept|prices|source_line|scope_key|recipient_id|actionKey|description)"\s*:/,
        );
        const polluted = { ...JSON.parse(json), buyer: user };
        expect(() => accountView(polluted, user, "en")).toThrow("SUBSCRIPTIONS_UNAVAILABLE");
        expect(accountView(await sessionView(db, sibling), sibling, "en").groups).toEqual([]);
        expect(await writes()).toEqual(start);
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
      expect(
        (
          await db.query(
            "SELECT r FROM unnest(ARRAY['anon','authenticated','service_role']) r WHERE has_table_privilege(r,'billing.package_quotes','SELECT,INSERT,UPDATE,DELETE') OR has_function_privilege(r,'billing.accept_package_quote(uuid,uuid,text,uuid[])','EXECUTE')",
          )
        ).rows,
      ).toEqual([]);
      await db.exec(read("account.rollback"));
      expect(
        (
          await db.query(
            "SELECT to_regprocedure('public.package_account_read()') AS reader,to_regprocedure('billing.package_account_snapshot(uuid)') AS internal",
          )
        ).rows,
      ).toEqual([{ reader: null, internal: null }]);
      await db.exec(read("memberships.rollback"));
      await db.exec(read("questions.rollback"));
      await db.exec(read("access.rollback"));
      await db.exec(read("renewals.rollback"));
      await db.exec(read("balances.rollback"));
      await db.exec(read("pricing.rollback"));
      expect(
        (
          await db.query(
            "SELECT to_regclass('billing.package_quotes') AS quotes, to_regprocedure('billing.accept_package_quote(uuid,uuid,text,uuid[])') AS accept_quote",
          )
        ).rows,
      ).toEqual([{ quotes: null, accept_quote: null }]);
      await db.exec(read("selection.rollback"));
      await db.exec(read("editor.rollback"));
      expect(await currentReaders()).toEqual(previousReaders);
      expect(
        (await db.query("SELECT to_regclass('billing.package_selections') AS selections")).rows,
      ).toEqual([{ selections: null }]);
    }));
  it(
    "extends 0101 with the account reader alone and reverses it without losing admin drafts",
    () =>
      isolated(async () => {
        for (const layer of [
          "account",
          "memberships",
          "questions",
          "access",
          "renewals",
          "balances",
          "pricing",
          "selection",
          "editor",
        ]) {
          await db.exec(read(layer + ".rollback"));
        }
        const adminSql = readFileSync("drizzle/migrations/0101_package_editor.sql", "utf8");
        const [prefix] = read("editor").split("-- END PACKAGE ADMINISTRATION");
        expect(prefix.trim()).toBe(adminSql.trim());
        await db.exec(adminSql);
        const draft = await seed(["ai"], [], "draft");
        const listDrafts = () =>
          isolated(async () => {
            await db.query(
              "SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claim.aal','aal2',true)",
              [admin],
            );
            await db.exec("SET LOCAL ROLE authenticated");
            return (
              await db.query(
                "SELECT public.package_editor_command(jsonb_build_object('action','list')) AS drafts",
              )
            ).rows;
          });
        const saved = await listDrafts();
        expect(saved).toMatchObject([{ drafts: [{ packageId: draft.packageId, action: "save" }] }]);
        await db.query(accountInstallation().install);
        await isolated(exercisePackageRelease);
        await isolated(exerciseCardInstall);
        expect(await listDrafts()).toEqual(saved);
        expect(accountView(await sessionView(db, user), user, "en").groups).toEqual([]);
        await isolated(async () => {
          const id = await confirm([await seed(["ai"])]);
          await activate(id);
          expect(accountView(await sessionView(db, user), user, "en").groups).toHaveLength(1);
          expect(accountView(await sessionView(db, sibling), sibling, "en").groups).toEqual([]);
          await expect(isolated(() => db.exec(read("editor.extension.rollback")))).rejects.toThrow(
            "PRESERVE_PACKAGE_TERMS",
          );
          const granted = await periods();
          expect(granted).toHaveLength(2);
          await db.exec(read("account.rollback"));
          expect(await periods()).toEqual(granted);
        });
        for (const layer of [...accountLayers].reverse()) await db.exec(read(layer + ".rollback"));
        await db.exec(read("editor.extension.rollback"));
        expect(
          (
            await db.query(
              "SELECT to_regclass('billing.package_line_terms') AS terms, to_regprocedure('public.package_account_read()') AS reader",
            )
          ).rows,
        ).toEqual([{ terms: null, reader: null }]);
        expect(await listDrafts()).toEqual(saved);
        expect(await currentReaders()).toEqual(previousReaders);
      }),
    20000,
  );

  it(
    "returns only the billed child's course and keeps the sibling's paid term intact on replay",
    () =>
      isolated(async () => {
        await db.exec(read("month_order"));
        await db.exec(read("quote_route"));
        await db.exec(read("month_refunds"));
        await db.exec(read("stripe_risk"));
        await db.exec(read("stripe_return_review"));
        await db.exec(`GRANT EXECUTE ON FUNCTION
          public.package_bind_stripe(uuid,uuid,text,bigint,text),
          public.package_stripe_paid(uuid,uuid,text,text,text,text,bigint,text,timestamptz),
          public.package_stripe_adjust(uuid,uuid,text,text,text,text,bigint,text,timestamptz,jsonb)
          TO service_role;
          UPDATE billing.package_order_control SET enabled=true`);
        const first = await setupChild(db, user);
        const second = (
          await db.query<{ id: string }>(
            "SELECT public.kids_parent_create_consented_profile('Second','level-1',id,true) AS id FROM public.kids_consent_policies WHERE country_code='EG' AND version='synthetic'",
          )
        ).rows[0].id;
        const row = await seed([], ["curriculum:kids:K-ONE"], "schedule", [price]);
        const session = quotationsForSession(db, {
          buyer: user,
          recipients: [user, first, second],
          market: "EG",
        });
        const open = (id: string) => canRead(user, id, "kids", "K-ONE");
        const purchase = async (child: string, tag: string) => {
          const { quoteId, view } = await session.prepare([{ ...row, beneficiaryId: child }]);
          if (!view.ok || !quoteId) throw new Error("Expected a child course");
          expect(view.totalMinor).toBe(20000);
          await db.query(
            "SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claim.aal','aal1',true)",
            [user],
          );
          const order = (
            await db.query<{ id: string }>(
              "SELECT billing.prepare_package_month_order($1,'stripe',$2) AS id",
              [quoteId, randomUUID()],
            )
          ).rows[0].id;
          const at = (
            await db.query<{ t: string }>(
              "SELECT date_trunc('second',clock_timestamp())::text AS t",
            )
          ).rows[0].t;
          const checkout = "cs_live_" + tag;
          const sources = ["pi_" + tag, "ch_" + tag, view.totalMinor, at];
          expect(
            await asService("SELECT public.package_bind_stripe($1,$2,$3,$4,'EGP') AS v", [
              user,
              order,
              checkout,
              view.totalMinor,
            ]),
          ).toBe(true);
          expect(
            await asService(
              "SELECT public.package_stripe_paid($1,$2,$3,$4,$5,$6,$7,'EGP',$8) AS v",
              [user, order, checkout, "evt_" + tag, ...sources],
            ),
          ).toBe("confirmed");
          return { order, checkout, sources };
        };
        expect(await open(first)).toBe(false);
        expect(await open(second)).toBe(false);
        const paid = await purchase(first, "first");
        expect(await open(first)).toBe(true);
        expect(await open(second)).toBe(false);
        const siblingOrder = await purchase(second, "second");
        expect(siblingOrder.order).not.toBe(paid.order);
        await db.query("SELECT set_config('request.jwt.claim.role','authenticated',true)");
        const { notice, rows: policyRows } = await allowAssistant(db, first);
        await db.query("SELECT public.kids_parent_accept_ai_consent($1,$2,'en',$3,$4,true)", [
          second,
          notice,
          policyRows[0].hash,
          randomUUID(),
        ]);
        const credits = (id: string) => questionSources(user, id, "kids", "K-ONE");
        const question = randomUUID();
        expect(await hold(question, "kids", "K-ONE", "first", second)).toMatchObject({
          allowed: true,
        });
        await simulateAnswer(question);
        expect(await settle(question)).toMatchObject({ charged_units: 1 });
        const firstPool = await credits(first);
        const secondPool = await credits(second);
        expect(firstPool).toMatchObject([{ origin: "package", remaining: 20 }]);
        expect(secondPool).toMatchObject([{ origin: "package", remaining: 19 }]);
        expect(firstPool[0].source_key).not.toBe(secondPool[0].source_key);
        const original = await periods(user, first);
        const preserved = await periods(user, second);
        for (const rows of [original, preserved]) {
          expect(rows.some((r) => r.questions === 20)).toBe(true);
          expect(rows.some((r) => r.scope_key === "curriculum:kids:K-ONE")).toBe(true);
        }
        const checkSibling = async () => {
          expect(await open(second)).toBe(true);
          expect(await periods(user, second)).toEqual(preserved);
          expect(await credits(second)).toEqual(secondPool);
          expect(
            (
              await db.query(
                "SELECT source_line FROM billing.package_returned_lines WHERE order_id=$1",
                [siblingOrder.order],
              )
            ).rows,
          ).toEqual([]);
        };
        await checkSibling();
        const adjust = async (event: string, changes: { id: string; amount: number }[]) =>
          asService(
            "SELECT public.package_stripe_adjust($1,$2,$3,$4,$5,$6,$7,'EGP',$8,$9::jsonb) AS v",
            [
              user,
              paid.order,
              paid.checkout,
              event,
              ...paid.sources,
              JSON.stringify(changes.map((c) => ({ ...c, state: "refund" }))),
            ],
          );
        const part = { id: "re_part", amount: 5000 };
        expect(await adjust("evt_part", [part])).toBe("recorded");
        expect(await periods(user, first)).toEqual(original);
        expect(await credits(first)).toEqual(firstPool);
        expect(
          (
            await db.query(
              "SELECT source_line FROM billing.package_returned_lines WHERE order_id=$1",
              [paid.order],
            )
          ).rows,
        ).toEqual([]);
        expect(await open(first)).toBe(true);
        await checkSibling();
        const full = [part, { id: "re_rest", amount: 15000 }];
        for (const evt of ["evt_full", "evt_full", "evt_copy"]) {
          expect(await adjust(evt, full)).toBe("recorded");
          expect(await periods(user, first)).toEqual([]);
          expect(await credits(first)).toEqual([]);
          expect(
            (
              await db.query(
                "SELECT t.beneficiary FROM billing.package_returned_lines r JOIN billing.package_chosen_terms t USING (source_line) WHERE r.order_id=$1",
                [paid.order],
              )
            ).rows,
          ).toEqual([{ beneficiary: first }]);
          expect(await open(first)).toBe(false);
          await checkSibling();
          expect(
            (
              await db.query(
                "SELECT order_id,amount_minor::int AS amount FROM billing.commerce_refunds WHERE order_id IN ($1,$2) ORDER BY amount_minor",
                [paid.order, siblingOrder.order],
              )
            ).rows,
          ).toEqual([
            { order_id: paid.order, amount: 5000 },
            { order_id: paid.order, amount: 15000 },
          ]);
        }
      }),
    20000,
  );

  // One in-memory database per suite. No transfer, file upload or gateway request.
  const transferFixture = async () => {
    await db.exec(read("month_order"));
    await db.exec(read("month_refunds"));
    await db.exec(read("quote_route"));
    await db.exec(read("stripe_risk"));
    await db.query(read("account_manage"));
    await db.exec(read("receipt_review"));
    await db.exec(`GRANT EXECUTE ON FUNCTION public.package_transfer_order(uuid,text,uuid,jsonb) TO authenticated;
      UPDATE billing.package_order_control SET enabled=true;
      UPDATE billing.commerce_methods SET enabled=true,destination='synthetic',instructions='fixture' WHERE code='instapay'`);
    const act = async (who: string) => {
      await db.query(
        "SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claim.aal',$2,true)",
        [who, who === admin ? "aal2" : "aal1"],
      );
      await db.exec("SET LOCAL ROLE authenticated");
    };
    const command = async (action: string, data: Record<string, unknown>) => {
      const parsed = parseCommand({ action, data });
      await act(admin);
      const { rows } = await db.query<{ id: string }>(
        "SELECT public.commerce_command($1,$2::jsonb)->>'id' AS id",
        [parsed.action, JSON.stringify(parsed.data)],
      );
      await db.exec("RESET ROLE");
      expect(rows[0].id).toBeTruthy();
      return rows[0].id;
    };
    const fund = async (quoteId: string, amount: number) => {
      await act(user);
      const order = (
        await db.query<{ id: string }>(
          "SELECT public.package_transfer_order($1,'instapay',$2) AS id",
          [quoteId, randomUUID()],
        )
      ).rows[0].id;
      await db.exec("RESET ROLE");
      expect(
        await asService("SELECT public.commerce_receipt($1,'authorize',$2::jsonb)->>'id' AS v", [
          user,
          JSON.stringify({ order_id: order }),
        ]),
      ).toBe(order);
      const receipt = randomUUID();
      const evidence = {
        order_id: order,
        id: receipt,
        storage_path: order + "/" + receipt,
        mime: "image/png",
        size_bytes: 1024,
        digest: createHash("sha256").update(receipt).digest("hex"),
      };
      expect(
        await asService("SELECT public.commerce_receipt($1,'attach',$2::jsonb)->>'id' AS v", [
          user,
          JSON.stringify(evidence),
        ]),
      ).toBe(receipt);
      const {
        rows: [{ version }],
      } = await db.query<{ version: number }>(
        "SELECT review_version AS version FROM billing.commerce_orders WHERE id=$1",
        [order],
      );
      const payment = await command("confirm", {
        key: randomUUID(),
        transaction_reference: randomUUID(),
        funds_verified: true,
        method: "instapay",
        currency: "EGP",
        amount_minor: amount,
        received_at: new Date().toISOString(),
        allocations: [{ order_id: order, amount_minor: amount, review_version: version }],
      });
      return { order, payment };
    };
    return { act, command, fund };
  };

  it(
    "retains both purchased courses when a personal path rename fails and accepts a retry",
    () =>
      isolated(async () => {
        const { act, fund } = await transferFixture();
        const session = quotationsForSession(db, { buyer: user, market: "EG", recipients: [user] });
        const { quoteId, view } = await session.prepare([
          await seed([], [car]),
          await seed([], [tech]),
        ]);
        if (!quoteId || !view.ok) throw new Error("Missing course pair");
        expect(view.totalMinor).toBe(14000);
        const { order } = await fund(quoteId, 14000);
        const snapshot = async () =>
          (
            await db.query(
              "SELECT o.id,o.review_status,o.final_minor,a.source_line,a.evidence_id,a.activated_at FROM billing.commerce_orders o JOIN billing.package_activations a ON a.selection_id=o.package_selection_id WHERE o.user_id=$1 ORDER BY a.source_line",
              [user],
            )
          ).rows;
        const purchased = await snapshot();
        expect(purchased).toHaveLength(2);
        const rights = await periods();
        expect(rights.map((r) => r.scope_key).sort()).toEqual([car, tech].sort());
        const readAccount = async () => {
          await act(user);
          const { rows } = await db.query<{ payload: unknown }>(
            `SELECT public.package_account_manage('{"action":"read"}'::jsonb) AS payload`,
          );
          await db.exec("RESET ROLE");
          return managedAccountView(rows[0].payload, user, "ar-EG").groups[0].items;
        };
        const items = await readAccount();
        const item = items[0];
        if (!item.active) throw new Error("Missing paid course");
        expect(items.map((i) => (i.active ? i.path : undefined))).toEqual([null, null]);
        const rename = async (title: string) => {
          await act(user);
          const result = await db.query("SELECT public.package_account_manage($1::jsonb)", [
            JSON.stringify({ action: "rename", ref: item.ref, title, expectedPath: null }),
          ]);
          await db.exec("RESET ROLE");
          return result;
        };
        await expect(isolated(() => rename("م".repeat(49)))).rejects.toThrow("PATH_UNAVAILABLE");
        expect((await readAccount()).map((i) => (i.active ? i.path : undefined))).toEqual([
          null,
          null,
        ]);
        expect(await periods()).toEqual(rights);
        expect(await snapshot()).toEqual(purchased);
        await rename("مساري");
        expect((await readAccount()).map((i) => (i.active ? i.path : undefined))).toEqual([
          "مساري",
          "مساري",
        ]);
        expect(await periods()).toEqual(rights);
        expect(await snapshot()).toEqual(purchased);
        expect(
          (await db.query("SELECT id FROM billing.commerce_orders WHERE user_id=$1", [user])).rows,
        ).toEqual([{ id: order }]);
      }),
    20000,
  );

  it(
    "returns only the named paid line of a joint transfer for two children",
    () =>
      isolated(async () => {
        const { command, fund } = await transferFixture();
        const first = await setupChild(db, user);
        const second = (
          await db.query<{ id: string }>(
            "SELECT public.kids_parent_create_consented_profile('Second','level-1',id,true) AS id FROM public.kids_consent_policies WHERE country_code='EG' AND version='synthetic'",
          )
        ).rows[0].id;
        const { notice, rows } = await allowAssistant(db, first);
        await db.query("SELECT public.kids_parent_accept_ai_consent($1,$2,'en',$3,$4,true)", [
          second,
          notice,
          rows[0].hash,
          randomUUID(),
        ]);
        const make = async (id: string, rate: typeof price) => ({
          ...(await seed([], ["curriculum:kids:K-ONE"], "schedule", [rate])),
          beneficiaryId: id,
        });
        const choices = [
          await make(first, price),
          await make(second, packagePrice("EGP", "year", "900")),
        ];
        const session = quotationsForSession(db, {
          buyer: user,
          recipients: [user, first, second],
          market: "EG",
        });
        const { quoteId, view } = await session.prepare(choices);
        if (!quoteId || !view.ok) throw new Error("Missing siblings");
        expect(view.totalMinor).toBe(110000);
        const open = (id: string) => canRead(user, id, "kids", "K-ONE");
        const pools = (id: string) => questionSources(user, id, "kids", "K-ONE");
        expect(await open(first)).toBe(false);
        expect(await open(second)).toBe(false);
        const { order, payment } = await fund(quoteId, 110000);
        expect(await open(first)).toBe(true);
        expect(await open(second)).toBe(true);
        const childLine = (
          await db.query<{ line: string }>(
            "SELECT source_line AS line FROM billing.package_chosen_terms WHERE selection_id=$1 AND beneficiary=$2",
            [quoteId, first],
          )
        ).rows[0].line;
        const id = randomUUID();
        expect(await hold(id, "kids", "K-ONE", "first", second)).toMatchObject({ allowed: true });
        await simulateAnswer(id);
        expect(await settle(id)).toMatchObject({ charged_units: 1 });
        const paid = await periods(user, first);
        const preserved = await periods(user, second);
        const available = await pools(second);
        expect(available).toMatchObject([{ origin: "package", remaining: 19 }]);
        const check = async () => {
          expect(await open(second)).toBe(true);
          expect(await periods(user, second)).toEqual(preserved);
          expect(await pools(second)).toEqual(available);
          expect(
            (
              await db.query("SELECT review_status FROM billing.commerce_orders WHERE id=$1", [
                order,
              ])
            ).rows,
          ).toEqual([{ review_status: "confirmed" }]);
        };
        const request = (amount: number) => ({
          payment_id: payment,
          order_id: order,
          amount_minor: amount,
          reference: randomUUID(),
          reason: "Synthetic return",
          revoke_access: true,
          package_return_line: childLine,
          funds_verified: true,
          key: randomUUID(),
        });
        const returned = async () =>
          (
            await db.query(
              "SELECT source_line FROM billing.package_returned_lines WHERE order_id=$1",
              [order],
            )
          ).rows;
        await command("refund", request(5000));
        expect(await returned()).toEqual([]);
        expect(await open(first)).toBe(true);
        expect(await periods(user, first)).toEqual(paid);
        expect(await pools(first)).toMatchObject([{ remaining: 20 }]);
        await check();
        const rest = request(15000);
        const result = await command("refund", rest);
        expect(await command("refund", rest)).toBe(result);
        expect(await returned()).toEqual([{ source_line: childLine }]);
        expect(await open(first)).toBe(false);
        expect(await periods(user, first)).toEqual([]);
        expect(await pools(first)).toEqual([]);
        await check();
        expect(
          (
            await db.query(
              "SELECT count(*)::int AS n,sum(amount_minor)::int AS total FROM billing.commerce_refunds WHERE order_id=$1",
              [order],
            )
          ).rows,
        ).toEqual([{ n: 2, total: 20000 }]);
      }),
    20000,
  );
});
