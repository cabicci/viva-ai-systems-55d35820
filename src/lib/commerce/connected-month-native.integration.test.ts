// @vitest-environment node
import { randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import type { PGlite } from "@electric-sql/pglite";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDatabase } from "./connected-month-database";
import { parseCommand, type Order } from "./contracts";

type Sql = ReturnType<typeof postgres>;
const url = process.env.MONTH_NATIVE_DATABASE_URL;
const students = [randomUUID(), randomUUID(), randomUUID()];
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
    VALUES (${students[2]},'third@example.test',now()),(${admins[1]},'second-admin@example.test',now())`;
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
    starts_at: new Date(Date.now() - 3600000).toISOString(),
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
});
