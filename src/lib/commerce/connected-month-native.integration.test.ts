// @vitest-environment node
import { readFileSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import type { PGlite } from "@electric-sql/pglite";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDatabase } from "./connected-month-database";
import { publicPriceCards, publishedOffers } from "./catalog/package-public-prices";
import { accountInstallation, accountLayers } from "./catalog/package-memberships.fixture";
import { quotationsForSession } from "./catalog/package-quotation.server";
import { parseCommand, type Order } from "./contracts";

type Sql = ReturnType<typeof postgres>;
const url = process.env.MONTH_NATIVE_DATABASE_URL;
const students = Array.from({ length: 7 }, () => randomUUID());
const admins: string[] = [randomUUID(), randomUUID()];
const until = new Date(Date.now() + 13 * 86400000).toISOString();
const clients: Sql[] = [];
let observer: Sql;
let leader: Sql;
let follower: Sql;

function connect() {
  const { GITHUB_ACTIONS, GITHUB_RUN_ID: run, GITHUB_RUN_ATTEMPT: attempt } = process.env;
  if (
    !url ||
    GITHUB_ACTIONS !== "true" ||
    !run ||
    !/^\d+$/.test(run) ||
    !attempt ||
    !/^\d+$/.test(attempt) ||
    url !== `postgresql://postgres:month-${run}-${attempt}@127.0.0.1:5434/month_test`
  ) {
    throw new Error("Disposable monthly Actions database required");
  }
  const sql = postgres(url, { max: 1, ssl: false, connect_timeout: 5, onnotice: () => undefined });
  clients.push(sql);
  return sql;
}

// Keep connection details, command payloads and database diagnostics out of CI output.
async function checked(stage: string, run: () => Promise<void>) {
  try {
    await run();
  } catch (error) {
    if (error instanceof Error && error.name === "AssertionError") throw error;
    if (
      error instanceof Error &&
      /^Monthly native package order [A-Z0-9_]{4,24}$/.test(error.message)
    )
      throw error;
    const code = (error as { code?: unknown } | null)?.code;
    const reason = typeof code === "string" && /^[A-Z0-9_]{4,24}$/.test(code) ? code : "FAILED";
    throw new Error(`Monthly native ${stage} ${reason}`);
  }
}

async function actor(sql: Sql, id: string) {
  await sql`SELECT set_config('request.jwt.claim.sub',${id},true),
    set_config('request.jwt.claim.role','authenticated',true),
    set_config('request.jwt.claim.aal',${admins.includes(id) ? "aal2" : "aal1"},true)`;
  await sql`SET LOCAL ROLE authenticated`;
}

async function command<T>(sql: Sql, action: string, data: Record<string, unknown>) {
  const parsed = parseCommand({ action, data });
  const [row] = await sql<{ result: T }[]>`SELECT public.commerce_command(
    ${parsed.action},${JSON.stringify(parsed.data)}::text::jsonb) AS result`;
  return row.result;
}

async function setup() {
  expect(new Set([...students, ...admins]).size).toBe(students.length + admins.length);
  observer = connect();
  const [check] = await observer`SELECT current_database()='month_test'
    AND current_setting('server_version_num')::int / 10000=17
    AND to_regnamespace('billing') IS NULL AND to_regnamespace('auth') IS NULL
    AND NOT EXISTS (SELECT FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role')) AS fresh`;
  expect(check.fresh, "Clean PostgreSQL 17 database").toBe(true);
  // Use the same migrations and candidate/restore exercise as the connected UI test.
  const adapter = {
    exec: (sql: string) => observer.unsafe(sql).simple(),
    query: async (sql: string, args: string[] = []) => ({
      rows: await observer.unsafe(sql, args),
    }),
    close: () => observer.end({ timeout: 2 }),
  };
  await openDatabase(students[0], admins[0], students[1], adapter as unknown as PGlite);
  await observer`INSERT INTO auth.users(id,email,email_confirmed_at)
    VALUES (${students[2]},'third@example.test',now()),(${students[3]},'fourth@example.test',now()),
      (${students[4]},'fifth@example.test',now()),(${admins[1]},'second-admin@example.test',now()),
      (${students[5]},'sixth@example.test',now()),(${students[6]},'seventh@example.test',now())`;
  await observer`INSERT INTO public.user_roles(user_id,role) VALUES (${admins[1]},'admin')`;
  await actor(observer, admins[0]);
  await command(observer, "configure_method", {
    code: "instapay",
    enabled: true,
    currencies: ["EGP"],
    instructions: "Synthetic transfer only",
    destination: "Synthetic fixture",
  });
  const campaign = {
    key: randomUUID(),
    title: "Synthetic platform window",
    enabled: true,
    targets: ["platform"],
    // Cover the full seven-day lookback of later cohorts for these earlier buyers.
    starts_at: new Date(Date.now() - 8 * 86400000).toISOString(),
    ends_at: until,
    assistant_questions: 100,
    email_notices: false,
  };
  await observer`SELECT public.free_access_window_command('create',${JSON.stringify(campaign)}::text::jsonb)`;
  // openDatabase leaves its last transaction open for isolated tests.
  await observer`COMMIT`;
  leader = connect();
  follower = connect();
}

async function order(student: string, renewal: boolean) {
  const result = await command<Order>(observer, "create_order", {
    key: randomUUID(),
    package: "pro",
    market: "EG",
    billing_interval: "month",
    code: "",
    method: "instapay",
    renewal,
  });
  expect(result.user_id === student && result.final_minor > 0).toBe(true);
  return result;
}

function payment(item: Order) {
  return {
    key: randomUUID(),
    transaction_reference: randomUUID(),
    funds_verified: true,
    method: item.method,
    amount_minor: item.final_minor,
    currency: item.currency,
    received_at: new Date().toISOString(),
    allocations: [{ order_id: item.id, amount_minor: item.final_minor }],
  };
}

async function begin(sql: Sql, admin: string) {
  await sql`BEGIN ISOLATION LEVEL READ COMMITTED`;
  await sql`SET LOCAL statement_timeout='12s'`;
  await actor(sql, admin);
  const [row] = await sql`SELECT pg_backend_pid() AS pid`;
  return Number(row.pid);
}

// objsubid=1 identifies a single bigint lock. Recombine both unsigned halves,
// including the sign bit, to match the exact keys used by the installed writers.
async function locks(student: string, first: number, next: number) {
  const [row] = await observer`WITH keys AS (
    SELECT hashtextextended(${student}::text,751603) AS family,
      hashtextextended('commerce-month-confirmation:'||${student}::text||':pro',0) AS month
  ), held AS (
    SELECT pid,granted,(classid::bigint << 32) | objid::bigint AS k FROM pg_locks
    WHERE locktype='advisory' AND mode='ExclusiveLock' AND objsubid=1
      AND pid IN (${first},${next}) AND database=(SELECT oid FROM pg_database WHERE datname=current_database())
  )
  SELECT pg_backend_pid() NOT IN (${first},${next}) AS independent,
    EXISTS(SELECT FROM held WHERE pid=${first} AND granted AND k=keys.month) AS first_month,
    EXISTS(SELECT FROM held WHERE pid=${next} AND granted AND k=keys.month) AS next_month,
    EXISTS(SELECT FROM held WHERE pid=${next} AND granted
      AND k=hashtextextended('campaign-manual-time',0)) AS worker_lock,
    EXISTS(SELECT FROM held WHERE pid=${first} AND granted
      AND k=hashtextextended('campaign-manual-time',0)) AS first_worker_lock,
    ${first}::int=ANY(pg_blocking_pids(${next}::int)) AND EXISTS(
      SELECT FROM held w JOIN held h USING(k)
      WHERE w.pid=${next} AND NOT w.granted AND h.pid=${first} AND h.granted
        AND w.k=keys.family
    ) AS blocked FROM keys`;
  return row;
}

async function race(student: string, renewalFirst: boolean, undo: boolean) {
  await observer`BEGIN`;
  await actor(observer, student);
  const seed = await order(student, false);
  await actor(observer, admins[0]);
  await command(observer, "confirm", payment(seed));
  await actor(observer, student);
  const a = await order(student, renewalFirst);
  const b = await order(student, !renewalFirst);
  await observer`COMMIT`;
  expect(new Set([seed.id, a.id, b.id]).size).toBe(3);
  const left = payment(a);
  const right = payment(b);
  expect(left.key !== right.key && left.transaction_reference !== right.transaction_reference).toBe(
    true,
  );

  const first = await begin(leader, admins[0]);
  const next = await begin(follower, admins[1]);
  expect(first).not.toBe(next);
  const firstPayment = await command<{ id: string }>(leader, "confirm", left);
  expect(Boolean(firstPayment.id)).toBe(true);
  let failed = false;
  const waiting = command<{ id: string }>(follower, "confirm", right).then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => {
      failed = true;
      return { ok: false as const, error };
    },
  );
  try {
    // Identity checks can block on the student's family lock before the month lock.
    // Different admins avoid a shared operator lock. Neither writer acquires a test lock.
    const deadline = Date.now() + 5000;
    let witness = await locks(student, first, next);
    while (!witness.blocked && !failed && Date.now() < deadline) {
      await pause(15);
      witness = await locks(student, first, next);
    }
    if (failed) {
      const result = await waiting;
      if (!result.ok) throw result.error;
    }
    expect(witness.independent, "Independent observer").toBe(true);
    expect(witness.first_month, "First writer holds the month lock").toBe(true);
    expect(witness.blocked, "Exact advisory wait on the student").toBe(true);
    if (undo) await leader`ROLLBACK`;
    else await leader`COMMIT`;
    const result = await waiting;
    if (!result.ok) throw result.error;
    expect(Boolean(result.value.id) && firstPayment.id !== result.value.id).toBe(true);
    expect(
      (await locks(student, first, next)).next_month,
      "Second writer holds the month lock",
    ).toBe(true);
    await follower`COMMIT`;
  } finally {
    await leader`ROLLBACK`;
    await waiting;
  }

  const chain = await observer`WITH terms AS (
    SELECT e.order_id,e.starts_at,e.ends_at,o.start_rule,
      lag(e.ends_at) OVER(ORDER BY e.starts_at,e.id) AS previous_end
    FROM billing.commerce_entitlements e JOIN billing.commerce_orders o ON o.id=e.order_id
    WHERE e.user_id=${student} AND o.user_id=e.user_id AND o.review_status='confirmed'
      AND e.package='pro' AND e.revoked_at IS NULL
  )
  SELECT order_id,start_rule,starts_at=coalesce(previous_end,${until}::timestamptz) AS contiguous,
    ends_at=starts_at+interval '1 month' AS full_month FROM terms ORDER BY starts_at`;
  const expected = undo ? [seed, b] : [seed, a, b];
  const renewalId = renewalFirst ? a.id : b.id;
  expect(chain.length).toBe(expected.length);
  for (const [index, row] of chain.entries()) {
    expect(row.order_id === expected[index].id, "Commit order").toBe(true);
    expect(row.start_rule).toBe(row.order_id === renewalId ? "after_expiry" : "confirmation");
    expect(row.contiguous && row.full_month, "Full calendar month after previous boundary").toBe(
      true,
    );
  }
  const [ledger] = await observer`SELECT
    (SELECT count(*)::int FROM billing.commerce_payments WHERE user_id=${student}) AS payments,
    (SELECT count(*)::int FROM billing.commerce_entitlements WHERE user_id=${student}) AS rights,
    (SELECT count(*)::int FROM billing.commerce_allocations x
      JOIN billing.commerce_orders o ON o.id=x.order_id WHERE o.user_id=${student}) AS allocations,
    (SELECT confirmed_at IS NOT NULL FROM billing.commerce_orders WHERE id=${a.id}) AS first_confirmed`;
  expect(ledger).toEqual({
    payments: expected.length,
    rights: expected.length,
    allocations: expected.length,
    first_confirmed: !undo,
  });
}

async function beginWorker(student: string) {
  await follower`BEGIN ISOLATION LEVEL READ COMMITTED`;
  await follower`SET LOCAL statement_timeout='12s'`;
  const [row] = await follower`SELECT pg_backend_pid() AS pid,
    set_config('request.jwt.claim.sub',${student},true),
    set_config('request.jwt.claim.role','service_role',true),
    set_config('request.jwt.claim.aal','aal1',true)`;
  await follower`SET LOCAL ROLE service_role`;
  return Number(row.pid);
}

async function runWorker() {
  const [row] =
    await follower`SELECT (public.award_campaign_manual_time()->>'awarded')::int AS count`;
  return row.count;
}

async function seedPaidMonth(student: string) {
  await actor(observer, student);
  const previous = await order(student, false);
  await actor(observer, admins[0]);
  await command(observer, "confirm", payment(previous));
  await observer`RESET ROLE`;
  // Only backdate the seed. Its remaining paid time is shorter than the live campaign.
  const seed = await observer`WITH paid AS (
    UPDATE billing.commerce_orders SET confirmed_at=now()-interval '23 days'
    WHERE id=${previous.id} AND user_id=${student} AND review_status='confirmed' AND final_minor>0
    RETURNING id,confirmed_at
  )
  UPDATE billing.commerce_entitlements e SET starts_at=p.confirmed_at,
    ends_at=p.confirmed_at+interval '1 month'
  FROM paid p WHERE e.order_id=p.id AND e.user_id=${student} AND e.revoked_at IS NULL
  RETURNING e.starts_at<now() AND now()<e.ends_at AND e.ends_at<${until}::timestamptz AS overlaps`;
  expect(seed.length === 1 && seed[0].overlaps, "Campaign outlasts the paid balance").toBe(true);
  return previous;
}

async function transactionTime(sql: Sql) {
  const [row] = await sql`SELECT now()::text AS stamp`;
  return String(row.stamp);
}

async function confirmBesideWorker(
  student: string,
  nextOrder: Order,
  workerFirst: boolean,
  operator = admins[0],
  eligible = 1,
) {
  // Keep the admin and service on their own connections in both directions.
  const first = workerFirst ? await beginWorker(student) : await begin(leader, operator);
  const next = workerFirst ? await begin(leader, operator) : await beginWorker(student);
  const [holder, waiter] = workerFirst ? [follower, leader] : [leader, follower];
  expect(first !== next).toBe(true);
  const confirmedAt = await transactionTime(leader);
  const workerAt = await transactionTime(follower);
  expect(confirmedAt !== workerAt).toBe(true);
  const confirm = async () => {
    const confirmation = await command<{ id: string }>(leader, "confirm", payment(nextOrder));
    expect(Boolean(confirmation.id)).toBe(true);
  };
  const award = async () => {
    const count = await runWorker();
    if (workerFirst) expect(count, "0059 recorded all eligible awards").toBe(eligible);
    else expect(count, "The purchase already recorded the buyer's award").toBe(eligible - 1);
  };
  const observe = async () => {
    const buyer = await locks(student, first, next);
    if (eligible === 1) return buyer;
    // Confirmation checks the operator first. The worker can encounter either
    // account during eligibility checks, even before sorting its candidates.
    const admin = await locks(operator, first, next);
    return { ...buyer, blocked: admin.blocked || (!workerFirst && buyer.blocked) };
  };
  const [start, follow] = workerFirst ? [award, confirm] : [confirm, award];
  await start();
  let finished = false;
  const waiting = follow()
    .then(
      () => ({ ok: true as const }),
      (error: unknown) => ({ ok: false as const, error }),
    )
    .finally(() => {
      finished = true;
    });
  try {
    const deadline = Date.now() + 5000;
    let witness = await observe();
    while (!witness.blocked && !finished && Date.now() < deadline) {
      await pause(15);
      witness = await observe();
    }
    if (finished) {
      const result = await waiting;
      if (!result.ok) throw result.error;
    }
    if (workerFirst) {
      expect(witness.independent && witness.first_worker_lock, "Independent 0059 witness").toBe(
        true,
      );
      expect(witness.blocked, "Confirmation waits on the first eligible account").toBe(true);
    } else {
      expect(witness.independent && witness.first_month, "Independent purchase witness").toBe(true);
      expect(witness.worker_lock && witness.blocked, "0059 waits on the account").toBe(true);
    }
    await holder`COMMIT`;
    const result = await waiting;
    if (!result.ok) throw result.error;
    if (workerFirst) {
      expect((await locks(student, first, next)).next_month, "Purchase holds the month lock").toBe(
        true,
      );
    }
    await waiter`COMMIT`;
  } finally {
    await holder`ROLLBACK`;
    await waiting;
  }
  return { confirmedAt, workerAt };
}

async function awardRace(student: string, workerFirst = false, late = false) {
  await observer`BEGIN`;
  const previous = await seedPaidMonth(student);
  if (late) {
    // Expired during the offer, half an hour before settlement.
    await observer`WITH moved AS (
      UPDATE billing.commerce_orders SET confirmed_at=now()-interval '30 minutes'-interval '1 month'
      WHERE id=${previous.id} RETURNING id,confirmed_at
    )
    UPDATE billing.commerce_entitlements e SET starts_at=m.confirmed_at, ends_at=now()-interval '30 minutes'
    FROM moved m WHERE e.order_id=m.id`;
  }
  await actor(observer, student);
  const nextOrder = await order(student, false);
  await observer`COMMIT`;
  await confirmBesideWorker(student, nextOrder, workerFirst);

  for (let pass = 0; pass < 3; pass++) {
    if (pass > 0) {
      await beginWorker(student);
      expect(await runWorker(), "No additional award on a fresh worker pass").toBe(0);
      await follower`COMMIT`;
    }
    const rows = await observer`SELECT
      (SELECT count(*) FROM billing.campaign_manual_time_awards WHERE user_id=a.user_id)=1 AS once,
      (SELECT count(*) FROM billing.commerce_entitlements WHERE user_id=a.user_id)=2 AS two_terms,
      a.frozen_entitlement_id=x.id AND a.entitlement_id=x.id
        AND x.starts_at<w.starts_at AND a.freeze_from=w.starts_at AND a.freeze_until=w.ends_at
        AND a.frozen_end=a.old_end AND CASE WHEN ${late}::boolean
          THEN a.old_end>w.starts_at AND a.old_end<now() AND x.starts_at=a.old_end-interval '1 month'
          ELSE a.old_end=x.starts_at+interval '1 month' END
        AND a.old_end<w.ends_at AND a.new_end=x.ends_at
        AND x.ends_at-(w.ends_at-w.starts_at)=a.old_end AS preserved,
      x.ends_at>w.ends_at AND y.starts_at=x.ends_at
        AND y.ends_at=y.starts_at+interval '1 month' AS contiguous
    FROM billing.campaign_manual_time_awards a
    JOIN billing.free_access_windows w ON w.id=a.window_id AND w.ends_at=${until}::timestamptz
    JOIN billing.commerce_entitlements x ON x.user_id=a.user_id AND x.order_id=${previous.id}
    JOIN billing.commerce_entitlements y ON y.user_id=a.user_id AND y.order_id=${nextOrder.id}
    WHERE a.user_id=${student} AND a.package='pro' AND x.package=a.package AND y.package=a.package
      AND x.revoked_at IS NULL AND y.revoked_at IS NULL`;
    expect(rows.length).toBe(1);
    expect(rows[0]).toEqual({ once: true, two_terms: true, preserved: true, contiguous: true });
  }
}

// Compare complete rows without sending identifiers or account data to the test log.
async function savedBalances(except: string[] = []) {
  const [row] = await observer`WITH omitted AS (
    SELECT jsonb_array_elements_text(${JSON.stringify(except)}::text::jsonb)::uuid AS id
  ) SELECT jsonb_build_array(
    (SELECT jsonb_agg(e ORDER BY e.id) FROM billing.commerce_entitlements e
      WHERE e.user_id NOT IN (SELECT id FROM omitted)),
    (SELECT jsonb_agg(a ORDER BY a.user_id,a.package,a.window_id)
      FROM billing.campaign_manual_time_awards a WHERE a.user_id NOT IN (SELECT id FROM omitted))
  )::text AS snapshot`;
  return String(row.snapshot);
}

type Balance = {
  buyer: string;
  order_id: string;
  original: string;
  stamp: string | null;
  terms: number;
  checks: Record<string, boolean | null>;
};

function verifyBalanceChecks(row: Balance) {
  const checks = Object.entries(row.checks);
  expect(checks.length, "Balance check count").toBe(row.stamp === null ? 15 : 24);
  for (const [condition, passed] of checks) {
    expect(passed, condition).toBe(true);
  }
}

async function paidBalances(ids: string[], windowId: string, late: boolean) {
  return observer<Balance[]>`SELECT e.user_id AS buyer,e.order_id,
    jsonb_build_array(e.id,e.starts_at,coalesce(a.old_end,e.ends_at))::text AS original,
    a.awarded_at::text AS stamp,
    (SELECT count(*)::int FROM billing.commerce_entitlements x WHERE x.user_id=e.user_id) AS terms,
    jsonb_build_object(
      'seed_plan',e.package='pro',
      'seed_not_revoked',e.revoked_at IS NULL,
      'seed_confirmed',o.review_status='confirmed',
      'seed_positive_price',o.final_minor>0,
      'seed_operator',p.confirmed_by=${admins[0]},
      'seed_payment_amount',p.amount_minor=o.final_minor,
      'seed_received_in_time',p.received_at<=p.created_at,
      'seed_confirmation_time',p.created_at=o.confirmed_at,
      'seed_started_on_confirmation',e.starts_at=o.confirmed_at,
      'seed_predates_window',e.starts_at<w.starts_at,
      'window_seed_time',CASE WHEN ${late}::boolean THEN w.starts_at<w.created_at
        ELSE w.starts_at=w.created_at END,
      'window_started',w.starts_at<=now(),
      'window_not_ended',now()<w.ends_at,
      'seed_clock',CASE WHEN ${late}::boolean
        THEN w.starts_at<coalesce(a.old_end,e.ends_at) AND coalesce(a.old_end,e.ends_at)<now()
        ELSE now()<e.starts_at+interval '1 month' END
    ) || CASE WHEN a.window_id IS NULL THEN
      jsonb_build_object('seed_full_month',e.ends_at=e.starts_at+interval '1 month')
    ELSE jsonb_build_object(
      'award_window',a.window_id=w.id,
      'award_plan',a.package=e.package,
      'award_term',a.entitlement_id=e.id,
      'frozen_term',a.frozen_entitlement_id=e.id,
      'freeze_start',a.freeze_from=w.starts_at,
      'freeze_end',a.freeze_until=w.ends_at,
      'frozen_end',a.frozen_end=a.old_end,
      'original_full_month',a.old_end=e.starts_at+interval '1 month',
      'award_end',a.new_end=e.ends_at,
      'paid_days_preserved',e.ends_at=a.old_end+(w.ends_at-w.starts_at)
    ) END AS checks
    FROM billing.commerce_entitlements e
    JOIN billing.commerce_orders o ON o.id=e.order_id AND o.user_id=e.user_id
    JOIN billing.commerce_allocations x ON x.order_id=o.id AND x.amount_minor=o.final_minor
    JOIN billing.commerce_payments p ON p.id=x.payment_id AND p.user_id=e.user_id
    JOIN billing.free_access_windows w ON w.id=${windowId} AND w.enabled
    LEFT JOIN billing.campaign_manual_time_awards a ON a.user_id=e.user_id
    WHERE e.user_id=ANY(${observer.array(ids)}::uuid[]) AND o.confirmed_at<w.starts_at
    ORDER BY e.user_id`;
}

async function seedGroup(size: number, receivedAt: string, late: boolean, finish: string) {
  const ids = Array.from({ length: size }, () => randomUUID());
  const [student, operator] = ids;
  const previous = await savedBalances(ids);
  await observer`INSERT INTO auth.users(id,email,created_at,email_confirmed_at)
    SELECT id,id::text||'@example.test',
      now()-make_interval(days=>CASE WHEN ${late}::boolean THEN 35 ELSE 30 END),
      now()-make_interval(days=>CASE WHEN ${late}::boolean THEN 34 ELSE 29 END)
    FROM unnest(${observer.array(ids)}::uuid[]) AS people(id)`;
  const orders = new Map<string, string>();
  for (const id of ids) {
    await actor(observer, id);
    const item = await order(id, false);
    await actor(observer, admins[0]);
    await command(observer, "confirm", { ...payment(item), received_at: receivedAt });
    orders.set(id, item.id);
  }

  // The original admin confirmed every seed. Only now does one buyer become an operator.
  await observer`RESET ROLE`;
  await observer`INSERT INTO public.user_roles(user_id,role) VALUES (${operator},'admin')`;
  admins.push(operator);
  await actor(observer, operator);
  const [role] = await observer`SELECT public.has_role(auth.uid(),'admin') AS eligible`;
  expect(role.eligible).toBe(true);
  await observer`COMMIT`;

  // The new window starts on the database clock after every payment has committed.
  await begin(observer, admins[0]);
  const [campaign] = await observer`SELECT public.free_access_window_command('create',
    jsonb_build_object('key',gen_random_uuid(),'title','Synthetic paid cohort',
      'enabled',true,'targets',jsonb_build_array('platform'),'assistant_questions',100,
      'email_notices',false,'starts_at',now(),'ends_at',${finish}::timestamptz))->>'id' AS id`;
  await observer`COMMIT`;
  const windowId = String(campaign.id);
  if (late) {
    // Keep each synthetic receipt and allocation. Backdate this synthetic cohort only,
    // after confirmation, so the paid end falls inside the still-open offer.
    await observer`WITH paid AS (
      UPDATE billing.commerce_orders SET confirmed_at=now()-interval '32 days'
      WHERE id=ANY(${observer.array(Array.from(orders.values()))}::uuid[])
      RETURNING id,user_id,confirmed_at
    ), receipts AS (
      UPDATE billing.commerce_payments p SET created_at=b.confirmed_at,received_at=b.confirmed_at
      FROM paid b JOIN billing.commerce_allocations a ON a.order_id=b.id
      WHERE p.id=a.payment_id AND p.user_id=b.user_id RETURNING p.id
    ), terms AS (
      UPDATE billing.commerce_entitlements e
      SET starts_at=b.confirmed_at,ends_at=b.confirmed_at+interval '1 month'
      FROM paid b WHERE e.order_id=b.id AND e.user_id=b.user_id RETURNING e.id
    )
    UPDATE billing.free_access_windows SET starts_at=now()-interval '7 days'
    WHERE id=${windowId} AND (SELECT count(*) FROM receipts)=${size}
      AND (SELECT count(*) FROM terms)=${size}`;
  }
  const initial = await paidBalances(ids, windowId, late);
  expect(initial.length).toBe(size);
  expect(new Set(initial.map((row) => row.buyer)).size).toBe(size);
  for (const row of initial) {
    expect(orders.get(row.buyer) === row.order_id, "Seed order").toBe(true);
    verifyBalanceChecks(row);
    expect(row.terms).toBe(1);
    expect(row.stamp).toBeNull();
  }
  return { ids, student, operator, initial, previous, windowId, late };
}

type Group = Awaited<ReturnType<typeof seedGroup>>;

async function withGroup(
  size: number,
  check: (group: Group) => Promise<void>,
  late = false,
  finish = until,
) {
  let original: string | undefined;
  try {
    await observer`BEGIN`;
    await observer`SET LOCAL statement_timeout='12s'`;
    // Pause only the fixture window. Leave its boundaries and all original awards intact.
    const paused = await observer<{ id: string; paid_at: Date }[]>`
      UPDATE billing.free_access_windows SET enabled=false WHERE enabled
      RETURNING id,now() AS paid_at`;
    expect(paused.length).toBe(1);
    original = paused[0].id;
    await check(await seedGroup(size, paused[0].paid_at.toISOString(), late, finish));
  } finally {
    await Promise.all(clients.map((sql) => sql`ROLLBACK`));
    if (original) {
      await observer`UPDATE billing.free_access_windows SET enabled=(id=${original})
        WHERE enabled OR id=${original}`;
    }
  }
}

async function verifyGroup(
  group: Pick<Group, "student" | "windowId" | "previous" | "late"> & {
    ids: string[];
    initial: readonly Balance[];
  },
  expected: (buyer: string, index: number) => string | null,
  secondMonth = false,
) {
  const rows = await paidBalances(group.ids, group.windowId, group.late);
  expect(rows.length).toBe(group.initial.length);
  for (const [index, row] of rows.entries()) {
    const seed = group.initial[index];
    expect(row.buyer === seed.buyer && row.order_id === seed.order_id).toBe(true);
    expect(row.original === seed.original, "Original paid term").toBe(true);
    verifyBalanceChecks(row);
    expect(row.stamp === expected(row.buyer, index), "Award transaction time").toBe(true);
    expect(row.terms).toBe(secondMonth && row.buyer === group.student ? 2 : 1);
  }
  expect((await savedBalances(group.ids)) === group.previous, "Prior accounts intact").toBe(true);
}

async function matchesWorkerResult(counts: { awarded: number; failed?: number }) {
  const [result] = await follower`SELECT public.award_campaign_manual_time()
    = ${JSON.stringify(counts)}::text::jsonb AS matched`;
  return result.matched === true;
}

async function workerPass(student: string, expected: number, faultOrder?: string) {
  await beginWorker(student);
  const at = await transactionTime(follower);
  if (faultOrder) {
    // Reject the UPDATE after the award INSERT. The constraint never leaves this transaction.
    await follower`SET LOCAL ROLE NONE`;
    await follower`SELECT set_config('qa.month_order',${faultOrder},true)`;
    await follower`ALTER TABLE billing.commerce_entitlements ADD CONSTRAINT qa_month_balance
      CHECK (order_id IS DISTINCT FROM current_setting('qa.month_order')::uuid
        OR ends_at=starts_at+interval '1 month') NOT VALID`;
    await follower`SET LOCAL ROLE service_role`;
  }
  const counts = faultOrder ? { awarded: expected, failed: 1 } : { awarded: expected };
  expect(await matchesWorkerResult(counts), "Exact worker result").toBe(true);
  if (faultOrder) {
    await follower`SET LOCAL ROLE NONE`;
    await follower`ALTER TABLE billing.commerce_entitlements DROP CONSTRAINT qa_month_balance`;
  }
  await follower`COMMIT`;
  return at;
}

async function noMoreAwards(student: string, passes: number) {
  const final = await savedBalances();
  for (let i = 0; i < passes; i++) {
    await workerPass(student, 0);
    expect((await savedBalances()) === final, "Repeat pass preserves every row").toBe(true);
  }
}

async function separateBatches(group: Group) {
  const first = await workerPass(group.student, 40);
  // The database orders the eligible UUIDs. Only its last row waits for the next pass.
  await verifyGroup(group, (_, index) => (index < 40 ? first : null));
  const second = await workerPass(group.student, 1);
  expect(first !== second).toBe(true);
  await verifyGroup(group, (_, index) => (index < 40 ? first : second));
  await noMoreAwards(group.student, 1);
}

async function coveredBatch(group: Group) {
  const first = await workerPass(group.student, 40);
  await verifyGroup(group, (_, index) => (index < 40 ? first : null));
  const last = group.initial[40];
  const previous = await savedBalances([last.buyer]);

  // A distinct offer covers exactly the same interval. Its first 40 candidates
  // must not take a slot. Both windows still qualify for buyer 41 before locking.
  await begin(observer, admins[0]);
  const [copy] = await observer`SELECT public.free_access_window_command('create',
      (item-ARRAY['id','version','status']) || jsonb_build_object('key',gen_random_uuid(),
        'title','Synthetic overlapping offer'))->>'id' AS id
    FROM jsonb_array_elements(public.free_access_window_command('list','{}'::jsonb)->'windows')
      AS v(item) WHERE item->>'id'=${group.windowId}`;
  await observer`COMMIT`;
  const windows = await observer`SELECT w.id FROM billing.free_access_windows w
    JOIN billing.free_access_windows original ON original.id=${group.windowId}
    WHERE w.id IN (${group.windowId},${copy.id}) AND w.enabled AND w.stripe_renewal_eligible
      AND (w.starts_at,w.ends_at,w.targets)=(original.starts_at,original.ends_at,original.targets)
    ORDER BY w.id`;
  expect(windows.length).toBe(2);
  const second = await workerPass(group.student, 1);
  expect(second !== first).toBe(true);
  // The UUID tie-breaker chooses the first window. Compare all other rows byte for byte.
  const remaining = {
    ...group,
    ids: [last.buyer],
    initial: [last],
    windowId: String(windows[0].id),
    previous,
  };
  await verifyGroup(remaining, () => second);
  await noMoreAwards(group.student, 1);
}

async function workerBlocked(holder: number, worker: number, timeout: number) {
  const deadline = Date.now() + timeout;
  do {
    const [row] = await observer`SELECT ${holder}::int=ANY(pg_blocking_pids(${worker})) AS blocked`;
    if (row.blocked === true) return true;
    await pause(15);
  } while (Date.now() < deadline);
  return false;
}

async function blockedBatch(student: string, orderId: string) {
  const before = await savedBalances();
  try {
    await leader`BEGIN`;
    await leader`SET LOCAL statement_timeout='12s'`;
    const locked = await leader`SELECT pg_backend_pid() AS pid FROM billing.commerce_entitlements
      WHERE order_id=${orderId} FOR UPDATE`;
    expect(locked.length).toBe(1);
    const worker = await beginWorker(student);
    await follower`SET LOCAL lock_timeout='2s'`;
    const waiting = runWorker().then(
      () => null,
      (error: unknown) => (error as { code?: unknown } | null)?.code,
    );
    const blocked = await workerBlocked(Number(locked[0].pid), worker, 2000);
    expect(await waiting, "Lock timeout aborts the worker").toBe("55P03");
    expect(blocked, "Worker waited for the selected entitlement").toBe(true);
  } finally {
    await Promise.all([leader`ROLLBACK`, follower`ROLLBACK`]);
  }
  expect((await savedBalances()) === before, "Lock failure rolls back the whole batch").toBe(true);
}

async function isolatedFailures(group: Group) {
  const fault = group.initial[19];
  await blockedBatch(group.student, fault.order_id);
  const first = await workerPass(group.student, 39, fault.order_id);
  await verifyGroup(group, (id, index) => (id === fault.buyer || index === 40 ? null : first));
  const second = await workerPass(group.student, 1, fault.order_id);
  expect(second !== first).toBe(true);
  const booked = (index: number) => (index === 40 ? second : first);
  await verifyGroup(group, (buyer, index) => (buyer === fault.buyer ? null : booked(index)));
  const recovered = await workerPass(group.student, 1);
  expect(recovered !== second && recovered !== first).toBe(true);
  await verifyGroup(group, (buyer, index) => (buyer === fault.buyer ? recovered : booked(index)));
  await noMoreAwards(group.student, 1);
}

async function operatorRace(group: Group, workerFirst: boolean) {
  const { student, operator, ids } = group;
  await observer`BEGIN`;
  await actor(observer, student);
  const next = await order(student, false);
  await observer`COMMIT`;
  const { confirmedAt, workerAt } = await confirmBesideWorker(
    student,
    next,
    workerFirst,
    operator,
    ids.length,
  );
  await verifyGroup(
    group,
    (buyer) => (!workerFirst && buyer === student ? confirmedAt : workerAt),
    true,
  );
  const rows = await observer`SELECT o.review_status='confirmed' AS confirmed,
      o.confirmed_at::text=${confirmedAt}::text AS confirmation_time,
      o.confirmed_at=p.created_at AS payment_time,
      p.confirmed_by=${operator} AS correct_operator,
      p.amount_minor=o.final_minor AS payment_amount,
      x.amount_minor=o.final_minor AS allocation_amount,
      e.starts_at=a.new_end AS contiguous,
      e.ends_at=e.starts_at+interval '1 month' AS full_month,
      e.revoked_at IS NULL AS not_revoked,
      (SELECT count(*)::int FROM billing.commerce_payments WHERE user_id=o.user_id) AS payments
    FROM billing.commerce_orders o
    JOIN billing.commerce_allocations x ON x.order_id=o.id
    JOIN billing.commerce_payments p ON p.id=x.payment_id AND p.user_id=o.user_id
    JOIN billing.commerce_entitlements e ON e.order_id=o.id AND e.user_id=o.user_id
    JOIN billing.campaign_manual_time_awards a ON a.user_id=e.user_id AND a.package=e.package
    WHERE o.id=${next.id} AND o.user_id=${student} AND a.window_id=${group.windowId}`;
  expect(rows.length).toBe(1);
  expect(rows[0]).toEqual({
    confirmed: true,
    confirmation_time: true,
    payment_time: true,
    correct_operator: true,
    payment_amount: true,
    allocation_amount: true,
    contiguous: true,
    full_month: true,
    not_revoked: true,
    payments: 2,
  });
  await noMoreAwards(student, 2);
}

async function extendWindow(windowId: string, expected: number, finish: string) {
  const pid = await begin(leader, admins[0]);
  const [row] = await leader`SELECT public.free_access_window_command('update',
      (item-'status'-'version') || jsonb_build_object('key',gen_random_uuid(),
        'expected_version',${expected}::int,'ends_at',${finish}::timestamptz))
      ->>'version' AS version
    FROM jsonb_array_elements(public.free_access_window_command('list','{}'::jsonb)->'windows')
      AS v(item) WHERE item->>'id'=${windowId}`;
  expect(Number(row.version)).toBe(expected + 1);
  return pid;
}

const beforeEnd = (days: number) => new Date(Date.parse(until) - days * 86400000).toISOString();

async function concurrentExtension(group: Group) {
  const count = group.ids.length;
  const booked = await workerPass(group.student, count);
  await verifyGroup(group, () => booked);

  // Publish two days so the worker selects this window. Keep the next three
  // uncommitted until the observer witnesses the worker waiting on the edit.
  await extendWindow(group.windowId, 1, beforeEnd(3));
  await leader`COMMIT`;
  const editor = await extendWindow(group.windowId, 2, until);
  const worker = await beginWorker(group.student);
  const pending = matchesWorkerResult({ awarded: count }).then(
    (matched) => ({ ok: true as const, matched }),
    (error: unknown) => ({ ok: false as const, error }),
  );
  try {
    expect(await workerBlocked(editor, worker, 5000), "Worker waits for admin edit").toBe(true);
    const [witness] = await observer`SELECT version=2 AND ends_at=${beforeEnd(3)}::timestamptz
      AND EXISTS(SELECT FROM pg_locks WHERE pid=${worker} AND granted AND mode='RowShareLock'
        AND relation='billing.free_access_windows'::regclass) AS locked
      FROM billing.free_access_windows WHERE id=${group.windowId}`;
    expect(witness.locked, "Worker locked the window while version two was visible").toBe(true);
    await leader`COMMIT`;
    const result = await pending;
    if (!result.ok) throw result.error;
    expect(result.matched, "Each booking extended once").toBe(true);
    await follower`COMMIT`;
  } finally {
    await leader`ROLLBACK`;
    await pending;
    await follower`ROLLBACK`;
  }

  const [final] = await observer`SELECT version=3 AND ends_at=${until}::timestamptz
    AND ends_at-${beforeEnd(5)}::timestamptz=interval '5 days' AS extended
    FROM billing.free_access_windows WHERE id=${group.windowId}`;
  expect(final.extended, "Both extensions committed").toBe(true);
  await verifyGroup(group, () => booked);
  await noMoreAwards(group.student, 1);
}

// Start the actual two writers on separate transactions. No synthetic lock
// or timeout is counted as prevention. Witness the wait before committing.
async function methodRace(cardFirst: boolean) {
  const user = randomUUID();
  await observer`INSERT INTO auth.users(id,email,email_confirmed_at) VALUES (${user},${user + "@example.test"},now())`;
  const [price] = await observer`SELECT v.id AS version,m.id FROM billing.market_prices m
    JOIN billing.plan_versions v ON v.id=m.plan_version_id
    JOIN billing.plan_catalog p ON p.id=v.plan_id
    WHERE p.plan_key='pro' AND v.billing_interval='month' AND m.market_code='EG'
      AND m.status='active' ORDER BY m.id LIMIT 1`;
  async function start(sql: Sql, useCard: boolean) {
    if (!useCard) {
      const created = await command<Order>(sql, "create_order", {
        package: "pro",
        market: "EG",
        billing_interval: "month",
        code: "",
        method: "instapay",
        renewal: false,
        key: randomUUID(),
      });
      return created.id;
    }
    await sql`SET LOCAL ROLE NONE`;
    await sql`SELECT set_config('request.jwt.claim.role','service_role',true)`;
    await sql`SET LOCAL masaarat.stripe_environment='live'`;
    await sql`SET LOCAL ROLE service_role`;
    const [row] =
      await sql`SELECT public.prepare_stripe_checkout(${user},${price.version},${price.id},'EG','EGP','month',${"cus_synthetic_" + user},${randomUUID()}) AS intent`;
    return row.intent.checkout_generation as string;
  }
  const first = await begin(leader, user);
  const second = await begin(follower, user);
  const id = await start(leader, cardFirst);
  expect(id).toBeTruthy();
  const waiting = start(follower, !cardFirst).then(
    () => false,
    (e: unknown) => e instanceof Error && e.message === "COMMERCE_PAYMENT_IN_PROGRESS",
  );
  try {
    const deadline = Date.now() + 5000;
    let witnessed = false;
    while (Date.now() < deadline) {
      if ((await locks(user, first, second)).blocked) {
        witnessed = true;
        break;
      }
      await pause(20);
    }
    expect(witnessed, "the other start waited on the buyer lock").toBe(true);
    await leader`COMMIT`;
    expect(await waiting, "only the payment-in-progress rejection is valid").toBe(true);
  } finally {
    await leader`ROLLBACK`;
    await waiting;
    await follower`ROLLBACK`;
  }
  const [saved] = await observer`SELECT
    (SELECT id FROM billing.commerce_orders WHERE user_id=${user}) AS transfer,
    (SELECT checkout_generation FROM billing.subscriptions WHERE user_id=${user} AND billing_state='checkout_pending') AS card,
    (SELECT count(*)::int FROM billing.commerce_entitlements WHERE user_id=${user}) AS grants,
    (SELECT count(*)::int FROM billing.commerce_payments WHERE user_id=${user}) AS payments`;
  expect(saved).toEqual({
    transfer: cardFirst ? null : id,
    card: cardFirst ? id : null,
    grants: 0,
    payments: 0,
  });
}

// Exercise the real manual confirmation command in a rolled-back PostgreSQL
// transaction. Use the private order command with synthetic buyers. No sale endpoint.
function nativeQuotation(sql: Sql, buyer: string) {
  return quotationsForSession(
    {
      async query<T>(statement: string, parameters: unknown[]) {
        const args = parameters.map((value) => {
          if (value === null || typeof value === "number" || typeof value === "string")
            return value;
          if (
            Array.isArray(value) &&
            value.every((id) => typeof id === "string" && /^[a-f0-9-]{36}$/.test(id))
          )
            return "{" + value.join(",") + "}";
          throw new Error("Invalid quotation parameters");
        });
        return {
          rows: Array.from(
            await sql.unsafe(
              statement
                .replaceAll("::uuid[]", "::text::uuid[]")
                .replaceAll("::jsonb", "::text::jsonb"),
              args,
            ),
          ) as unknown as T[],
        };
      },
    },
    { buyer, recipients: [buyer], market: "EG" },
  );
}

async function packageOrderTrial(buyer: string, doc: string, proof: string) {
  const sql = observer;
  const sid = randomUUID(),
    probe = randomUUID(),
    second = randomUUID();
  const source = (suffix: string) =>
    readFileSync("drizzle/proposed/package_month_order" + suffix + ".sql", "utf8");
  const signature = async () =>
    (
      await sql`SELECT pg_get_functiondef('billing.commerce_activate(uuid)'::regprocedure)
        ||pg_get_functiondef('billing.commerce_previous_simple_command(text,jsonb)'::regprocedure) AS def`
    )[0].def;
  const invalid = async (run: () => Promise<unknown>, expected: string, message?: string) => {
    await sql`SAVEPOINT invalid_order`;
    await expect(run()).rejects.toMatchObject({ code: expected, ...(message ? { message } : {}) });
    await sql`ROLLBACK TO SAVEPOINT invalid_order`;
    await sql`RELEASE SAVEPOINT invalid_order`;
  };
  await sql`BEGIN`;
  try {
    const original = await signature();
    for (const dependency of ["discounts", "checkout"]) {
      await sql
        .unsafe(readFileSync("drizzle/proposed/package_" + dependency + ".sql", "utf8"))
        .simple();
    }
    await sql.unsafe(source("")).simple();
    await sql.unsafe(source(".rollback")).simple();
    expect((await signature()) === original).toBe(true);
    await sql.unsafe(source("")).simple();
    const d = JSON.stringify({ ...JSON.parse(doc), name: "Second line", lines: ["academic"] });
    await sql`INSERT INTO billing.package_editor_events(package_id,revision,action,document,effective_at,author_id,request_id)
      VALUES (${second},1,'save',${d}::text::jsonb,NULL,${admins[0]},gen_random_uuid()),
      (${second},2,'schedule',${d}::text::jsonb,now()-interval '1 day',${admins[0]},gen_random_uuid())`;
    const [line] = JSON.parse(proof);
    const allocation = JSON.stringify([line, { ...line, packageId: second }]);
    await sql`INSERT INTO billing.package_quotes(id,buyer,region,allocation,shown_minor)
      VALUES(${sid},${buyer},'EG',${allocation}::text::jsonb,18000)`;
    const [amount] =
      await sql`SELECT billing.accept_package_quote(${sid},${buyer},'EG',ARRAY[${buyer}::uuid])::int AS due`;
    expect(amount.due).toBe(18000);
    const bind = (
      owner: string,
      total: number,
      orderId: string,
    ) => sql`INSERT INTO billing.commerce_orders
      (id,user_id,recipient_email,package,billing_interval,original_minor,final_minor,currency,method,request_key,parameters,package_selection_id)
      SELECT ${orderId},id,lower(email),'catalogue','month',18000,${total},'EGP','instapay',
      id::text||':'||${randomUUID()}::text,'{}',${sid} FROM auth.users WHERE id=${owner}`;
    await invalid(() => bind(buyer, 17999, probe), "P0001");
    await invalid(() => bind(students[0], 18000, probe), "P0001");
    const key = randomUUID();
    const prepare = async (method = "instapay", request: string = key, selection: string = sid) => {
      const [order] =
        await sql`SELECT billing.prepare_package_month_order(${selection},${method},${request}) AS id`;
      return order.id as string;
    };
    const buyerContext = async (uid: string) => {
      await actor(sql, uid);
      await sql`SET LOCAL ROLE NONE`;
    };
    await actor(sql, buyer);
    await invalid(() => prepare(), "42501");
    await sql`SET LOCAL ROLE NONE`;
    await invalid(() => prepare(), "P0001", "PACKAGE_SALES_PAUSED");
    await sql`UPDATE billing.package_order_control SET enabled=true WHERE singleton`;
    await sql`UPDATE billing.commerce_control SET enabled=false WHERE singleton`;
    await invalid(() => prepare(), "P0001", "PACKAGE_SALES_PAUSED");
    await sql`UPDATE billing.commerce_control SET enabled=true WHERE singleton`;
    await buyerContext(students[0]);
    await invalid(() => prepare(), "P0001", "PACKAGE_ORDER_UNAVAILABLE");
    await buyerContext(buyer);
    await invalid(() => prepare("paymob"), "P0001", "COMMERCE_METHOD_UNAVAILABLE");
    await sql`SAVEPOINT disabled_method`;
    await sql`UPDATE billing.commerce_methods SET enabled=false WHERE code='instapay'`;
    await invalid(() => prepare(), "P0001", "COMMERCE_METHOD_UNAVAILABLE");
    await sql`UPDATE billing.commerce_methods SET enabled=true,currencies=ARRAY['USD'] WHERE code='instapay'`;
    await invalid(() => prepare(), "P0001", "COMMERCE_METHOD_UNAVAILABLE");
    await sql`ROLLBACK TO SAVEPOINT disabled_method`;
    await sql`SAVEPOINT stale_quote`;
    await sql`UPDATE billing.package_quotes SET created_at=now()-interval '1 hour', expires_at=now()-interval '1 minute' WHERE id=${sid}`;
    await invalid(() => prepare(), "P0001", "PACKAGE_ORDER_UNAVAILABLE");
    await sql`ROLLBACK TO SAVEPOINT stale_quote`;
    const [before] =
      await sql`SELECT count(*)::int AS total FROM billing.commerce_orders WHERE package_selection_id=${sid}`;
    expect(before.total).toBe(0);
    const firstKey = randomUUID();
    const cancelled = await prepare("instapay", firstKey);
    await actor(sql, buyer);
    await command(sql, "cancel_order", { id: cancelled });
    await sql`SET LOCAL ROLE NONE`;
    const id = await prepare();
    expect(id).not.toBe(cancelled);
    expect(await prepare("instapay", firstKey)).toBe(cancelled);
    const [saved] = await sql`SELECT user_id=${buyer} AND package_selection_id=${sid}
       AND original_minor=18000 AND final_minor=18000 AND currency='EGP'
       AND method='instapay' AND instructions_snapshot->>'destination'='Synthetic fixture'
       AND review_status='awaiting_receipt' AS matched FROM billing.commerce_orders WHERE id=${id}`;
    expect(saved.matched).toBe(true);
    await invalid(() => prepare("bank"), "P0001", "COMMERCE_RETRY_CONFLICT");
    await invalid(() => prepare("instapay", key, randomUUID()), "P0001", "COMMERCE_RETRY_CONFLICT");
    await invalid(() => prepare("bank", randomUUID()), "P0001", "PACKAGE_ORDER_EXISTS");
    await invalid(
      () =>
        sql`UPDATE billing.commerce_orders SET recipient_email='other@example.test' WHERE id=${id}`,
      "P0001",
      "PACKAGE_ORDER_MISMATCH",
    );
    expect(await prepare("instapay", randomUUID())).toBe(id);
    await sql`UPDATE billing.package_order_control SET enabled=false WHERE singleton`;
    expect(await prepare()).toBe(id);
    await invalid(() => bind(buyer, amount.due, randomUUID()), "23505");
    await invalid(() => sql.unsafe(source(".rollback")).simple(), "P0001");
    const status = async () =>
      (
        await sql`SELECT
      (SELECT count(DISTINCT evidence_id)::int FROM billing.package_activations WHERE selection_id=${sid}) AS lines,
      (SELECT count(*)::int FROM billing.commerce_allocations WHERE order_id=${id}) AS allocations,
      (SELECT count(*)::int FROM billing.commerce_entitlements WHERE order_id=${id}) AS legacy,
      (SELECT count(*)::int FROM billing.commerce_outbox WHERE order_id=${id}) AS messages`
      )[0];
    const funds = (n: number) => ({
      key: randomUUID(),
      transaction_reference: randomUUID(),
      funds_verified: true,
      method: "instapay",
      amount_minor: n,
      currency: "EGP",
      received_at: new Date().toISOString(),
      allocations: [{ order_id: id, amount_minor: n }],
    });
    const confirm = async (data: ReturnType<typeof funds>) => {
      await actor(sql, admins[0]);
      const result = await command<{ id: string }>(sql, "confirm", data);
      await sql`SET LOCAL ROLE NONE`;
      return result.id;
    };
    const empty = { lines: 0, allocations: 0, legacy: 0, messages: 0 };
    expect(await status()).toEqual(empty);
    const denied = async (payment = funds(18000)) =>
      invalid(() => confirm(payment), "P0001", "COMMERCE_ORDER_NOT_CONFIRMABLE");
    await sql`SAVEPOINT no_proof`;
    await sql`UPDATE billing.commerce_orders SET created_at=now()-interval '4 days',
        expires_at=now()-interval '2 days',review_status='pending' WHERE id=${id}`;
    await denied();
    // A non-catalogue order with an on-time proof keeps the old deadline.
    const legacyId = randomUUID(),
      legacyProof = randomUUID();
    await sql`INSERT INTO billing.commerce_orders
        (id,user_id,recipient_email,package,billing_interval,original_minor,final_minor,currency,method,
         request_key,parameters,created_at,expires_at,review_status)
       SELECT ${legacyId},user_id,recipient_email,'pro','month',original_minor,final_minor,currency,method,
         user_id::text||':'||${randomUUID()}::text,'{}',created_at,expires_at,'pending' FROM billing.commerce_orders WHERE id=${id}`;
    const path = legacyId + "/" + legacyProof;
    await sql`INSERT INTO billing.commerce_receipts
       (id,order_id,user_id,storage_path,mime,size_bytes,digest,attached_by,created_at)
       VALUES (${legacyProof},${legacyId},${buyer},${path},'image/png',1024,${createHash("sha256").update(path).digest("hex")},${buyer},now()-interval '3 days')`;
    await sql`INSERT INTO storage.objects(bucket_id,name) VALUES ('commerce-receipts',${path})`;
    await denied({ ...funds(18000), allocations: [{ order_id: legacyId, amount_minor: 18000 }] });
    await sql`ROLLBACK TO SAVEPOINT no_proof`;
    await sql`SAVEPOINT elapsed`;
    await sql`UPDATE billing.commerce_orders SET expires_at=now()-interval '1 minute' WHERE id=${id}`;
    await invalid(() => prepare(), "P0001", "PACKAGE_ORDER_EXPIRED");
    await invalid(() => prepare("instapay", randomUUID()), "P0001", "PACKAGE_ORDER_EXPIRED");
    await sql`ROLLBACK TO SAVEPOINT elapsed`;

    // Private receipt manifest and queue only. No file upload or email worker.
    const attach = async (receipt: string, target = id) => {
      const data = JSON.stringify({
        order_id: target,
        id: receipt,
        storage_path: target + "/" + receipt,
        mime: "image/png",
        size_bytes: 1024,
        digest: createHash("sha256").update(receipt).digest("hex"),
      });
      await sql`SELECT set_config('request.jwt.claim.role','service_role',true)`;
      await sql`SET LOCAL ROLE service_role`;
      const [r] =
        await sql`SELECT public.commerce_receipt(${buyer},'attach',${data}::text::jsonb)->>'id' AS ref`;
      await sql`SET LOCAL ROLE NONE`;
      expect(r.ref).toBe(receipt);
    };
    const reviewState = async () =>
      (
        await sql`SELECT o.review_status AS state,
         (SELECT count(*)::int FROM billing.commerce_receipts r WHERE r.order_id=o.id) AS receipts,
         (SELECT count(*)::int FROM billing.commerce_outbox m JOIN billing.commerce_receipts r ON r.id=m.receipt_id
          WHERE r.order_id=o.id AND m.provider_email_id IS NULL) AS queued
      FROM billing.commerce_orders o WHERE o.id=${id}`
      )[0];
    // An upload can start before the deadline and acquire the order lock after it.
    await sql`SAVEPOINT late_upload`;
    await sql`UPDATE billing.commerce_orders SET expires_at=clock_timestamp() WHERE id=${id}`;
    await invalid(() => attach(randomUUID()), "P0001", "COMMERCE_RECEIPT_ORDER_CLOSED");
    await sql`ROLLBACK TO SAVEPOINT late_upload`;
    const proofId = randomUUID();
    await attach(proofId);
    await invalid(() => attach(proofId), "23505");
    expect(await reviewState()).toEqual({ state: "pending", receipts: 1, queued: 1 });
    expect(await status()).toEqual(empty);
    await actor(sql, admins[0]);
    await command(sql, "review", { id, status: "rejected", reason: "Unreadable synthetic image" });
    await buyerContext(buyer);
    expect((await reviewState()).state).toBe("rejected");
    expect(await prepare("instapay", randomUUID())).toBe(id);
    expect(await status()).toEqual(empty);
    const replacement = randomUUID();
    await attach(replacement);
    expect(await reviewState()).toEqual({ state: "pending", receipts: 2, queued: 2 });
    expect(await status()).toEqual(empty);
    await buyerContext(buyer);
    await sql`SAVEPOINT proof_at_deadline`;
    await sql`UPDATE billing.commerce_orders SET expires_at=clock_timestamp() WHERE id=${id}`;
    expect(await prepare("instapay", randomUUID())).toBe(id);
    await sql`ROLLBACK TO SAVEPOINT proof_at_deadline`;
    // Keep the original 48h window. Only move the synthetic order and its proofs.
    await sql`SAVEPOINT delayed_confirmation`;
    await sql`UPDATE billing.commerce_orders SET created_at=now()-interval '4 days',
        expires_at=now()-interval '2 days' WHERE id=${id}`;
    await sql`UPDATE billing.commerce_receipts SET created_at=now()-interval '3 days' WHERE order_id=${id}`;
    await denied();
    await sql`INSERT INTO storage.objects(bucket_id,name)
      SELECT 'commerce-receipts',storage_path FROM billing.commerce_receipts WHERE id=${replacement}`;
    // Same timestamp is ambiguous. Neither receipt may stand in for the other.
    await denied();
    await sql`UPDATE billing.commerce_receipts SET created_at=now()-interval '3 days 1 hour' WHERE id=${proofId}`;
    await sql`SAVEPOINT bad_time`;
    await sql`UPDATE billing.commerce_receipts SET created_at=now()-interval '2 days' WHERE id=${replacement}`;
    await denied();
    await sql`UPDATE billing.commerce_receipts SET created_at=now()-interval '1 day' WHERE id=${replacement}`;
    await denied();
    await sql`ROLLBACK TO SAVEPOINT bad_time`;
    await sql`SAVEPOINT no_longer_accepted`;
    await actor(sql, admins[0]);
    await command(sql, "review", { id, status: "rejected", reason: "Rejected during review" });
    await sql`SET LOCAL ROLE NONE`;
    await denied();
    await sql`ROLLBACK TO SAVEPOINT no_longer_accepted`;
    await denied(funds(17999));
    await denied({ ...funds(18000), currency: "USD" });
    await denied({ ...funds(18000), method: "bank" });
    expect(await status()).toEqual(empty);
    const full = funds(18000);
    const accepted = await confirm(full);
    expect(await confirm(full)).toBe(accepted);
    expect(await status()).toEqual({ ...empty, lines: 2, allocations: 1 });
    const [held] = await sql`SELECT o.expires_at=now()-interval '2 days' AND o.final_minor=18000
        AND o.confirmed_at>o.expires_at AND (SELECT min(a.activated_at) FROM billing.package_activations a
        WHERE a.selection_id=o.package_selection_id)>=o.confirmed_at AS ok
        FROM billing.commerce_orders o WHERE id=${id}`;
    expect(held.ok).toBe(true);
    await sql`DELETE FROM storage.objects WHERE bucket_id='commerce-receipts' AND name=${id + "/" + replacement}`;
    const [replayed] = await sql`SELECT billing.commerce_activate(${id}) AS id`;
    expect(replayed.id).toBe(id);
    expect(await status()).toEqual({ ...empty, lines: 2, allocations: 1 });
    await sql`ROLLBACK TO SAVEPOINT delayed_confirmation`;
    const firstPayment = await confirm(funds(7000));
    expect(await status()).toEqual({ ...empty, allocations: 1 });
    const [partial] =
      await sql`SELECT review_status='pending' AS pending FROM billing.commerce_orders WHERE id=${id}`;
    expect(partial.pending).toBe(true);
    await sql`SAVEPOINT part_already_paid`;
    await sql`UPDATE billing.commerce_orders SET created_at=now()-interval '4 days',expires_at=now()-interval '2 days' WHERE id=${id}`;
    await sql`UPDATE billing.commerce_receipts SET created_at=now()-interval '3 days' WHERE id=${replacement}`;
    await sql`UPDATE billing.commerce_receipts SET created_at=now()-interval '3 days 1 hour' WHERE id=${proofId}`;
    await sql`INSERT INTO storage.objects(bucket_id,name)
      SELECT 'commerce-receipts',storage_path FROM billing.commerce_receipts WHERE id=${replacement}`;
    await denied(funds(11000));
    await denied();
    expect(await status()).toEqual({ ...empty, allocations: 1 });
    await sql`ROLLBACK TO SAVEPOINT part_already_paid`;
    const rest = funds(11000);
    await sql`SAVEPOINT late_failure`;
    await sql
      .unsafe(
        `CREATE FUNCTION billing.reject_second_line() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF EXISTS (SELECT FROM billing.package_activations WHERE selection_id=NEW.selection_id)
      THEN RAISE EXCEPTION 'SECOND_LINE'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER reject_second_line BEFORE INSERT ON billing.package_activations
      FOR EACH ROW EXECUTE FUNCTION billing.reject_second_line();`,
      )
      .simple();
    await sql`SAVEPOINT confirm_both`;
    await expect(confirm(rest)).rejects.toMatchObject({ code: "P0001", message: "SECOND_LINE" });
    await sql`ROLLBACK TO SAVEPOINT confirm_both`;
    expect(await status()).toEqual({ ...empty, allocations: 1 });
    await sql`ROLLBACK TO SAVEPOINT late_failure`;
    const paid = await confirm(rest);
    expect(typeof paid).toBe("string");
    expect(await confirm(rest)).toBe(paid);
    const [again] = await sql`SELECT billing.commerce_activate(${id}) AS id`;
    expect(again.id).toBe(id);
    expect(await status()).toEqual({ ...empty, lines: 2, allocations: 2 });
    // Execute the real command and account reader in the same isolated PG17 trial.
    await sql`SAVEPOINT before_returns`;
    const proposal = (suffix = "") =>
      sql
        .unsafe(readFileSync("drizzle/proposed/package_month_refunds" + suffix + ".sql", "utf8"))
        .simple();
    const readers = async () =>
      (
        await sql`SELECT array_agg(pg_get_functiondef(oid) ORDER BY oid) AS defs
      FROM pg_proc WHERE pronamespace='billing'::regnamespace AND proname IN
      ('package_calendar','package_memberships','package_renewal_choice','package_membership_change','commercial_order_view')`
      )[0].defs;
    const previousOrders = async () =>
      (
        await sql`SELECT md5(billing.commercial_order_view(to_jsonb(legacy))::text) AS snapshot
       FROM (SELECT * FROM billing.commerce_orders WHERE package_selection_id IS NULL ORDER BY id LIMIT 10) legacy`
      ).map((r) => r.snapshot);
    const existingOrders = await previousOrders();
    expect(existingOrders.length).toBeGreaterThan(0);
    const priorReaders = await readers();
    await proposal();
    await proposal(".rollback");
    expect((await readers()).length).toBe(5);
    expect(await readers()).toEqual(priorReaders);
    await proposal();
    expect(await previousOrders()).toEqual(existingOrders);
    const returnFunds = async (data: Record<string, unknown>) => {
      await actor(sql, admins[0]);
      const result = await command<{ id: string }>(sql, "refund", data);
      await sql`SET LOCAL ROLE NONE`;
      return result.id;
    };
    const refund = (payment: string, amount: number, order = id) => ({
      payment_id: payment,
      order_id: order,
      amount_minor: amount,
      reference: randomUUID(),
      reason: "Verified synthetic return",
      revoke_access: false,
      funds_verified: true,
      key: randomUUID(),
    });
    const accountLines = async () => {
      await actor(sql, buyer);
      const [snapshot] = await sql`SELECT count(*)::int AS n
       FROM jsonb_array_elements(public.package_account_read()->'groups') g
       CROSS JOIN LATERAL jsonb_array_elements(g->'items') item`;
      await sql`SET LOCAL ROLE NONE`;
      return snapshot.n;
    };
    const periods = async () =>
      await sql`SELECT source_line,scope_key,starts_at::text AS start,ends_at::text AS finish
        FROM billing.package_usage_periods(${buyer},${buyer},'technical')
        ORDER BY scope_key,starts_at,source_line`;
    const stateOfReturn = async () =>
      (
        await sql`SELECT review_status AS state,
      (SELECT count(*)::int FROM billing.package_returned_lines WHERE order_id=${id}) AS withdrawn,
      (SELECT sum(amount_minor)::int FROM billing.commerce_refunds WHERE order_id=${id}) AS credited
      FROM billing.commerce_orders WHERE id=${id}`
      )[0];
    const buyMonth = async () => {
      const selection = randomUUID();
      await buyerContext(buyer);
      await sql`INSERT INTO billing.package_quotes(id,buyer,region,allocation,shown_minor)
        VALUES(${selection},${buyer},'EG',${proof}::text::jsonb,9000)`;
      await sql`SELECT billing.accept_package_quote(${selection},${buyer},'EG',ARRAY[${buyer}::uuid])`;
      await sql`UPDATE billing.package_order_control SET enabled=true WHERE singleton`;
      const order = await prepare("instapay", randomUUID(), selection);
      const payment = await confirm({
        ...funds(9000),
        allocations: [{ order_id: order, amount_minor: 9000 }],
      });
      return { order, payment };
    };
    const paidParts = await periods();
    expect(paidParts).toHaveLength(2);
    expect(await accountLines()).toBe(2);
    const [closed] = await sql`SELECT source_line AS target,
      billing.package_membership_key(${buyer},source_line,0,'line',NULL) AS ref
      FROM billing.package_activations WHERE selection_id=${sid} ORDER BY source_line LIMIT 1`;
    // Exercise the buyer RPC while paid sales are paused. Isolate the two remaining
    // commerce layers and the decision history from the original refund scenarios.
    await sql`SAVEPOINT manage_account`;
    for (const layer of ["quote_route", "stripe_risk", "account_manage"]) {
      await sql.unsafe(readFileSync("drizzle/proposed/package_" + layer + ".sql", "utf8")).simple();
    }
    const activity = async () =>
      (
        await sql`SELECT
        (SELECT count(*)::int FROM billing.commerce_orders WHERE user_id=${buyer}) AS orders,
        (SELECT count(*)::int FROM billing.commerce_payments) AS payments,
        (SELECT enabled FROM billing.package_order_control WHERE singleton) AS selling`
      )[0];
    const beforeDecision = await activity();
    expect(beforeDecision.selling).toBe(false);
    const readActions = async () => {
      const [row] = await sql`WITH current_account AS MATERIALIZED (
        SELECT public.package_account_manage('{"action":"read"}'::jsonb) AS payload
      )
      SELECT payload->'account'=public.package_account_read() AS matches,
        payload->'previous' AS previous, jsonb_array_length(payload->'actions') AS total,
        item->'rename' AS rename, item->>'accept' AS approval, item->>'stop' AS withdrawal
      FROM current_account CROSS JOIN LATERAL jsonb_array_elements(payload->'actions') item
      WHERE item->>'ref'=${closed.ref}::text`;
      expect(row).toMatchObject({ matches: true, previous: [], total: 2, rename: false });
      return row;
    };
    const decide = async (payload: Record<string, unknown>) => {
      const [row] =
        await sql`SELECT public.package_account_manage(${JSON.stringify(payload)}::text::jsonb) AS ok`;
      expect(row.ok).toBe(true);
    };
    await actor(sql, buyer);
    const initial = await readActions();
    expect(initial.approval).toMatch(/^[a-f0-9]{64}$/);
    expect(initial.withdrawal).toBeNull();
    const approval = {
      action: "accept",
      ref: closed.ref,
      actionKey: initial.approval,
      requestId: randomUUID(),
    };
    // An opt-in and its replay must remain non-financial even when sales are open.
    await sql`SAVEPOINT renewal_while_selling`;
    await sql`SET LOCAL ROLE NONE`;
    await sql`UPDATE billing.package_order_control SET enabled=true WHERE singleton`;
    const activityWithRights = async () =>
      (
        await sql`SELECT
          (SELECT count(*)::int FROM billing.commerce_orders) AS orders,
          (SELECT count(*)::int FROM billing.commerce_payments) AS payments,
          (SELECT count(*)::int FROM billing.commerce_allocations) AS allocations,
          (SELECT count(*)::int FROM billing.commerce_provider_references) AS references_count,
          (SELECT count(*)::int FROM billing.commerce_entitlements) AS entitlements,
          (SELECT count(*)::int FROM billing.package_activations) AS activations,
          (SELECT count(*)::int FROM billing.package_term_promises) AS promises,
          (SELECT count(*)::int FROM billing.package_renewal_events) AS events,
          (SELECT enabled FROM billing.package_order_control WHERE singleton) AS selling`
      )[0];
    const openSales = await activityWithRights();
    expect(openSales.selling).toBe(true);
    for (let attempt = 0; attempt < 2; attempt++) {
      await actor(sql, buyer);
      await decide(approval);
      expect((await readActions()).withdrawal).toMatch(/^[a-f0-9]{64}$/);
      await sql`SET LOCAL ROLE NONE`;
      expect(await activityWithRights()).toEqual({ ...openSales, events: openSales.events + 1 });
      expect(await periods()).toEqual(paidParts);
    }
    await sql`ROLLBACK TO SAVEPOINT renewal_while_selling`;
    await sql`RELEASE SAVEPOINT renewal_while_selling`;
    await sql`SET LOCAL ROLE NONE`;
    expect(await activityWithRights()).toEqual({ ...openSales, selling: false });
    await actor(sql, buyer);
    expect(await readActions()).toEqual(initial);

    await decide(approval);
    await decide(approval);
    const confirmedRenewal = await readActions();
    expect(confirmedRenewal.approval).toBeNull();
    expect(confirmedRenewal.withdrawal).toMatch(/^[a-f0-9]{64}$/);
    const withdrawal = {
      action: "stop",
      ref: closed.ref,
      actionKey: confirmedRenewal.withdrawal,
      requestId: randomUUID(),
    };
    await invalid(
      () => decide({ ...withdrawal, requestId: approval.requestId }),
      "P0001",
      "REQUEST_CHANGED",
    );
    await decide(withdrawal);
    await decide(withdrawal);
    await decide(approval); // A delayed retry cannot undo the later stop.
    const stopped = await readActions();
    expect(stopped.withdrawal).toBeNull();
    expect(stopped.approval).toMatch(/^[a-f0-9]{64}$/);
    expect(stopped.approval).not.toBe(initial.approval);
    await sql`SET LOCAL ROLE NONE`;
    const history = await sql`SELECT version,choice FROM billing.package_renewal_events
      WHERE buyer=${buyer} AND source_line=${closed.target} ORDER BY version`;
    expect(Array.from(history)).toEqual([
      { version: 1, choice: "accept" },
      { version: 2, choice: "stop" },
    ]);
    expect(await activity()).toEqual(beforeDecision);
    expect(await periods()).toEqual(paidParts);
    // Returning just this line must drop both its displayed action and a saved key.
    await returnFunds({
      ...refund(paid, 9000),
      revoke_access: true,
      package_return_line: closed.target,
    });
    expect(await stateOfReturn()).toEqual({ state: "confirmed", withdrawn: 1, credited: 9000 });
    await actor(sql, buyer);
    const [afterLineRefund] =
      await sql`SELECT public.package_account_manage('{"action":"read"}'::jsonb) AS payload`;
    expect(afterLineRefund.payload.actions).toHaveLength(1);
    expect(afterLineRefund.payload.actions[0].ref).not.toBe(closed.ref);
    expect(afterLineRefund.payload.previous).toEqual([]);
    await invalid(
      () => decide({ ...approval, actionKey: stopped.approval, requestId: randomUUID() }),
      "P0001",
      "RENEWAL_UNAVAILABLE",
    );
    await sql`SET LOCAL ROLE NONE`;
    await sql`ROLLBACK TO SAVEPOINT manage_account`;
    await sql`RELEASE SAVEPOINT manage_account`;
    const [restoredAccountSetup] =
      await sql`SELECT to_regprocedure('public.package_account_manage(jsonb)') AS rpc`;
    expect(restoredAccountSetup.rpc).toBeNull();
    expect(await periods()).toEqual(paidParts);
    const first = refund(paid, 4000);
    const returned = await returnFunds(first);
    expect(typeof returned).toBe("string");
    expect(await returnFunds(first)).toBe(returned);
    await invalid(
      () => returnFunds({ ...first, key: randomUUID(), reference: first.reference.toUpperCase() }),
      "P0001",
      "PACKAGE_REFUND_REFERENCE",
    );
    await invalid(
      () => returnFunds({ ...first, amount_minor: 4001 }),
      "P0001",
      "COMMERCE_RETRY_CONFLICT",
    );
    await invalid(() => returnFunds(refund(paid, 7001)), "P0001");
    expect(await stateOfReturn()).toEqual({ state: "confirmed", withdrawn: 0, credited: 4000 });
    expect(await periods()).toEqual(paidParts);
    expect(await accountLines()).toBe(2);
    const nextMonth = await buyMonth();
    const [, , later] = await periods();
    expect(later.scope_key).toBe("technical");
    expect(later.start).toBe(paidParts[1].finish);
    await returnFunds({ ...refund(paid, 7000), revoke_access: true });
    expect(await stateOfReturn()).toEqual({ state: "confirmed", withdrawn: 0, credited: 11000 });
    expect(await accountLines()).toBe(3);
    // A free week announced after purchase must not disappear with the first month.
    const pause = JSON.stringify({
      key: randomUUID(),
      title: "Synthetic later pause",
      enabled: true,
      targets: ["platform"],
      starts_at: new Date(Date.parse(paidParts[1].start) + 5 * 86400000).toISOString(),
      ends_at: new Date(Date.parse(paidParts[1].start) + 10 * 86400000).toISOString(),
      assistant_questions: 100,
      email_notices: false,
    });
    await actor(sql, admins[0]);
    await sql`SELECT public.free_access_window_command('create',${pause}::text::jsonb)`;
    await sql`SET LOCAL ROLE NONE`;
    const queued = (await periods())[2];
    expect(Date.parse(queued.start)).toBeGreaterThan(Date.parse(later.start));
    await invalid(
      () => returnFunds({ ...refund(firstPayment, 4000), reference: first.reference }),
      "P0001",
      "PACKAGE_REFUND_REFERENCE",
    );
    const lastPart = refund(firstPayment, 7000);
    const completion = await returnFunds(lastPart);
    expect(await returnFunds(lastPart)).toBe(completion);
    expect(await stateOfReturn()).toEqual({ state: "refunded", withdrawn: 2, credited: 18000 });
    expect(await periods()).toEqual([queued]);
    await sql`SAVEPOINT extra_free`;
    const nextPause = {
      ...JSON.parse(pause),
      key: randomUUID(),
      title: "Synthetic third pause",
      starts_at: new Date(Date.parse(queued.start) - 86400000).toISOString(),
      ends_at: new Date(Date.parse(queued.start) + 2 * 86400000).toISOString(),
    };
    await actor(sql, admins[0]);
    await sql`SELECT public.free_access_window_command('create',${JSON.stringify(nextPause)}::text::jsonb)`;
    await sql`SET LOCAL ROLE NONE`;
    const [delayed] = await periods();
    expect(Date.parse(delayed.start)).toBe(Date.parse(nextPause.ends_at));
    const [duration] = await sql`SELECT
  ((${delayed.finish}::timestamptz AT TIME ZONE 'Africa/Cairo') - (${delayed.start}::timestamptz AT TIME ZONE 'Africa/Cairo')) >=
  ((${queued.finish}::timestamptz AT TIME ZONE 'Africa/Cairo') - (${queued.start}::timestamptz AT TIME ZONE 'Africa/Cairo')) AS preserved`;
    expect(duration.preserved).toBe(true);
    await sql`ROLLBACK TO SAVEPOINT extra_free`;

    expect(await accountLines()).toBe(1);
    await invalid(
      () =>
        sql`SELECT billing.package_renewal_choice(${buyer},${closed.target},0,gen_random_uuid(),'stop',NULL)`,
      "P0001",
      "RENEWAL_UNAVAILABLE",
    );
    await invalid(
      () =>
        sql`SELECT billing.package_membership_change(${buyer},${closed.ref},'old','stop',gen_random_uuid())`,
      "P0001",
      "RENEWAL_UNAVAILABLE",
    );
    expect((await sql`SELECT billing.commerce_activate(${id}) AS id`)[0].id).toBeNull();
    await returnFunds(refund(nextMonth.payment, 9000, nextMonth.order));
    expect(await periods()).toHaveLength(0);
    expect(await accountLines()).toBe(0);
    // The earlier trial deliberately covers the platform for 13 days.
    // End that synthetic pause here so one new service starts immediately.
    await sql`UPDATE billing.free_access_windows SET enabled=false WHERE enabled AND starts_at<=clock_timestamp()`;
    await buyMonth();
    const fresh = await periods();
    expect(fresh).toHaveLength(1);
    expect(Date.parse(fresh[0].start)).toBeLessThan(Date.parse(later.start));
    expect(await accountLines()).toBe(1);
    // Same discounted receipt, two decisions: general refund versus an explicit cancellation.
    // Ensure the real input contract passes the line through to the verified admin command.
    await sql`SAVEPOINT discounted_package`;
    const bundle = randomUUID(),
      coupon = randomUUID();
    const parts = [
      { tag: randomUUID(), scope: "technical", price: 20000 },
      { tag: randomUUID(), scope: "academic", price: 30000 },
    ];
    for (const part of parts) {
      const item = JSON.stringify({
        ...JSON.parse(doc),
        name: "Test " + part.scope,
        lines: [part.scope],
        prices: [
          { market: "EG", term: "month", currency: "EGP", amountMinor: part.price },
          { market: "EG", term: "year", currency: "EGP", amountMinor: 90000 },
        ],
      });
      await sql`INSERT INTO billing.package_editor_events(package_id,revision,action,document,effective_at,author_id,request_id)
        VALUES(${part.tag},1,'save',${item}::text::jsonb,NULL,${admins[0]},gen_random_uuid()),
              (${part.tag},2,'schedule',${item}::text::jsonb,now()-interval '1 day',${admins[0]},gen_random_uuid())`;
    }
    const ids = sql.array(parts.map((part) => part.tag));
    await sql`INSERT INTO billing.package_deals(id,revision,kind,package_ids,term,region,bps,code,starts_at,ends_at,max_uses)
      VALUES(${bundle},1,'bundle',${ids}::uuid[],'month','EG',1000,NULL,now()-interval '1 day',now()+interval '1 day',NULL),
            (${coupon},1,'coupon',${ids}::uuid[],'month','EG',2000,'SAVE20',now()-interval '1 day',now()+interval '1 day',2)`;
    // Carry the actual two catalogue choices and coupon through the server quotation.
    // The caller supplies no line prices, discounts or net amount.
    await buyerContext(buyer);
    const session = nativeQuotation(sql, buyer);
    const choices = parts.map(({ tag }) => ({
      packageId: tag,
      revision: 2,
      term: "month",
      beneficiaryId: buyer,
    }));
    // Receipt uploaded on time, reviewed after the deadline. Check the actual
    // transfer path, then return one annual line without cancelling the month.
    await sql`SAVEPOINT mixed_review`;
    const mixed = await session.prepare([choices[0], { ...choices[1], term: "year" }]);
    if (!mixed.quoteId || !mixed.view.ok) throw new Error("Missing mixed quote");
    expect(mixed.view.totalMinor).toBe(110000);
    const mixedId = await prepare("instapay", randomUUID(), mixed.quoteId);
    const mixedReceipt = randomUUID();
    await attach(mixedReceipt, mixedId);
    await sql`UPDATE billing.commerce_orders SET created_at=now()-interval '4 days',expires_at=now()-interval '2 days' WHERE id=${mixedId}`;
    await sql`UPDATE billing.commerce_receipts SET created_at=now()-interval '3 days' WHERE id=${mixedReceipt}`;
    await sql`INSERT INTO storage.objects(bucket_id,name)
       SELECT 'commerce-receipts',storage_path FROM billing.commerce_receipts WHERE id=${mixedReceipt}`;
    const mixedFunds = {
      ...funds(110000),
      allocations: [{ order_id: mixedId, amount_minor: 110000 }],
    };
    const mixedPaid = await confirm(mixedFunds);
    expect(await confirm(mixedFunds)).toBe(mixedPaid);
    const mixedStatus = async () =>
      await sql`SELECT t.term, a.activated_at>=o.confirmed_at AND o.confirmed_at>o.expires_at AS reviewed,
        r.source_line IS NOT NULL AS cancelled
        FROM billing.commerce_orders o JOIN billing.package_chosen_terms t ON t.selection_id=o.package_selection_id
        JOIN billing.package_activations a ON a.source_line=t.source_line
        LEFT JOIN billing.package_returned_lines r ON r.source_line=t.source_line
        WHERE o.id=${mixedId} AND o.billing_interval='custom' ORDER BY t.term`;
    const monthLine = { term: "month", reviewed: true, cancelled: false };
    const yearLine = { ...monthLine, term: "year" };
    expect(await mixedStatus()).toEqual([monthLine, yearLine]);
    const [annualLine] = await sql`SELECT source_line FROM billing.package_chosen_terms
      WHERE selection_id=${mixed.quoteId} AND term='year'`;
    await returnFunds({
      ...refund(mixedPaid, 90000, mixedId),
      revoke_access: true,
      package_return_line: annualLine.source_line,
    });
    expect(await mixedStatus()).toEqual([monthLine, { ...yearLine, cancelled: true }]);
    expect(await periods()).toHaveLength(fresh.length + 1);
    await sql`ROLLBACK TO SAVEPOINT mixed_review`;
    await sql`RELEASE SAVEPOINT mixed_review`;
    const discount = { code: "SAVE20", group: "track/month/EG/" };
    const { quoteId: joint, view } = await session.prepare(choices, discount);
    if (!joint || !view.ok) throw new Error("Missing discounted package quote");
    expect(view.totalMinor).toBe(36000);
    expect(view.groups[0].lines).toEqual(
      parts.map(({ price }) =>
        expect.objectContaining({
          originalMinor: price,
          bundleDiscountMinor: price / 10,
          couponDiscountMinor: (price * 18) / 100,
          finalMinor: (price * 72) / 100,
          renewalMinor: (price * 9) / 10,
          afterCouponMinor: (price * 9) / 10,
        }),
      ),
    );
    const checkoutKey = randomUUID();
    const purchase = () => prepare("instapay", checkoutKey, joint);
    const effects = async () =>
      (
        await sql`SELECT
      (SELECT count(*)::int FROM billing.package_confirmed_prices WHERE coupon_id=${coupon}) AS uses,
      (SELECT count(*)::int FROM billing.commerce_orders WHERE package_selection_id=${joint}) AS orders,
      (SELECT count(*)::int FROM billing.package_activations WHERE selection_id=${joint}) AS grants`
      )[0];
    await sql`UPDATE billing.package_order_control SET enabled=false WHERE singleton`;
    await invalid(purchase, "P0001", "PACKAGE_SALES_PAUSED");
    await sql`UPDATE billing.package_order_control SET enabled=true WHERE singleton`;
    await sql`SAVEPOINT zero_quote`;
    await sql`UPDATE billing.package_quotes SET shown_minor=0 WHERE id=${joint}`;
    await invalid(purchase, "P0001", "PACKAGE_ORDER_UNAVAILABLE");
    await sql`ROLLBACK TO SAVEPOINT zero_quote`;
    await sql`RELEASE SAVEPOINT zero_quote`;
    await invalid(
      () => prepare("paymob", checkoutKey, joint),
      "P0001",
      "COMMERCE_METHOD_UNAVAILABLE",
    );
    expect(await effects()).toEqual({ uses: 0, orders: 0, grants: 0 });
    const pair = await purchase();
    const [match] =
      await sql`SELECT p.total_minor::int AS due,o.final_minor::int AS amount FROM billing.package_confirmed_prices p
      JOIN billing.commerce_orders o ON o.package_selection_id=p.selection_id
      WHERE p.selection_id=${joint} AND o.id=${pair}`;
    expect(match).toEqual({ due: 36000, amount: view.totalMinor });
    const usesNow = async () =>
      (await sql`SELECT billing.package_coupon_uses(${coupon})::int AS used`)[0].used;
    expect(await usesNow()).toBe(1);
    await sql`SAVEPOINT coupon_unpaid`;
    // A late review retains the discount while a receipt remains on file.
    // Once the order has expired without a receipt or payment, recovery
    // and the coupon counter must both treat that attempt as closed.
    const missingProof = randomUUID();
    await attach(missingProof, pair);
    await buyerContext(buyer);
    await sql`UPDATE billing.commerce_orders SET expires_at=clock_timestamp() WHERE id=${pair}`;
    expect(await usesNow()).toBe(1);
    expect(await purchase()).toBe(pair);
    await sql`SELECT set_config('request.jwt.claim.role','service_role',true)`;
    await sql`SET LOCAL ROLE service_role`;
    await sql`SELECT public.commerce_receipt(${buyer},'discard',
      jsonb_build_object('order_id',${pair}::uuid,'id',${missingProof}::uuid))`;
    await sql`SET LOCAL ROLE NONE`;
    await buyerContext(buyer);
    expect(await usesNow()).toBe(0);
    await invalid(purchase, "P0001", "PACKAGE_ORDER_EXPIRED");
    await sql`ROLLBACK TO SAVEPOINT coupon_unpaid`;
    await actor(sql, admins[0]);
    await command(sql, "review", { id: pair, status: "more_info", reason: "Awaiting evidence" });
    await buyerContext(buyer);
    expect(await usesNow()).toBe(1);
    await sql`UPDATE billing.commerce_orders SET expires_at=clock_timestamp() WHERE id=${pair}`;
    expect(await usesNow()).toBe(0);
    await invalid(purchase, "P0001", "PACKAGE_ORDER_EXPIRED");
    await sql`ROLLBACK TO SAVEPOINT coupon_unpaid`;
    const proofForCoupon = randomUUID();
    await attach(proofForCoupon, pair);
    await actor(sql, admins[0]);
    await command(sql, "review", {
      id: pair,
      status: "rejected",
      reason: "Unreadable synthetic receipt",
    });
    await buyerContext(buyer);
    expect(await usesNow()).toBe(1);
    await sql`UPDATE billing.commerce_orders SET expires_at=clock_timestamp() WHERE id=${pair}`;
    expect(await usesNow()).toBe(0);
    await invalid(purchase, "P0001", "PACKAGE_ORDER_EXPIRED");
    await actor(sql, admins[0]);
    await invalid(
      () => command(sql, "review", { id: pair, status: "more_info", reason: "Late review" }),
      "P0001",
      "PACKAGE_ORDER_EXPIRED",
    );
    await buyerContext(buyer);
    await invalid(() => attach(randomUUID(), pair), "P0001", "COMMERCE_RECEIPT_ORDER_CLOSED");
    expect(await usesNow()).toBe(0);
    await sql`ROLLBACK TO SAVEPOINT coupon_unpaid`;
    await sql`UPDATE billing.commerce_orders SET created_at=now()-interval '4 days',
      expires_at=now()-interval '2 days' WHERE id=${pair}`;
    expect(await usesNow()).toBe(0);
    // Expiry frees capacity without rewriting history.
    expect(await effects()).toEqual({ uses: 1, orders: 1, grants: 0 });
    await sql`ROLLBACK TO SAVEPOINT coupon_unpaid`;
    await actor(sql, buyer);
    await command(sql, "cancel_order", { id: pair });
    await sql`SET LOCAL ROLE NONE`;
    expect(await usesNow()).toBe(0);
    expect(await purchase()).toBe(pair);
    await invalid(
      () => prepare("instapay", randomUUID(), joint),
      "P0001",
      "PACKAGE_ORDER_UNAVAILABLE",
    );
    await sql`ROLLBACK TO SAVEPOINT coupon_unpaid`;
    await sql`RELEASE SAVEPOINT coupon_unpaid`;
    expect(await usesNow()).toBe(1);
    await sql`SAVEPOINT paid_quote_replay`;
    await sql`UPDATE billing.package_quotes SET created_at=now()-interval '1 hour',expires_at=now()-interval '1 minute' WHERE id=${joint}`;
    expect(await purchase()).toBe(pair);
    expect(await effects()).toEqual({ uses: 1, orders: 1, grants: 0 });
    await sql`ROLLBACK TO SAVEPOINT paid_quote_replay`;
    await sql`RELEASE SAVEPOINT paid_quote_replay`;
    const settlePair = async (n: number) =>
      confirm({ ...funds(n), allocations: [{ order_id: pair, amount_minor: n }] });
    const deposit = await settlePair(7000);
    expect(await usesNow()).toBe(1);
    const balance = await settlePair(29000);
    const [selected] = await sql`SELECT source_line AS target FROM billing.package_chosen_terms
        WHERE selection_id=${joint} AND package_id=${parts[0].tag}`;
    const requestLine = async (data: ReturnType<typeof refund>, target = selected.target) => {
      return returnFunds({ ...data, revoke_access: true, package_return_line: target });
    };
    const originalPair = await periods();
    expect(originalPair).toHaveLength(3);
    const [started] = await sql`SELECT count(*)::int AS n
      FROM billing.package_periods(${buyer},${buyer}) p
      JOIN billing.package_chosen_terms t ON t.source_line=p.source_line
      WHERE t.selection_id=${joint} AND p.starts_at<=clock_timestamp()`;
    expect(started.n).toBe(1);
    expect(await accountLines()).toBe(3);
    const projectRefundLines = async (suffix = "") =>
      sql
        .unsafe(
          readFileSync("drizzle/proposed/package_refund_details" + suffix + ".sql", "utf8").replace(
            /\r\n/g,
            "\n",
          ),
        )
        .simple();
    const summaryDefinition = async () =>
      (
        await sql`SELECT pg_get_functiondef('billing.package_order_summary(uuid)'::regprocedure) AS definition`
      )[0].definition;
    const originalSummary = await summaryDefinition();
    await projectRefundLines();
    const refundOptions = async (expectedMode: string, returned: number | null) => {
      await actor(sql, admins[0]);
      const result = await command<{ orders: Order[] }>(sql, "admin_list", {});
      await sql`SET LOCAL ROLE NONE`;
      const options = result.orders.find((item) => item.id === pair)?.package_refund;
      expect(options?.mode).toEqual(expectedMode);
      const option = options?.lines.find((item) => item.id === selected.target);
      if (returned === null) expect(option).toBeUndefined();
      else
        expect(option).toEqual({
          id: selected.target,
          name: "Test technical",
          term: "month",
          price_minor: 14400,
          returned_minor: returned,
        });
      expect(options?.lines.map((x) => x.price_minor).sort((a, b) => a - b)).toEqual(
        returned === null ? [21600] : [14400, 21600],
      );
    };
    await refundOptions("choose", 0);
    // A downgraded session must not receive private line identifiers, even for a buyer with the admin role.
    await actor(sql, admins[0]);
    await sql`SET LOCAL ROLE NONE`;
    await sql`SELECT set_config('request.jwt.claim.aal','aal1',true)`;
    const [downgraded] =
      await sql`SELECT billing.package_order_summary(${pair}) ? 'package_refund' AS leaked`;
    expect(downgraded.leaked).toBe(false);
    const checkDisplayed = async (refunded: number, cancelled: string[]) => {
      const expected = {
        paid_minor: 36000,
        refunded_minor: refunded,
        net_minor: 36000 - refunded,
        items: ["Test academic", "Test technical"].map((name) => ({
          name,
          names: {},
          term: "month",
          cancelled: cancelled.includes(name),
        })),
      };
      type ShownOrder = { id: string; package_summary?: typeof expected; package_refund?: unknown };
      for (const action of ["order", "my_list", "admin_list"] as const) {
        await actor(sql, action === "admin_list" ? admins[0] : buyer);
        const response = await command<ShownOrder & { orders?: ShownOrder[] }>(
          sql,
          action,
          action === "order" ? { id: pair } : {},
        );
        const shown = action === "order" ? response : response.orders?.find((x) => x.id === pair);
        if (action !== "admin_list") expect(shown).not.toHaveProperty("package_refund");
        const displayed = shown?.package_summary;
        expect(displayed).toBeDefined();
        expect({
          ...displayed,
          items: displayed?.items.slice().sort((a, b) => a.name.localeCompare(b.name)),
        }).toEqual(expected);
        await sql`SET LOCAL ROLE NONE`;
      }
    };
    await checkDisplayed(0, []);
    // Same buyer renews both active scopes. Only a full return before
    // either new period begins restores the second coupon reservation.
    await sql`SAVEPOINT unopened_renewal`;
    await buyerContext(buyer);
    const queuedSale = await session.prepare(choices, discount);
    if (!queuedSale.quoteId || !queuedSale.view.ok) throw new Error("Missing renewal quote");
    expect(queuedSale.view.totalMinor).toBe(36000);
    const future = await prepare("instapay", randomUUID(), queuedSale.quoteId);
    const pendingFunds = await confirm({
      ...funds(36000),
      allocations: [{ order_id: future, amount_minor: 36000 }],
    });
    expect(await usesNow()).toBe(2);
    await returnFunds(refund(pendingFunds, 1000, future));
    expect(await usesNow()).toBe(2);
    const fullReturn = refund(pendingFunds, 35000, future);
    const lastReturn = await returnFunds(fullReturn);
    expect(await returnFunds(fullReturn)).toBe(lastReturn);
    expect(await usesNow()).toBe(1);
    expect(
      (
        await sql`SELECT count(*)::int AS n FROM billing.package_coupon_releases WHERE order_id=${future}`
      )[0].n,
    ).toBe(1);
    await buyerContext(buyer);
    const restored = await session.prepare(choices, discount);
    if (!restored.quoteId || !restored.view.ok)
      throw new Error("Coupon not restored for unused renewal");
    expect(restored.view.totalMinor).toBe(36000);
    expect(await prepare("instapay", randomUUID(), restored.quoteId)).not.toBe(future);
    expect(await usesNow()).toBe(2);
    await sql`ROLLBACK TO SAVEPOINT unopened_renewal`;
    await sql`RELEASE SAVEPOINT unopened_renewal`;

    await actor(sql, students[0]);
    const unrelated = await command<{ orders: { id: string }[] }>(sql, "my_list", {});
    expect(unrelated.orders.some((o) => o.id === pair)).toBe(false);
    await invalid(() => command(sql, "order", { id: pair }), "42501", "COMMERCE_ORDER_FORBIDDEN");
    await sql`SET LOCAL ROLE NONE`;
    await sql`SAVEPOINT money_only`;
    await returnFunds(refund(balance, 14400, pair));
    expect(await usesNow()).toBe(1);
    await checkDisplayed(14400, []);
    await refundOptions("general", 0);
    expect(await periods()).toEqual(originalPair);
    expect(await accountLines()).toBe(3);
    await invalid(
      () => requestLine(refund(balance, 14400, pair)),
      "P0001",
      "PACKAGE_RETURN_CONFLICT",
    );
    await sql`ROLLBACK TO SAVEPOINT money_only`;
    await invalid(
      () => requestLine(refund(balance, 14401, pair)),
      "P0001",
      "PACKAGE_RETURN_AMOUNT",
    );
    await invalid(
      () => requestLine(refund(balance, 14400, pair), closed.target),
      "P0001",
      "PACKAGE_RETURN_LINE",
    );
    const split = refund(deposit, 7000, pair);
    const upperLine = String(selected.target).toUpperCase();
    const partReceipt = await requestLine(split, upperLine);
    expect(typeof partReceipt).toBe("string");
    expect(await requestLine(split, upperLine)).toBe(partReceipt);
    await refundOptions("line", 7000);
    await invalid(() => requestLine(split, closed.target), "P0001", "COMMERCE_RETRY_CONFLICT");
    expect(await periods()).toEqual(originalPair);
    await requestLine(refund(balance, 7400, pair));
    expect(await periods()).toEqual(originalPair.filter((x) => x.source_line !== selected.target));
    expect(await accountLines()).toBe(2);
    const [left] = await sql`SELECT (o.final_minor-sum(r.amount_minor))::int AS net
      FROM billing.commerce_orders o JOIN billing.commerce_refunds r ON o.id=r.order_id
      WHERE o.id=${pair} GROUP BY o.id,o.final_minor`;
    expect(left.net).toBe(21600);
    await checkDisplayed(14400, ["Test technical"]);
    await refundOptions("line", null);
    await invalid(() => requestLine(refund(balance, 1, pair)), "P0001", "PACKAGE_RETURN_LINE");
    await invalid(
      () => returnFunds(refund(balance, 21600, pair)),
      "P0001",
      "PACKAGE_RETURN_CONFLICT",
    );
    const [other] = await sql`SELECT source_line AS target FROM billing.package_chosen_terms
        WHERE selection_id=${joint} AND package_id=${parts[1].tag}`;
    await requestLine(refund(balance, 21600, pair), other.target);
    const [done] = await sql`SELECT o.review_status AS status,sum(r.amount_minor)::int AS total,
       count(*) FILTER(WHERE (r.parameters->>'package_return_line')::uuid=${selected.target}::uuid)::int AS tagged
       FROM billing.commerce_orders o JOIN billing.commerce_refunds r ON r.order_id=o.id
       WHERE o.id=${pair} GROUP BY o.id,o.review_status`;
    expect(done).toEqual({ status: "refunded", total: 36000, tagged: 2 });
    expect(await usesNow()).toBe(1);
    await checkDisplayed(36000, ["Test technical", "Test academic"]);
    await projectRefundLines(".rollback");
    expect(await summaryDefinition()).toBe(originalSummary);
    await checkDisplayed(36000, ["Test technical", "Test academic"]);
    expect(await periods()).toEqual(fresh);
    expect(await accountLines()).toBe(1);
    // A fully waived component is bundled with a paying line in this purchase.
    const waived = randomUUID(),
      freeCode = randomUUID();
    await sql`INSERT INTO billing.package_deals(id,revision,kind,package_ids,term,region,bps,code,starts_at,ends_at)
      VALUES(${freeCode},1,'coupon',ARRAY[${parts[0].tag}::uuid],'month','EG',10000,'WAIVED',now()-interval '1 day',now()+interval '1 day')`;
    const waivedOffer = JSON.stringify(
      parts.map(({ tag, price }, i) => ({
        ...line,
        packageId: tag,
        original: price,
        coupon: i === 0 ? { id: freeCode, revision: 1 } : null,
        couponOff: i === 0 ? price : 0,
        final: i === 0 ? 0 : price,
        renewal: i === 0 ? null : price,
        afterCoupon: i === 0 ? null : price,
      })),
    );
    await buyerContext(buyer);
    await sql`INSERT INTO billing.package_quotes(id,buyer,region,allocation,shown_minor)
      VALUES(${waived},${buyer},'EG',${waivedOffer}::text::jsonb,30000)`;
    await sql`SELECT billing.accept_package_quote(${waived},${buyer},'EG',ARRAY[${buyer}::uuid])`;
    const waivedOrder = await prepare("instapay", randomUUID(), waived);
    const paymentForBoth = await confirm({
      ...funds(30000),
      allocations: [{ order_id: waivedOrder, amount_minor: 30000 }],
    });
    expect(await accountLines()).toBe(3);
    await returnFunds(refund(paymentForBoth, 30000, waivedOrder));
    expect(await accountLines()).toBe(1);
    await actor(sql, buyer);
    const waivedRead = await command<{ package_summary: { items: { cancelled: boolean }[] } }>(
      sql,
      "order",
      { id: waivedOrder },
    );
    expect(waivedRead.package_summary.items.filter((t) => t.cancelled)).toHaveLength(2);
    await sql`SET LOCAL ROLE NONE`;
    await sql`ROLLBACK TO SAVEPOINT discounted_package`;
    await invalid(() => proposal(".rollback"), "P0001", "PACKAGE_REFUNDS_PRESENT");
    await sql`ROLLBACK TO SAVEPOINT before_returns`;
    // This test needs the paired erasure routine as well as the consent
    // tables loaded in openDatabase. Execute the exact installed DO block.
    const consent = readFileSync("drizzle/migrations/0043_kids_ai_purpose_consent.sql", "utf8");
    const inventory = consent.match(
      /DO \$consent_erasure_inventory\$[\s\S]*?END \$consent_erasure_inventory\$;/g,
    );
    if (inventory?.length !== 1) throw new Error("Missing consent erasure migration");
    await sql.unsafe(inventory[0]).simple();
    // Exercise the existing retention writer, not a simplified UPDATE.
    await sql`SELECT set_config('request.jwt.claim.role','service_role',true),set_config('request.jwt.claim.sub',${buyer},true)`;
    await sql`UPDATE billing.account_deletion_control SET enabled=true,financial_retention_reference='synthetic-finance',
       crm_retention_reference='synthetic-crm',responder_reference='synthetic-owner',release_reference='synthetic-release'`;
    await sql`INSERT INTO billing.account_deletion_requests(user_id) VALUES (${buyer})`;
    const [claim] = await sql`SELECT public.lc09_claim_deletion(${buyer})->>'lease_token' AS token`;
    expect(typeof claim.token).toBe("string");
    await sql`SELECT public.lc09_advance_deletion(${buyer},${claim.token}::uuid,'provider_reconciled')`;
    await sql`SELECT public.lc09_advance_deletion(${buyer},${claim.token}::uuid,'learner_erased')`;
    const [retained] =
      await sql`SELECT count(*)::int AS orders, bool_and(recipient_email='' AND parameters='{}'::jsonb) AS hidden
      FROM billing.commerce_orders WHERE package_selection_id=${sid}`;
    expect(retained).toEqual({ orders: 2, hidden: true });
  } finally {
    await sql`ROLLBACK`;
  }
}

// One catalogue end to end: admin command, scheduled visibility, public pricing reader.
// The roles and temporary data only exist inside the PostgreSQL 17 trial transaction.
async function editorToPriceCards(doc: string) {
  const packageId = randomUUID();
  const labels = {
    "ar-EG": "باقة التجربة",
    "ar-MSA": "الباقة التجريبية",
    "ar-Gulf": "باقة تجريبية",
    en: "Synthetic monthly",
  };
  const rawDraft = JSON.parse(doc);
  const draft = {
    ...rawDraft,
    prices: [
      ...rawDraft.prices,
      { market: "INTL", currency: "USD", term: "year", amountMinor: 1200 },
    ],
    name: labels.en,
    sourceLocale: "en",
    translations: Object.fromEntries(
      (["ar-EG", "ar-MSA", "ar-Gulf"] as const).map((lang) => [
        lang,
        { name: labels[lang], description: labels[lang] },
      ]),
    ),
  };
  const edit = async (
    action: "save" | "schedule" | "stop",
    expected: number,
    body: Record<string, unknown>,
  ) => {
    await actor(observer, admins[0]);
    const payload = { action, expected, packageId, requestId: randomUUID(), ...body };
    const [row] =
      await observer`SELECT public.package_editor_command(${JSON.stringify(payload)}::text::jsonb)->>'revision' AS rev`;
    expect(Number(row.rev)).toBe(expected + 1);
    await observer`SET LOCAL ROLE NONE`;
  };
  const readPublic = async () => {
    await observer`SELECT set_config('request.jwt.claim.sub','',true),set_config('request.jwt.claim.role','anon',true),
     set_config('request.jwt.claim.aal','',true)`;
    await observer`SET LOCAL ROLE anon`;
    const [row] = await observer`SELECT public.package_public_prices() AS offers`;
    await observer`SET LOCAL ROLE NONE`;
    return row.offers;
  };
  const change = async (action: "schedule" | "stop", expected: number) => {
    const [now] =
      await observer`SELECT (extract(epoch FROM clock_timestamp())*1000)::bigint::text AS ms`;
    const target = Number(now.ms) + 850;
    await edit(action, expected, { effectiveAt: new Date(target).toISOString() });
    if (expected === 1) expect(await readPublic()).toEqual([]);
    // Wait for the server's effective instant without changing clocks or backdating data.
    await observer`SELECT pg_sleep(greatest(0,${target}::bigint/1000.0-extract(epoch FROM clock_timestamp()))::double precision)`;
  };
  await edit("save", 0, { draft });
  expect(await readPublic()).toEqual([]);
  await change("schedule", 1);
  const raw = await readPublic();
  expect(raw).toHaveLength(1);
  expect(raw[0].prices).toEqual(draft.prices);
  expect(raw[0]).not.toHaveProperty("packageId");
  const offers = publishedOffers(raw);
  for (const locale of ["ar-EG", "ar-MSA", "ar-Gulf", "en"] as const) {
    const cards = publicPriceCards(offers, locale);
    expect(cards).toHaveLength(1);
    expect(cards[0].name).toBe(labels[locale]);
    expect(cards[0].terms[0]).toMatchObject({ term: "month", market: "EG" });
    expect(cards[0].terms[0].amount).toContain("EGP");
    expect(cards[0].terms[0].amount).toContain("90");
    expect(cards[0].terms[1]).toMatchObject({ term: "year", market: "INTL" });
    expect(cards[0].terms[1].amount).toContain("USD");
    expect(cards[0].terms[1].amount).toContain("12");
  }
  const replacement = { ...draft, prices: [{ ...draft.prices[0], amountMinor: 12000 }] };
  await edit("save", 2, { draft: replacement });
  expect(await readPublic()).toEqual(raw);
  await change("schedule", 3);
  const changed = publishedOffers(await readPublic());
  expect(changed).toHaveLength(1);
  expect(changed[0].prices).toEqual(replacement.prices);
  for (const locale of ["ar-EG", "ar-MSA", "ar-Gulf", "en"] as const) {
    const updated = publicPriceCards(changed, locale)[0].terms[0].amount;
    expect(updated).toContain("120");
    expect(updated).not.toEqual(publicPriceCards(offers, locale)[0].terms[0].amount);
  }
  await change("stop", 4);
  expect(await readPublic()).toEqual([]);
}

// Rehearse the visitor read only inside the disposable database transaction.
// Nothing in the install or the proposed reader grants this privilege.
async function checkGuestPrices(doc: string) {
  const pkg = randomUUID();
  const state = async () => {
    const [row] = await observer`SELECT
    to_regprocedure('public.package_public_prices()') IS NULL AS absent,
    NOT has_function_privilege('anon','public.package_account_read()', 'execute') AS private_blocked,
    (SELECT count(*)::int FROM billing.package_editor_events
      WHERE package_id=${pkg}) AS actions`;
    return row;
  };
  const before = { absent: true, private_blocked: true, actions: 0 };
  expect(await state()).toEqual(before);
  await observer`BEGIN`;
  try {
    await observer
      .unsafe(readFileSync("drizzle/proposed/package_public_prices.sql", "utf8"))
      .simple();
    await observer`INSERT INTO billing.package_editor_events(package_id,revision,action,document,effective_at,author_id,request_id)
     VALUES (${pkg},1,'save',${doc}::text::jsonb,NULL,${admins[0]},gen_random_uuid())`;
    await observer`SELECT set_config('request.jwt.claim.sub','',true),
     set_config('request.jwt.claim.role','anon',true),set_config('request.jwt.claim.aal','',true)`;
    const guest = async () => {
      await observer`SET LOCAL ROLE anon`;
      const [who] = await observer`SELECT current_user='anon' AND auth.uid() IS NULL
       AND auth.role()='anon' AS guest`;
      expect(who.guest).toBe(true);
    };
    const prices = async () => {
      const [row] = await observer`SELECT public.package_public_prices() AS offers`;
      return row.offers;
    };
    await guest();
    await observer`SAVEPOINT no_guest_grant`;
    await expect(prices()).rejects.toMatchObject({
      code: "42501",
      message: expect.stringContaining("package_public_prices"),
    });
    await observer`ROLLBACK TO SAVEPOINT no_guest_grant`;
    await observer`SET LOCAL ROLE NONE`;
    await observer`GRANT EXECUTE ON FUNCTION public.package_public_prices() TO anon`;
    await guest();
    expect(await prices()).toEqual([]);
    await observer`SET LOCAL ROLE NONE`;
    await observer`INSERT INTO billing.package_editor_events(package_id,revision,action,document,effective_at,author_id,request_id)
     VALUES (${pkg},2,'schedule',${doc}::text::jsonb,now()-interval '1 day',${admins[0]},gen_random_uuid())`;
    await guest();
    expect(await prices()).toEqual([JSON.parse(doc)]);
    await observer`SAVEPOINT no_private_read`;
    await expect(observer`SELECT public.package_account_read()`).rejects.toMatchObject({
      code: "42501",
      message: expect.stringContaining("package_account_read"),
    });
    await observer`ROLLBACK TO SAVEPOINT no_private_read`;
    expect(await prices()).toEqual([JSON.parse(doc)]);
  } finally {
    await observer`ROLLBACK`;
  }
  expect(await state()).toEqual(before);
  const source = readFileSync("drizzle/proposed/package_public_prices.sql", "utf8").replace(
    /\r\n/g,
    "\n",
  );
  const release = readFileSync("drizzle/migrations/0103_package_public_prices.sql", "utf8").replace(
    /\r\n/g,
    "\n",
  );
  const end = "END;\n$install_package_public_prices_0103$;\n";
  expect(release).toBe(
    "DO $install_package_public_prices_0103$\nBEGIN\n" +
      source +
      "GRANT EXECUTE ON FUNCTION public.package_public_prices() TO anon;\n" +
      end,
  );
  expect(createHash("sha256").update(release).digest("hex")).toBe(
    "0e8dede671bac61e3b08e7413947bd27f740b32a0d6e7f997151eab1a68fb6b8",
  );
  // Exercise the exact statement and a failure after the grant, observed independently.
  await expect(
    leader.unsafe(release.replace(end, "RAISE EXCEPTION 'PRICE_LATE_FAILURE';\n" + end)).simple(),
  ).rejects.toMatchObject({ code: "P0001", message: "PRICE_LATE_FAILURE" });
  expect(await state()).toEqual(before);
  await observer`BEGIN`;
  try {
    await observer.unsafe(release).simple();
    const [acl] = await observer`SELECT
       has_function_privilege('anon','public.package_public_prices()','execute') AS visitor,
       has_function_privilege('authenticated','public.package_public_prices()','execute') AS account,
       has_function_privilege('service_role','public.package_public_prices()','execute') AS service,
       has_function_privilege('anon','public.package_account_read()','execute') AS exposed`;
    expect(acl).toEqual({ visitor: true, account: false, service: false, exposed: false });
    await observer`SET LOCAL ROLE anon`;
    const [visible] = await observer`SELECT public.package_public_prices() AS offers`;
    expect(visible.offers).toEqual([]);
    await observer`SET LOCAL ROLE NONE`;
    await editorToPriceCards(doc);
    await observer
      .unsafe(readFileSync("drizzle/proposed/package_public_prices.rollback.sql", "utf8"))
      .simple();
    expect(await state()).toEqual(before);
  } finally {
    await observer`ROLLBACK`;
  }
  expect(await state()).toEqual(before);
}

// Use different physical connections for the install and every observation.
// No BEGIN on the writer. In particular, a test rollback cannot mask partial DDL.
async function installAccountReader(doc: string) {
  const { install, failAfterGrant } = accountInstallation();
  expect(
    readFileSync("drizzle/migrations/0102_package_account.sql", "utf8").replace(/\r\n/g, "\n"),
  ).toBe(install);
  const path = (name: string) => readFileSync("drizzle/proposed/package_" + name + ".sql", "utf8");
  const names = Array.from(
    install.matchAll(/^CREATE (?:TABLE|VIEW|FUNCTION) ([a-z_]+\.[a-z_]+)/gm),
    (m) => m[1],
  );
  expect(new Set(names).size).toBe(45);
  const inventory = async () => {
    const [summary] = await observer`WITH objects AS (
      SELECT n.nspname||'.'||c.relname AS name, c.oid AS relation, NULL::oid AS routine, c.relrowsecurity AS restricted
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      UNION ALL
      SELECT n.nspname||'.'||p.proname,NULL::oid,p.oid,false FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    ), selected AS (SELECT * FROM objects WHERE name=ANY(${observer.array(names)}::text[]))
    SELECT count(*)::int AS total,count(*) FILTER(WHERE restricted)::int AS protected,
    (SELECT count(*)::int FROM selected CROSS JOIN unnest(ARRAY['anon','authenticated','service_role']) AS roles(role_name)
     WHERE has_function_privilege(role_name,routine,'EXECUTE') OR
       has_table_privilege(role_name,relation,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')) AS grants,
    coalesce(has_function_privilege('authenticated',to_regprocedure('public.package_account_read()'),'EXECUTE'),false) AS reader
    FROM selected`;
    return summary;
  };
  const drafts = async () => {
    await observer`BEGIN`;
    try {
      await actor(observer, admins[0]);
      const [head] =
        await observer`SELECT public.package_editor_command('{"action":"list"}'::jsonb) AS drafts`;
      return head.drafts;
    } finally {
      await observer`ROLLBACK`;
    }
  };
  const before = { total: 0, protected: 0, grants: 0, reader: false };
  const after = { total: 45, protected: 10, grants: 1, reader: true };
  const saved = await drafts();
  expect(saved).toHaveLength(1);
  expect(await inventory()).toEqual(before);
  await expect(leader.unsafe(failAfterGrant).simple()).rejects.toMatchObject({
    code: "P0001",
    message: "SYNTHETIC_LATE_ERROR",
  });
  expect(await inventory()).toEqual(before);
  expect(await drafts()).toEqual(saved);
  await leader.unsafe(install).simple();
  expect(await inventory()).toEqual(after);
  expect(await drafts()).toEqual(saved);
  await expect(leader.unsafe(install).simple()).rejects.toMatchObject({ code: "42P07" });
  expect(await inventory()).toEqual(after);
  expect(await drafts()).toEqual(saved);
  await leader`BEGIN`;
  try {
    for (const layer of [...accountLayers].reverse())
      await leader.unsafe(path(layer + ".rollback")).simple();
    await leader.unsafe(path("editor.extension.rollback")).simple();
    await leader`COMMIT`;
  } catch (error) {
    await leader`ROLLBACK`;
    throw error;
  }
  expect(await inventory()).toEqual(before);
  expect(await drafts()).toEqual(saved);
  await leader.unsafe(install).simple();
  await checkGuestPrices(doc);
  expect(await inventory()).toEqual(after);
  expect(await drafts()).toEqual(saved);
}

// Only for the isolated native fixture. No EXECUTE grants to client roles.
// A second confirmation started before the first commits must see the winner.
// These sessions are confined to the same disposable PostgreSQL service.
// Exercise two different administrators on one receipt, including a rollback.
// The request that waited must compare the version after acquiring the row.
async function receiptContention(pkg: string, begin: (sql: Sql) => Promise<number>) {
  await observer
    .unsafe(readFileSync("drizzle/proposed/package_receipt_review.sql", "utf8"))
    .simple();
  await observer`UPDATE billing.package_order_control SET enabled=true WHERE singleton`;
  try {
    for (const scenario of ["confirm", "reject", "more_info", "partial", "rollback"] as const) {
      const buyer = randomUUID(),
        key = randomUUID(),
        receipt = randomUUID();
      await observer`INSERT INTO auth.users(id,email,created_at,email_confirmed_at)
        VALUES (${buyer},${buyer + "@example.test"},now()-interval '30 days',now()-interval '29 days')`;
      const { quoteId, view } = await nativeQuotation(observer, buyer).prepare([
        { packageId: pkg, revision: 2, term: "month", beneficiaryId: buyer },
      ]);
      if (!quoteId || !view.ok) throw new Error("Expected transfer quote");
      expect(view.totalMinor).toBe(9000);
      let id: string;
      try {
        await begin(leader);
        await actor(leader, buyer);
        await leader`SET LOCAL ROLE NONE`;
        const [order] =
          await leader`SELECT billing.prepare_package_month_order(${quoteId},'instapay',${key}) AS id`;
        id = String(order.id);
        const proof = {
          id: receipt,
          order_id: id,
          storage_path: id + "/" + receipt,
          digest: createHash("sha256").update(receipt).digest("hex"),
          mime: "image/png",
          size_bytes: 1024,
        };
        await leader`SELECT set_config('request.jwt.claim.role','service_role',true)`;
        await leader`SET LOCAL ROLE service_role`;
        await leader`SELECT public.commerce_receipt(${buyer},'attach',${JSON.stringify(proof)}::text::jsonb)`;
        await leader`COMMIT`;
      } finally {
        await leader`ROLLBACK`;
      }
      let waiting: Promise<string> | undefined;
      try {
        const [first, second] = await Promise.all([begin(leader), begin(follower)]);
        await actor(leader, admins[0]);
        await actor(follower, admins[1]);
        const read = async (db: Sql) => command<Order>(db, "order", { id });
        const seen = await Promise.all([read(leader), read(follower)]);
        const version = seen[0].review_version;
        expect(version).toBeGreaterThan(0);
        for (const row of seen) {
          expect(row).toMatchObject({
            review_status: "pending",
            review_version: version,
            receipts: [{ id: receipt }],
          });
        }
        const review = (db: Sql, status: string) =>
          command(db, "review", {
            id,
            status,
            reason: "Synthetic " + status,
            review_version: version,
          });
        const pay = (db: Sql, amount: number) =>
          command(db, "confirm", {
            key: randomUUID(),
            transaction_reference: randomUUID(),
            funds_verified: true,
            method: "instapay",
            currency: "EGP",
            amount_minor: amount,
            received_at: new Date().toISOString(),
            allocations: [{ order_id: id, amount_minor: amount, review_version: version }],
          });
        if (scenario === "confirm" || scenario === "partial")
          await pay(leader, scenario === "partial" ? 4000 : 9000);
        else await review(leader, scenario === "more_info" ? "more_info" : "rejected");
        waiting = (
          scenario === "reject" || scenario === "rollback"
            ? pay(follower, 9000)
            : review(follower, "rejected")
        ).then(
          () => "accepted",
          (e: unknown) =>
            e instanceof Error && e.message === "PACKAGE_REVIEW_CHANGED" ? "changed" : "unexpected",
        );
        expect(await workerBlocked(first, second, 5000)).toBe(true);
        if (scenario === "rollback") await leader`ROLLBACK`;
        else await leader`COMMIT`;
        expect(await waiting).toBe(scenario === "rollback" ? "accepted" : "changed");
        if (scenario === "rollback") await follower`COMMIT`;
        else await follower`ROLLBACK`;
        const [row] = await observer`SELECT review_version,review_status,review_reason,
          (SELECT coalesce(sum(amount_minor),0)::int FROM billing.commerce_allocations WHERE order_id=o.id) AS amount,
          (SELECT count(*)::int FROM billing.package_activations WHERE selection_id=o.package_selection_id) AS grants
          FROM billing.commerce_orders o WHERE o.id=${id}`;
        const full = scenario === "confirm" || scenario === "rollback";
        expect(row).toMatchObject({
          review_version: Number(version) + 1,
          review_status: full
            ? "confirmed"
            : scenario === "partial"
              ? "pending"
              : scenario === "reject"
                ? "rejected"
                : "more_info",
          amount: full ? 9000 : scenario === "partial" ? 4000 : 0,
          grants: full ? 1 : 0,
        });
        if (scenario === "more_info") expect(row.review_reason).toBe("Synthetic more_info");
      } finally {
        await leader`ROLLBACK`;
        await waiting;
        await follower`ROLLBACK`;
      }
    }
  } finally {
    await observer`UPDATE billing.package_order_control SET enabled=false WHERE singleton`;
  }
}

async function countryContention(buyer: string, begin: (sql: Sql) => Promise<number>) {
  await observer
    .unsafe(readFileSync("drizzle/proposed/package_buyer_country.sql", "utf8"))
    .simple();
  async function confirm(sql: Sql, code: string) {
    await sql`SELECT set_config('request.jwt.claim.role','service_role',true)`;
    await sql`SET LOCAL ROLE service_role`;
    const [row] =
      await sql`SELECT public.package_buyer_country(${buyer}::uuid,${code}::text) AS country`;
    return row.country as string;
  }
  let pending: Promise<string> | undefined;
  try {
    const [first, second] = await Promise.all([begin(leader), begin(follower)]);
    expect(await confirm(leader, "EG")).toBe("EG");
    pending = confirm(follower, "SA").catch(() => "failed");
    expect(await workerBlocked(first, second, 5000)).toBe(true);
    await leader`COMMIT`;
    expect(await pending).toBe("EG");
    await follower`COMMIT`;
    const rows =
      await observer`SELECT country FROM billing.package_buyer_countries WHERE buyer=${buyer}`;
    expect(rows.map((r) => r.country)).toEqual(["EG"]);
  } finally {
    await leader`ROLLBACK`;
    await pending;
    await follower`ROLLBACK`;
  }
}

async function cardContention(pkg: string, begin: (sql: Sql) => Promise<number>) {
  const fixture = async (
    name: "discounts" | "checkout" | "checkout.rollback" | "discounts.rollback" | "month_order",
  ) => observer.unsafe(readFileSync("drizzle/proposed/package_" + name + ".sql", "utf8")).simple();
  await fixture("discounts");
  await fixture("checkout");
  await fixture("checkout.rollback");
  await fixture("discounts.rollback");
  await fixture("discounts");
  await fixture("checkout");

  async function session(sql: Sql, account: string) {
    const pid = await begin(sql);
    await actor(sql, account);
    await sql`SET LOCAL ROLE NONE`;
    return pid;
  }
  async function once<T>(account: string, task: (db: Sql) => Promise<T>) {
    try {
      await session(leader, account);
      const result = await task(leader);
      await leader`COMMIT`;
      return result;
    } finally {
      await leader`ROLLBACK`;
    }
  }
  type Op = { user: string; run: (sql: Sql) => Promise<string> };
  async function contend(a: Op, b: Op, key: number | "order", id: string, rollback = false) {
    let pending: Promise<{ value: string } | { code: string; reason: string }> | undefined;
    try {
      const [first, second] = await Promise.all([
        session(leader, a.user),
        session(follower, b.user),
      ]);
      expect(first).not.toBe(second);
      const initial = await a.run(leader);
      pending = b.run(follower).then(
        (value) => ({ value }),
        (e: unknown) => {
          const error = e as { code?: string; message?: string };
          return {
            code: error.code === "P0001" ? error.code : "unexpected",
            reason: error.message === "COUPON_UNAVAILABLE" ? error.message : "unexpected",
          };
        },
      );
      expect(await workerBlocked(first, second, 5000)).toBe(true);
      if (key === "order") {
        const [witness] = await observer`SELECT
          coalesce(bool_or(pid=${first} AND granted),false) AS held,
          coalesce(bool_or(pid=${second} AND NOT granted),false) AS waiting
          FROM pg_locks WHERE locktype='advisory' AND mode='ExclusiveLock' AND objsubid=1
            AND database=(SELECT oid FROM pg_database WHERE datname=current_database())
            AND ((classid::bigint << 32) | objid::bigint) =
              hashtextextended('commerce-key:'||${a.user}::text||':'||${id}::text,0)`;
        expect(witness).toEqual({ held: true, waiting: true });
      } else {
        // For one account, commerce_assert_identity serializes the second
        // request before it can reach the operation lock held by the first.
        const [observed] = await observer`SELECT
        coalesce(bool_or(pid=${first} AND granted),false) AS held,
        coalesce(bool_or(pid=${second} AND NOT granted),false) AS waiting
        FROM pg_locks WHERE locktype='advisory' AND mode='ExclusiveLock' AND objsubid=2
          AND database=(SELECT oid FROM pg_database WHERE datname=current_database())
          AND classid=${key}::int::oid AND objid=hashtext(${id}::text)::oid`;
        expect(observed.held).toBe(true);
        if (a.user === b.user) {
          expect((await locks(a.user, first, second)).blocked).toBe(true);
        } else {
          expect(observed.waiting).toBe(true);
        }
      }
      if (rollback) await leader`ROLLBACK`;
      else await leader`COMMIT`;
      const secondResult = await pending;
      if ("value" in secondResult) await follower`COMMIT`;
      else await follower`ROLLBACK`;
      return { initial, secondResult };
    } finally {
      await leader`ROLLBACK`;
      await pending;
      await follower`ROLLBACK`;
    }
  }
  const adminOp = (command: object): Op => ({
    user: admins[0],
    run: async (db: Sql) => {
      const [reply] =
        await db`SELECT public.package_discount_command(${JSON.stringify(command)}::text::jsonb) AS result`;
      return String(reply.result.id);
    },
  });
  const confirm = (user: string, quote: string): Op => ({
    user,
    run: async (db: Sql) => {
      const [reply] = await db`SELECT public.package_discount_confirm(${quote}::uuid) AS result`;
      return String(reply.result);
    },
  });
  const denied = { code: "P0001", reason: "COUPON_UNAVAILABLE" };
  for (const scenario of [
    "last use",
    "release",
    "stop first",
    "stop later",
    "same quote",
  ] as const) {
    const req = randomUUID();
    const issue = adminOp({
      action: "issue",
      requestId: req,
      packageId: pkg,
      revision: 2,
      market: "EG",
      term: "month",
      bps: 10000,
      maxUses: 1,
      endsAt: until,
    });
    const ticket = scenario === "last use" ? await contend(issue, issue, 217, req) : null;
    const id = ticket ? ticket.initial : await once(issue.user, issue.run);
    if (ticket) expect(ticket.secondResult).toEqual({ value: id });
    const [card] =
      await observer`SELECT code FROM billing.package_deals WHERE id=${id} AND revision=1`;
    const users = [randomUUID(), randomUUID()];
    const claims: Op[] = [];
    const quotes: string[] = [];
    for (const user of users) {
      await observer`INSERT INTO auth.users(id,email,created_at,email_confirmed_at) VALUES
        (${user},${user + "@example.test"},now()-interval '30 days',now()-interval '29 days')`;
      const prepare = async (db: Sql) => {
        const [row] = await db`SELECT public.package_discount_prepare(
          ${String(card.code)}::text,${user}::uuid) AS quote`;
        expect(row.quote).toMatchObject({
          originalMinor: 9000,
          discountMinor: 9000,
          totalMinor: 0,
          currency: "EGP",
        });
        return String(row.quote.quoteId);
      };
      let q: string;
      if (scenario === "same quote" && !quotes.length) {
        const op = { user, run: prepare };
        const prepared = await contend(op, op, 218, user + ":" + id + ":" + user);
        expect(prepared.secondResult).toEqual({ value: prepared.initial });
        q = prepared.initial;
      } else q = await once(user, prepare);
      expect(await once(user, prepare)).toBe(q);
      quotes.push(q);
      claims.push(confirm(user, q));
    }
    expect(quotes[0]).not.toBe(quotes[1]);
    const stop = adminOp({ action: "stop", requestId: randomUUID(), id, revision: 1 });
    const stopped = scenario === "stop first";
    const later = scenario === "stop later";
    const released = scenario === "release";
    const same = scenario === "same quote";
    const outcome = same
      ? await contend(claims[0], claims[0], 213, quotes[0])
      : await contend(
          stopped ? stop : claims[0],
          stopped ? claims[0] : later ? stop : claims[1],
          214,
          id,
          released,
        );
    expect(outcome.initial).toBe(stopped ? id : quotes[0]);
    expect(outcome.secondResult).toEqual(
      same
        ? { value: quotes[0] }
        : later
          ? { value: id }
          : released
            ? { value: quotes[1] }
            : denied,
    );
    const winner = released ? 1 : 0;
    if (!stopped) {
      const accepted = claims[winner];
      expect(await once(accepted.user, accepted.run)).toBe(quotes[winner]);
    }
    const [counts] = await observer`SELECT
      (SELECT count(*)::int FROM billing.package_confirmed_prices WHERE coupon_id=${id}) AS uses,
      (SELECT count(*)::int FROM billing.package_discount_events WHERE deal_id=${id}) AS events,
      (SELECT count(*)::int FROM billing.package_deals WHERE id=${id}) AS versions`;
    const events = stopped || later ? 2 : 1;
    expect(counts).toEqual({ uses: stopped ? 0 : 1, events, versions: events });
    for (const [i, q] of quotes.entries()) {
      const [state] = await observer`SELECT
        (SELECT count(*)::int FROM billing.package_quotes WHERE id=${q} AND buyer=${users[i]}) AS quotes,
        (SELECT count(*)::int FROM billing.package_selections WHERE id=${q}) AS selections,
        (SELECT count(*)::int FROM billing.package_selection_lines WHERE selection_id=${q}) AS lines,
        (SELECT count(*)::int FROM billing.package_confirmed_prices WHERE selection_id=${q} AND coupon_id=${id} AND total_minor=0) AS prices,
        (SELECT count(*)::int FROM billing.package_activations WHERE selection_id=${q} AND evidence_id=source_line) AS grants`;
      const count = !stopped && i === winner ? 1 : 0;
      expect(state).toEqual({
        quotes: 1,
        selections: count,
        lines: count,
        prices: count,
        grants: count,
      });
    }
  }
  // Run last. Both clients must see the same committed quote in the disposable database.
  await fixture("month_order");
  const user = randomUUID(),
    coupon = randomUUID(),
    request = randomUUID();
  await observer`INSERT INTO auth.users(id,email,created_at,email_confirmed_at) VALUES
      (${user},${user + "@example.test"},now()-interval '30 days',now()-interval '29 days')`;
  await observer`INSERT INTO billing.package_deals
    (id,revision,kind,package_ids,term,region,bps,code,starts_at,ends_at,max_uses)
    VALUES (${coupon},1,'coupon',ARRAY[${pkg}::uuid],'month','EG',1000,'ONCE10',
            now()-interval '1 day',now()+interval '1 day',1)`;
  const { quoteId, view } = await nativeQuotation(observer, user).prepare(
    [{ packageId: pkg, revision: 2, term: "month", beneficiaryId: user }],
    { code: "ONCE10", group: "track/month/EG/" },
  );
  if (!quoteId || !view.ok) throw new Error("Missing order contention quote");
  expect(view.totalMinor).toBe(8100);
  const purchase: Op = {
    user,
    run: async (db) => {
      const [result] =
        await db`SELECT billing.prepare_package_month_order(${quoteId},'instapay',${request}) AS id`;
      return String(result.id);
    },
  };
  await observer`UPDATE billing.package_order_control SET enabled=true WHERE singleton`;
  try {
    const { initial, secondResult } = await contend(purchase, purchase, "order", request);
    expect(secondResult).toEqual({ value: initial });
    const resume: Op = {
      user,
      run: async (db) => {
        const [result] =
          await db`SELECT billing.prepare_package_month_order(${quoteId},'instapay',${request},NULL) AS id`;
        return String(result.id);
      },
    };
    const recovered = await contend(purchase, resume, "order", request);
    expect(recovered.initial).toBe(initial);
    expect(recovered.secondResult).toEqual({ value: initial });
    const [effects] = await observer`SELECT
      (SELECT count(*)::int FROM billing.commerce_orders WHERE package_selection_id=${quoteId}) AS orders,
      (SELECT final_minor::int FROM billing.commerce_orders WHERE id=${initial} AND user_id=${user}) AS amount,
      (SELECT count(*)::int FROM billing.package_selections WHERE id=${quoteId}) AS selections,
      (SELECT count(*)::int FROM billing.package_confirmed_prices WHERE coupon_id=${coupon}) AS uses,
      (SELECT count(*)::int FROM billing.package_activations WHERE selection_id=${quoteId}) AS grants`;
    expect(effects).toEqual({ orders: 1, amount: 8100, selections: 1, uses: 1, grants: 0 });
    // Two new buyers compete for the last use left by a never-paid transfer.
    await observer`UPDATE billing.commerce_orders SET created_at=now()-interval '4 days',
      expires_at=now()-interval '2 days' WHERE id=${initial}`;
    const retryBuyer = async (): Promise<Op> => {
      const person = randomUUID(),
        key = randomUUID();
      await observer`INSERT INTO auth.users(id,email,created_at,email_confirmed_at) VALUES
        (${person},${person + "@example.test"},now()-interval '30 days',now()-interval '29 days')`;
      const fresh = await nativeQuotation(observer, person).prepare(
        [{ packageId: pkg, revision: 2, term: "month", beneficiaryId: person }],
        { code: "ONCE10", group: "track/month/EG/" },
      );
      const selected = fresh.quoteId;
      if (!selected || !fresh.view.ok) throw new Error("Expired coupon reservation was retained");
      expect(fresh.view.totalMinor).toBe(8100);
      return {
        user: person,
        run: async (db) => {
          const [result] =
            await db`SELECT billing.prepare_package_month_order(${selected},'instapay',${key}) AS id`;
          return String(result.id);
        },
      };
    };
    const race = await contend(await retryBuyer(), await retryBuyer(), 214, coupon);
    expect(race.secondResult).toEqual({ code: "P0001", reason: "COUPON_UNAVAILABLE" });
    const [redemptions] =
      await observer`SELECT billing.package_coupon_uses(${coupon})::int AS reserved,
      (SELECT count(*)::int FROM billing.package_confirmed_prices WHERE coupon_id=${coupon}) AS history`;
    expect(redemptions).toEqual({ reserved: 1, history: 2 });
  } finally {
    await observer`UPDATE billing.package_order_control SET enabled=false WHERE singleton`;
  }
}

const suite = url ? describe.sequential : describe.skip;
suite("Native monthly transfer serialization", () => {
  beforeAll(() => checked("setup", setup), 90000);
  afterAll(() =>
    checked("close", async () => {
      await Promise.all(clients.map((sql) => sql.end({ timeout: 2 })));
    }),
  );

  function exercise(student: string, renewalFirst: boolean, rollback = false) {
    return checked("race", async () => {
      try {
        await race(student, renewalFirst, rollback);
      } finally {
        // Release all transactions even on a failed witness or payment assertion.
        await Promise.all(clients.map((sql) => sql`ROLLBACK`));
      }
    });
  }

  it(
    "commits a renewal before a waiting direct purchase",
    () => exercise(students[0], true),
    25000,
  );
  it(
    "commits a direct purchase before a waiting renewal",
    () => exercise(students[1], false),
    25000,
  );
  it(
    "rolls back a renewal before a waiting direct purchase",
    () => exercise(students[2], true, true),
    25000,
  );
  it(
    "serializes 0059 behind a purchase and preserves the paid balance exactly once",
    () =>
      checked("award", async () => {
        try {
          await awardRace(students[3]);
          await awardRace(students[5], false, true);
        } finally {
          await Promise.all(clients.map((sql) => sql`ROLLBACK`));
        }
      }),
    25000,
  );
  it(
    "serializes a purchase behind 0059 and preserves the paid balance exactly once",
    () =>
      checked("award-first", async () => {
        try {
          await awardRace(students[4], true);
          await awardRace(students[6], true, true);
        } finally {
          await Promise.all(clients.map((sql) => sql`ROLLBACK`));
        }
      }),
    25000,
  );
  it(
    "preserves 41 paid balances across separate campaign batches",
    () =>
      checked("batches", async () => {
        // Start earlier windows first so later cohorts add no time to previous accounts.
        await withGroup(41, separateBatches, true);
        await withGroup(41, isolatedFailures, true);
        await withGroup(41, coveredBatch, true);
        await withGroup(41, separateBatches);
      }),
    60000,
  );
  it(
    "protects an eligible operator and buyer in both confirmation orders",
    () =>
      checked("operator", async () => {
        await withGroup(4, (group) => operatorRace(group, true));
        await withGroup(4, (group) => operatorRace(group, false));
        await withGroup(2, concurrentExtension, false, beforeEnd(5));
      }),
    50000,
  );
  it(
    "serializes competing monthly card and transfer starts in both directions",
    () =>
      checked("payment methods", async () => {
        await observer
          .unsafe(readFileSync("drizzle/proposed/monthly_payment_methods.sql", "utf8"))
          .simple();
        try {
          await methodRace(true);
          await methodRace(false);
        } finally {
          await Promise.all([leader`ROLLBACK`, follower`ROLLBACK`]);
          await observer
            .unsafe(readFileSync("drizzle/proposed/monthly_payment_methods.rollback.sql", "utf8"))
            .simple();
        }
      }),
    35000,
  );
  it(
    "serializes package activations for one beneficiary across two real sessions",
    () =>
      checked("package windows", async () => {
        // Existing disposable PostgreSQL 17 service only. All inputs are synthetic.
        await observer
          .unsafe(readFileSync("drizzle/migrations/0101_package_editor.sql", "utf8"))
          .simple();
        const buyer = randomUUID(),
          pkg = randomUUID(),
          a = randomUUID(),
          b = randomUUID();
        await observer`INSERT INTO auth.users(id,email,created_at,email_confirmed_at)
    VALUES (${buyer},${buyer + "@example.test"},now()-interval '30 days',now()-interval '29 days')`;
        const doc = JSON.stringify({
          name: "Concurrency",
          description: "Two simultaneous starts",
          lines: ["technical"],
          courses: [],
          prices: [{ market: "EG", term: "month", currency: "EGP", amountMinor: 9000 }],
          rights: { videos: true, reviews: false, monthlyQuestions: 0 },
        });
        await observer`INSERT INTO billing.package_editor_events(package_id,revision,action,document,effective_at,author_id,request_id) VALUES
    (${pkg},1,'save',${doc}::text::jsonb,NULL,${admins[0]},gen_random_uuid())`;
        await installAccountReader(doc);
        for (const proposal of ["access", "questions"]) {
          await observer
            .unsafe(readFileSync("drizzle/proposed/package_" + proposal + ".sql", "utf8"))
            .simple();
        }
        await observer`INSERT INTO billing.package_editor_events(package_id,revision,action,document,effective_at,author_id,request_id) VALUES
    (${pkg},2,'schedule',${doc}::text::jsonb,now()-interval '2 days',${admins[0]},gen_random_uuid())`;
        const proof = JSON.stringify([
          {
            packageId: pkg,
            revision: 2,
            term: "month",
            beneficiaryId: buyer,
            original: 9000,
            bundle: null,
            bundleOff: 0,
            coupon: null,
            couponOff: 0,
            final: 9000,
            renewal: 9000,
            afterCoupon: 9000,
          },
        ]);
        await checked("package order", () => packageOrderTrial(buyer, doc, proof));
        for (const sid of [a, b])
          await observer`SELECT billing.confirm_package_price(
     ${sid},${buyer},'EG',ARRAY[${buyer}::uuid],${proof}::text::jsonb)`;
        const start = (
          sql: Sql,
          sid: string,
        ) => sql`INSERT INTO billing.package_activations(selection_id,source_line,evidence_id)
     SELECT selection_id,source_line,gen_random_uuid() FROM billing.package_chosen_terms WHERE selection_id=${sid}`;
        const beginSession = async (sql: Sql) => {
          await sql`BEGIN ISOLATION LEVEL READ COMMITTED`;
          await sql`SET LOCAL statement_timeout='12s'`;
          const [row] = await sql`SELECT pg_backend_pid() AS pid`;
          return row.pid as number;
        };
        try {
          const first = await beginSession(leader),
            second = await beginSession(follower);
          expect(first).not.toBe(second);
          await start(leader, a);
          const waiting = start(follower, b).then(
            () => true,
            () => false,
          );
          try {
            expect(await workerBlocked(first, second, 5000)).toBe(true);
            const [witness] = await observer`SELECT EXISTS (
              SELECT FROM pg_locks WHERE pid=${second} AND locktype='advisory' AND NOT granted
                AND classid=215 AND objsubid=2 AND objid=hashtext(${buyer}::text)::oid
            ) AS exact_lock, clock_timestamp()::text AS observed_at`;
            expect(witness.exact_lock).toBe(true);
            await leader`COMMIT`;
            expect(await waiting).toBe(true);
            await follower`COMMIT`;
            const [timing] =
              await observer`SELECT activated_at>=${witness.observed_at}::timestamptz AS waited
              FROM billing.package_activations WHERE selection_id=${b}`;
            expect(timing.waited).toBe(true);
          } finally {
            await leader`ROLLBACK`;
            await waiting;
          }
          const [status] = await observer`WITH terms AS (
       SELECT p.*,lag(p.ends_at) OVER(ORDER BY p.starts_at) AS prior_end
       FROM billing.package_periods(${buyer},${buyer}) p WHERE p.scope_key='technical'
     )
     SELECT count(*)::int AS periods, count(*) FILTER(WHERE starts_at=prior_end)::int AS adjoining,
       count(*) FILTER(WHERE lower(nominal)=starts_at)::int AS promises
     FROM terms`;
          expect(status).toEqual({ periods: 2, adjoining: 1, promises: 2 });
          const paused =
            await observer`UPDATE billing.free_access_windows SET enabled=false WHERE enabled RETURNING id`;
          try {
            // The same two sessions now compete for the last general assistant question.
            const one = randomUUID(),
              subscription = randomUUID();
            const questionsDoc = JSON.stringify({
              name: "Assistant",
              description: "One question",
              lines: [],
              courses: [],
              prices: [{ market: "EG", term: "month", currency: "EGP", amountMinor: 9000 }],
              rights: { videos: false, reviews: false, monthlyQuestions: 1 },
            });
            await observer`INSERT INTO billing.package_editor_events(package_id,revision,action,document,effective_at,author_id,request_id) VALUES
          (${one},1,'save',${questionsDoc}::text::jsonb,NULL,${admins[0]},gen_random_uuid()),
          (${one},2,'schedule',${questionsDoc}::text::jsonb,now()-interval '2 days',${admins[0]},gen_random_uuid())`;
            await observer`SELECT billing.confirm_package_price(
            ${subscription},${buyer},'EG',ARRAY[${buyer}::uuid],${proof.replace(pkg, one)}::text::jsonb)`;
            await start(observer, subscription);
            const reserveLast = async (sql: Sql) => {
              await sql`SELECT set_config('request.jwt.claim.role','service_role',true)`;
              const [result] =
                await sql`SELECT billing.package_reserve_question(${buyer},${buyer},'general',NULL,NULL,'en',${randomUUID()},repeat('e',64))->>'status' AS state`;
              return result.state as string;
            };
            const winner = await beginSession(leader),
              loser = await beginSession(follower);
            expect(await reserveLast(leader)).toBe("reserved");
            const blocked = reserveLast(follower).catch(() => "failed");
            try {
              expect(await workerBlocked(winner, loser, 5000)).toBe(true);
              await leader`COMMIT`;
              expect(await blocked).toBe("quota_exceeded");
              await follower`COMMIT`;
            } finally {
              await leader`ROLLBACK`;
              await blocked;
            }
            const rows = await observer`SELECT p.reserved,p.used,p.unit_limit,
             (SELECT count(*)::int FROM billing.assistant_requests a WHERE a.allowance_id=p.id) AS holds
             FROM billing.assistant_allowance_periods p WHERE p.user_id=${buyer} AND p.source_key LIKE 'package:%:questions:%'`;
            expect([...rows]).toEqual([{ reserved: 1, used: 0, unit_limit: 1, holds: 1 }]);
            // A child asks while a new term for the whole family is being activated.
            const policy = randomUUID(),
              notice = randomUUID(),
              kidPack = randomUUID(),
              granted = randomUUID(),
              extension = randomUUID();
            await observer`BEGIN`;
            let profile: string;
            try {
              await observer`SELECT set_config('request.jwt.claim.sub',${buyer},true),set_config('request.jwt.claim.role','authenticated',true)`;
              await observer`UPDATE public.kids_release_control SET accepts_child_data=true,lesson_access_enabled=true`;
              await observer`UPDATE public.kids_market_release SET accepts_child_data=true,reviewed_at=now(),review_reference='synthetic-only' WHERE country_code='EG'`;
              await observer`INSERT INTO public.kids_consent_policies(id,country_code,version,locale,notice_text,consent_text,review_reference,enabled)
              VALUES(${policy},'EG','synthetic','en',repeat('x',80),repeat('x',20),'synthetic-only',true)`;
              await observer`INSERT INTO public.kids_parent_access_requests(parent_id,parent_email,status,country_code,adult_confirmed)
              VALUES(${buyer},${buyer + "@example.test"},'approved','EG',true)`;
              await observer`INSERT INTO public.kids_parent_attestations(parent_id,policy_id,country_code) VALUES(${buyer},${policy},'EG')`;
              const [childRow] =
                await observer`SELECT public.kids_parent_create_consented_profile('Synthetic','level-1',${policy},true) AS id`;
              profile = String(childRow.id);
              const [currentNotice] =
                await observer`INSERT INTO public.kids_ai_consent_notices(id,country_code,version,texts,review_reference,enabled,published_at)
              VALUES(${notice},'EG','synthetic-only','{"en":"Test","ar-EG":"اختبار","ar-MSA":"اختبار","ar-Gulf":"اختبار"}'::jsonb,'synthetic-only',true,now()) RETURNING text_hashes->>'en' AS hash`;
              await observer`SELECT public.kids_parent_accept_ai_consent(${profile},${notice},'en',${String(currentNotice.hash)},${randomUUID()},true)`;
              await observer`INSERT INTO curriculum_private.courses(area,id,active_version) VALUES('kids','K-RACE',repeat('e',64))`;
              await observer`INSERT INTO curriculum_private.versions VALUES('kids','K-RACE',repeat('e',64))`;
              await observer`INSERT INTO curriculum_private.lessons VALUES('kids','K-RACE',repeat('e',64),'first','en')`;
              const kidDoc = JSON.stringify({
                name: "Children",
                description: "Two starts",
                lines: ["kids"],
                courses: [],
                prices: [{ market: "EG", term: "month", currency: "EGP", amountMinor: 9000 }],
                rights: { videos: true, reviews: false, monthlyQuestions: 2 },
              });
              await observer`INSERT INTO billing.package_editor_events(package_id,revision,action,document,effective_at,author_id,request_id) VALUES
            (${kidPack},1,'save',${kidDoc}::text::jsonb,NULL,${admins[0]},gen_random_uuid()),
            (${kidPack},2,'schedule',${kidDoc}::text::jsonb,now()-interval '2 days',${admins[0]},gen_random_uuid())`;
              const kidTerms = proof.replace(pkg, kidPack);
              for (const id of [granted, extension])
                await observer`SELECT billing.confirm_package_price(
              ${id},${buyer},'EG',ARRAY[${buyer}::uuid],${kidTerms}::text::jsonb)`;
              await start(observer, granted);
              await observer`COMMIT`;
            } finally {
              await observer`ROLLBACK`;
            }
            const extender = await beginSession(leader),
              asker = await beginSession(follower);
            await start(leader, extension);
            await follower`SELECT set_config('request.jwt.claim.role','service_role',true),set_config('request.jwt.claim.sub',${buyer},true)`;
            const asking =
              follower`SELECT billing.package_reserve_question(${buyer},${profile},'kids','K-RACE','first','en',${randomUUID()},repeat('b',64))->>'status' AS state`.then(
                (result) => String(result[0].state),
                () => "failed",
              );
            try {
              expect(await workerBlocked(extender, asker, 5000)).toBe(true);
              await leader`COMMIT`;
              expect(await asking).toBe("reserved");
              await follower`COMMIT`;
            } finally {
              await leader`ROLLBACK`;
              await asking;
            }
            const [kidStatus] = await observer`SELECT
            (SELECT count(*)::int FROM billing.package_periods(${buyer},${buyer}) WHERE scope_key='kids') AS terms,
            (SELECT count(*)::int FROM billing.assistant_requests WHERE child_id=${profile} AND state='reserved') AS holds`;
            expect(kidStatus).toEqual({ terms: 2, holds: 1 });
            const [draw] = await observer`SELECT count(*)::int AS current_pool
              FROM billing.assistant_requests a JOIN billing.assistant_allowance_periods p ON p.id=a.allowance_id
              JOIN billing.package_activations g ON g.selection_id=${granted}
                AND p.source_key='package:'||g.source_line||':child:'||${profile}::uuid||':questions:1'
              WHERE a.user_id=${buyer} AND a.child_id=${profile} AND p.reserved=1 AND p.used=0`;
            expect(draw.current_pool).toBe(1);
          } finally {
            for (const row of paused)
              await observer`UPDATE billing.free_access_windows SET enabled=true WHERE id=${String(row.id)}`;
          }
        } finally {
          await Promise.all([leader`ROLLBACK`, follower`ROLLBACK`]);
        }
        await cardContention(pkg, beginSession);
        await countryContention(buyer, beginSession);
        await checked("receipt contention", () => receiptContention(pkg, beginSession));
      }),
    30000,
  );
});
