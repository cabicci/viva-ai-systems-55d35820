// @vitest-environment node
import { randomUUID } from "node:crypto";
import { beforeAll, afterAll, it, expect } from "vitest";
import { openMonth, type MonthLab } from "./connected-month-fixture";
import type { Order } from "./contracts";

let lab: MonthLab;
beforeAll(async () => {
  lab = await openMonth(false);
}, 60_000);
afterAll(async () => lab?.close());

async function purchase(renewal = false) {
  await lab.actor(lab.user);
  const order = await lab.command<Order>("create_order", {
    key: randomUUID(),
    package: "pro",
    market: "EG",
    billing_interval: "month",
    code: "",
    method: "instapay",
    renewal,
  });
  await lab.actor(lab.admin);
  const payment = await lab.command<{ id: string }>("confirm", {
    key: randomUUID(),
    transaction_reference: randomUUID(),
    funds_verified: true,
    method: order.method,
    amount_minor: order.final_minor,
    currency: order.currency,
    received_at: new Date().toISOString(),
    allocations: [{ order_id: order.id, amount_minor: order.final_minor }],
  });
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
    [order.id, lab.user],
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
async function earlierPaidMonth(expired: boolean) {
  const { order } = await purchase();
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
    [order.id, expired, lab.user],
  );
  expect(rows).toHaveLength(1);
  expect(rows[0].active).toBe(!expired);
  return rows[0];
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

async function awardCurrentMonth(id: string) {
  await lab.actor(lab.user, true);
  await lab.db.exec("SET LOCAL ROLE service_role");
  const award = await lab.db.query<{ result: { awarded: number } }>(
    "SELECT public.award_campaign_manual_time() AS result",
  );
  await lab.db.exec("RESET ROLE");
  expect(award.rows[0].result.awarded).toBe(1);
  const { rows } = await lab.db.query<{ finish: Date; preserved: boolean }>(
    `SELECT e.ends_at AS finish,e.ends_at=a.new_end AND a.new_end-a.old_end=w.ends_at-w.starts_at AS preserved
     FROM billing.campaign_manual_time_awards a
     JOIN billing.free_access_windows w ON w.id=a.window_id
     JOIN billing.commerce_entitlements e ON e.id=a.frozen_entitlement_id
     WHERE e.id=$1 AND a.user_id=$2`,
    [id, lab.user],
  );
  expect(rows).toHaveLength(1);
  expect(rows[0].preserved).toBe(true);
  return rows[0].finish;
}

async function longerCampaign(first: { id: string; finish: Date }) {
  const until = new Date(Date.now() + 35 * 86400000);
  expect(until.getTime()).toBeGreaterThan(first.finish.getTime());
  await lab.actor(lab.admin);
  await lab.db.query("SELECT public.free_access_window_command('create',$1::jsonb)", [
    JSON.stringify({
      key: randomUUID(),
      title: "Synthetic longer campaign",
      enabled: true,
      targets: ["platform"],
      starts_at: new Date(Date.now() - 86400000).toISOString(),
      ends_at: until.toISOString(),
      assistant_questions: 100,
      email_notices: false,
    }),
  ]);

  // Separate observation of the existing 0059 worker running after checkout.
  // Report the actual overlap without making it an expected business outcome.
  await lab.db.exec("SAVEPOINT late_award");
  try {
    const next = await purchase();
    expect(next.start).toEqual(until);
    await awardCurrentMonth(first.id);
    const { rows } = await lab.db.query<{ overlap: boolean }>(
      `SELECT b.starts_at<a.ends_at AND a.starts_at<b.ends_at AS overlap
       FROM billing.commerce_entitlements a CROSS JOIN billing.commerce_entitlements b
       WHERE a.id=$1 AND b.order_id=$2 AND a.user_id=b.user_id`,
      [first.id, next.order.id],
    );
    expect(rows).toHaveLength(1);
    console.info("MONTH_0059_AFTER_PURCHASE", rows[0].overlap ? "OVERLAP" : "NO_OVERLAP");
  } finally {
    await lab.db.exec("ROLLBACK TO SAVEPOINT late_award; RELEASE SAVEPOINT late_award");
  }

  const compensatedEnd = await awardCurrentMonth(first.id);
  expect(compensatedEnd.getTime()).toBeGreaterThan(until.getTime());
  const next = await purchase();
  expect(next.start).toEqual(compensatedEnd);
  const { rows } = await lab.db.query<{ contiguous: boolean }>(
    `SELECT b.starts_at=a.ends_at AS contiguous
     FROM billing.commerce_entitlements a CROSS JOIN billing.commerce_entitlements b
     WHERE a.id=$1 AND b.order_id=$2 AND a.user_id=b.user_id`,
    [first.id, next.order.id],
  );
  expect(rows).toEqual([{ contiguous: true }]);
}

it.each(["active", "revoked", "expired", "grant", "other-plan", "longer-campaign"] as const)(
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
      const first = await earlierPaidMonth(scenario === "expired");
      if (scenario === "longer-campaign") {
        await longerCampaign(first);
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
