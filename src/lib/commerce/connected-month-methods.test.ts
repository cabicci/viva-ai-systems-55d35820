// @vitest-environment node
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { Order } from "./contracts";
import { openMonth, type MonthLab } from "./connected-month-fixture";

let lab: MonthLab;
let price: { version: string; id: string };
beforeAll(async () => {
  lab = await openMonth(false);
  price = await currentPrice();
}, 60_000);
afterAll(async () => lab?.close());

async function transfer(key: string) {
  await lab.actor(lab.user);
  const order = await lab.command<Order>("create_order", {
    package: "pro",
    market: "EG",
    billing_interval: "month",
    code: "",
    method: "instapay",
    renewal: false,
    key,
  });
  expect(order).toMatchObject({
    id: expect.any(String),
    user_id: lab.user,
    package: "pro",
    method: "instapay",
    review_status: "awaiting_receipt",
    currency: "EGP",
  });
  expect(order.final_minor).toBeGreaterThan(0);
  return order.id;
}

// Only the database preparation used before a hosted session. The fixture
// never creates an external session, authorizes a card or calls a provider.
async function card(key: string) {
  await lab.actor(lab.user, true);
  await lab.db.exec("SET LOCAL ROLE service_role");
  const { rows } = await lab.db.query<{ intent: { checkout_generation: string } }>(
    `SELECT public.prepare_stripe_checkout($1,$2,$3,'EG','EGP','month','cus_synthetic_month',$4) AS intent`,
    [lab.user, price.version, price.id, key],
  );
  await lab.db.exec("RESET ROLE");
  expect(rows[0].intent).toMatchObject({
    checkout_generation: expect.any(String),
    selection_matches: true,
  });
  return rows[0].intent.checkout_generation;
}

async function currentPrice() {
  const { rows } = await lab.db.query<typeof price>(
    `SELECT v.id AS version,m.id FROM billing.market_prices m
   JOIN billing.plan_versions v ON v.id=m.plan_version_id
   JOIN billing.plan_catalog p ON p.id=v.plan_id
   WHERE p.plan_key='pro' AND v.billing_interval='month' AND m.market_code='EG'
     AND m.status='active' ORDER BY m.id LIMIT 1`,
  );
  expect(rows).toHaveLength(1);
  return rows[0];
}

async function trySecond(start: () => Promise<string>) {
  await lab.db.exec("SAVEPOINT second_method");
  try {
    await start();
    await lab.db.exec("RELEASE SAVEPOINT second_method");
    return "opened";
  } catch (error) {
    await lab.db.exec("ROLLBACK TO SAVEPOINT second_method; RELEASE SAVEPOINT second_method");
    if (!(error instanceof Error) || error.message !== "COMMERCE_PAYMENT_IN_PROGRESS") throw error;
    return "blocked";
  }
}

it.each(["transfer", "card"] as const)(
  "opens only one payment attempt for the same monthly selection (%s first)",
  async (first) => {
    await lab.db.exec("SAVEPOINT payment_methods; SET LOCAL masaarat.stripe_environment='live'");
    try {
      const firstKey = randomUUID(),
        secondKey = randomUUID();
      const begin = first === "transfer" ? transfer : card;
      const next = first === "transfer" ? card : transfer;
      const id = await begin(firstKey);
      // The response was lost. A retry must resume the original action.
      expect(await begin(firstKey)).toBe(id);
      const result = await trySecond(() => next(secondKey));
      const { rows } = await lab.db.query(
        `SELECT
       (SELECT count(*)::int FROM billing.commerce_orders WHERE user_id=$1
         AND package='pro' AND billing_interval='month' AND method='instapay'
         AND review_status='awaiting_receipt') AS transfers,
       (SELECT count(*)::int FROM billing.subscriptions WHERE user_id=$1
         AND billing_state='checkout_pending' AND checkout_generation IS NOT NULL) AS cards,
       (SELECT count(*)::int FROM billing.commerce_entitlements WHERE user_id=$1) AS grants,
       (SELECT count(*)::int FROM billing.commerce_payments WHERE user_id=$1) AS payments`,
        [lab.user],
      );
      expect({ result, ...rows[0] }).toEqual({
        result: "blocked",
        transfers: first === "transfer" ? 1 : 0,
        cards: first === "card" ? 1 : 0,
        grants: 0,
        payments: 0,
      });
    } finally {
      await lab.db.exec("ROLLBACK TO SAVEPOINT payment_methods; RELEASE SAVEPOINT payment_methods");
    }
  },
);
