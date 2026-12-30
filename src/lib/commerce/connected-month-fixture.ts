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
  return {
    user,
    admin,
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
