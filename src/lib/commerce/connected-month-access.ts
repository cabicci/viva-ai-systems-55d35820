// Test-only transport for the native AI lesson gate and the question ledger.
import { randomBytes, randomUUID } from "node:crypto";
import { expect, vi } from "vitest";
import { aiLessonAccessExpiry, seconds } from "@/lib/ai-lesson-access.server";
import { PLAN_ENTITLEMENT_DEFAULTS } from "@/lib/billing/types";
import { getPath } from "@/lib/curriculum-data";
import { decideLessonGate } from "@/lib/entitlements";
import { selectIntroPrerequisiteLessons } from "@/lib/intro-prerequisite";
import { isLessonIncludedInTier, type BillingTier } from "@/lib/plan-entitlements";
import { questionBalance } from "../../../supabase/functions/_shared/assistant-question-contract";
import type { MonthLab } from "./connected-month-fixture";

const intro = "intro-m1-l1-what-is-ai";
const lesson = "creator-m1-l2-attention-economy";
const quota = PLAN_ENTITLEMENT_DEFAULTS.pro.assistantRuntimeGeneralMonthlyQuota;
type Subject = Parameters<typeof aiLessonAccessExpiry>[0];
type State = "closed" | "campaign" | "paid" | "paused";

async function one<T>(
  lab: MonthLab,
  sql: string,
  args: unknown[] = [],
  role?: "authenticated" | "service_role",
) {
  if (role) await lab.db.exec("SET LOCAL ROLE " + role);
  const { rows } = await lab.db.query<T>(sql, args);
  if (role) await lab.db.exec("RESET ROLE");
  expect(rows).toHaveLength(1);
  return rows[0];
}

async function access(lab: MonthLab, student: string, state: State, diagnose = false) {
  const verify = diagnose ? expect.soft : expect;
  await lab.actor(student);
  const snapshot = await one<{
    get_my_billing_access_tier: BillingTier;
    get_my_commercial_access: {
      ai_lifetime_access: boolean;
      ai_paid_line_access: boolean;
      ai_lesson_ids: string[];
    };
    get_my_free_access: { lesson_ids: string[] };
  }>(
    lab,
    "SELECT public.get_my_billing_access_tier(), public.get_my_commercial_access(), public.get_my_free_access()",
    [],
    "authenticated",
  );
  const { admin, clock } = await one<{ admin: boolean; clock: Date }>(
    lab,
    "SELECT billing.commercial_admin($1) AS admin, now() AS clock",
    [student],
  );
  expect(admin).toBe(false);
  const tier = snapshot.get_my_billing_access_tier;
  const commercial = snapshot.get_my_commercial_access;
  const free = snapshot.get_my_free_access.lesson_ids;
  // The paid lesson remains available while the offer pauses paid question usage.
  const paid = state === "paid" || state === "paused";
  verify(tier).toBe(paid ? "pro" : "free");
  verify(commercial.ai_lifetime_access).toBe(false);
  verify(commercial.ai_paid_line_access).toBe(paid);
  verify(commercial.ai_lesson_ids.includes(lesson)).toBe(paid);
  verify(free.includes(lesson)).toBe(state === "campaign" || state === "paused");

  // All three RPC responses come from this subject's SQL snapshot.
  const supabase = {
    rpc: async (name: keyof typeof snapshot) => ({ data: snapshot[name], error: null }),
  } as unknown as Subject["supabase"];
  const user = { userId: student, verifiedSecondFactor: false, supabase };
  const count = selectIntroPrerequisiteLessons(getPath("intro")?.modules ?? []).length;
  verify(count).toBeGreaterThan(0);
  // Model a completed intro on the page. Neither tested server path needs a progress query.
  const gate = (lessonId: string) =>
    decideLessonGate({
      lessonId,
      tier,
      isAdmin: admin,
      introTotal: count,
      introCompletedCount: count,
      freeLessonIds: free,
      entitledLessonIds: commercial.ai_lesson_ids,
    }).kind;
  // Read the lesson lease at this exact PostgreSQL snapshot, even on slow
  // runners. After COMMIT we use the new snapshot, not a simulated rollover.
  const now = vi.spyOn(Date, "now").mockReturnValue(clock.getTime());
  try {
    verify(gate(intro)).toBe("open");
    verify(await aiLessonAccessExpiry(user, intro)).toBeGreaterThan(seconds());
    verify(gate(lesson)).toBe(state === "closed" ? "paywall" : "open");
    const expiry = await aiLessonAccessExpiry(user, lesson);
    if (state === "closed") verify(expiry).toBe(0);
    else verify(expiry).toBeGreaterThan(seconds());
  } finally {
    now.mockRestore();
  }

  await lab.actor(student, true);
  const { card } = await one<{
    card: { card_id: string; admin_review: boolean; lessons: { entitled_lesson_ids: string[] } };
  }>(
    lab,
    "SELECT public.assistant_card_content_access($1,'creator') AS card",
    [student],
    "service_role",
  );
  const { decision, sources } = await one<{
    decision: { allowed: boolean; source?: string };
    sources: string[];
  }>(
    lab,
    `SELECT billing.evaluate_access($1,'lesson',$2) AS decision,
            ARRAY(SELECT source_key FROM billing.assistant_source_specs($1,'ai','ai',NULL,now())) AS sources`,
    [student, lesson],
  );
  const bridged = await one<{ verdict: { allowed: boolean }; snapshot: unknown }>(
    lab,
    "SELECT public.evaluate_access($1,'lesson',$2) AS verdict, public.get_entitlement_snapshot($1) AS snapshot",
    [student, lesson],
    "service_role",
  );
  expect(bridged.verdict).toEqual(decision);
  expect(bridged.snapshot).toBeTruthy();
  verify(decision.allowed).toBe(state !== "closed");
  if (state === "campaign") verify(decision.source).toBe("scheduled_free_access");
  verify(card).toMatchObject({ card_id: "creator", admin_review: false });
  verify(card.lessons.entitled_lesson_ids.includes(lesson)).toBe(state !== "closed");
  if (state !== "paid") verify(sources.some((key) => key.startsWith("commerce:"))).toBe(false);
  return sources;
}

async function balance(lab: MonthLab) {
  const { data } = await one<{ data: unknown }>(
    lab,
    "SELECT public.assistant_question_balance($1,'ai','ai',NULL) AS data",
    [lab.user],
    "service_role",
  );
  const result = questionBalance(data);
  expect(result).toMatchObject({ access_allowed: true, admin_review: false, unlimited: false });
  return result?.monthly_remaining;
}

function reserve(lab: MonthLab, request: string, fingerprint: string) {
  return one<{ result: { allowed: boolean; status: string; replay: boolean } }>(
    lab,
    "SELECT public.reserve_assistant_question($1,'ai','ai',$2,'ar-EG',NULL,$3,$4) AS result",
    [lab.user, lesson, request, fingerprint],
    "service_role",
  );
}

async function recordProviderAnswer(lab: MonthLab, request: string, fingerprint: string) {
  const attemptId = randomUUID();
  for (const state of ["started", "succeeded"]) {
    const { result } = await one<{ result: unknown }>(
      lab,
      "SELECT public.assistant_question_provider_attempt($1,$2,$3,'synthetic',$4,$5) AS result",
      [lab.user, request, fingerprint, attemptId, state],
      "service_role",
    );
    expect(result).toEqual({ ok: true });
  }
}

function settleAnswer(lab: MonthLab, request: string, fingerprint: string) {
  return one<{ result: unknown }>(
    lab,
    "SELECT public.settle_assistant_question($1,$2,$3,'answered',$4::jsonb) AS result",
    [lab.user, request, fingerprint, JSON.stringify({ proof: [{ lessonId: lesson }] })],
    "service_role",
  );
}

async function answer(lab: MonthLab, request: string, fingerprint: string) {
  await recordProviderAnswer(lab, request, fingerprint);
  for (const replay of [false, true]) {
    const settled = await settleAnswer(lab, request, fingerprint);
    expect(settled.result).toMatchObject({ status: "settled", charged_units: 1, replay });
  }
}

async function chargeOneQuestion(lab: MonthLab) {
  const request = randomUUID();
  const fingerprint = randomBytes(32).toString("hex");
  const reserved = await reserve(lab, request, fingerprint);
  expect(reserved.result).toMatchObject({ allowed: true, status: "reserved", replay: false });
  await answer(lab, request, fingerprint);
  return one<{
    source_key: string;
    unit_limit: number;
    used: number;
    reserved: number;
    charged_units: number;
  }>(
    lab,
    `SELECT p.source_key, p.unit_limit, p.used, p.reserved, r.charged_units
       FROM billing.assistant_requests r JOIN billing.assistant_allowance_periods p ON p.id=r.allowance_id
      WHERE r.request_id=$1 AND r.user_id=$2 AND p.user_id=r.user_id AND r.lesson=$3`,
    [request, lab.user, lesson],
  );
}

export async function spendOneQuestion(lab: MonthLab, source: string, units = quota) {
  await lab.actor(lab.user, true);
  expect(units).toBeGreaterThan(0);
  expect(await balance(lab)).toBe(units);
  const row = await chargeOneQuestion(lab);
  expect(row).toEqual({
    source_key: source,
    unit_limit: units,
    used: 1,
    reserved: 0,
    charged_units: 1,
  });
  expect(await balance(lab)).toBe(Number(units) - 1);
}

export async function expectPaidRemaining(lab: MonthLab, units: number) {
  await lab.actor(lab.user, true);
  try {
    expect(await balance(lab)).toBe(units);
  } finally {
    await lab.actor(lab.user);
  }
}

export async function checkExtendedOffer(lab: MonthLab, paid: string, free: string) {
  await lab.actor(lab.user, true);
  try {
    const label = (key: string) => (key === paid ? "paid" : key === free ? "offer" : "other");
    const { rows: sources } = await lab.db.query<{ source_key: string }>(
      "SELECT source_key FROM billing.assistant_source_specs($1,'ai','ai',NULL,now())",
      [lab.user],
    );
    const before = await balance(lab);
    const first = await chargeOneQuestion(lab);
    const remaining = await balance(lab);

    // An unfunded hold is valid for out-of-scope questions. An answer must not spend paid units.
    const request = randomUUID();
    const fingerprint = randomBytes(32).toString("hex");
    const { result } = await reserve(lab, request, fingerprint);
    const { rows: holds } = await lab.db.query<{ funding: string; source_key: string | null }>(
      `SELECT r.funding,p.source_key FROM billing.assistant_requests r
         LEFT JOIN billing.assistant_allowance_periods p ON p.id=r.allowance_id
        WHERE r.user_id=$1 AND r.request_id=$2`,
      [lab.user, request],
    );
    let outcome = result.status;
    if (result.allowed) {
      await lab.db.exec("SAVEPOINT extended_answer");
      try {
        await answer(lab, request, fingerprint);
        outcome = "charged";
      } catch (error) {
        await lab.db.exec("ROLLBACK TO SAVEPOINT extended_answer");
        if (!(error instanceof Error) || error.message !== "ASSISTANT_QUOTA_EXCEEDED") {
          throw error;
        }
        outcome = "quota_exceeded";
      } finally {
        await lab.db.exec("RELEASE SAVEPOINT extended_answer");
      }
    }
    const { rows: paidPeriods } = await lab.db.query(
      `SELECT source_key=$2 AS original,unit_limit,used,reserved
         FROM billing.assistant_allowance_periods
        WHERE user_id=$1 AND source_key LIKE 'commerce:%'`,
      [lab.user, paid],
    );
    const evidence = {
      sources: sources.map((s) => label(s.source_key)).sort(),
      before,
      first: { ...first, source_key: label(first.source_key) },
      remaining,
      reservation: result.status,
      replay: result.replay,
      holds: holds.map((h) => (h.source_key === null ? h.funding : label(h.source_key))),
      outcome,
      paidPeriods,
    };
    expect.soft(evidence, JSON.stringify(evidence)).toEqual({
      sources: ["offer"],
      before: 1,
      first: { source_key: "offer", unit_limit: 1, used: 1, reserved: 0, charged_units: 1 },
      remaining: 0,
      reservation: result.allowed ? "reserved" : "quota_exceeded",
      replay: false,
      holds: result.allowed ? ["unfunded"] : [],
      outcome: "quota_exceeded",
      paidPeriods: [{ original: true, unit_limit: quota, used: 1, reserved: 0 }],
    });
  } finally {
    await lab.actor(lab.user);
  }
}

export async function verifyReservedExtension(
  lab: MonthLab,
  paid: string,
  extend: () => Promise<void>,
) {
  const request = randomUUID();
  const fingerprint = randomBytes(32).toString("hex");
  const ledger = () =>
    one<{
      period: string;
      used: number;
      reserved: number;
      state: string;
      outcome: string | null;
      charged_units: number | null;
    }>(
      lab,
      `SELECT p.id AS period,p.used,p.reserved,r.state,r.outcome,r.charged_units
         FROM billing.assistant_allowance_periods p
         LEFT JOIN billing.assistant_requests r ON r.user_id=p.user_id AND r.allowance_id=p.id
           AND r.request_id=$3 AND r.funding='monthly'
        WHERE p.user_id=$1 AND p.source_key=$2`,
      [lab.user, paid, request],
    );
  await lab.actor(lab.user, true);
  try {
    const { result } = await reserve(lab, request, fingerprint);
    expect(result).toMatchObject({ allowed: true, status: "reserved", replay: false });
    const held = await ledger();
    expect(held).toMatchObject({ used: 0, reserved: 1, state: "reserved", charged_units: null });

    await extend();
    await lab.actor(lab.user, true);
    const { rows } = await lab.db.query(
      "SELECT 1 FROM billing.assistant_source_specs($1,'ai','ai',NULL,now()) WHERE source_key=$2",
      [lab.user, paid],
    );
    expect(rows).toHaveLength(0);
    await recordProviderAnswer(lab, request, fingerprint);
    await lab.db.exec("SAVEPOINT extended_settlement");
    try {
      await expect(settleAnswer(lab, request, fingerprint)).rejects.toThrow(
        "ASSISTANT_QUOTA_SOURCE_EXPIRED",
      );
    } finally {
      await lab.db.exec(
        "ROLLBACK TO SAVEPOINT extended_settlement; RELEASE SAVEPOINT extended_settlement",
      );
    }
    expect(await ledger()).toEqual(held);

    // The failed answer does not release its hold. Exercise explicit cleanup and its replay.
    for (const replay of [false, true]) {
      const settled = await one<{ result: unknown }>(
        lab,
        "SELECT public.settle_assistant_question($1,$2,$3,'system_failure','{}') AS result",
        [lab.user, request, fingerprint],
        "service_role",
      );
      expect(settled.result).toMatchObject({ status: "settled", charged_units: 0, replay });
      expect(await ledger()).toEqual({
        ...held,
        reserved: 0,
        state: "settled",
        outcome: "system_failure",
        charged_units: 0,
      });
    }
  } finally {
    await lab.actor(lab.user);
  }
}

async function isolated(lab: MonthLab, check: () => Promise<void>) {
  await lab.db.exec("SAVEPOINT connected_access");
  try {
    await check();
  } finally {
    await lab.db.exec("ROLLBACK TO SAVEPOINT connected_access; RELEASE SAVEPOINT connected_access");
    await lab.actor(lab.user);
  }
}

export async function verifyBefore(lab: MonthLab) {
  await isolated(lab, async () => {
    expect(isLessonIncludedInTier(lesson, "free")).toBe(false);
    expect(isLessonIncludedInTier(lesson, "pro")).toBe(true);
    const campaign = lab.campaignEnd !== null;
    const sources = await access(lab, lab.user, campaign ? "campaign" : "closed");
    expect(sources.some((key) => key.startsWith("free-window:"))).toBe(campaign);
  });
}

async function checkNoExtraTime(lab: MonthLab) {
  await lab.actor(lab.user, true);
  const row = await one<{ award: { awarded: number } }>(
    lab,
    "SELECT public.award_campaign_manual_time() AS award",
    [],
    "service_role",
  );
  expect(row.award.awarded).toBe(0);
  await lab.actor(lab.user);
}

export async function verifyAfter(lab: MonthLab, orderId: string) {
  let entitlement = "";
  await isolated(lab, async () => {
    // Inspect the original entitlement before simulating any boundary.
    const grant = await one<{ id: string; start_ok: boolean; end_ok: boolean; in_force: boolean }>(
      lab,
      `SELECT e.id, e.starts_at <= now() AND now() < e.ends_at AS in_force,
              e.starts_at = coalesce($3::timestamptz,o.confirmed_at) AS start_ok,
              e.ends_at = coalesce($3::timestamptz,o.confirmed_at) + interval '1 month' AS end_ok
         FROM billing.commerce_entitlements e
         JOIN billing.commerce_orders o ON o.id=e.order_id AND o.user_id=e.user_id
        WHERE e.order_id=$1 AND e.user_id=$2 AND e.revoked_at IS NULL AND e.package='pro'
          AND o.billing_interval='month' AND o.review_status='confirmed' AND o.final_minor>0`,
      [orderId, lab.user, lab.campaignEnd],
    );
    expect.soft(grant.start_ok, "Original entitlement start").toBe(true);
    expect.soft(grant.end_ok, "Original calendar month end").toBe(true);
    expect
      .soft(grant.in_force, "Entitlement in force before clock shift")
      .toBe(lab.campaignEnd === null);

    if (lab.campaignEnd !== null) {
      await checkNoExtraTime(lab);
      const window = await one<{ active: boolean }>(
        lab,
        `SELECT starts_at <= now() AND now() < ends_at AS active
           FROM billing.free_access_windows
          WHERE enabled AND 'platform'=ANY(targets) AND ends_at=$1`,
        [lab.campaignEnd],
      );
      expect.soft(window.active, "Free campaign still active").toBe(true);
      const before = await access(lab, lab.user, "campaign", true);
      expect(before).toHaveLength(2);
      expect(before).toContain("free:" + lab.user);
      const allowances = await lab.db.query<{ source: string; units: number }>(
        `SELECT source_key AS source, units
            FROM billing.assistant_source_specs($1,'ai','ai',NULL,now())
           ORDER BY source_key`,
        [lab.user],
      );
      expect(allowances.rows).toEqual(
        expect.arrayContaining([
          { source: "free:" + lab.user, units: 10 },
          { source: expect.stringMatching(/^free-window:/), units: 100 },
        ]),
      );
      expect(await balance(lab)).toBe(110);
    }
    entitlement = grant.id;
  });

  if (lab.campaignEnd !== null) {
    // PostgreSQL now() is constant inside each transaction. Observe the real
    // rollover in another transaction on this disposable in-memory DB.
    await new Promise((resolve) =>
      setTimeout(resolve, Math.max(0, Date.parse(lab.campaignEnd!) - Date.now() + 100)),
    );
    await lab.db.exec("COMMIT; BEGIN");
    await lab.actor(lab.user);
    await checkNoExtraTime(lab);
    const unchanged = await one<{ ok: boolean }>(
      lab,
      "SELECT starts_at=$2::timestamptz AND ends_at=starts_at + interval '1 month' AS ok FROM billing.commerce_entitlements WHERE id=$1",
      [entitlement, lab.campaignEnd],
    );
    expect(unchanged.ok).toBe(true);
  }

  await isolated(lab, async () => {
    const grant = { id: entitlement };
    const source = "commerce:" + grant.id;
    const sources = await access(lab, lab.user, "paid");
    expect(sources).toEqual([source]);
    await spendOneQuestion(lab, source);
    await access(lab, lab.other, "closed");
    await lab.actor(lab.user);

    await one(
      lab,
      `UPDATE billing.commerce_entitlements SET starts_at=now()-(ends_at-starts_at), ends_at=now()
        WHERE id=$1 RETURNING id`,
      [grant.id],
    );
    await access(lab, lab.user, "closed");
    await lab.db.exec("SAVEPOINT expired_question");
    try {
      await expect(reserve(lab, randomUUID(), randomBytes(32).toString("hex"))).rejects.toThrow(
        /ASSISTANT_ACCESS_DENIED/,
      );
    } finally {
      await lab.db.exec(
        "ROLLBACK TO SAVEPOINT expired_question; RELEASE SAVEPOINT expired_question",
      );
    }
  });
}

export async function verifyPausedMonth(lab: MonthLab, orderId: string): Promise<string> {
  expect(lab.campaignEnd).toBeNull();
  const { termId, start, originalEnd } = await lab.seedRemaining(orderId);
  const paid = "commerce:" + termId;

  // Include expired commerce periods so a second allowance cannot hide the first.
  // Its end follows the entitlement only after the post-offer balance read.
  const paidPeriod = (end: string | null) =>
    one(
      lab,
      `SELECT p.id,p.source_key,p.starts_at::text AS anchor,p.unit_limit,p.used,p.reserved,
              p.starts_at=e.starts_at AS anchored,
              p.ends_at=coalesce($3::timestamptz,e.ends_at) AS aligned,
              billing.paid_line_end(p.user_id,'ai',NULL)=e.ends_at AS paid_access
         FROM billing.assistant_allowance_periods p
         JOIN billing.commerce_entitlements e ON e.user_id=p.user_id AND e.id=$2 AND e.order_id=$4
        WHERE p.user_id=$1 AND p.source_key LIKE 'commerce:%'`,
      [lab.user, termId, end, orderId],
    );
  const award = async (awarded: number) => {
    await lab.actor(lab.user, true);
    const { result } = await one<{ result: unknown }>(
      lab,
      "SELECT public.award_campaign_manual_time() AS result",
      [],
      "service_role",
    );
    expect(result).toStrictEqual({ awarded });
    await lab.actor(lab.user);
  };

  expect(await access(lab, lab.user, "paid")).toEqual([paid]);
  await spendOneQuestion(lab, paid);
  const original = await paidPeriod(originalEnd);
  expect(original).toMatchObject({
    source_key: paid,
    unit_limit: quota,
    used: 1,
    reserved: 0,
    anchored: true,
    aligned: true,
    paid_access: true,
  });

  await lab.actor(lab.user);
  const { windowId, finish } = await lab.startBriefOffer(start);
  const offer = "free-window:" + windowId;
  expect(await access(lab, lab.user, "paused")).toEqual([offer]);
  await spendOneQuestion(lab, offer, 100);
  expect(await paidPeriod(originalEnd)).toEqual(original);
  await award(1);
  expect(await paidPeriod(originalEnd)).toEqual(original);

  await lab.finishBriefOffer(finish);
  await award(0);
  expect(await access(lab, lab.user, "paid")).toEqual([paid]);
  expect(await balance(lab)).toBe(Number(quota) - 1);
  expect(await paidPeriod(null)).toEqual(original);
  await lab.actor(lab.user);
  return lab.verifyCompensation(orderId, windowId, originalEnd);
}
