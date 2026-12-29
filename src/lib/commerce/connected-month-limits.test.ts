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
