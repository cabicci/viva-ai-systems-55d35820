import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";

export function paymobDbCases({
  user,
  other,
  actor,
  value,
  offer,
  manualCommand,
}: {
  user: string;
  other: string;
  actor: (id?: string, service?: boolean) => Promise<void>;
  // SQL integration fixture returns heterogeneous scalar/JSON values.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  value: (query: string, args?: unknown[]) => Promise<any>;
  offer: (extra?: Record<string, unknown>) => Promise<{ id: string }>;
  manualCommand: (action: string, data: Record<string, unknown>) => Promise<unknown>;
}) {
  const command = (action: string, data: unknown = {}, owner = user) =>
    value("select public.paymob_command($1,$2,$3::jsonb) v", [action, owner, JSON.stringify(data)]);
  const selection = () => ({
    package: "pro",
    market: "EG",
    billing_interval: "month",
    key: randomUUID(),
  });
  const reserve = (s = selection(), extra = {}) =>
    command("reserve", {
      environment: "live",
      integrationId: 4564356,
      merchantId: 495245,
      ownerId: 777,
      selection: s,
      ...extra,
    });
  let providerOrder = 1000;
  async function bound(s = selection()) {
    const order = await reserve(s);
    const providerOrderId = ++providerOrder;
    expect(await command("claim", order)).toBe(true);
    await command("bind", { ...order, providerOrderId, intentionId: `pi_live_${providerOrderId}` });
    return { ...order, providerOrderId, intentionId: `pi_live_${providerOrderId}` };
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const record = (order: any, state = "paid", extra = {}) =>
    command("record", {
      orderId: order.orderId,
      evidence: {
        state,
        transactionId: order.providerOrderId + 100000,
        providerOrderId: order.providerOrderId,
        intentionId: order.intentionId,
        localOrderId: order.orderId,
        userId: user,
        environment: "live",
        amountMinor: order.amountMinor,
        ...extra,
      },
    });
  describe("Paymob verified commerce integration", () => {
    beforeEach(async () => {
      await actor(user, true);
      await value("select set_config('request.jwt.claim.sub','',false) v");
      await value("update billing.commerce_control set paymob_live_enabled=true returning true v");
    });
    it("keeps the manual Paymob method disabled and denies nonservice calls", async () => {
      expect(
        await value("select enabled v from billing.commerce_methods where code='paymob'"),
      ).toBe(false);
      await actor(user, false);
      await expect(reserve()).rejects.toThrow();
    });
    it("rejects Test and disabled checkout without orders", async () => {
      await expect(reserve(selection(), { environment: "test" })).rejects.toThrow();
      await value("update billing.commerce_control set paymob_live_enabled=false returning true v");
      await expect(reserve()).rejects.toThrow();
    });
    it("reserves coupons in the same pool as manual payments", async () => {
      const f = await offer();
      await actor(user, true);
      const order = await bound({ ...selection(), code: "TEST", phone: "+201012345678" } as never);
      expect(order.amountMinor).toBe(13520);
      await actor(user);
      await expect(
        manualCommand("create_order", { ...selection(), code: "TEST", method: "bank" }),
      ).rejects.toThrow();
      await actor(user, true);
      await record(order);
      await record(order);
      expect(
        await value("select consumed_count::integer v from billing.commerce_offers where id=$1", [
          f.id,
        ]),
      ).toBe(1);
    });
    it("activates only the chosen lifetime course and blocks a second pending purchase", async () => {
      const s = {
        kind: "lifetime_course",
        area: "ai",
        course: "ai",
        wallet_scope: "account",
        key: randomUUID(),
      };
      const order = await bound(s as never);
      await expect(reserve({ ...s, key: randomUUID() } as never)).rejects.toThrow();
      expect(
        await value("select billing.commercial_course_owned($1,'ai','ai',NULL) v", [user]),
      ).toBe(false);
      await record(order);
      expect(
        await value("select billing.commercial_course_owned($1,'ai','ai',NULL) v", [user]),
      ).toBe(true);
      expect(
        await value("select billing.commercial_course_owned($1,'ai','ai',NULL) v", [other]),
      ).toBe(false);
    });
    it("forbids an unverified confirmation and binds a transaction to one order", async () => {
      const a = await bound();
      const b = await bound();
      await expect(
        value(
          "update billing.commerce_orders set review_status='confirmed' where id=$1 returning true v",
          [a.orderId],
        ),
      ).rejects.toThrow();
      await record(a);
      await expect(
        record(b, "paid", { transactionId: a.providerOrderId + 100000 }),
      ).rejects.toThrow();
    });
    it("keeps ambiguous intentions claimed and private RPCs inaccessible", async () => {
      const order = await reserve();
      await command("claim", order);
      await command("ambiguous", order);
      expect(await command("claim", order)).toBe(false);
      expect(
        await value(
          "select has_function_privilege('authenticated','public.paymob_command(text,uuid,jsonb)','EXECUTE') v",
        ),
      ).toBe(false);
      expect(
        await value(
          "select has_function_privilege('anon','public.paymob_command(text,uuid,jsonb)','EXECUTE') v",
        ),
      ).toBe(false);
    });
    it("shares canonical price, retries one order, claims only once, and checks ownership", async () => {
      const s = selection();
      const order = await reserve(s);
      expect(await reserve(s)).toEqual(order);
      expect(order.amountMinor).toBe(
        await value(
          "select (billing.commerce_quote('pro','EG','month','', 'member@example.test',false)->>'final_minor')::integer v",
        ),
      );
      await expect(command("status", order, other)).rejects.toThrow();
      expect(await command("claim", order)).toBe(true);
      expect(await command("claim", order)).toBe(false);
      await expect(reserve({ ...s, package: "pro_plus" })).rejects.toThrow();
    });
    it("fulfills a subscription once, does not change Stripe rows, and ignores a stale failure", async () => {
      const order = await bound();
      expect(await record(order)).toEqual({ state: "paid" });
      expect(await record(order)).toEqual({ state: "paid" });
      expect(await record(order, "failed")).toEqual({ state: "paid" });
      expect(
        await value(
          "select count(*)::integer v from billing.commerce_entitlements where order_id=$1",
          [order.orderId],
        ),
      ).toBe(1);
      expect(
        await value(
          "select count(*)::integer v from billing.commercial_purchases where payment_rail='stripe'",
        ),
      ).toBe(0);
    });
    it("can settle a bound order after new checkout has been disabled", async () => {
      const order = await bound();
      await value("update billing.commerce_control set paymob_live_enabled=false returning true v");
      expect(await record(order)).toEqual({ state: "paid" });
    });
    it("rejects wrong amounts and Test evidence", async () => {
      const order = await bound();
      await expect(record(order, "paid", { amountMinor: 1 })).rejects.toThrow();
      await expect(record(order, "paid", { environment: "test" })).rejects.toThrow();
    });
    it("holds a second successful transaction and never revives a held order", async () => {
      const order = await bound();
      await record(order);
      expect(await record(order, "paid", { transactionId: 999999 })).toEqual({ state: "held" });
      expect(await record(order)).toEqual({ state: "held" });
      expect(
        await value(
          "select count(*)::integer v from billing.commerce_entitlements where order_id=$1 and revoked_at is null",
          [order.orderId],
        ),
      ).toBe(0);
    });
    it("holds late payment on an expired order", async () => {
      const order = await bound();
      await value(
        "update billing.commerce_orders set expires_at=now()-interval '1 minute' where id=$1 returning true v",
        [order.orderId],
      );
      expect(await record(order)).toEqual({ state: "held" });
      expect(
        await value(
          "select count(*)::integer v from billing.commerce_entitlements where order_id=$1",
          [order.orderId],
        ),
      ).toBe(0);
    });
    it("credits an account top-up once and reverses its own grant only", async () => {
      const order = await bound({
        kind: "question_topup",
        wallet_scope: "account",
        key: randomUUID(),
      } as never);
      await record(order);
      await record(order);
      expect(
        await value(
          "select count(*)::integer v from billing.ai_credit_ledger where idempotency_key like 'commercial:purchase:%'",
        ),
      ).toBe(1);
      expect(await record(order, "held")).toEqual({ state: "held" });
      await record(order, "held");
      expect(
        await value(
          "select sum(credit_units)::integer v from billing.ai_credit_ledger where source_type in ('commercial_purchase','commercial_purchase_hold')",
        ),
      ).toBe(0);
      expect(
        await value(
          "select count(*)::integer v from billing.commercial_purchases where payment_rail='paymob' and session_id is null and payment_id is null and state='held'",
        ),
      ).toBe(1);
    });
  });
}
