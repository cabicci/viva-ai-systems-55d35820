// @vitest-environment node
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { Order } from "./contracts";
import { openMonth, type MonthLab } from "./connected-month-fixture";

let lab: MonthLab;
let price: { version: string; id: string };
beforeAll(async () => {
  lab = await openMonth(false);
  await lab.db.exec(readFileSync("drizzle/proposed/monthly_payment_methods.sql", "utf8"));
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
async function card(key: string, selected = price, user = lab.user, term = "month") {
  await lab.actor(user, true);
  await lab.db.exec("SET LOCAL ROLE service_role");
  const { rows } = await lab.db.query<{ intent: { checkout_generation: string } }>(
    `SELECT public.prepare_stripe_checkout($1,$2,$3,'EG','EGP',$4,$5,$6) AS intent`,
    [user, selected.version, selected.id, term, "cus_synthetic_" + user, key],
  );
  await lab.db.exec("RESET ROLE");
  expect(rows[0].intent).toMatchObject({
    checkout_generation: expect.any(String),
    selection_matches: true,
  });
  return rows[0].intent.checkout_generation;
}

async function currentPrice(plan = "pro", term = "month") {
  const { rows } = await lab.db.query<typeof price>(
    `SELECT v.id AS version,m.id FROM billing.market_prices m
   JOIN billing.plan_versions v ON v.id=m.plan_version_id
   JOIN billing.plan_catalog p ON p.id=v.plan_id
   WHERE p.plan_key=$1 AND v.billing_interval=$2 AND m.market_code='EG'
     AND m.status='active' ORDER BY m.id LIMIT 1`,
    [plan, term],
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
      expect(await begin(firstKey)).toBe(id);
      const { rows } = await lab.db.query<{
        transfers: number;
        cards: number;
        grants: number;
        payments: number;
      }>(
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

// Each boundary case is isolated in the same disposable database.
async function sandbox(run: () => Promise<void>) {
  await lab.db.exec("SAVEPOINT edge; SET LOCAL masaarat.stripe_environment='live'");
  try {
    await run();
  } finally {
    await lab.db.exec("ROLLBACK TO SAVEPOINT edge; RELEASE SAVEPOINT edge");
  }
}

async function sessionRpc(sql: string, params: string[]) {
  await lab.actor(lab.user, true);
  await lab.db.exec("SET LOCAL ROLE service_role");
  const { rows } = await lab.db.query<{ result: boolean }>(sql, params);
  await lab.db.exec("RESET ROLE");
  return rows[0].result;
}

async function attach(order: string) {
  const id = randomUUID();
  await lab.receipt("attach", {
    order_id: order,
    id,
    storage_path: order + "/" + id,
    mime: "image/png",
    size_bytes: 64,
    digest: "a".repeat(64),
  });
}

it("only confirmed closure of the same card session releases a transfer", () =>
  sandbox(async () => {
    const generation = await card(randomUUID());
    const session = "cs_synthetic_month";
    const record = await sessionRpc(
      "SELECT public.record_stripe_checkout_session($1,$2,$3) AS result",
      [lab.user, generation, session],
    );
    expect(record).toBe(true);
    const close = (id: string) =>
      sessionRpc("SELECT public.close_stripe_checkout_intent($1,$2,$3) AS result", [
        lab.user,
        generation,
        id,
      ]);
    expect(await close("other_session")).toBe(false);
    expect(await trySecond(() => transfer(randomUUID()))).toBe("blocked");
    await lab.actor(lab.user, true);
    expect(await close(session)).toBe(true);
    expect(await transfer(randomUUID())).toBeTruthy();
  }));

it.each(["pending", "more_info", "awaiting_receipt", "rejected", "cancelled", "confirmed"])(
  "checks the transfer and receipt clock before starting a card (%s)",
  (status) =>
    sandbox(async () => {
      const order = await transfer(randomUUID());
      if (status === "confirmed") {
        await attach(order);
        await lab.confirm(order);
        expect(await card(randomUUID())).toBeTruthy();
        return;
      }
      const held = status === "pending" || status === "more_info";
      if (held) {
        await attach(order);
        await lab.db.query(
          "UPDATE billing.commerce_receipts SET created_at=now()-interval '3 days' WHERE order_id=$1",
          [order],
        );
      }
      // Simulate a later review without changing the server clock or the guard.
      const expired = held || status === "awaiting_receipt";
      const changed = await lab.db.query<{ id: string }>(
        `UPDATE billing.commerce_orders SET review_status=$2,
    created_at=now()-interval '4 days',expires_at=CASE WHEN $3 THEN now()-interval '2 days' ELSE expires_at END
    WHERE id=$1 RETURNING id`,
        [order, status, expired],
      );
      expect(changed.rows[0].id).toBe(order);
      expect(await trySecond(() => card(randomUUID()))).toBe(held ? "blocked" : "opened");
      if (status === "rejected") {
        await expect(attach(order)).rejects.toThrow("COMMERCE_PAYMENT_IN_PROGRESS");
        await lab.actor(lab.admin);
        await expect(
          lab.command("review", { id: order, status: "more_info", reason: "Check transfer" }),
        ).rejects.toThrow("COMMERCE_PAYMENT_IN_PROGRESS");
        await lab.actor(lab.user);
        const saved = await lab.command<Order>("order", { id: order });
        expect(saved.review_status).toBe("rejected");
        expect(await card(randomUUID())).toBeTruthy();
      }
    }),
);

it("protects both paid monthly tiers, not a different buyer or annual plan", () =>
  sandbox(async () => {
    await transfer(randomUUID());
    const plus = await currentPrice("pro_plus");
    expect(await trySecond(() => card(randomUUID(), plus))).toBe("blocked");
    expect(await card(randomUUID(), price, lab.other)).toBeTruthy();
    expect(
      await card(randomUUID(), await currentPrice("pro", "year"), lab.user, "year"),
    ).toBeTruthy();
  }));

it("rollback removes the two guards without losing the pending order", () =>
  sandbox(async () => {
    const key = randomUUID();
    const id = await transfer(key);
    expect(await trySecond(() => card(randomUUID()))).toBe("blocked");
    await lab.db.exec(
      readFileSync("drizzle/proposed/monthly_payment_methods.rollback.sql", "utf8"),
    );
    expect(await transfer(key)).toBe(id);
    expect(await card(randomUUID())).toBeTruthy();
  }));
