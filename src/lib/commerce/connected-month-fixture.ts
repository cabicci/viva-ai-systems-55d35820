import { randomUUID } from "node:crypto";
import { expect } from "vitest";
import { parseCommand, type Order } from "./contracts";
import { openDatabase } from "./connected-month-database";

export type MonthLab = Awaited<ReturnType<typeof openMonth>>;

export async function openMonth(free: boolean) {
  const user = randomUUID(),
    other = randomUUID(),
    admin = randomUUID();
  const db = await openDatabase(user, admin, other);
  const actor = async (id: string, service = false, mfa = id === admin) => {
    await db.query(
      `SELECT set_config('request.jwt.claim.sub',$1,true),
       set_config('request.jwt.claim.role',$2,true),set_config('request.jwt.claim.aal',$3,true)`,
      [id, service ? "service_role" : "authenticated", mfa ? "aal2" : "aal1"],
    );
  };
  async function close() {
    try {
      await db.exec("ROLLBACK");
    } finally {
      await db.close();
    }
  }
  // Bind the same JSON command the page sent. Only the transport is local.
  async function rpc(role: "authenticated" | "service_role", sql: string, params: unknown[]) {
    await db.exec("SAVEPOINT month_rpc");
    try {
      await db.exec("SET LOCAL ROLE " + role);
      const { rows } = await db.query<{ result: unknown }>(sql, params);
      await db.exec("RESET ROLE; RELEASE SAVEPOINT month_rpc");
      return rows[0].result;
    } catch (error) {
      await db.exec("ROLLBACK TO SAVEPOINT month_rpc; RELEASE SAVEPOINT month_rpc");
      throw error;
    }
  }
  const command = <T = unknown>(action: string, data: Record<string, unknown> = {}) => {
    const parsed = parseCommand({ action, data });
    return rpc("authenticated", "SELECT public.commerce_command($1,$2::jsonb) AS result", [
      parsed.action,
      JSON.stringify(parsed.data),
    ]) as Promise<T>;
  };
  async function receipt(action: string, data: Record<string, unknown>) {
    await actor(user, true);
    try {
      return await rpc(
        "service_role",
        "SELECT public.commerce_receipt($1,$2,$3::jsonb) AS result",
        [user, action, JSON.stringify(data)],
      );
    } finally {
      await actor(user);
    }
  }
  let campaignEnd: string | null = null;
  try {
    await actor(admin);
    await command("configure_method", {
      code: "instapay",
      enabled: true,
      currencies: ["EGP"],
      instructions: "Synthetic transfer only",
      destination: "Synthetic fixture",
    });
    if (free) {
      // Keep the free period short so the test can observe the transition
      // on the database clock without rewriting any payment or campaign dates.
      campaignEnd = new Date(Date.now() + 3500).toISOString();
      await rpc(
        "authenticated",
        "SELECT public.free_access_window_command('create',$1::jsonb) AS result",
        [
          JSON.stringify({
            title: "Synthetic free period",
            key: randomUUID(),
            targets: ["platform"],
            starts_at: new Date(Date.now() - 3600000).toISOString(),
            ends_at: campaignEnd,
            enabled: true,
            assistant_questions: 100,
            email_notices: false,
          }),
        ],
      );
    }
    await actor(user);
  } catch (error) {
    await close();
    throw error;
  }

  const key = randomUUID(),
    transfer = randomUUID();
  const received = new Date().toISOString();
  let paymentId: string | undefined;
  async function confirm(orderId: string) {
    const order = await command<Order>("order", { id: orderId });
    expect(order).toMatchObject({ id: orderId, method: "instapay", currency: "EGP" });
    expect(order.final_minor).toBeGreaterThan(0);
    const payload = {
      key,
      method: order.method,
      currency: order.currency,
      amount_minor: order.final_minor,
      transaction_reference: transfer,
      received_at: received,
      funds_verified: true,
      allocations: [{ order_id: orderId, amount_minor: order.final_minor }],
    };
    try {
      if (!paymentId) {
        expect(order.review_status).toBe("pending");
        await actor(admin, false, false);
        await expect(command("confirm", payload)).rejects.toThrow(/COMMERCE_ADMIN_REQUIRED/);
      }
      await actor(admin);
      const payment = await command<{ id: string }>("confirm", payload);
      expect(payment.id).toBeTruthy();
      paymentId ??= payment.id;
      expect(payment.id).toBe(paymentId);
      const { rows } = await db.query(
        `SELECT (SELECT count(*)::int FROM billing.commerce_orders WHERE user_id=$1) AS orders,
          (SELECT count(*)::int FROM billing.commerce_payments WHERE user_id=$1) AS payments,
          (SELECT count(*)::int FROM billing.commerce_allocations WHERE order_id=$2 AND payment_id=$3) AS allocations,
          (SELECT count(*)::int FROM billing.commerce_entitlements WHERE order_id=$2 AND user_id=$1) AS rights`,
        [user, orderId, paymentId],
      );
      expect(rows[0]).toEqual({ orders: 1, payments: 1, allocations: 1, rights: 1 });
    } finally {
      await actor(user);
    }
  }
  async function expectedDates(orderId: string) {
    // Compute an independent calendar month from the confirmed order or gift
    // boundary, never from the entitlement under test.
    const { rows } = await db.query<{ start: Date; finish: Date }>(
      `SELECT t AS start, t + interval '1 month' AS finish FROM (
       SELECT greatest(confirmed_at, $1::timestamptz) t FROM billing.commerce_orders
       WHERE id=$2 AND user_id=$3 AND review_status='confirmed') terms`,
      [campaignEnd, orderId, user],
    );
    return { start: rows[0].start.toISOString(), end: rows[0].finish.toISOString() };
  }
  // The only synthetic change to the confirmed order: give the original
  // calendar month roughly twelve days left before any question is asked.
  async function seedRemaining(orderId: string) {
    await db.exec("COMMIT; BEGIN; SET LOCAL TIME ZONE 'UTC'");
    await actor(user);
    const { rows } = await db.query<{ termId: string; start: string; originalEnd: string }>(
      `WITH timing AS (SELECT now()+interval '2 seconds' AS offer_start),
         seed AS (UPDATE billing.commerce_orders o
           SET confirmed_at=t.offer_start+interval '12 days'-interval '1 month'
           FROM timing t WHERE o.id=$1 AND o.user_id=$2 AND o.review_status='confirmed'
             AND o.package='pro' AND o.billing_interval='month' AND o.final_minor>0
           RETURNING o.id,o.confirmed_at,t.offer_start)
       UPDATE billing.commerce_entitlements e
          SET starts_at=s.confirmed_at,ends_at=s.confirmed_at+interval '1 month'
         FROM seed s WHERE e.order_id=s.id AND e.user_id=$2 AND e.revoked_at IS NULL
       RETURNING e.id AS "termId",s.offer_start::text AS start,e.ends_at::text AS "originalEnd"`,
      [orderId, user],
    );
    expect(rows).toHaveLength(1);
    await db.exec("COMMIT; BEGIN");
    await actor(user);
    const { rows: before } = await db.query(
      `SELECT starts_at<now() AND now()<$2::timestamptz
          AND ends_at=starts_at+interval '1 month'
          AND ends_at-$2::timestamptz BETWEEN interval '9 days' AND interval '12 days' AS ready
       FROM billing.commerce_entitlements WHERE id=$1`,
      [rows[0].termId, rows[0].start],
    );
    expect(before).toEqual([{ ready: true }]);
    return rows[0];
  }

  // Only advance the real database clock. Each boundary needs a fresh
  // transaction because PostgreSQL fixes now() at transaction start.
  async function crossBoundary(at: string) {
    const { rows } = await db.query<{ ms: number }>(
      "SELECT ceil(extract(epoch FROM ($1::timestamptz-clock_timestamp()))*1000)::int AS ms",
      [at],
    );
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, rows[0].ms + 100)));
    await db.exec("COMMIT; BEGIN");
    await actor(user);
  }

  async function startBriefOffer(start: string) {
    await db.exec("COMMIT; BEGIN");
    await actor(admin);
    const saved = (await rpc(
      "authenticated",
      `SELECT public.free_access_window_command('create',jsonb_build_object(
         'key',$1::uuid,'title','Synthetic temporary platform offer','targets',ARRAY['platform'],
         'enabled',true,'email_notices',false,'assistant_questions',100,
         'starts_at',$2::timestamptz,'ends_at',greatest(clock_timestamp(),$2::timestamptz)+interval '6 seconds'
       )) AS result`,
      [randomUUID(), start],
    )) as { id: string };
    await crossBoundary(start);
    const { rows } = await db.query<{ finish: string }>(
      `SELECT ends_at::text AS finish FROM billing.free_access_windows
       WHERE id=$1 AND starts_at=$2::timestamptz AND starts_at<=now() AND now()<ends_at
         AND enabled AND assistant_questions=100`,
      [saved.id, start],
    );
    expect(rows, "Database clock must be inside the offer").toHaveLength(1);
    return { windowId: saved.id, finish: rows[0].finish };
  }

  async function finishBriefOffer(finish: string) {
    await crossBoundary(finish);
    const { rows } = await db.query("SELECT now()>=$1::timestamptz AS ended", [finish]);
    expect(rows).toEqual([{ ended: true }]);
  }

  async function verifyCompensation(orderId: string, windowId: string, originalEnd: string) {
    await actor(user);
    const { rows } = await db.query<{ finish: Date }>(
      `SELECT e.ends_at AS finish
       FROM billing.commerce_entitlements e
       JOIN billing.campaign_manual_time_awards a ON a.user_id=e.user_id
         AND a.frozen_entitlement_id=e.id AND a.entitlement_id=e.id
       JOIN billing.free_access_windows w ON w.id=a.window_id
       WHERE e.order_id=$1 AND w.id=$2 AND e.user_id=$4 AND e.revoked_at IS NULL
         AND a.freeze_from=w.starts_at AND a.freeze_until=w.ends_at
         AND a.old_end=$3::timestamptz AND a.new_end=e.ends_at
         AND e.ends_at-w.ends_at=$3::timestamptz-w.starts_at
         AND e.ends_at=$3::timestamptz+(w.ends_at-w.starts_at)
         AND billing.commerce_next_start(e.user_id,e.package,now())=e.ends_at
         AND (SELECT count(*) FROM billing.campaign_manual_time_awards WHERE user_id=$4)=1
         AND (SELECT count(*) FROM billing.commerce_orders WHERE user_id=$4)=1
         AND (SELECT count(*) FROM billing.commerce_payments WHERE user_id=$4)=1
         AND (SELECT count(*) FROM billing.commerce_allocations WHERE order_id=$1 AND payment_id=$5)=1`,
      [orderId, windowId, originalEnd, user, paymentId],
    );
    expect(rows, "One exact credit and renewal at the corrected end").toHaveLength(1);
    return rows[0].finish.toISOString();
  }
  return {
    user,
    admin,
    seedRemaining,
    startBriefOffer,
    finishBriefOffer,
    verifyCompensation,
    other,
    campaignEnd,
    command,
    receipt,
    confirm,
    close,
    db,
    actor,
    expectedDates,
  };
}
