// @vitest-environment node
import { readFileSync } from "node:fs";
import postgres from "postgres";
import { it, expect } from "vitest";
import { makeMonthOrder } from "./month-order";
import { makeMonthAccess, makeSimulatedReceipt } from "./month-access";
import { replacePersonalOrder } from "./personal-order";
import { makeOrderStore } from "./personal-order-store";
import { readChargeExceptions } from "./charge-review";

const url = "postgres://postgres@127.0.0.1:55432/journey_test";
const before = Date.parse("2027-01-31T00:30:00+02:00");
const end = Date.parse("2027-02-28T00:30:00+02:00");
type Actor = { accountId: string; adult: boolean };
type Attempt = { owner: Actor; orderId: string; attemptId: string };

it("matches payments to the exact attempt even when another payment opened the lesson", async () => {
  if (process.env.DISPOSABLE_URL !== url) throw new Error("EXPECTED_DISPOSABLE_DB");
  const db = postgres(url, { max: 1, connect_timeout: 5, connection: { timezone: "UTC", statement_timeout: 9000 } });
  let now = before;
  const time = () => now;
  const order = makeMonthOrder(db, time);
  const access = makeMonthAccess(db, time);
  const gateway = makeSimulatedReceipt(db, time);
  const store = makeOrderStore(db, time, accepted => accepted + 60_000);
  const stamp = () => new Date(now).toISOString().replace(".000Z", "Z");

  async function contents() {
    const all: Record<string,string[]> = {};
    const tables = await db.unsafe("select tablename from pg_tables where schemaname='lab' order by tablename");
    expect(tables.length).toBeGreaterThanOrEqual(9);
    for (const { tablename } of tables) {
      if (!/^[a-z_]+$/.test(tablename)) throw new Error("UNEXPECTED_TABLE");
      all[tablename] = (await db.unsafe("select to_jsonb(t)::text as item from lab."+tablename+" t order by 1"))
        .map(r => r.item);
    }
    return all;
  }

  async function start(owner: Actor, orderId: string): Promise<Attempt> {
    expect(await access.start(owner, orderId)).toBe(true);
    const attempts = await db<{ attempt_id: string }[]>`
      SELECT attempt_id FROM lab.attempts WHERE order_id=${orderId} AND closed_event_id IS NULL
    `;
    expect(attempts).toHaveLength(1);
    return { owner, orderId, attemptId: attempts[0].attempt_id };
  }

  async function purchase(accountId: string) {
    const owner = { accountId, adult: true };
    const quote = await order.issue(owner);
    if (!quote) throw new Error("MISSING_MONTH_OFFER");
    const accepted = await order.accept(owner, quote.quoteId);
    if (!accepted) throw new Error("MISSING_MONTH_ORDER");
    return start(owner, accepted.orderId);
  }

  // The learner's current-order interface cannot submit a receipt for a closed attempt.
  // Route the old channel's exact reference through the same simulated evidence writer.
  async function notify(a: Attempt, event: string, status: "closed_unpaid" | "paid" | "failed",
    delta = 0, expected = "saved") {
    const at = stamp();
    const [row] = await db<{ result: string }[]>`
      SELECT lab.save_event(${event}, jsonb_build_object(
        'attemptId', t.attempt_id, 'capture', t.capture, 'amount', o.amount + ${delta}::int,
        'currency', o.currency, 'status', ${status}::text, 'occurredAt', ${at}::text
      ), ${at}::timestamptz, true, t.provider, t.merchant, t.environment) AS result
      FROM lab.orders o JOIN lab.attempts t ON t.order_id=o.order_id
      WHERE o.order_id=${a.orderId} AND t.attempt_id=${a.attemptId} AND o.student=${a.owner.accountId}
    `;
    expect(row?.result).toBe(expected);
  }

  async function apply(event: string, expected: string) {
    const [row] = await db<{ result: string }[]>`
      SELECT lab.apply_event(${event}, ${stamp()}::timestamptz) AS result
    `;
    expect(row?.result).toBe(expected);
  }

  async function grantProof(a: Attempt, until: number) {
    const rows = await db<{ proof: string }[]>`
      SELECT to_jsonb(g)::text AS proof FROM lab.grants g
      JOIN lab.allocations x ON x.order_id=g.order_id
      JOIN lab.attempts t ON t.order_id=g.order_id AND t.capture=x.capture
        AND (t.provider,t.merchant,t.environment)=(x.provider,x.merchant,x.environment)
      WHERE t.order_id=${a.orderId} AND t.attempt_id=${a.attemptId}
    `;
    expect(rows).toHaveLength(1);
    expect((await access.status(a.owner))?.lesson).toMatchObject({open:true, untilMs:until});
    return rows[0].proof;
  }

  function issue(a: Attempt, kind: "pending" | "ungranted" | "conflict",
    paidClaim = true, settled = false) {
    return {
      attemptId:a.attemptId, orderId:a.orderId, student:a.owner.accountId, plan:"pro",
      amountMinor:10000, currency:"EGP", receivedAtMs:now, kind, paidClaim, settled,
      reason:expect.stringMatching(/\S/),
    };
  }
  async function check(...expected: ReturnType<typeof issue>[]) {
    const prior = await contents();
    const rows = await readChargeExceptions(db);
    expect(await contents()).toEqual(prior);
    expect(rows).toHaveLength(expected.length);
    for (const item of expected) {
      expect(rows.find(r => r.attemptId === item.attemptId)).toStrictEqual(item);
    }
    return rows;
  }

  try {
    for (const file of ["schema", "settlement", "read", "renewal", "interlock", "dispatch"]) {
      await db.unsafe(readFileSync("tests/fixtures/journey-"+file+".sql","utf8"));
    }
    await db.unsafe(`
      insert into lab.terms(product_id,plan,market,term,revision,currency,amount)
      values ('pro','pro','EG','month',7,'EGP',10000);
      insert into lab.plan_lessons values ('pro','intro');
    `);
    const clean = await purchase("clean");
    expect(await gateway.save(clean.orderId, "ordinary")).toBe("saved");
    await check(issue(clean, "pending"));
    expect(await gateway.apply("ordinary")).toBe("granted");
    await check();
    // Exact replay uses the original instant. A new event ID is also a duplicate.
    expect(await gateway.save(clean.orderId, "ordinary")).toBe("duplicate");
    expect(await gateway.apply("ordinary")).toBe("granted");
    expect(await gateway.save(clean.orderId, "ordinary-copy")).toBe("saved");
    expect(await gateway.apply("ordinary-copy")).toBe("duplicate");
    await check();

    const declined = await purchase("declined");
    await notify(declined, "declined-once", "failed");
    await apply("declined-once", "failed");
    const retry = await purchase("same-order");
    const previous = await purchase("replaced-order");
    const noPayment = await purchase("non-payment-review");
    for (const a of [retry, previous, noPayment]) {
      const event = "closed-" + a.owner.accountId;
      await notify(a, event, "closed_unpaid");
      await apply(event, "closed");
    }
    const disputed = await purchase("paid-conflict");
    expect(await gateway.save(disputed.orderId, "paid-first")).toBe("saved");
    expect(await gateway.apply("paid-first")).toBe("granted");
    const fixed = await grantProof(disputed, end);
    await check();

    // A second attempt on this same order is still within the one-minute retry limit.
    now = before + 1000;
    const second = await start(retry.owner, retry.orderId);
    expect(second.attemptId !== retry.attemptId).toBe(true);
    expect(await gateway.save(second.orderId, "second-paid")).toBe("saved");
    expect(await gateway.apply("second-paid")).toBe("granted");
    const secondProof = await grantProof(second, end + 1000);
    await check();
    now += 1000;
    await notify(retry, "late-first", "paid");
    await check(issue(retry, "pending"));
    await apply("late-first", "review");
    const firstException = issue(retry, "ungranted");
    await check(firstException);
    // Identical claim and receipt time under two event IDs, still only one exception.
    await notify(retry, "late-first-copy", "paid");
    await check(firstException);
    await apply("late-first-copy", "review");
    await check(firstException);
    expect(await grantProof(second, end + 1000)).toBe(secondProof);

    // After the old retry limit, use a new server offer and explicit acceptance.
    now = before + 61_000;
    const [old] = await db<{ expired: boolean }[]>`
      SELECT retry_until_ms < ${now}::bigint AS expired FROM lab.orders WHERE order_id=${previous.orderId}
    `;
    expect(old?.expired).toBe(true);
    expect(await access.start(previous.owner, previous.orderId)).toBe(false);
    const next = await order.issue(previous.owner);
    if (!next) throw new Error("MISSING_REPLACEMENT_OFFER");
    const accepted = await replacePersonalOrder(store, previous.owner, next.quoteId, previous.orderId);
    if (!accepted || !("orderId" in accepted)) throw new Error("MISSING_REPLACEMENT_ORDER");
    const replacement = await start(previous.owner, accepted.orderId);
    expect(replacement.orderId !== previous.orderId).toBe(true);
    expect(await gateway.save(replacement.orderId, "new-order-paid")).toBe("saved");
    expect(await gateway.apply("new-order-paid")).toBe("granted");
    const newEnd = end + 61_000;
    const replacementProof = await grantProof(replacement, newEnd);
    await check(firstException);
    now += 1000;
    await notify(previous, "late-previous", "paid");
    await check(firstException, issue(previous, "pending"));
    await apply("late-previous", "review");
    const oldException = issue(previous, "ungranted");
    await check(firstException, oldException);
    expect(await grantProof(replacement, newEnd)).toBe(replacementProof);

    const wrong = await purchase("wrong-amount");
    await notify(wrong, "wrong-total", "paid", 1);
    await apply("wrong-total", "review");
    const mismatch = issue(wrong, "conflict");
    await check(firstException, oldException, mismatch);
    await notify(noPayment, "late-decline", "failed");
    await apply("late-decline", "review");
    const nonPayment = issue(noPayment, "conflict", false);
    await check(firstException, oldException, mismatch, nonPayment);
    await notify(disputed, "paid-first", "failed", 0, "conflict");
    const afterGrant = issue(disputed, "conflict", true, true);
    expect(await grantProof(disputed, end)).toBe(fixed);

    const cases = [firstException, oldException, mismatch, nonPayment, afterGrant];
    const snapshot = await contents();
    expect(snapshot.allocations).toHaveLength(4);
    expect(snapshot.grants).toHaveLength(4);
    const initial = await check(...cases);
    expect(await readChargeExceptions(db)).toEqual(initial);
    expect(await contents()).toEqual(snapshot);
    now = newEnd + 1000;
    for (const a of [clean, second, replacement, disputed]) {
      expect((await access.status(a.owner))?.lesson.open).toBe(false);
    }
    expect(await readChargeExceptions(db)).toEqual(initial);
    expect(await contents()).toEqual(snapshot);
  } finally {
    await db.end({ timeout: 2 });
  }
}, 30000);
