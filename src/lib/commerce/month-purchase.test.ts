// @vitest-environment node
import { readFileSync } from "node:fs";
import postgres from "postgres";
import { it, expect } from "vitest";
import { makeMonthOrder } from "./month-order";
import { makeMonthAccess, makeSimulatedReceipt } from "./month-access";

const url = "postgres://postgres@127.0.0.1:55432/journey_test";
const before = Date.parse("2027-01-31T00:30:00+02:00");
const end = Date.parse("2027-02-28T00:30:00+02:00");
const student = { accountId: "student-211", adult: true };
const other = { accountId: "other-211", adult: true };

it("opens one calendar month from a server-selected plan only after matching confirmation", async () => {
  if (process.env.DISPOSABLE_URL !== url) throw new Error("EXPECTED_DISPOSABLE_DB");
  const db = postgres(url, { max: 1, connect_timeout: 5, connection: { timezone: "UTC", statement_timeout: 9000 } });
  let now = before;
  const time = () => now;
  const order = makeMonthOrder(db, time);
  const access = makeMonthAccess(db, time);
  const gateway = makeSimulatedReceipt(db, time);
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
  async function closed(who = student) {
    expect(await access.status(who)).toMatchObject({
      lesson: { open: false, untilMs: null }, renewal: { state: "none" }
    });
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
    await closed();
    const initial = await contents();
    expect(await order.issue({ ...student, adult: false })).toBeNull();
    expect(await order.issue({ ...student, accountId: " " })).toBeNull();
    expect(await contents()).toEqual(initial);
    const selected = await order.issue(student);
    if (!selected) throw new Error("NO_SERVER_QUOTE");
    const { quoteId } = selected;
    expect(selected).toEqual({quoteId:expect.any(String)});
    const issued = await contents();
    expect(issued.quotes).toHaveLength(1);
    expect(JSON.parse(issued.quotes[0])).toEqual({
      ...JSON.parse(initial.terms[0]), quote_id:quoteId, buyer:student.accountId,
      student:student.accountId, issued_at_ms:before, expires_at_ms:before+180000, original_minor:10000
    });
    expect(issued).toEqual({...initial,quotes:issued.quotes});
    expect(await order.estimate(student,quoteId)).toMatchObject({
      kind:"estimate",plan:"pro",market:"EG",interval:"month",currency:"EGP",
      amountMinor:10000,startsAtMs:before,endsAtMs:end
    });
    expect(await order.accept(other,quoteId)).toBeNull();
    expect(await contents()).toEqual(issued);
    const accepted = await order.accept(student,quoteId);
    if (!accepted) throw new Error("NO_ORDER");
    const { orderId } = accepted;
    expect(await order.accept(student,quoteId)).toEqual({orderId});
    expect(await access.start(other,orderId)).toBe(false);
    const ordered = await contents();
    expect(ordered.orders).toHaveLength(1);
    expect(JSON.parse(ordered.orders[0])).toMatchObject({
      order_id:orderId, quote_id:quoteId, buyer:student.accountId, student:student.accountId,
      amount:10000, currency:"EGP", term:"month", revision:7, plan:"pro"
    });
    expect(ordered.attempts).toHaveLength(0);
    await closed();
    expect(await access.start(student,orderId)).toBe(true);
    await closed();
    const eventId = "receipt-month-211";
    expect(await gateway.save(orderId,eventId)).toBe("saved");
    await closed();
    expect(await gateway.apply(eventId)).toBe("granted");
    const done = await contents();
    for (const k of ["quotes","orders","attempts","events","allocations","grants"]) expect(done[k]).toHaveLength(1);
    const attempt = JSON.parse(done.attempts[0]);
    expect(attempt.order_id).toBe(orderId);
    expect(JSON.parse(done.events[0])).toMatchObject({event_id:eventId,attempt_id:attempt.attempt_id,outcome:"granted"});
    expect(JSON.parse(done.allocations[0])).toMatchObject({
      order_id:orderId,event_id:eventId,capture:attempt.capture,amount:10000,currency:"EGP"
    });
    expect(JSON.parse(done.grants[0]).order_id).toBe(orderId);
    const opened = await access.status(student);
    expect(opened).toMatchObject({lesson:{open:true,untilMs:end,review:false},renewal:{state:"none"}});
    expect(await gateway.save(orderId,eventId)).toBe("duplicate");
    expect(await gateway.apply(eventId)).toBe("granted");
    expect(await access.status(student)).toEqual(opened);
    await closed(other);
    now = end - 1;
    expect((await access.status(student))?.lesson.open).toBe(true);
    now = end;
    await closed();
    expect(await contents()).toEqual(done);
  } finally {
    await db.end({timeout:2});
  }
}, 30000);
