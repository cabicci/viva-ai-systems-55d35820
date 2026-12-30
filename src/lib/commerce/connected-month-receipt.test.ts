// @vitest-environment node
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { openMonth, type MonthLab } from "./connected-month-fixture";
import type { Order, Quote } from "./contracts";

let lab: MonthLab;
const selection = {
  package: "pro",
  market: "EG",
  billing_interval: "month",
  renewal: false,
  code: "",
};
const request = () => ({ ...selection, method: "instapay", key: randomUUID() });

const patch = readFileSync("drizzle/proposed/monthly_receipt_review.sql", "utf8");
const rollback = readFileSync("drizzle/proposed/monthly_receipt_review.rollback.sql", "utf8");
let original: string;
async function definition() {
  const { rows } = await lab.db.query<{
    snapshot: string;
  }>(`SELECT jsonb_agg(jsonb_build_array(oid,proowner,proacl,pg_get_functiondef(oid)) ORDER BY oid)::text AS snapshot
    FROM pg_proc WHERE oid IN ('billing.commerce_previous_simple_command(text,jsonb)'::regprocedure,
      'billing.commerce_allocate_existing(uuid,jsonb,text)'::regprocedure,
      'billing.commerce_subscription_activate(uuid)'::regprocedure,'billing.guard_month_payment_method()'::regprocedure)`);
  return rows[0].snapshot;
}

beforeAll(async () => {
  lab = await openMonth(false);
  await lab.db.exec(readFileSync("drizzle/proposed/monthly_payment_methods.sql", "utf8"));
  const { rows } = await lab.db.query(`SELECT
    to_regprocedure('billing.monthly_book_due_freeze(uuid,text,uuid)') IS NOT NULL AS paid,
    (SELECT count(*)::int FROM pg_trigger WHERE tgname IN ('guard_month_transfer','guard_month_card')
      AND tgenabled='O' AND tgrelid IN ('billing.commerce_orders'::regclass,'billing.subscriptions'::regclass)) AS guards`);
  expect(rows).toEqual([{ paid: true, guards: 2 }]);
  original = await definition();
  await lab.db.exec(patch);
  expect((await definition()) !== original).toBe(true);
}, 60000);
afterAll(async () => lab?.close());

async function scenario(run: () => Promise<void>) {
  await lab.db.exec("SAVEPOINT receipt_case");
  try {
    await lab.actor(lab.user);
    await run();
  } finally {
    await lab.db.exec("ROLLBACK TO SAVEPOINT receipt_case; RELEASE SAVEPOINT receipt_case");
  }
}

async function create(interval = "month") {
  const order = await lab.command<Order>("create_order", {
    ...request(),
    billing_interval: interval,
  });
  expect(order.review_status).toBe("awaiting_receipt");
  expect(order.final_minor).toBeGreaterThan(1);
  return order;
}

// The server registers a manifest before uploading. Only a successful upload
// gets an object in the disposable storage fixture. No bytes leave this DB.
async function attach(order: Order, stored = true) {
  const id = randomUUID(),
    path = order.id + "/" + id;
  await lab.receipt("attach", {
    id,
    order_id: order.id,
    storage_path: path,
    mime: "image/png",
    size_bytes: 64,
    digest: "b".repeat(64),
  });
  if (stored)
    await lab.db.query(
      "INSERT INTO storage.objects(bucket_id,name) VALUES ('commerce-receipts',$1)",
      [path],
    );
  return id;
}

async function shift(order: Order, delay = "4 days") {
  await lab.db.query(
    `UPDATE billing.commerce_orders
    SET created_at=created_at-$2::interval,expires_at=expires_at-$2::interval WHERE id=$1`,
    [order.id, delay],
  );
  await lab.db.query(
    "UPDATE billing.commerce_receipts SET created_at=created_at-$2::interval WHERE order_id=$1",
    [order.id, delay],
  );
  const { rows } = await lab.db.query(
    `SELECT expires_at<=now() AS expired,
    expires_at-created_at=interval '48 hours' AS same_window FROM billing.commerce_orders WHERE id=$1`,
    [order.id],
  );
  expect(rows).toEqual([{ expired: true, same_window: true }]);
}

function funds(order: Order, amount = order.final_minor) {
  return {
    key: randomUUID(),
    transaction_reference: randomUUID(),
    funds_verified: true,
    method: order.method,
    currency: order.currency,
    amount_minor: amount,
    received_at: new Date().toISOString(),
    allocations: [{ order_id: order.id, amount_minor: amount }],
  };
}

async function noGrant(order: Order, payments = 0, allocated = 0) {
  const { rows } = await lab.db.query(
    `SELECT
    (SELECT count(*)::int FROM billing.commerce_payments WHERE user_id=$2) AS payments,
    (SELECT coalesce(sum(amount_minor),0)::int FROM billing.commerce_allocations WHERE order_id=$1) AS allocated,
    (SELECT count(*)::int FROM billing.commerce_entitlements WHERE user_id=$2) AS rights,
    (SELECT confirmed_at IS NULL FROM billing.commerce_orders WHERE id=$1) AS unconfirmed`,
    [order.id, lab.user],
  );
  expect(rows).toEqual([{ payments, allocated, rights: 0, unconfirmed: true }]);
}

async function changePrice(order: Order) {
  const { rows } = await lab.db
    .query(`UPDATE billing.market_prices m SET amount_minor=m.amount_minor+100
    FROM billing.plan_versions v JOIN billing.plan_catalog p ON p.id=v.plan_id
    WHERE v.id=m.plan_version_id AND p.plan_key='pro' AND v.billing_interval='month' AND v.status='published'
      AND m.market_code='EG' AND m.currency_code='EGP' AND m.status='active'
      AND m.effective_from<=now() AND (m.effective_to IS NULL OR m.effective_to>now())
      AND v.effective_from<=now() AND (v.effective_to IS NULL OR v.effective_to>now())
    RETURNING m.id`);
  expect(rows).toHaveLength(1);
  const quote = await lab.command<Quote>("quote", selection);
  expect(quote.final_minor).toBe(order.final_minor + 100);
}

it("recovers the original order and terms after a lost response and a real catalogue change", () =>
  scenario(async () => {
    const data = request();
    const first = await lab.command<Order>("create_order", data);
    await changePrice(first);
    expect(await lab.command<Order>("create_order", data)).toEqual(first);
    const list = await lab.command<{ orders: Order[] }>("my_list");
    expect(list.orders.map((o) => o.id)).toEqual([first.id]);
  }));

it("rejects reusing a key for another selection without replacing the original order", () =>
  scenario(async () => {
    const data = request();
    const first = await lab.command<Order>("create_order", data);
    for (const change of [
      { package: "pro_plus" },
      { billing_interval: "year" },
      { method: "bank" },
      { market: "INTL" },
      { code: "OTHER" },
      { renewal: true },
    ]) {
      await expect(lab.command("create_order", { ...data, ...change })).rejects.toThrow(
        "COMMERCE_RETRY_CONFLICT",
      );
    }
    expect(await lab.command<Order>("create_order", data)).toEqual(first);
    expect((await lab.command<{ orders: Order[] }>("my_list")).orders).toHaveLength(1);
  }));

it.each(["timely", "last microsecond", "corrected rejection"])(
  "preserves one full month from approval, even after a delayed review (%s)",
  (kind) =>
    scenario(async () => {
      const order = await create();
      await attach(order);
      if (kind === "last microsecond")
        await lab.db.query(
          `UPDATE billing.commerce_receipts r
    SET created_at=o.expires_at-interval '1 microsecond' FROM billing.commerce_orders o
    WHERE r.order_id=o.id AND o.id=$1`,
          [order.id],
        );
      await shift(order);
      await changePrice(order);
      await noGrant(order);
      const payment = funds(order);
      payment.received_at = new Date(Date.now() - 3600000).toISOString();
      const evidence = await lab.db.query(
        `SELECT o.created_at<=r.created_at AND r.created_at<o.expires_at
    AND o.expires_at<$2::timestamptz AND $2::timestamptz<now() AS in_order
    FROM billing.commerce_orders o JOIN billing.commerce_receipts r ON r.order_id=o.id WHERE o.id=$1`,
        [order.id, payment.received_at],
      );
      expect(evidence.rows).toEqual([{ in_order: true }]);
      await lab.actor(lab.admin);
      if (kind === "corrected rejection") {
        await lab.command("review", {
          id: order.id,
          status: "rejected",
          reason: "Review required",
        });
        await expect(lab.command("confirm", payment)).rejects.toThrow(
          "COMMERCE_ORDER_NOT_CONFIRMABLE",
        );
        await lab.command("review", {
          id: order.id,
          status: "more_info",
          reason: "Verified on second review",
        });
      }
      const result = await lab.command<{ id: string }>("confirm", payment);
      expect(await lab.command("confirm", payment)).toEqual(result);
      const { rows } = await lab.db.query(
        `SELECT o.final_minor::int AS amount,
    e.starts_at=o.confirmed_at AND e.ends_at=e.starts_at+interval '1 month' AND o.confirmed_at>p.received_at AS full,
    (SELECT count(*)::int FROM billing.commerce_payments WHERE user_id=o.user_id) AS payments,
    (SELECT count(*)::int FROM billing.commerce_entitlements WHERE user_id=o.user_id) AS rights
    FROM billing.commerce_orders o JOIN billing.commerce_entitlements e ON e.order_id=o.id
    JOIN billing.commerce_allocations a ON a.order_id=o.id JOIN billing.commerce_payments p ON p.id=a.payment_id
    WHERE o.id=$1 AND o.user_id=$2 AND e.user_id=$2 AND p.id=$3 AND a.amount_minor=o.final_minor
      AND p.amount_minor=o.final_minor AND p.currency=o.currency AND o.review_status='confirmed'`,
        [order.id, lab.user, result.id],
      );
      expect(rows).toEqual([{ amount: order.final_minor, full: true, payments: 1, rights: 1 }]);
    }),
);

it.each([
  "missing",
  "discarded",
  "interrupted upload",
  "deadline",
  "late",
  "annual",
  "before creation",
])("does not grant a late exception for %s evidence", (kind) =>
  scenario(async () => {
    const order = await create(kind === "annual" ? "year" : "month");
    if (kind !== "missing") {
      const id = await attach(order, kind !== "interrupted upload" && kind !== "discarded");
      if (kind === "discarded") await lab.receipt("discard", { order_id: order.id, id });
    }
    await shift(order);
    if (["deadline", "late", "before creation"].includes(kind))
      await lab.db.query(
        `UPDATE billing.commerce_receipts r
    SET created_at=CASE WHEN $2='before creation' THEN o.created_at-interval '1 microsecond'
      WHEN $2='late' THEN o.expires_at+interval '1 microsecond' ELSE o.expires_at END
    FROM billing.commerce_orders o WHERE o.id=r.order_id AND o.id=$1`,
        [order.id, kind],
      );
    await lab.actor(lab.admin);
    await expect(lab.command("confirm", funds(order))).rejects.toThrow(
      "COMMERCE_ORDER_NOT_CONFIRMABLE",
    );
    await noGrant(order);
  }),
);

it.each(["at deadline", "after deadline"])("rejects a new receipt %s", (kind) =>
  scenario(async () => {
    const order = await create();
    await shift(order, kind === "at deadline" ? "48 hours" : "4 days");
    await expect(attach(order)).rejects.toThrow("COMMERCE_RECEIPT_ORDER_CLOSED");
    await noGrant(order);
  }),
);

it.each(["in time", "after deadline"])(
  "records a short transfer once without granting or silently completing it (%s)",
  (kind) =>
    scenario(async () => {
      const order = await create();
      await attach(order);
      if (kind === "after deadline") await shift(order);
      await lab.actor(lab.admin);
      const partial = funds(order, order.final_minor - 1);
      const clock = await lab.db.query<{ at: Date }>("SELECT now() AS at");
      partial.received_at = clock.rows[0].at.toISOString();
      const payment = await lab.command<{ id: string }>("confirm", partial);
      expect(await lab.command("confirm", partial)).toEqual(payment);
      await noGrant(order, 1, partial.amount_minor);
      await lab.actor(lab.user);
      expect((await lab.command<Order>("order", { id: order.id })).review_status).toBe("pending");
    }),
);

it("keeps late completion of a partial allocation outside the receipt exception", () =>
  scenario(async () => {
    const order = await create();
    await attach(order);
    await lab.actor(lab.admin);
    const payment = funds(order);
    payment.allocations[0].amount_minor -= 1;
    const saved = await lab.command<{ id: string }>("confirm", payment);
    await shift(order);
    const rest = funds(order, 1);
    await expect(lab.command("confirm", rest)).rejects.toThrow("COMMERCE_ORDER_NOT_CONFIRMABLE");
    await expect(
      lab.command("allocate", {
        key: randomUUID(),
        payment_id: saved.id,
        allocations: rest.allocations,
      }),
    ).rejects.toThrow("COMMERCE_ORDER_NOT_CONFIRMABLE");
    await noGrant(order, 1, order.final_minor - 1);
  }));

it.each(["insufficient funds", "suspected reuse"])("preserves independent checks for %s", (kind) =>
  scenario(async () => {
    const order = await create();
    await attach(order);
    if (kind === "suspected reuse") await attach(await create());
    await lab.actor(lab.admin);
    const payment = funds(order);
    if (kind === "insufficient funds") payment.amount_minor -= 1;
    await expect(lab.command("confirm", payment)).rejects.toThrow(
      kind === "insufficient funds"
        ? "COMMERCE_PAYMENT_AMOUNT_MISMATCH"
        : "COMMERCE_RECEIPT_REUSE_REVIEW",
    );
    await noGrant(order);
  }),
);

// Time protection must not weaken the existing review, amount or identity checks.
it.each([
  "duplicate",
  "less than allocated",
  "excess",
  "wrong object",
  "other buyer",
  "other uploader",
  "group",
  "kids",
  "coupon",
])("checks the delayed transfer boundary: %s", (kind) =>
  scenario(async () => {
    const order = await create();
    const proof = await attach(order);
    if (kind === "duplicate") await attach(await create());
    if (kind === "wrong object")
      await lab.db.query(
        "UPDATE storage.objects SET name=$1 WHERE bucket_id='commerce-receipts' AND name=$2",
        [randomUUID() + "/" + proof, order.id + "/" + proof],
      );
    if (kind === "other buyer")
      await lab.db.query("UPDATE billing.commerce_receipts SET user_id=$1 WHERE id=$2", [
        lab.other,
        proof,
      ]);
    if (kind === "other uploader")
      await lab.db.query("UPDATE billing.commerce_receipts SET attached_by=$1 WHERE id=$2", [
        lab.other,
        proof,
      ]);
    if (kind === "group")
      await lab.db.query(
        `WITH g AS (INSERT INTO billing.commerce_groups(name,created_by) VALUES ('Synthetic group',$1) RETURNING id)
    UPDATE billing.commerce_orders SET group_id=g.id FROM g WHERE commerce_orders.id=$2`,
        [lab.admin, order.id],
      );
    if (kind === "kids")
      await lab.db.query("UPDATE billing.commerce_orders SET package='kids' WHERE id=$1", [
        order.id,
      ]);
    if (kind === "coupon")
      await lab.db.query(
        `WITH f AS (
    INSERT INTO billing.commerce_offers(code,campaign,package,kind,value_minor,currency,duration_days,valid_from,valid_until,max_redemptions)
    VALUES ('REVIEW_ONLY','Synthetic coupon','pro','fixed',1,'EGP',30,now()-interval '6 days',now()-interval '1 day',1) RETURNING id)
    UPDATE billing.commerce_orders SET offer_id=f.id,original_minor=final_minor+1 FROM f WHERE commerce_orders.id=$1`,
        [order.id],
      );
    await shift(order);
    await lab.actor(lab.admin);
    const payment = funds(order);
    if (kind === "excess") payment.amount_minor += 1;
    if (kind === "less than allocated") payment.amount_minor -= 1;
    if (kind === "duplicate")
      await expect(lab.command("confirm", payment)).rejects.toThrow(
        "COMMERCE_RECEIPT_REUSE_REVIEW",
      );
    else
      await expect(lab.command("confirm", payment)).rejects.toThrow(
        "COMMERCE_ORDER_NOT_CONFIRMABLE",
      );
    await noGrant(order);
    if (kind === "coupon")
      expect(
        (
          await lab.db.query(
            "SELECT consumed_count FROM billing.commerce_offers WHERE code='REVIEW_ONLY'",
          )
        ).rows,
      ).toEqual([{ consumed_count: 0 }]);
  }),
);

it.each(["bank", "wallet"])("preserves the delayed Pro Plus month with %s", (method) =>
  scenario(async () => {
    await lab.actor(lab.admin);
    await lab.command("configure_method", {
      code: method,
      enabled: true,
      currencies: ["EGP"],
      instructions: "Synthetic transfer only",
      destination: "Synthetic fixture",
    });
    await lab.actor(lab.user);
    const order = await lab.command<Order>("create_order", {
      ...request(),
      package: "pro_plus",
      method,
    });
    await attach(order);
    await shift(order);
    await lab.actor(lab.admin);
    await lab.command("confirm", funds(order));
    const { rows } = await lab.db.query(
      `SELECT e.package,e.starts_at=o.confirmed_at AND e.ends_at=e.starts_at+interval '1 month' AS full
    FROM billing.commerce_entitlements e JOIN billing.commerce_orders o ON o.id=e.order_id
    WHERE e.order_id=$1 AND e.user_id=$2 AND e.revoked_at IS NULL`,
      [order.id, lab.user],
    );
    expect(rows).toEqual([{ package: "pro_plus", full: true }]);
  }),
);

it.each(["incomplete", "at deadline"])(
  "keeps a second payment blocked while evidence is uncertain (%s)",
  (kind) =>
    scenario(async () => {
      const order = await create();
      await attach(order, kind !== "incomplete");
      await shift(order);
      if (kind === "at deadline")
        await lab.db.query(
          `UPDATE billing.commerce_receipts r SET created_at=o.expires_at
    FROM billing.commerce_orders o WHERE o.id=$1 AND r.order_id=o.id`,
          [order.id],
        );
      await lab.actor(lab.admin);
      await expect(lab.command("confirm", funds(order))).rejects.toThrow(
        "COMMERCE_ORDER_NOT_CONFIRMABLE",
      );
      await lab.actor(lab.user, true);
      const { rows } = await lab.db.query<{
        version: string;
        id: string;
      }>(`SELECT v.id AS version,m.id FROM billing.market_prices m
    JOIN billing.plan_versions v ON v.id=m.plan_version_id JOIN billing.plan_catalog p ON p.id=v.plan_id
    WHERE p.plan_key='pro' AND v.billing_interval='month' AND m.market_code='EG' AND m.status='active' ORDER BY m.id LIMIT 1`);
      await lab.db.exec(
        "SAVEPOINT try_card; SET LOCAL masaarat.stripe_environment='live'; SET LOCAL ROLE service_role",
      );
      await expect(
        lab.db.query(
          "SELECT public.prepare_stripe_checkout($1,$2,$3,'EG','EGP','month','cus_synthetic_receipt',$4)",
          [lab.user, rows[0].version, rows[0].id, randomUUID()],
        ),
      ).rejects.toThrow("COMMERCE_PAYMENT_IN_PROGRESS");
      await lab.db.exec("ROLLBACK TO SAVEPOINT try_card; RELEASE SAVEPOINT try_card");
      await noGrant(order);
    }),
);

it.each(["timely", "last microsecond", "corrected rejection", "partial"])(
  "restores the original approval rules without deleting proof (%s)",
  (kind) =>
    scenario(async () => {
      const order = await create();
      const id = await attach(order);
      if (kind === "last microsecond")
        await lab.db.query(
          `UPDATE billing.commerce_receipts r SET created_at=o.expires_at-interval '1 microsecond'
    FROM billing.commerce_orders o WHERE o.id=$1 AND r.order_id=o.id`,
          [order.id],
        );
      await shift(order);
      await lab.actor(lab.admin);
      if (kind === "corrected rejection") {
        await lab.command("review", {
          id: order.id,
          status: "rejected",
          reason: "Review required",
        });
        await lab.command("review", {
          id: order.id,
          status: "more_info",
          reason: "Verified on second review",
        });
      }
      const patched = await definition();
      await lab.db.exec(rollback);
      expect((await definition()) === original).toBe(true);
      const payment = funds(order, order.final_minor - (kind === "partial" ? 1 : 0));
      await expect(lab.command("confirm", payment)).rejects.toThrow(
        "COMMERCE_ORDER_NOT_CONFIRMABLE",
      );
      await noGrant(order);
      expect(
        (
          await lab.db.query("SELECT id FROM billing.commerce_receipts WHERE order_id=$1", [
            order.id,
          ])
        ).rows,
      ).toEqual([{ id }]);
      await lab.db.exec(patch);
      expect((await definition()) === patched).toBe(true);
    }),
);

it.each(["active", "ended during review"])(
  "credits a timely renewal at the later of approval and the existing end (%s)",
  (kind) =>
    scenario(async () => {
      const prior = await create();
      await lab.actor(lab.admin);
      await lab.command("confirm", funds(prior));
      // Only the existing month's date is seeded. Compute an independent reference
      // for the active and expired cases on the same transaction clock.
      const expired = kind === "ended during review";
      const seed = await lab.db.query<{ id: string; start: string; finish: string }>(
        `WITH previous AS (
    SELECT CASE WHEN $2::boolean THEN now()-interval '1 day'-interval '1 month' ELSE now()-interval '14 days' END AS anchor
  ), history AS (
    UPDATE billing.commerce_orders SET created_at=anchor,expires_at=anchor+interval '48 hours',confirmed_at=anchor
    FROM previous WHERE id=$1 AND review_status='confirmed' RETURNING id,confirmed_at
  )
  UPDATE billing.commerce_entitlements e SET starts_at=h.confirmed_at,
    ends_at=CASE WHEN $2 THEN now()-interval '1 day' ELSE h.confirmed_at+interval '1 month' END
  FROM history h WHERE e.order_id=h.id AND e.user_id=$3 AND e.revoked_at IS NULL
  RETURNING e.id,e.starts_at::text AS start,e.ends_at::text AS finish`,
        [prior.id, expired, lab.user],
      );
      expect(seed.rows).toHaveLength(1);
      const before = seed.rows[0];

      await lab.actor(lab.user);
      const renewal = await lab.command<Order>("create_order", { ...request(), renewal: true });
      expect(renewal.id).not.toBe(prior.id);
      await attach(renewal);
      await shift(renewal);
      const when = await lab.db.query(
        `SELECT o.start_rule='after_expiry' AND o.created_at>=e.starts_at AND o.created_at<e.ends_at
    AND r.created_at>=o.created_at AND r.created_at<o.expires_at AND o.expires_at<now() AS timely,
    e.ends_at<=now() AS expired, NOT EXISTS(SELECT FROM billing.commerce_entitlements WHERE order_id=o.id) AS waiting
    FROM billing.commerce_orders o JOIN billing.commerce_receipts r ON r.order_id=o.id
    JOIN billing.commerce_entitlements e ON e.id=$2 WHERE o.id=$1`,
        [renewal.id, before.id],
      );
      expect(when.rows).toEqual([{ timely: true, expired, waiting: true }]);
      await lab.actor(lab.admin);
      const payment = funds(renewal);
      payment.received_at = new Date(Date.now() - 3600000).toISOString();
      const result = await lab.command<{ id: string }>("confirm", payment);
      expect(await lab.command("confirm", payment)).toEqual(result);
      const saved = await lab.db.query(
        `SELECT previous_term.starts_at=$4::timestamptz AND previous_term.ends_at=$5::timestamptz
      AND previous_term.revoked_at IS NULL AS preserved,
    fresh.starts_at=greatest(o.confirmed_at,previous_term.ends_at) AND fresh.ends_at=fresh.starts_at+interval '1 month'
      AND fresh.revoked_at IS NULL AND o.confirmed_at=now() AS full,
    (SELECT count(*)::int FROM billing.commerce_entitlements WHERE user_id=$3) AS rights,
    (SELECT count(*)::int FROM billing.commerce_payments WHERE user_id=$3) AS payments
    FROM billing.commerce_orders o JOIN billing.commerce_entitlements fresh ON fresh.order_id=o.id
    JOIN billing.commerce_entitlements previous_term ON previous_term.id=$2
    WHERE o.id=$1 AND o.user_id=$3 AND fresh.user_id=$3 AND previous_term.user_id=$3`,
        [renewal.id, before.id, lab.user, before.start, before.finish],
      );
      expect(saved.rows).toEqual([{ preserved: true, full: true, rights: 2, payments: 2 }]);
    }),
);

it.each(["other bucket", "scheduled start", "custom duration"])(
  "keeps delayed review restricted for %s",
  (kind) =>
    scenario(async () => {
      const order = await create();
      const proof = await attach(order);
      await shift(order);
      if (kind === "other bucket") {
        const changed = await lab.db.query(
          "UPDATE storage.objects SET bucket_id='another-bucket' WHERE bucket_id='commerce-receipts' AND name=$1 RETURNING name",
          [order.id + "/" + proof],
        );
        expect(changed.rows).toHaveLength(1);
      } else if (kind === "scheduled start") {
        await lab.db.query(
          "UPDATE billing.commerce_orders SET start_rule='date',requested_start=now()+interval '2 days' WHERE id=$1",
          [order.id],
        );
      } else {
        await lab.db.query("UPDATE billing.commerce_orders SET duration_days=7 WHERE id=$1", [
          order.id,
        ]);
      }
      await lab.actor(lab.admin);
      await expect(lab.command("confirm", funds(order))).rejects.toThrow(
        "COMMERCE_ORDER_NOT_CONFIRMABLE",
      );
      await noGrant(order);
    }),
);
