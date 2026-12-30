// @vitest-environment node
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { beforeAll, afterAll, it, expect } from "vitest";
import {
  checkExtendedOffer,
  expectPaidRemaining,
  spendOneQuestion,
  verifyReservedExtension,
} from "./connected-month-access";
import { compareMonthClock, compareOtherAllowances } from "./connected-month-database";
import { openMonth, type MonthLab } from "./connected-month-fixture";
import type { Order } from "./contracts";

let lab: MonthLab;
beforeAll(async () => {
  lab = await openMonth(false);
}, 60_000);
afterAll(async () => lab?.close());

type MonthlyPlan = "pro" | "pro_plus";

async function createMonthOrder(renewal: boolean, buyer: string, plan: MonthlyPlan = "pro") {
  await lab.actor(buyer);
  return lab.command<Order>("create_order", {
    key: randomUUID(),
    package: plan,
    market: "EG",
    billing_interval: "month",
    code: "",
    method: "instapay",
    renewal,
  });
}

function confirmation(order: Order) {
  return {
    key: randomUUID(),
    transaction_reference: randomUUID(),
    funds_verified: true,
    method: order.method,
    amount_minor: order.final_minor,
    currency: order.currency,
    received_at: new Date().toISOString(),
    allocations: [{ order_id: order.id, amount_minor: order.final_minor }],
  };
}

async function purchase(renewal = false, buyer = lab.user, plan: MonthlyPlan = "pro") {
  const order = await createMonthOrder(renewal, buyer, plan);
  await lab.actor(lab.admin);
  const payment = await lab.command<{ id: string }>("confirm", confirmation(order));
  const { rows } = await lab.db.query<{
    start: Date;
    finish: Date;
    confirmed: Date;
    full: boolean;
  }>(
    `SELECT e.starts_at AS start,e.ends_at AS finish,o.confirmed_at AS confirmed,
      e.ends_at=e.starts_at+interval '1 month' AS full
     FROM billing.commerce_entitlements e JOIN billing.commerce_orders o ON e.order_id=o.id
     WHERE o.id=$1 AND e.user_id=$2 AND e.revoked_at IS NULL`,
    [order.id, buyer],
  );
  expect(rows).toHaveLength(1);
  expect(rows[0].full).toBe(true);
  return { ...rows[0], order, payment };
}

// Additional business-rule cases reuse the same database setup and run in
// independent savepoints. The React test owns the first purchase and receipt.
it.each([
  "partial",
  "ended",
  "waiting",
  "refund",
  "renewal",
  "renew-then-buy",
  "buy-then-renew",
] as const)(
  "keeps paid time for the right order (%s)",
  async (scenario) => {
    await lab.db.exec("SAVEPOINT sale");
    try {
      const until = new Date(Date.now() + (scenario === "ended" ? -1 : 13) * 86400000);
      await lab.actor(lab.admin);
      const config = {
        key: randomUUID(),
        title: "Synthetic access",
        enabled: true,
        email_notices: false,
        starts_at: new Date(Date.now() - 3 * 86400000).toISOString(),
        ends_at: until.toISOString(),
        targets: [scenario === "partial" ? "ai:business" : "platform"],
        assistant_questions: 100,
      };
      await lab.db.query("SELECT public.free_access_window_command('create',$1::jsonb)", [
        JSON.stringify(config),
      ]);
      if (scenario === "waiting") {
        // Eligibility for a card renewal is not evidence of free lesson access.
        await lab.db.exec("UPDATE billing.free_access_windows SET stripe_renewal_eligible=false");
      }
      const first = await purchase();
      if (scenario === "partial" || scenario === "ended") {
        expect(first.start).toEqual(first.confirmed);
        return;
      }
      expect(first.start).toEqual(until);
      if (scenario === "refund") {
        await lab.command("refund", {
          payment_id: first.payment.id,
          order_id: first.order.id,
          amount_minor: first.order.final_minor,
          reference: randomUUID(),
          reason: "Synthetic reversal before first use",
          revoke_access: true,
          funds_verified: true,
          key: randomUUID(),
        });
        const { rows } = await lab.db.query(
          `SELECT count(*)::int AS active FROM billing.commerce_entitlements
          WHERE order_id=$1 AND revoked_at IS NULL`,
          [first.order.id],
        );
        expect(rows).toEqual([{ active: 0 }]);
        return;
      }
      const second = await purchase(scenario === "renewal" || scenario === "renew-then-buy");
      expect(second.start).toEqual(first.finish);
      expect(second.order.id).not.toBe(first.order.id);
      if (scenario === "renew-then-buy" || scenario === "buy-then-renew") {
        const third = await purchase(scenario === "buy-then-renew");
        expect(third.start).toEqual(second.finish);
        expect(new Set([first.order.id, second.order.id, third.order.id]).size).toBe(3);
      }
    } finally {
      await lab.db.exec("ROLLBACK TO SAVEPOINT sale; RELEASE SAVEPOINT sale");
    }
  },
  15_000,
);

// Only the first, already confirmed fixture month is moved into the past.
// The direct purchase under test always keeps its real confirmation and dates.
async function earlierPaidMonth(expired: boolean, buyer = lab.user, plan: MonthlyPlan = "pro") {
  const { order, payment } = await purchase(false, buyer, plan);
  const { rows } = await lab.db.query<{ id: string; finish: Date; active: boolean }>(
    `WITH seed AS (
       UPDATE billing.commerce_orders SET confirmed_at=CASE WHEN $2::boolean
         THEN now()-interval '1 day'-interval '1 month' ELSE now()-interval '14 days' END
       WHERE id=$1 AND user_id=$3 AND review_status='confirmed' AND final_minor>0
       RETURNING id,confirmed_at
     )
     UPDATE billing.commerce_entitlements e SET starts_at=s.confirmed_at,
       ends_at=CASE WHEN $2 THEN now()-interval '1 day' ELSE s.confirmed_at+interval '1 month' END
     FROM seed s WHERE e.order_id=s.id AND e.user_id=$3 AND e.revoked_at IS NULL
     RETURNING e.id,e.ends_at AS finish,e.starts_at<=now() AND now()<e.ends_at AS active`,
    [order.id, expired, buyer],
  );
  expect(rows).toHaveLength(1);
  expect(rows[0].active).toBe(!expired);
  return { ...rows[0], order, payment };
}

async function couponGrant(plan: "pro" | "pro_plus") {
  const selection = { package: plan, market: "EG", billing_interval: "month" };
  await lab.actor(lab.user);
  const quote = await lab.command<{ original_minor: number }>("quote", selection);
  await lab.actor(lab.admin);
  await lab.command("simple_offer", {
    ...selection,
    key: randomUUID(),
    audience: "individual",
    emails: ["member@example.test"],
    percent: 100,
    delivery: "coupon",
    code: "MONTHGIFT",
    locale: "en",
    limit_mode: "time",
    valid_until: null,
    max_redemptions: null,
    expected_price_minor: quote.original_minor,
  });
  await lab.actor(lab.user);
  const redeemed = await lab.command<Order>("create_order", {
    ...selection,
    code: "MONTHGIFT",
    method: "admin",
    phone: "+12025550123",
    key: randomUUID(),
  });
  expect(redeemed.final_minor).toBe(0);
  const { rows } = await lab.db.query<{ finish: Date }>(
    `SELECT e.ends_at AS finish FROM billing.commerce_entitlements e
     JOIN billing.commerce_grants g ON g.id=e.grant_id AND g.user_id=e.user_id
     WHERE g.offer_order_id=$1 AND e.user_id=$2 AND e.package=$3 AND e.order_id IS NULL
       AND e.revoked_at IS NULL AND g.revoked_at IS NULL AND e.starts_at<=now() AND now()<e.ends_at`,
    [redeemed.id, lab.user, plan],
  );
  expect(rows).toHaveLength(1);
  return rows[0].finish;
}

type FirstMonth = Awaited<ReturnType<typeof earlierPaidMonth>>;

async function campaign(start: Date, end: Date) {
  await lab.actor(lab.admin);
  await lab.db.query("SELECT public.free_access_window_command('create',$1::jsonb)", [
    JSON.stringify({
      key: randomUUID(),
      title: "Synthetic platform window",
      enabled: true,
      targets: ["platform"],
      starts_at: start.toISOString(),
      ends_at: end.toISOString(),
      assistant_questions: 100,
      email_notices: false,
    }),
  ]);
}

async function worker(expected: number, failed = 0) {
  await lab.actor(lab.user, true);
  await lab.db.exec("SET LOCAL ROLE service_role");
  const { rows } = await lab.db.query<{ result: { awarded: number; failed?: number } }>(
    "SELECT public.award_campaign_manual_time() AS result",
  );
  await lab.db.exec("RESET ROLE");
  expect(rows[0].result).toEqual(failed ? { awarded: expected, failed } : { awarded: expected });
}

// Compare PostgreSQL timestamps at full precision. Keep the window and ledger
// fields, but normalize the identities of orders created in independent branches.
async function schedule(first: FirstMonth, second: string, windows = 1) {
  const { rows } = await lab.db.query<{
    first_start: string;
    first_end: string;
    second_start: string;
    second_end: string;
    second_length: string;
    contiguous: boolean;
    preserved: boolean;
    marks: unknown[];
  }>(
    `SELECT a.starts_at::text AS first_start,a.ends_at::text AS first_end,
       b.starts_at::text AS second_start,b.ends_at::text AS second_end,
       (b.ends_at-b.starts_at)::text AS second_length,
       a.ends_at=b.starts_at AS contiguous,
       m.valid AND a.ends_at=a.starts_at+interval '1 month'+m.paused
         AND m.final_end=CASE WHEN $4::int=1 THEN a.ends_at ELSE b.ends_at END AS preserved,m.marks
     FROM billing.commerce_entitlements a JOIN billing.commerce_entitlements b
       ON b.user_id=a.user_id AND b.package=a.package
     CROSS JOIN LATERAL (
       SELECT sum(w.ends_at-w.starts_at) AS paused,max(t.new_end) AS final_end,
         bool_and(t.frozen_entitlement_id=a.id AND t.freeze_from=w.starts_at
           AND t.freeze_until=w.ends_at AND t.new_end-t.old_end=w.ends_at-w.starts_at
           AND t.entitlement_id IN (a.id,b.id)) AS valid,
         jsonb_agg(jsonb_build_array(w.id,t.freeze_from,t.freeze_until,t.old_end,t.new_end,
           t.frozen_end,t.entitlement_id=a.id) ORDER BY w.starts_at,w.id) AS marks
       FROM billing.campaign_manual_time_awards t JOIN billing.free_access_windows w ON w.id=t.window_id
       WHERE t.user_id=a.user_id AND t.package=a.package
     ) m
     WHERE a.id=$1 AND b.order_id=$2 AND a.user_id=$3 AND a.revoked_at IS NULL AND b.revoked_at IS NULL`,
    [first.id, second, lab.user, windows],
  );
  expect(rows).toHaveLength(1);
  const result = rows[0];
  expect(result.contiguous, "MONTH_0059_AFTER_PURCHASE").toBe(true);
  expect(result.preserved).toBe(true);
  expect(result.marks).toHaveLength(windows);
  return result;
}

async function referenceRun<T>(run: () => Promise<T>) {
  await lab.db.exec("SAVEPOINT worker_first");
  try {
    await worker(1);
    return await run();
  } finally {
    await lab.db.exec("ROLLBACK TO SAVEPOINT worker_first; RELEASE SAVEPOINT worker_first");
  }
}

async function longerCampaign(first: FirstMonth, renewal: boolean, refund: boolean) {
  const until = new Date(Date.now() + 35 * 86400000);
  expect(until.getTime()).toBeGreaterThan(first.finish.getTime());
  await campaign(new Date(Date.now() - 86400000), until);

  const reserve = async () => {
    const next = await purchase(renewal);
    const dates = await schedule(first, next.order.id);
    expect(next.start.getTime()).toBeGreaterThan(until.getTime());
    for (let i = 0; i < 2; i++) {
      await worker(0);
      expect(await schedule(first, next.order.id)).toEqual(dates);
    }
    return { next, dates };
  };
  const reference = await referenceRun(reserve);
  const { next, dates } = await reserve();
  expect(dates).toEqual(reference.dates);
  if (!refund) return;

  await lab.actor(lab.admin);
  await lab.command("refund", {
    payment_id: first.payment.id,
    order_id: first.order.id,
    amount_minor: first.order.final_minor,
    reference: randomUUID(),
    reason: "Return the first month after booking the second",
    revoke_access: true,
    funds_verified: true,
    key: randomUUID(),
  });
  await worker(0);
  const { rows } = await lab.db.query(
    `SELECT a.revoked_at IS NOT NULL AS revoked,b.starts_at::text AS start,b.ends_at::text AS finish
     FROM billing.commerce_entitlements a JOIN billing.commerce_entitlements b ON a.user_id=b.user_id
     WHERE a.id=$1 AND b.order_id=$2 AND b.revoked_at IS NULL`,
    [first.id, next.order.id],
  );
  expect(rows).toEqual([{ revoked: true, start: dates.second_start, finish: dates.second_end }]);
}

async function adjacentCampaign(first: FirstMonth) {
  // The first window has ended but the first paid term is still active.
  // Register the extension only after the second month is booked.
  const boundary = new Date(Date.now() - 86400000);
  await campaign(new Date(Date.now() - 3 * 86400000), boundary);
  await worker(1);
  const second = await purchase();
  const original = await schedule(first, second.order.id);
  const end = new Date(boundary.getTime() + 10 * 86400000);
  await campaign(boundary, end);

  const reference = await referenceRun(() => schedule(first, second.order.id, 2));
  // A third activation has to move the whole existing chain just as 0059 did.
  const third = await purchase();
  const moved = await schedule(first, second.order.id, 2);
  expect(moved).toEqual(reference);
  expect(moved.second_length).toBe(original.second_length);
  const { rows } = await lab.db.query(
    `SELECT starts_at=$2::timestamptz AS contiguous,
        $2::timestamptz=$3::timestamptz+interval '10 days' AS shifted
     FROM billing.commerce_entitlements WHERE order_id=$1 AND revoked_at IS NULL`,
    [third.order.id, moved.second_end, original.second_end],
  );
  expect(rows).toEqual([{ contiguous: true, shifted: true }]);
  await worker(0);
  expect(await schedule(first, second.order.id, 2)).toEqual(moved);
}

async function listedWindows() {
  await lab.actor(lab.admin);
  const { rows } = await lab.db.query<{ id: string; version: number; start: Date; finish: Date }>(
    `SELECT item->>'id' AS id,(item->>'version')::int AS version,
       (item->>'starts_at')::timestamptz AS start,(item->>'ends_at')::timestamptz AS finish
     FROM jsonb_array_elements(public.free_access_window_command('list','{}'::jsonb)->'windows')
       AS v(item)
     WHERE item->>'status'='active' AND item->'targets'='["platform"]'::jsonb
     ORDER BY (item->>'starts_at')::timestamptz`,
  );
  return rows;
}

it.each(["overlap", "reverse", "extend", "contained"] as const)(
  "preserves fifteen distinct free days and the full reserved month (%s)",
  async (mode) => {
    await lab.db.exec("SAVEPOINT covered_days; SET LOCAL TIME ZONE 'UTC'");
    try {
      const first = await earlierPaidMonth(false);
      const { rows: seed } = await lab.db.query<{ anchor: Date; original: string }>(
        `SELECT date_trunc('minute',now()) AS anchor,ends_at::text AS original
         FROM billing.commerce_entitlements WHERE id=$1`,
        [first.id],
      );
      const day = (n: number) => new Date(seed[0].anchor.getTime() + n * 86400000);
      const early = { start: day(-5), finish: day(5) };
      const late = { start: day(0), finish: day(10) };
      const whole = { start: day(-5), finish: day(10) };
      const inside = { start: day(0), finish: day(5) };
      const initial = mode === "reverse" ? late : mode === "contained" ? whole : early;
      await campaign(initial.start, initial.finish);
      const listed = await listedWindows();
      expect(listed).toEqual([{ ...initial, id: expect.any(String), version: 1 }]);
      await worker(1);
      const second = await purchase();
      const booked = await schedule(first, second.order.id);

      if (mode === "extend") {
        await lab.actor(lab.admin);
        await lab.db.query(
          `SELECT public.free_access_window_command('update',
             (item-'status'-'version') || jsonb_build_object('key',$1::uuid,
               'expected_version',item->'version','ends_at',$2::timestamptz))
           FROM jsonb_array_elements(public.free_access_window_command('list','{}'::jsonb)->'windows')
             AS v(item) WHERE item->>'id'=$3`,
          [randomUUID(), whole.finish.toISOString(), listed[0].id],
        );
        expect(await listedWindows()).toEqual([{ ...whole, id: listed[0].id, version: 2 }]);
      } else {
        const added = mode === "reverse" ? early : mode === "contained" ? inside : late;
        await campaign(added.start, added.finish);
        const windows = await listedWindows();
        const extra = { ...added, id: expect.any(String), version: 1 };
        expect(windows).toEqual(mode === "reverse" ? [extra, listed[0]] : [listed[0], extra]);
        expect(windows[0].id).not.toBe(windows[1].id);
      }

      // Measure the buyer's actual extension before checking the worker response.
      // The initial booking already accounts for ten days (fifteen for containment).
      await lab.actor(lab.user, true);
      await lab.db.exec("SET LOCAL ROLE service_role");
      const { rows: run } = await lab.db.query<{ result: { failed?: number } }>(
        "SELECT public.award_campaign_manual_time() AS result",
      );
      await lab.db.exec("RESET ROLE");
      const { rows: delta } = await lab.db.query<{ days: number }>(
        `SELECT extract(epoch FROM (ends_at-$2::timestamptz))::double precision/86400 AS days
         FROM billing.commerce_entitlements WHERE id=$1`,
        [first.id, seed[0].original],
      );
      expect(run[0].result.failed ?? 0).toBe(0);
      expect(delta[0].days).toBe(15);

      const { rows } = await lab.db.query(
        `SELECT a.starts_at=$3::timestamptz AS anchored,a.ends_at=b.starts_at AS contiguous,
           b.starts_at=$4::timestamptz+make_interval(days=>$7::int) AS shifted_start,
           b.ends_at=$5::timestamptz+make_interval(days=>$7::int) AS shifted_end,
           b.ends_at-b.starts_at=$5::timestamptz-$4::timestamptz AS full,
           c.paused,c.elapsed=interval '15 days' AS elapsed,c.paid_until=a.ends_at AS paid_until
         FROM billing.commerce_entitlements a JOIN billing.commerce_entitlements b
           ON b.user_id=a.user_id AND b.package=a.package
         CROSS JOIN LATERAL billing.campaign_paid_clock(
           a.user_id,'commerce:'||a.id::text,a.starts_at,'ai',NULL,$6::timestamptz
         ) c WHERE a.id=$1 AND b.order_id=$2 AND a.revoked_at IS NULL AND b.revoked_at IS NULL`,
        [
          first.id,
          second.order.id,
          booked.first_start,
          booked.second_start,
          booked.second_end,
          whole.finish.toISOString(),
          mode === "contained" ? 0 : 5,
        ],
      );
      expect(rows).toEqual([
        {
          anchored: true,
          contiguous: true,
          shifted_start: true,
          shifted_end: true,
          full: true,
          paused: false,
          elapsed: true,
          paid_until: true,
        },
      ]);
      const saved = await bookingRows(lab.user);
      expect(saved.terms).toHaveLength(2);
      if (mode === "extend") expect(saved.marks).toHaveLength(1);
      await worker(0);
      expect(await bookingRows(lab.user)).toEqual(saved);
    } finally {
      await lab.db.exec("ROLLBACK TO SAVEPOINT covered_days; RELEASE SAVEPOINT covered_days");
    }
  },
  15_000,
);

// Express both boundaries against the transaction clock. This keeps the
// original purchase's microseconds when paid access starts inside the union.
async function setWindow(from: number, until: number, id: string | null = null, version = 1) {
  await lab.actor(lab.admin);
  await lab.db.exec("SET LOCAL ROLE authenticated");
  const { rows } = await lab.db.query<{ id: string; valid: boolean }>(
    `WITH bounds AS (
       SELECT now()+make_interval(days=>$1::int) AS lo,now()+make_interval(days=>$2::int) AS hi
     ), saved AS (
       SELECT public.free_access_window_command(
         CASE WHEN $3::uuid IS NULL THEN 'create' ELSE 'update' END,
         jsonb_build_object('key',$4::uuid,'title','Coverage test','targets',ARRAY['platform'],
           'enabled',true,'starts_at',lo,'ends_at',hi,'email_notices',false)
         || CASE WHEN $3::uuid IS NULL THEN '{}'::jsonb ELSE
           jsonb_build_object('id',$3::uuid,'expected_version',$5::int) END
       ) AS result FROM bounds
     )
     SELECT result->>'id' AS id,(result->>'version')::int=$5::int+1 AS valid FROM saved`,
    [from, until, id, randomUUID(), id ? version : 0],
  );
  await lab.db.exec("RESET ROLE");
  expect(rows).toEqual([{ id: id ?? expect.any(String), valid: true }]);
  const window = rows[0].id;
  const saved = await lab.db.query(
    `SELECT starts_at=now()+make_interval(days=>$2::int)
       AND ends_at=now()+make_interval(days=>$3::int) AND enabled AND targets=ARRAY['platform'] AS matches
     FROM billing.free_access_windows WHERE id=$1`,
    [window, from, until],
  );
  expect(saved.rows).toEqual([{ matches: true }]);
  return window;
}

async function checkPaidUnion(first: FirstMonth, original: string, until: number) {
  const { rows } = await lab.db.query(
    `SELECT e.ends_at=$2::timestamptz+interval '15 days' AS extended,
       c.paused,c.elapsed=interval '15 days' AS elapsed,c.paid_until=e.ends_at AS paid_until
     FROM billing.commerce_entitlements e CROSS JOIN LATERAL billing.campaign_paid_clock(
       e.user_id,'commerce:'||e.id::text,e.starts_at,'ai',NULL,now()+make_interval(days=>$3::int)
     ) c WHERE e.id=$1 AND e.user_id=$4 AND e.revoked_at IS NULL`,
    [first.id, original, until, lab.user],
  );
  expect(rows).toEqual([{ extended: true, paused: false, elapsed: true, paid_until: true }]);
}

// A suspended month resumes at the remaining offer's end. A queued month
// becomes usable at its own start. Probe each source separately at handover.
async function checkQuestionWindow(orderId: string, resumeDays: number | null, units = 150) {
  const { rows } = await lab.db.query(
    `SELECT p.edge,s.units,s.anchor=e.starts_at AND s.valid_until=e.ends_at AS aligned
       FROM billing.commerce_entitlements e
       CROSS JOIN LATERAL (SELECT coalesce(now()+make_interval(days=>$2::int),e.starts_at) AS at_time) r
       CROSS JOIN LATERAL (VALUES
         (1,now()),(2,r.at_time-interval '1 microsecond'),(3,r.at_time),
         (4,e.ends_at-interval '1 microsecond'),(5,e.ends_at)
       ) p(edge,point)
       CROSS JOIN LATERAL billing.assistant_source_specs(e.user_id,'ai','ai',NULL,p.point) s
      WHERE e.order_id=$1 AND s.source_key='commerce:'||e.id::text
      ORDER BY p.edge`,
    [orderId, resumeDays],
  );
  expect(rows).toEqual([
    { edge: 3, units, aligned: true },
    { edge: 4, units, aligned: true },
  ]);
}

it.each([
  "enclosing",
  "extend-adjacent",
  "three-forward",
  "three-backward",
  "midpoint",
  "expired",
  "three-terms",
  "activation",
  "shorten",
  "containment",
] as const)(
  "counts fifteen covered days once across the paid chain (%s)",
  async (mode) => {
    await lab.db.exec("SAVEPOINT covered_chain; SET LOCAL TIME ZONE 'UTC'");
    try {
      const first = await earlierPaidMonth(mode === "expired");
      const original = (await bookingRows(lab.user)).terms[0].term;
      let shift = 5;
      let until = 10;
      let adjacent: string | undefined;
      if (mode === "enclosing") {
        await setWindow(-1, 4);
        shift = 10;
      } else if (mode === "extend-adjacent") {
        await compareMonthClock(lab.db, lab.user, first.id);
        adjacent = await setWindow(-5, -2);
        // Simulate creation while the original window was active. A create
        // logged today would look like an interruption to 0059 after extension.
        const { rows } = await lab.db.query(
          `UPDATE billing.free_access_window_audit SET created_at=now()-interval '4 days'
           WHERE window_id=$1 AND action='create'
           RETURNING created_at>=(details->'after'->>'starts_at')::timestamptz
             AND created_at<(details->'after'->>'ends_at')::timestamptz AS during`,
          [adjacent],
        );
        expect(rows).toEqual([{ during: true }]);
        shift = 8;
      } else if (mode === "three-forward") {
        await setWindow(-5, 2);
        shift = 8;
      } else if (mode === "three-backward") {
        await setWindow(0, 10);
      } else if (mode === "midpoint") {
        // The paid month starts at -14, four days after the first window opens.
        await setWindow(-18, -7);
        shift = 8;
        until = 1;
      } else if (mode === "containment") {
        await setWindow(-5, 10);
        shift = 0;
      } else {
        await setWindow(-5, 5);
      }
      await worker(1);
      if (adjacent) {
        await compareMonthClock(lab.db, lab.user, first.id);
        await setWindow(-2, 2);
        await worker(1);
        await compareMonthClock(lab.db, lab.user, first.id);
      }
      if (mode !== "activation") await purchase();
      if (mode === "three-terms") await purchase();
      const before = await bookingRows(lab.user);
      const initial = before.marks[0];
      if (mode === "enclosing") {
        await setWindow(-5, 10);
      } else if (adjacent) {
        await setWindow(-5, 10, adjacent);
      } else if (mode === "three-forward" || mode === "three-backward") {
        await setWindow(-3, 6);
        await worker(1);
        if (mode === "three-forward") await setWindow(0, 10);
        else await setWindow(-5, 2);
      } else if (mode === "midpoint") {
        await setWindow(-8, 1);
      } else if (mode === "shorten") {
        const [window] = await listedWindows();
        await setWindow(-5, 10, window.id);
      } else if (mode === "containment") {
        await setWindow(-4, 8);
      } else {
        await setWindow(-2, 10);
      }
      if (mode === "activation") {
        // The confirmation must settle the prior month without a worker tick.
        await purchase();
        const fresh = await purchase(false, lab.other);
        const { rows } = await lab.db.query(
          `SELECT starts_at=now()+interval '10 days'
             AND ends_at=starts_at+interval '1 month' AS full
           FROM billing.commerce_entitlements WHERE order_id=$1 AND user_id=$2`,
          [fresh.order.id, lab.other],
        );
        expect(rows).toEqual([{ full: true }]);
        expect((await bookingRows(lab.other)).marks).toHaveLength(0);
        await checkQuestionWindow(fresh.order.id, 10);
      } else {
        await worker(mode === "containment" ? 0 : 1);
      }
      await checkPaidUnion(first, original.ends_at, until);
      const saved = await bookingRows(lab.user);
      expect(saved.terms).toHaveLength(mode === "three-terms" ? 3 : 2);
      expect(saved.terms[0].term.starts_at).toBe(original.starts_at);
      for (let i = 1; i < saved.terms.length; i++) {
        const term = saved.terms[i].term;
        expect(term.starts_at).toBe(saved.terms[i - 1].term.ends_at);
        if (mode === "activation") continue;
        const prior = before.terms[i].term;
        expect(term.order_id).toBe(prior.order_id);
        const { rows } = await lab.db.query(
          `SELECT starts_at=$2::timestamptz+make_interval(days=>$4::int)
             AND ends_at=$3::timestamptz+make_interval(days=>$4::int) AS shifted
           FROM billing.commerce_entitlements WHERE order_id=$1 AND revoked_at IS NULL`,
          [term.order_id, prior.starts_at, prior.ends_at, shift],
        );
        expect(rows).toEqual([{ shifted: true }]);
      }
      if (mode === "containment") expect(saved).toEqual(before);
      if (mode === "extend-adjacent") expect(saved.marks).toHaveLength(2);
      if (mode === "shorten") {
        expect(saved.marks).toHaveLength(1);
        expect(saved.marks[0]).not.toEqual(initial);
        const [window] = await listedWindows();
        await setWindow(-5, 6, window.id, window.version);
      }
      await worker(0);
      expect(await bookingRows(lab.user)).toEqual(saved);
      if (mode === "shorten") await checkQuestionWindow(first.order.id, 6);
      if (mode === "three-terms") {
        const [earlier, later] = await listedWindows();
        await pauseOffer(later.id);
        expect(await listedWindows()).toEqual([earlier]);
        await worker(0);
        expect(await bookingRows(lab.user)).toEqual(saved);
        await checkQuestionWindow(first.order.id, 5);
        for (const { term } of saved.terms.slice(1)) {
          await checkQuestionWindow(term.order_id, null);
        }
      }
      if (mode === "enclosing") {
        for (const suffix of [".rollback", ""]) {
          const sql = readFileSync(`drizzle/proposed/monthly_paid_start${suffix}.sql`, "utf8");
          await lab.db.exec(sql.replace(/\r\n/g, "\n"));
          await worker(0);
          expect(await bookingRows(lab.user)).toEqual(saved);
          await checkPaidUnion(first, original.ends_at, until);
        }
      }
    } finally {
      await lab.db.exec("ROLLBACK TO SAVEPOINT covered_chain; RELEASE SAVEPOINT covered_chain");
    }
  },
  15_000,
);

async function withoutPreviousTerm() {
  // Another eligible buyer must remain untouched until the global worker runs.
  const other = await earlierPaidMonth(false, lab.other);
  const until = new Date(Date.now() + 35 * 86400000);
  await campaign(new Date(Date.now() - 86400000), until);
  for (const renewal of [false, true]) {
    await lab.db.exec("SAVEPOINT no_prior");
    try {
      const only = await purchase(renewal);
      expect(only.start).toEqual(until);
      const before = await lab.db.query(
        `SELECT starts_at=now()-interval '14 days' AND ends_at=starts_at+interval '1 month' AS intact,
           NOT EXISTS(SELECT FROM billing.campaign_manual_time_awards WHERE user_id=$2) AS unbooked
         FROM billing.commerce_entitlements WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL`,
        [other.id, lab.other],
      );
      expect(before.rows).toEqual([{ intact: true, unbooked: true }]);
      await worker(1);
      await worker(0);
      const { rows } = await lab.db.query(
        `SELECT starts_at=$2::timestamptz AND ends_at=starts_at+interval '1 month' AS unchanged,
           NOT EXISTS(SELECT FROM billing.campaign_manual_time_awards WHERE user_id=$3) AS no_award,
           EXISTS(SELECT FROM billing.campaign_manual_time_awards WHERE entitlement_id=$4) AS other_awarded
         FROM billing.commerce_entitlements WHERE order_id=$1 AND user_id=$3 AND revoked_at IS NULL`,
        [only.order.id, until.toISOString(), lab.user, other.id],
      );
      expect(rows).toEqual([{ unchanged: true, no_award: true, other_awarded: true }]);
    } finally {
      await lab.db.exec("ROLLBACK TO SAVEPOINT no_prior; RELEASE SAVEPOINT no_prior");
    }
  }
}

it.each([
  "active",
  "revoked",
  "expired",
  "grant",
  "other-plan",
  "longer-campaign",
  "longer-renewal",
  "refund-after-booking",
  "adjacent-campaign",
  "no-prior",
] as const)(
  "starts a direct paid month at the applicable entitlement boundary (%s)",
  async (scenario) => {
    await lab.db.exec("SAVEPOINT previous_term");
    try {
      if (scenario === "grant" || scenario === "other-plan") {
        const end = await couponGrant(scenario === "grant" ? "pro" : "pro_plus");
        const next = await purchase();
        expect(next.start).toEqual(scenario === "grant" ? end : next.confirmed);
        return;
      }
      if (scenario === "no-prior") {
        await withoutPreviousTerm();
        return;
      }
      const first = await earlierPaidMonth(scenario === "expired");
      if (scenario === "adjacent-campaign") {
        await adjacentCampaign(first);
        return;
      }
      if (
        scenario === "longer-campaign" ||
        scenario === "longer-renewal" ||
        scenario === "refund-after-booking"
      ) {
        await longerCampaign(
          first,
          scenario === "longer-renewal",
          scenario === "refund-after-booking",
        );
        return;
      }
      if (scenario === "revoked") {
        await lab.actor(lab.admin);
        await lab.command("manage_access", {
          key: randomUUID(),
          id: first.id,
          operation: "revoke",
          reason: "Synthetic revocation before a new order",
        });
        const { rows } = await lab.db.query(
          "SELECT revoked_at IS NOT NULL AS revoked FROM billing.commerce_entitlements WHERE id=$1",
          [first.id],
        );
        expect(rows).toEqual([{ revoked: true }]);
      }
      const next = await purchase();
      expect(next.start).toEqual(scenario === "active" ? first.finish : next.confirmed);
    } finally {
      await lab.db.exec("ROLLBACK TO SAVEPOINT previous_term; RELEASE SAVEPOINT previous_term");
    }
  },
  15_000,
);

// Keep the complete rows, including identities and sub-millisecond timestamps.
async function bookingRows(buyer: string) {
  const { rows: terms } = await lab.db.query<{
    term: { order_id: string; starts_at: string; ends_at: string };
    purchase: unknown;
  }>(
    `SELECT to_jsonb(e) AS term,to_jsonb(o) AS purchase
     FROM billing.commerce_entitlements e LEFT JOIN billing.commerce_orders o ON o.id=e.order_id
     WHERE e.user_id=$1 ORDER BY e.starts_at,e.id`,
    [buyer],
  );
  const { rows: marks } = await lab.db.query(
    `SELECT to_jsonb(a) AS award FROM billing.campaign_manual_time_awards a
     WHERE a.user_id=$1 ORDER BY a.window_id,a.package`,
    [buyer],
  );
  return { terms, marks };
}

// Prove the historical loss under the unmodified worker, then roll the
// fixture back and exercise the same dates in both settlement orders.
it.each(["worker", "purchase", "contiguous", "reserved", "early"] as const)(
  "restores the exact remaining time after nominal expiry (%s)",
  async (mode) => {
    await lab.db.exec("SAVEPOINT late");
    try {
      const first = await earlierPaidMonth(true);
      const prior = mode === "worker" || mode === "purchase" ? null : await purchase();
      const day = 86_400_000;
      await campaign(new Date(Date.now() - 3 * day), new Date(Date.now() + 13 * day));
      // Use a single database clock down to the microsecond.
      await lab.db.exec(`UPDATE billing.free_access_windows
        SET starts_at=now()-interval '3 days',ends_at=now()+interval '13 days'`);
      if (mode === "early") {
        await lab.db.query(
          "UPDATE billing.commerce_entitlements SET ends_at=now()+interval '1 day' WHERE id=$1",
          [first.id],
        );
      }
      if (prior) {
        await lab.db.query(
          `WITH boundary AS (
             SELECT CASE WHEN $2 THEN w.ends_at ELSE a.ends_at END AS start_at
             FROM billing.commerce_entitlements a CROSS JOIN billing.free_access_windows w
             WHERE a.id=$1
           )
           UPDATE billing.commerce_entitlements b
           SET starts_at=t.start_at,ends_at=t.start_at+interval '30 days'
           FROM boundary t WHERE b.order_id=$3`,
          [first.id, mode !== "contiguous", prior.order.id],
        );
      }
      if (mode === "worker") {
        await lab.db.exec("SAVEPOINT baseline");
        const sql = readFileSync("drizzle/proposed/monthly_paid_start.rollback.sql", "utf8");
        await lab.db.exec(sql.replace(/\r\n/g, "\n"));
        await worker(0);
        expect((await bookingRows(lab.user)).marks).toHaveLength(0);
        await lab.db.exec("ROLLBACK TO SAVEPOINT baseline; RELEASE SAVEPOINT baseline");
      }
      if (mode !== "purchase") await worker(1);
      const next = prior ?? (await purchase());
      const { rows } = await lab.db.query(
        `SELECT t.frozen_end-w.starts_at=CASE WHEN $4 THEN interval '4 days' ELSE interval '2 days' END
             AND t.freeze_from=w.starts_at
             AND t.freeze_until=w.ends_at AND a.ends_at=w.ends_at+(t.frozen_end-w.starts_at)
             AS preserved,
           a.ends_at=b.starts_at AS contiguous,
           b.ends_at=b.starts_at+CASE WHEN $3 THEN interval '30 days' ELSE interval '1 month' END AS full,
           t.new_end=CASE WHEN $3 THEN b.ends_at ELSE a.ends_at END AS final_boundary
         FROM billing.campaign_manual_time_awards t
         JOIN billing.free_access_windows w ON w.id=t.window_id
         JOIN billing.commerce_entitlements a ON a.id=t.frozen_entitlement_id
         JOIN billing.commerce_entitlements b ON b.user_id=a.user_id AND b.order_id=$2
         WHERE a.id=$1 AND a.revoked_at IS NULL AND b.revoked_at IS NULL`,
        [first.id, next.order.id, Boolean(prior), mode === "early"],
      );
      expect(rows).toEqual([
        { preserved: true, contiguous: true, full: true, final_boundary: true },
      ]);
      const saved = await bookingRows(lab.user);
      expect(saved.marks).toHaveLength(1);
      await worker(0);
      await worker(0);
      expect(await bookingRows(lab.user)).toEqual(saved);
    } finally {
      await lab.db.exec("ROLLBACK TO SAVEPOINT late; RELEASE SAVEPOINT late");
    }
  },
  15_000,
);

it.each(["equal", "before", "revoked", "ended", "partial", "kids", "year"] as const)(
  "does not revive an ineligible paid month (%s)",
  async (mode) => {
    await lab.db.exec("SAVEPOINT ineligible");
    try {
      const first = await earlierPaidMonth(true);
      const day = 86_400_000;
      await campaign(
        new Date(Date.now() - 3 * day),
        new Date(Date.now() + (mode === "ended" ? -0.5 : 13) * day),
      );
      if (mode === "equal" || mode === "before") {
        await lab.db.query(
          `UPDATE billing.commerce_entitlements e SET ends_at=w.starts_at-
             CASE WHEN $2 THEN interval '1 microsecond' ELSE interval '0' END
           FROM billing.free_access_windows w WHERE e.id=$1`,
          [first.id, mode === "before"],
        );
      } else if (mode === "year") {
        await lab.db.query(
          "UPDATE billing.commerce_orders SET billing_interval='year' WHERE id=$1",
          [first.order.id],
        );
      } else if (mode === "revoked") {
        await lab.db.query(
          "UPDATE billing.commerce_entitlements SET revoked_at=now() WHERE id=$1",
          [first.id],
        );
      } else if (mode === "partial" || mode === "kids") {
        await lab.db.query("UPDATE billing.free_access_windows SET targets=ARRAY[$1::text]", [
          mode === "kids" ? "line:kids" : "ai:business",
        ]);
      }
      const saved = await bookingRows(lab.user);
      await worker(0);
      expect(await bookingRows(lab.user)).toEqual(saved);
      await purchase();
      const after = await bookingRows(lab.user);
      expect(after.marks).toHaveLength(0);
      expect(after.terms[0]).toEqual(saved.terms[0]);
    } finally {
      await lab.db.exec("ROLLBACK TO SAVEPOINT ineligible; RELEASE SAVEPOINT ineligible");
    }
  },
  15_000,
);

// Record what pausing the offer does today, without choosing a refund policy.
async function pauseOffer(id: string | null = null) {
  await lab.actor(lab.admin);
  await lab.db.exec("SET LOCAL ROLE authenticated");
  const { rows } = await lab.db.query(
    `WITH offer AS (
       SELECT item FROM jsonb_array_elements(
         public.free_access_window_command('list','{}'::jsonb)->'windows'
       ) AS v(item) WHERE item->>'status'='active' AND ($2::text IS NULL OR item->>'id'=$2)
     )
     SELECT public.free_access_window_command('update',
       (item-'status'-'version') || jsonb_build_object('key',$1::uuid,
         'expected_version',item->'version','enabled',false)
     )->>'id' = item->>'id' AS updated FROM offer`,
    [randomUUID(), id],
  );
  expect(rows).toEqual([{ updated: true }]);
  const status = await lab.db.query(
    `SELECT item->>'status' AS status,(item->>'version')::int AS version
     FROM jsonb_array_elements(public.free_access_window_command('list','{}'::jsonb)->'windows')
     AS v(item) WHERE $1::text IS NULL OR item->>'id'=$1`,
    [id],
  );
  await lab.db.exec("RESET ROLE");
  expect(status.rows).toEqual([{ status: "paused", version: 2 }]);
}

it.each(["three", "gap", "touch", "refund", "pause-before", "pause-after"] as const)(
  "reconciles reserved months and an interrupted offer (%s)",
  async (mode) => {
    await lab.db.exec("SAVEPOINT reservation");
    try {
      const first = await earlierPaidMonth(true);
      // Recreate one already-spent question from the original paid period,
      // whose end was yesterday. The worker must preserve the same ledger row.
      const allowanceId = randomUUID();
      if (mode === "pause-after") {
        await lab.db.query(
          `INSERT INTO billing.assistant_allowance_periods
             (id,user_id,source_key,starts_at,ends_at,unit_limit,used)
           SELECT $2,user_id,'commerce:'||id::text,starts_at,ends_at,150,1
             FROM billing.commerce_entitlements WHERE id=$1 AND ends_at<now()`,
          [first.id, allowanceId],
        );
      }
      const second = mode.startsWith("pause") ? null : await purchase();
      const third = mode === "three" ? await purchase() : null;
      const day = 86_400_000;
      await campaign(new Date(Date.now() - 3 * day), new Date(Date.now() + 13 * day));
      await lab.db.exec(`UPDATE billing.free_access_windows
        SET starts_at=now()-interval '3 days',ends_at=now()+interval '13 days'`);
      if (second) {
        const gap = mode === "gap" ? 3 : mode === "touch" ? 2 : 0;
        await lab.db.query(
          `WITH plan AS (
             SELECT b.id,b.ends_at-b.starts_at AS span,
               w.ends_at + make_interval(days=>$1::integer)
               + (b.starts_at-a.starts_at) AS anchor
             FROM billing.commerce_entitlements b
             JOIN billing.commerce_entitlements a ON a.order_id=$2 AND a.user_id=b.user_id
             CROSS JOIN billing.free_access_windows w
             WHERE b.order_id IN ($2,$3)
           )
           UPDATE billing.commerce_entitlements b SET starts_at=p.anchor,ends_at=p.anchor+p.span
           FROM plan p WHERE b.id=p.id`,
          [gap, second.order.id, third?.order.id ?? null],
        );
      }
      const original = await bookingRows(lab.user);
      if (mode === "pause-before") {
        await pauseOffer();
        await worker(0);
        expect(await bookingRows(lab.user)).toEqual(original);
        return;
      }
      await worker(1);
      const booked = await bookingRows(lab.user);
      expect(booked.marks).toHaveLength(1);
      const { rows } = await lab.db.query(
        `SELECT a.ends_at=w.ends_at+interval '2 days' AS restored
         FROM billing.commerce_entitlements a CROSS JOIN billing.free_access_windows w
         WHERE a.id=$1 AND a.revoked_at IS NULL`,
        [first.id],
      );
      expect(rows).toEqual([{ restored: true }]);
      if (mode === "pause-after") {
        await pauseOffer();
        await checkPromisedQuestions(first);
        await expectPaidRemaining(lab, 149);
        const originalAllowance = await lab.db.query(
          `SELECT p.id,p.unit_limit,p.used,p.reserved,
                  p.starts_at=e.starts_at AND p.ends_at=e.ends_at AS aligned
             FROM billing.assistant_allowance_periods p
             JOIN billing.commerce_entitlements e ON e.user_id=p.user_id
              AND p.source_key='commerce:'||e.id::text
            WHERE e.id=$1`,
          [first.id],
        );
        expect(originalAllowance.rows).toEqual([
          { id: allowanceId, unit_limit: 150, used: 1, reserved: 0, aligned: true },
        ]);
      }
      if (mode === "gap" || mode === "touch") {
        expect(booked.terms[1]).toEqual(original.terms[1]);
      }
      if (mode === "three" || mode === "refund") {
        expect(booked.terms).toHaveLength(third ? 3 : 2);
        for (let i = 1; i < booked.terms.length; i++) {
          const now = booked.terms[i].term;
          const old = original.terms[i].term;
          expect(now.starts_at).toBe(booked.terms[i - 1].term.ends_at);
          expect(now.order_id).toBe(old.order_id);
          const span = await lab.db.query(
            `SELECT $1::timestamptz-$2::timestamptz=$3::timestamptz-$4::timestamptz AS intact`,
            [now.ends_at, now.starts_at, old.ends_at, old.starts_at],
          );
          expect(span.rows).toEqual([{ intact: true }]);
        }
      }
      if (mode === "refund") {
        await lab.actor(lab.admin);
        await lab.command("refund", {
          payment_id: first.payment.id,
          order_id: first.order.id,
          amount_minor: first.order.final_minor,
          reference: randomUUID(),
          reason: "Refund the earlier month without moving its successor",
          revoke_access: true,
          funds_verified: true,
          key: randomUUID(),
        });
        await worker(0);
        const after = await bookingRows(lab.user);
        expect(after.terms).toHaveLength(2);
        expect(after.terms[0].term).toMatchObject({ revoked_at: expect.any(String) });
        expect(after.terms[0].purchase).toMatchObject({ review_status: "refunded" });
        expect(after.terms[1]).toEqual(booked.terms[1]);
        expect(after.marks).toEqual(booked.marks);
        return;
      }
      await worker(0);
      expect(await bookingRows(lab.user)).toEqual(booked);
    } finally {
      await lab.db.exec("ROLLBACK TO SAVEPOINT reservation; RELEASE SAVEPOINT reservation");
    }
  },
  15_000,
);

it("preserves a booking through rollback, queues its renewal and compensates a new buyer once", async () => {
  await lab.db.exec("SAVEPOINT booked_rollback");
  try {
    const first = await earlierPaidMonth(false);
    const until = new Date(Date.now() + 35 * 86400000);
    await campaign(new Date(Date.now() - 86400000), until);
    const reserved = await purchase();
    expect(reserved.start.getTime()).toBeGreaterThan(until.getTime());
    await schedule(first, reserved.order.id);
    const before = await bookingRows(lab.user);
    expect(before.terms).toHaveLength(2);
    expect(before.marks).toHaveLength(1);

    const rollback = readFileSync("drizzle/proposed/monthly_paid_start.rollback.sql", "utf8");
    await lab.db.exec(rollback.replace(/\r\n/g, "\n"));
    expect(await bookingRows(lab.user)).toEqual(before);

    // Keep new sales closed before and after rollback. A repeat direct purchase
    // during this window could overlap the booking and miss compensation because
    // its buyer already has a mark. Only renewal follows the reserved end here.
    const renewal = await purchase(true);
    const renewed = await bookingRows(lab.user);
    expect(renewed.terms).toHaveLength(3);
    expect(renewed.terms.slice(0, 2)).toEqual(before.terms);
    expect(renewed.marks).toEqual(before.marks);
    expect(renewed.terms[2].term).toMatchObject({
      order_id: renewal.order.id,
      starts_at: before.terms[1].term.ends_at,
    });

    // Exercise the restored writer with a different, first-time buyer in isolation.
    const other = await purchase(false, lab.other);
    expect(other.start).toEqual(other.confirmed);
    expect((await bookingRows(lab.other)).marks).toHaveLength(0);
    await worker(1);
    const { rows } = await lab.db.query(
      `SELECT e.starts_at=o.confirmed_at AND a.freeze_from=o.confirmed_at
           AND a.freeze_until=w.ends_at AND a.old_end=e.starts_at+interval '1 month'
           AND a.frozen_end=a.old_end AND a.new_end=e.ends_at
           AND e.ends_at=a.old_end+(w.ends_at-o.confirmed_at) AS preserved
         FROM billing.commerce_entitlements e JOIN billing.commerce_orders o ON o.id=e.order_id
         JOIN billing.campaign_manual_time_awards a ON a.user_id=e.user_id AND a.package=e.package
           AND a.frozen_entitlement_id=e.id AND a.entitlement_id=e.id
         JOIN billing.free_access_windows w ON w.id=a.window_id
         WHERE e.user_id=$1 AND e.order_id=$2 AND e.revoked_at IS NULL`,
      [lab.other, other.order.id],
    );
    expect(rows).toEqual([{ preserved: true }]);
    const compensated = await bookingRows(lab.other);
    expect(compensated.terms).toHaveLength(1);
    expect(compensated.marks).toHaveLength(1);
    expect(await bookingRows(lab.user)).toEqual(renewed);
    await worker(0);
    expect(await bookingRows(lab.user)).toEqual(renewed);
    expect(await bookingRows(lab.other)).toEqual(compensated);
  } finally {
    await lab.db.exec("ROLLBACK TO SAVEPOINT booked_rollback; RELEASE SAVEPOINT booked_rollback");
  }
}, 15_000);

// The early-stop promise applies to the same paid question period as
// the lesson. Check both edges in PostgreSQL, without moving any dates.
async function checkPromisedQuestions(first: FirstMonth) {
  const { rows } = await lab.db.query(
    `SELECT point.label,
            e.ends_at=now()+interval '15 days' AS promised,
            s.valid_until=e.ends_at AS aligned,
            billing.assistant_period_start(s.anchor,s.recurring,point.at_time-c.elapsed)
              =e.starts_at AS original_period
       FROM billing.commerce_entitlements e
       CROSS JOIN LATERAL (VALUES
         (1,now()+interval '2 days'),(2,e.ends_at-interval '1 microsecond'),(3,e.ends_at)
       ) point(label,at_time)
       CROSS JOIN LATERAL billing.campaign_paid_clock(
         e.user_id,'commerce:'||e.id::text,e.starts_at,'ai',NULL,point.at_time
       ) c
       CROSS JOIN LATERAL billing.assistant_source_specs(e.user_id,'ai','ai',NULL,point.at_time) s
       WHERE e.user_id=$1 AND e.id=$2 AND s.source_key='commerce:'||e.id::text
       ORDER BY point.label`,
    [lab.user, first.id],
  );
  expect(rows).toEqual([
    { label: 1, promised: true, aligned: true, original_period: true },
    { label: 2, promised: true, aligned: true, original_period: true },
  ]);
}

it("keeps a newly started monthly allowance intact when a long offer stops early", async () => {
  await lab.db.exec("SAVEPOINT early_stop; SET LOCAL TIME ZONE 'UTC'");
  try {
    const first = await earlierPaidMonth(false);
    const originalEnd = (await bookingRows(lab.user)).terms[0].term.ends_at;
    const key = "commerce:" + first.id;
    await spendOneQuestion(lab, key);
    const allowance = () =>
      lab.db.query(
        `SELECT p.id,p.starts_at=e.starts_at AS anchored,p.ends_at=e.ends_at AS aligned,
                p.unit_limit,p.used,p.reserved
           FROM billing.assistant_allowance_periods p
           JOIN billing.commerce_entitlements e ON e.user_id=p.user_id AND e.id=$3
          WHERE p.user_id=$1 AND p.source_key=$2`,
        [lab.user, key, first.id],
      );
    const before = await allowance();
    expect(before.rows).toEqual([
      {
        id: expect.any(String),
        anchored: true,
        aligned: true,
        unit_limit: 150,
        used: 1,
        reserved: 0,
      },
    ]);
    // Fourteen days into a paid month, a promised 21-day adjustment
    // exceeds the time since purchase. Do not debit a pre-purchase month.
    await setWindow(-1, 20);
    await worker(1);
    await pauseOffer();
    await worker(0);
    const { rows } = await lab.db.query(
      `SELECT e.ends_at=a.old_end+interval '21 days' AS preserved
         FROM billing.commerce_entitlements e
         JOIN billing.campaign_manual_time_awards a ON a.frozen_entitlement_id=e.id
        WHERE e.id=$1 AND e.user_id=$2`,
      [first.id, lab.user],
    );
    expect(rows).toEqual([{ preserved: true }]);
    const { rows: ledger } = await lab.db.query(
      `SELECT e.ends_at=$3::timestamptz+sum(a.new_end-a.old_end) AS reconciled
         FROM billing.commerce_entitlements e
         JOIN billing.campaign_manual_time_awards a ON a.frozen_entitlement_id=e.id
           AND a.user_id=e.user_id AND a.package=e.package
        WHERE e.id=$1 AND e.user_id=$2
        GROUP BY e.id,e.ends_at`,
      [first.id, lab.user, originalEnd],
    );
    expect(ledger).toEqual([{ reconciled: true }]);
    await expectPaidRemaining(lab, 149);
    expect((await allowance()).rows).toEqual(before.rows);
  } finally {
    await lab.db.exec("ROLLBACK TO SAVEPOINT early_stop; RELEASE SAVEPOINT early_stop");
  }
});

const extensionTimings = ["delayed worker only", "one-day gap (observation only)"] as const;
it.each(extensionTimings)(
  "keeps paid units unavailable between an extension and the next credit (%s)",
  checkExtensionTiming,
);

async function checkExtensionTiming(timing: (typeof extensionTimings)[number]) {
  await lab.db.exec("SAVEPOINT offer_extended; SET LOCAL TIME ZONE 'UTC'");
  try {
    const first = await earlierPaidMonth(false);
    const key = "commerce:" + first.id;
    await spendOneQuestion(lab, key);
    const id = await setWindow(-3, -1);
    // Seed the creation within the original window. An audit row written
    // after the old end would incorrectly model a separate early stop.
    const seed = await lab.db.query(
      `UPDATE billing.free_access_window_audit SET created_at=now()-interval '2 days'
       WHERE window_id=$1 AND action='create'
       RETURNING created_at>=(details->'after'->>'starts_at')::timestamptz
         AND created_at<(details->'after'->>'ends_at')::timestamptz AS during`,
      [id],
    );
    expect(seed.rows).toEqual([{ during: true }]);
    await worker(1);
    await lab.actor(lab.admin);
    await lab.db.exec("SET LOCAL ROLE authenticated");
    const { rows } = await lab.db.query(
      `SELECT public.free_access_window_command('update',
            jsonb_build_object('id',$1::uuid,'key',$2::uuid,'expected_version',1,
              'targets',ARRAY['platform'],'title','Extended window','enabled',true,
              'starts_at',now()-interval '3 days','ends_at',now()+interval '4 days',
              'email_notices',false,'assistant_questions',1)) ->> 'id' AS renewed`,
      [id, randomUUID()],
    );
    await lab.db.exec("RESET ROLE");
    expect(rows).toEqual([{ renewed: id }]);
    const delayed = timing === "delayed worker only";
    if (delayed) {
      // Only the worker is late. Place the synthetic edit just before the old deadline.
      await lab.db.query(
        `UPDATE billing.free_access_window_audit
            SET created_at=(details->'before'->>'ends_at')::timestamptz-interval '5 seconds'
          WHERE window_id=$1 AND action='update'`,
        [id],
      );
    }
    const { rows: timingProof } = await lab.db.query(
      `SELECT created_at-(details->'before'->>'ends_at')::timestamptz
                =make_interval(secs=>$2::int) AS timed,
              (details->'before'->>'ends_at')::timestamptz=now()-interval '1 day' AS original,
              (details->'after'->>'ends_at')::timestamptz=now()+interval '4 days' AS extended
         FROM billing.free_access_window_audit WHERE window_id=$1 AND action='update'`,
      [id, delayed ? -5 : 86400],
    );
    expect(timingProof).toEqual([{ timed: true, original: true, extended: true }]);
    try {
      await checkExtendedOffer(lab, key, "free-window:" + id);
    } finally {
      await worker(1);
      await worker(0);
      const { rows: totals } = await lab.db.query(
        `SELECT a.new_end-a.old_end=interval '7 days' AS full_span,
                 e.ends_at=a.new_end AS exact
            FROM billing.campaign_manual_time_awards a
            JOIN billing.commerce_entitlements e ON e.id=a.frozen_entitlement_id
           WHERE a.window_id=$1 AND a.user_id=$2 AND e.id=$3`,
        [id, lab.user, first.id],
      );
      // The real-gap case records current behavior only. Policy for missed days remains open.
      expect(totals).toEqual([{ full_span: true, exact: true }]);
      const after = await lab.db.query(
        `SELECT source_key FROM billing.assistant_source_specs($1,'ai','ai',NULL,now())
         WHERE source_key=$2`,
        [lab.user, key],
      );
      expect(after.rows).toEqual([]);
    }
  } finally {
    await lab.db.exec("ROLLBACK TO SAVEPOINT offer_extended; RELEASE SAVEPOINT offer_extended");
  }
}

async function withPendingReceipt(check: (order: Order, id: string) => Promise<void>) {
  await lab.db.exec("SAVEPOINT pending_receipt");
  try {
    const order = await createMonthOrder(false, lab.user);
    const id = randomUUID();
    await lab.receipt("authorize", { order_id: order.id });
    await lab.receipt("attach", {
      id,
      order_id: order.id,
      storage_path: `${order.id}/${id}`,
      mime: "image/png",
      size_bytes: 100,
      digest: "a".repeat(64),
    });
    const pending = await lab.command<Order>("order", { id: order.id });
    expect(pending).toMatchObject({
      user_id: lab.user,
      review_status: "pending",
      receipts: [{ id, order_id: order.id }],
    });
    await check(pending, id);
  } finally {
    await lab.db.exec("ROLLBACK TO SAVEPOINT pending_receipt; RELEASE SAVEPOINT pending_receipt");
  }
}

// Only this term's extension violates the check, after the award has been inserted.
async function blockFreeze(first: FirstMonth) {
  const until = new Date(Date.now() + 35 * 86400000);
  expect(first.finish.getTime()).toBeLessThan(until.getTime());
  await campaign(new Date(Date.now() - 86400000), until);
  await lab.db.exec(`ALTER TABLE billing.commerce_entitlements
    ADD CONSTRAINT test_block_freeze CHECK (
      id <> '${first.id}'::uuid OR ends_at < '${until.toISOString()}'::timestamptz
    )`);
}

const dropBlock = "ALTER TABLE billing.commerce_entitlements DROP CONSTRAINT test_block_freeze";

async function compensatedMonth(first: FirstMonth) {
  const { rows } = await lab.db.query(
    `SELECT e.ends_at=a.new_end AND a.new_end=a.old_end+(w.ends_at-w.starts_at) AS restored
     FROM billing.commerce_entitlements e
     JOIN billing.campaign_manual_time_awards a ON a.frozen_entitlement_id=e.id
     JOIN billing.free_access_windows w ON w.id=a.window_id
     WHERE e.id=$1 AND a.entitlement_id=e.id AND e.revoked_at IS NULL`,
    [first.id],
  );
  expect(rows).toEqual([{ restored: true }]);
}

it("rolls back the whole confirmation if the prior paid month cannot be extended", async () => {
  await lab.db.exec("SAVEPOINT blocked_confirmation");
  try {
    const first = await earlierPaidMonth(false);
    await blockFreeze(first);
    await withPendingReceipt(async (order, receipt) => {
      const before = await bookingRows(lab.user);
      const payload = confirmation(order);
      const ledger = async () => {
        const { rows } = await lab.db.query(
          `SELECT (SELECT count(*)::int FROM billing.commerce_payments
                     WHERE request_key=$1 OR transaction_reference=$2) AS payments,
             (SELECT count(*)::int FROM billing.commerce_allocations
                WHERE order_id=$3) AS allocations,
             (SELECT count(*)::int FROM billing.commerce_entitlements WHERE order_id=$3) AS rights`,
          [payload.key, payload.transaction_reference, order.id],
        );
        return rows[0];
      };
      await lab.actor(lab.admin);
      await expect(lab.command("confirm", payload)).rejects.toMatchObject({
        code: "23514",
        constraint: "test_block_freeze",
      });
      expect(await ledger()).toEqual({ payments: 0, allocations: 0, rights: 0 });
      expect(await bookingRows(lab.user)).toEqual(before);
      await lab.actor(lab.user);
      expect(await lab.command<Order>("order", { id: order.id })).toMatchObject({
        review_status: "pending",
        confirmed_at: null,
        receipts: [{ id: receipt, order_id: order.id }],
      });

      await lab.db.exec(dropBlock);
      await lab.actor(lab.admin);
      const payment = await lab.command<{ id: string }>("confirm", payload);
      expect(payment.id).toBeTruthy();
      expect(await lab.command("confirm", payload)).toMatchObject({ id: payment.id });
      expect(await ledger()).toEqual({ payments: 1, allocations: 1, rights: 1 });
      await schedule(first, order.id);
      const { rows } = await lab.db.query(
        `SELECT o.review_status,e.ends_at=e.starts_at+interval '1 month' AS full
         FROM billing.commerce_orders o JOIN billing.commerce_entitlements e ON e.order_id=o.id
         JOIN billing.commerce_allocations a ON a.order_id=o.id AND a.amount_minor=o.final_minor
         WHERE o.id=$1 AND a.payment_id=$2 AND e.user_id=$3`,
        [order.id, payment.id, lab.user],
      );
      expect(rows).toEqual([{ review_status: "confirmed", full: true }]);
      await worker(0);
    });
  } finally {
    await lab.db.exec(
      "ROLLBACK TO SAVEPOINT blocked_confirmation; RELEASE SAVEPOINT blocked_confirmation",
    );
  }
}, 15_000);

it("keeps an isolated success through rollback while the other account still fails", async () => {
  await lab.db.exec("SAVEPOINT isolated_return");
  try {
    const first = await earlierPaidMonth(false);
    const other = await earlierPaidMonth(false, lab.other);
    await blockFreeze(first);
    const blocked = await bookingRows(lab.user);
    await worker(1, 1);
    expect(await bookingRows(lab.user)).toEqual(blocked);
    await compensatedMonth(other);
    const booked = await bookingRows(lab.other);
    expect(booked.marks).toHaveLength(1);

    const rollback = readFileSync("drizzle/proposed/monthly_paid_start.rollback.sql", "utf8");
    await lab.db.exec(rollback.replace(/\r\n/g, "\n"));
    // The restored 0059 worker aborts on this still-active term. Recover only
    // its failed statement and service role, leaving the rollback in place.
    await lab.db.exec("SAVEPOINT restored_worker");
    try {
      await expect(worker(0)).rejects.toMatchObject({
        code: "23514",
        constraint: "test_block_freeze",
      });
    } finally {
      await lab.db.exec("ROLLBACK TO SAVEPOINT restored_worker; RELEASE SAVEPOINT restored_worker");
    }
    expect(await bookingRows(lab.user)).toEqual(blocked);
    expect(await bookingRows(lab.other)).toEqual(booked);
    await lab.db.exec(dropBlock);
    await worker(1);
    await compensatedMonth(first);
    const recovered = await bookingRows(lab.user);
    expect(recovered.marks).toHaveLength(1);
    await worker(0);
    expect(await bookingRows(lab.user)).toEqual(recovered);
    expect(await bookingRows(lab.other)).toEqual(booked);
  } finally {
    await lab.db.exec("ROLLBACK TO SAVEPOINT isolated_return; RELEASE SAVEPOINT isolated_return");
  }
}, 15_000);

it("only lets the admin confirm a pending payment for the buyer", async () => {
  await withPendingReceipt(async (order) => {
    const payload = confirmation(order);
    for (const student of [lab.user, lab.other]) {
      await lab.actor(student);
      await expect(lab.command("confirm", payload)).rejects.toMatchObject({
        code: "42501",
        message: "COMMERCE_ADMIN_REQUIRED",
      });
      const { rows } = await lab.db.query(
        `SELECT review_status,
           (SELECT count(*)::int FROM billing.commerce_payments) AS payments,
           (SELECT count(*)::int FROM billing.commerce_allocations) AS allocations,
           (SELECT count(*)::int FROM billing.commerce_entitlements) AS rights
         FROM billing.commerce_orders WHERE id=$1`,
        [order.id],
      );
      expect(rows).toEqual([{ review_status: "pending", payments: 0, allocations: 0, rights: 0 }]);
    }
    await lab.actor(lab.admin);
    const payment = await lab.command<{ id: string }>("confirm", payload);
    const { rows } = await lab.db.query(
      `SELECT o.review_status,e.user_id FROM billing.commerce_orders o
       JOIN billing.commerce_allocations a ON a.order_id=o.id AND a.amount_minor=o.final_minor
       JOIN billing.commerce_entitlements e ON e.order_id=o.id AND e.revoked_at IS NULL
       WHERE o.id=$1 AND a.payment_id=$2`,
      [order.id, payment.id],
    );
    expect(rows).toEqual([{ review_status: "confirmed", user_id: lab.user }]);
  });
});

// lab.receipt always sets both service credentials for the buyer. Vary them
// independently here, then roll back the failed statement and its local role.
async function deniedReceiptRead(
  id: string,
  actor: string,
  role: "authenticated" | "service_role",
  serviceClaim: boolean,
  message: string | RegExp,
) {
  await lab.db.exec("SAVEPOINT receipt_read");
  try {
    await lab.actor(actor, serviceClaim);
    await lab.db.exec("SET LOCAL ROLE " + role);
    await expect(
      lab.db.query("SELECT public.commerce_receipt($1,'read',$2::jsonb)", [
        actor,
        JSON.stringify({ id }),
      ]),
    ).rejects.toMatchObject({
      code: "42501",
      message: typeof message === "string" ? message : expect.stringMatching(message),
    });
  } finally {
    await lab.db.exec("ROLLBACK TO SAVEPOINT receipt_read; RELEASE SAVEPOINT receipt_read");
  }
}

it("requires both receipt RPC execution permission and a service claim", async () => {
  await withPendingReceipt(async (order, id) => {
    await deniedReceiptRead(
      id,
      lab.user,
      "authenticated",
      false,
      /permission denied for function commerce_receipt/i,
    );
    await deniedReceiptRead(id, lab.user, "service_role", false, "COMMERCE_SERVICE_ONLY");
    await expect(lab.receipt("read", { id })).resolves.toMatchObject({ id, order_id: order.id });
  });
});

it("checks receipt ownership even with the service role and claim", async () => {
  await withPendingReceipt(async (order, id) => {
    await deniedReceiptRead(id, lab.other, "service_role", true, "COMMERCE_RECEIPT_FORBIDDEN");
    await expect(lab.receipt("read", { id })).resolves.toMatchObject({
      id,
      order_id: order.id,
      user_id: lab.user,
      storage_path: `${order.id}/${id}`,
    });
  });
});

it("pauses the same Pro Plus question allowance when the offer is re-enabled", async () => {
  await lab.db.exec("SAVEPOINT reactivated; SET LOCAL TIME ZONE 'UTC'");
  try {
    const first = await earlierPaidMonth(false, lab.user, "pro_plus");
    await spendOneQuestion(lab, "commerce:" + first.id, 300);
    const id = await setWindow(-1, 20);
    await worker(1);
    const booked = await bookingRows(lab.user);
    await pauseOffer();
    await worker(0);
    await expectPaidRemaining(lab, 299);
    await setWindow(-1, 20, id, 2);
    await checkQuestionWindow(first.order.id, 20, 300);
    await worker(0);
    expect(await bookingRows(lab.user)).toEqual(booked);
  } finally {
    await lab.db.exec("ROLLBACK TO SAVEPOINT reactivated; RELEASE SAVEPOINT reactivated");
  }
});

it("settles a question reserved before the offer extension", async () => {
  await lab.db.exec("SAVEPOINT reserved_extension; SET LOCAL TIME ZONE 'UTC'");
  try {
    const first = await earlierPaidMonth(false);
    const id = await setWindow(-3, -1);
    await worker(1);
    await verifyReservedExtension(lab, "commerce:" + first.id, async () => {
      await setWindow(-3, 4, id);
    });
  } finally {
    await lab.db.exec(
      "ROLLBACK TO SAVEPOINT reserved_extension; RELEASE SAVEPOINT reserved_extension",
    );
  }
});

it("preserves the other readers for a paid month, year, legacy award, Stripe, child and grant", async () => {
  await lab.db.exec("SAVEPOINT reader_controls");
  try {
    const first = await earlierPaidMonth(false);
    const child = randomUUID(),
      subscription = randomUUID(),
      grant = randomUUID();
    await lab.db.query(
      "INSERT INTO public.kids_profiles(id,parent_id,display_name,level_id) VALUES($1,$2,'Test','level-1')",
      [child, lab.user],
    );
    await lab.db.query(
      `INSERT INTO public.kids_family_entitlements(parent_id,active_from,active_until,entitlement_reference)
       VALUES($1,now()-interval '1 day',now()+interval '29 days','manual:reader-control')`,
      [lab.user],
    );
    await lab.db.query(
      `INSERT INTO billing.email_access_grants(id,user_id,recipient_email,scope_mode,catalogues,
        activated_at,request_key,parameters)
       SELECT $2,id,email,'selected',ARRAY['ai:pro'],now()-interval '1 day',gen_random_uuid(),'{}'
         FROM auth.users WHERE id=$1`,
      [lab.user, grant],
    );
    // Emulate the Stripe row discriminator in this disposable transaction only.
    await lab.db.exec("SET LOCAL masaarat.stripe_environment='live'");
    await lab.db.query(
      `INSERT INTO billing.subscriptions(id,user_id,plan_version_id,market_price_id,access_state,billing_state,
          current_period_start,current_period_end,market_code,currency_code,billing_interval,idempotency_key)
       SELECT $1,$2,v.id,m.id,'paid_active','active',now()-interval '2 days',now()+interval '28 days',
          'EG','EGP','month','reader-control'
         FROM billing.market_prices m JOIN billing.plan_versions v ON v.id=m.plan_version_id
         JOIN billing.plan_catalog p ON p.id=v.plan_id
        WHERE p.plan_key='pro' AND v.billing_interval='month' AND m.market_code='EG' AND m.status='active'
        LIMIT 1`,
      [subscription, lab.user],
    );
    await lab.db.query(
      `INSERT INTO billing.gateway_subscriptions(subscription_id,gateway_code,gateway_subscription_id,
          gateway_customer_id,status,stripe_environment)
       VALUES($1,'stripe_us_live','sub_reader','cus_reader','active','live')`,
      [subscription],
    );
    const compare = async () => {
      const keys = await compareOtherAllowances(lab.db, lab.user, child);
      expect(keys).toEqual(
        expect.arrayContaining([
          "commerce:" + first.id,
          "ai:" + subscription,
          "kids:" + lab.user + ":" + child,
          "invitation:" + grant,
        ]),
      );
    };
    await compare();
    await lab.db.exec("SAVEPOINT annual_control");
    await lab.db.query("UPDATE billing.commerce_orders SET billing_interval='year' WHERE id=$1", [
      first.order.id,
    ]);
    await lab.db.query(
      "UPDATE billing.commerce_entitlements SET ends_at=starts_at+interval '1 year' WHERE id=$1",
      [first.id],
    );
    await setWindow(-3, -1);
    await worker(1);
    await compare();
    // A pre-freeze award uses only old_end, even for a monthly order.
    await lab.db.exec("ROLLBACK TO SAVEPOINT annual_control; RELEASE SAVEPOINT annual_control");
    const windowId = await setWindow(-3, -1);
    await worker(1);
    await lab.db.query(
      `UPDATE billing.campaign_manual_time_awards SET freeze_from=NULL,freeze_until=NULL,
          frozen_end=NULL,frozen_entitlement_id=NULL WHERE window_id=$1 AND user_id=$2`,
      [windowId, lab.user],
    );
    await compare();
  } finally {
    await lab.db.exec("ROLLBACK TO SAVEPOINT reader_controls; RELEASE SAVEPOINT reader_controls");
  }
});
