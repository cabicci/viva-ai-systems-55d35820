// @vitest-environment node
// Disposable server fixture. No browser identity, live payment channel or real accounts.
import { readFileSync } from "node:fs";
import postgres from "postgres";
import { expect, it } from "vitest";
import { makeMonthOrder } from "./month-order";
import { makeMonthAccess, makeSimulatedReceipt } from "./month-access";
import { seedAgreement, reserveRenewal } from "./renewal-store";
import { claimRenewalDispatch } from "./dispatch";
import { makeOrderStore } from "./personal-order-store";
import { purchaseAgain, replacePersonalOrder } from "./personal-order";
import { readPlanReturn } from "./plan-return";


const url = "postgres://postgres@127.0.0.1:55432/journey_test";
const start = Date.parse("2027-01-31T00:30:00+02:00");
const due = Date.parse("2027-02-28T00:30:00+02:00");
const end = Date.parse("2027-03-31T00:30:00+02:00");
const instant = () => due;
const actor = (key: string) => ({ accountId: "buyer-" + key, adult: true });
type Actor = ReturnType<typeof actor>;
function connect() {
  if (process.env.DISPOSABLE_URL !== url) throw new Error("EXPECTED_DISPOSABLE_DB");
  return postgres(url, {
    max: 1, connect_timeout: 5, connection: { timezone: "UTC", statement_timeout: 9000 },
  });
}

it("preserves one month and one coupon slot across discounted and complimentary orders", async () => {
  const db = connect();
  const checkout = makeMonthOrder(db, () => start);
  const first = makeMonthAccess(db, () => start);
  const next = makeMonthAccess(db, instant);
  const acceptedAt = (when: number) => makeOrderStore(db, () => when, t => t + 60000);
  // Compare complete sorted rows, including empty tables. Keep fixture contents out of reports.
  async function contents(renewal = false) {
    const tables = await db<{ tablename: string }[]>`
      SELECT tablename FROM pg_tables WHERE schemaname = 'lab' ORDER BY tablename
    `;
    expect(tables.length).toBeGreaterThanOrEqual(9);
    const selected = tables.filter(r => !renewal || r.tablename.startsWith("renewal_"));
    if (renewal) expect(selected.map(r => r.tablename)).toEqual(expect.arrayContaining([
      "renewal_agreements", "renewal_consents", "renewal_offers",
    ]));
    const queries = selected.map(({ tablename }) => {
      if (!/^[a-z_]+$/.test(tablename)) throw new Error("UNEXPECTED_TABLE");
      return "SELECT '" + tablename + "' AS name, " +
        "coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb)::text AS data " +
        "FROM lab." + tablename + " t";
    });
    return JSON.stringify(await db.unsafe(queries.join(" UNION ALL ") + " ORDER BY name"));
  }

  async function unchanged<T>(work: () => Promise<T>) {
    const before = await contents();
    const result = await work();
    expect((await contents()) === before).toBe(true);
    return result;
  }

  async function coupon(code: string, amount: number, users: Actor[], capacity = 1) {
    await db`INSERT INTO lab.coupons(code,revision,plan,market,term,currency,discount_minor,capacity,
      eligible_students,starts_at_ms,ends_at_ms)
      VALUES (${code},1,'pro','EG','month','EGP',${amount},${capacity},
        ${users.map(u => u.accountId)}::text[],${start - 1},${end + 1})`;
  }

  async function quote(owner: Actor, code?: string, when = start) {
    const service = makeMonthOrder(db, () => when);
    const result = code ? await service.issue(owner, code) : await service.issue(owner);
    if (!result) throw Error("NO_QUOTE_" + (code || "REGULAR"));
    return result.quoteId;
  }

  async function take(owner: Actor, id: string) {
    const order = await checkout.accept(owner, id);
    if (!order) throw Error("ACCEPTANCE_MISSING");
    return order.orderId;
  }

  async function states(code: string) {
    const rows = await db`
      SELECT coalesce(x.state,'reserved') AS state FROM lab.coupon_reservations r
      LEFT JOIN lab.coupon_outcomes x USING(order_id) WHERE r.code=${code} ORDER BY 1`;
    return rows.map(row => row.state);
  }

  async function release(order: string, now: number) {
    const [row] = await db`SELECT lab.release_coupon(${order},${new Date(now)}::timestamptz) AS ok`;
    return row.ok;
  }

  async function post(order: string, event: string, state: string, amount = 8000, at = start, sent = at) {
    const [row] = await db`
      SELECT lab.save_event(${event},jsonb_build_object(
        'attemptId',t.attempt_id,'capture',t.capture,'status',${state}::text,'amount',${amount}::int,
        'currency','EGP','occurredAt',${new Date(at).toISOString().replace(".000Z","Z")}::text),
        ${new Date(sent)},true,t.provider,t.merchant,t.environment) AS saved
      FROM lab.attempts t WHERE t.order_id=${order} ORDER BY t.started_at DESC LIMIT 1`;
    expect(row?.saved).toBe("saved");
  }

  async function apply(event: string, at = start) {
    const [row] = await db`SELECT lab.apply_event(${event},${new Date(at)}) AS outcome`;
    return row.outcome;
  }

  async function settle(owner: Actor, id: string, name: string, at = start) {
    const service = makeMonthAccess(db, () => at);
    expect(await service.start(owner, id)).toBe(true);
    const channel = makeSimulatedReceipt(db, () => at);
    expect(await channel.save(id, name)).toBe("saved");
    expect(await channel.apply(name)).toBe("granted");
    await unchanged(async () => {
      expect(await channel.save(id, name)).toBe("duplicate");
      expect(await channel.apply(name)).toBe("granted");
    });
  }

  async function freeProof(owner: Actor, id: string, when: number, until: number) {
    const [proof] = await db`
      SELECT o.amount,o.original_minor,o.paid_at,o.completed_at,g.ends_at,
        lab.has_exemption(o.order_id) AS proven,
        NOT EXISTS (SELECT 1 FROM lab.attempts t WHERE t.order_id=o.order_id) AS no_attempt,
        NOT EXISTS (SELECT 1 FROM lab.allocations x WHERE x.order_id=o.order_id) AS no_payment
      FROM lab.orders o JOIN lab.grants g USING(order_id)
      WHERE o.order_id=${id} AND o.student=${owner.accountId}`;
    expect(proof).toEqual({amount:0,original_minor:10000,paid_at:null,completed_at:new Date(when),
      ends_at:new Date(until),proven:true,no_attempt:true,no_payment:true});
    const service = makeMonthAccess(db, () => when);
    expect(await unchanged(() => service.start(owner, id))).toBe(false);
    expect((await service.status(owner))?.lesson).toMatchObject({ open:true, untilMs:until });
    expect(await readPlanReturn(db,owner,"pro",() => when)).toMatchObject({
      covered:true, accessUntilMs:until, open:null, action:"none",
    });
  }
  // Keep both real acceptances in flight for the last slot before releasing the observer.
  async function race(pairs: [Actor, string][], code: string) {
    const clients = [connect(), connect()];
    const pending: Promise<{ orderId: string } | null>[] = [];
    try {
      const pids = await Promise.all(clients.map(async client =>
        (await client.unsafe("select pg_backend_pid() as pid"))[0].pid as number));
      await db.begin(async tx => {
        const [gate] = await tx.unsafe(
          "select pg_backend_pid() pid, code from lab.coupons where code=$1 for update",
          [code]);
        expect(new Set([gate.pid, ...pids]).size).toBe(3);
        const limit = Date.now() + 5000;
        for (const [index, client] of clients.entries()) {
          const [owner, id] = pairs[index]!;
          const work = makeMonthOrder(client, () => start).accept(owner, id);
          pending.push(work);
          void work.catch(() => undefined);
          while (true) {
            const [row] = await tx.unsafe(
              "select pg_blocking_pids($1::int) && array[pg_backend_pid(),$2::int] as blocked",
              [pids[index]!, pids[0]!]);
            if (row.blocked) break;
            if (Date.now() >= limit) throw Error("ACCEPTANCE_NOT_QUEUED");
          }
        }
      });
      const results = await Promise.all(pending);
      expect(results.filter(Boolean)).toHaveLength(1);
      expect(results.filter(x => x === null)).toHaveLength(1);
      const [owner] = pairs[results.findIndex(Boolean)]!;
      const [orders] = await db`SELECT count(*)::int AS n FROM lab.orders o JOIN lab.coupon_quotes q
        USING(quote_id) WHERE q.code=${code}`;
      expect(orders.n).toBe(1);
      expect(await states(code)).toEqual(["redeemed"]);
      await freeProof(owner, results.find(Boolean)!.orderId, start, due);
    } finally {
      await Promise.allSettled(pending);
      await Promise.all(clients.map(client => client.end({ timeout: 2 })));
    }
  }

  async function rollback(owner: Actor, id: string) {
    // The trigger raises after each individual domain write. The same quote must still work afterward.
    await db.unsafe(`CREATE FUNCTION lab.interrupt_coupon() RETURNS trigger
      LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'EXPECTED_FIXTURE_INTERRUPTION'; END; $$`);
    for (const [table, op] of [["orders","INSERT"],["coupon_reservations","INSERT"],
      ["coupon_outcomes","INSERT"],["grants","INSERT"],["orders","UPDATE"]]) {
      await db.unsafe("CREATE TRIGGER test_interruption AFTER " + op +
        " ON lab." + table + " FOR EACH ROW EXECUTE FUNCTION lab.interrupt_coupon()");
      try {
        await unchanged(async () => {
          await expect(checkout.accept(owner,id)).rejects.toThrow("EXPECTED_FIXTURE_INTERRUPTION");
        });
      } finally {
        await db.unsafe("DROP TRIGGER test_interruption ON lab." + table);
      }
    }
  }

  try {
    for (const f of ["schema","settlement","read","renewal","interlock","dispatch","closed-offer"])
      await db.unsafe(readFileSync("tests/fixtures/journey-" + f + ".sql","utf8"));
    await db`INSERT INTO lab.terms(product_id,plan,market,term,revision,currency,amount)
      VALUES ('pro','pro','EG','month',1,'EGP',10000)`;
    await db`INSERT INTO lab.plan_lessons VALUES ('pro','intro')`;
    const a = actor("left"), b = actor("right");
    await coupon("LAST",10000,[a,b]);
    await race([[a,await quote(a,"LAST")],[b,await quote(b,"LAST")]],"LAST");
    const c = actor("same");
    await coupon("SAME",10000,[c],2);
    await race([[c,await quote(c,"SAME")],[c,await quote(c,"SAME")]],"SAME");
    // Complimentary activation is atomic. No real or simulated receipt is created.
    const zero = actor("zero"), other = actor("other");
    await coupon("ZERO",10000,[zero]);
    expect(await unchanged(() => checkout.issue(other,"ZERO"))).toBeNull();
    const free = await quote(zero,"ZERO");
    expect(await unchanged(() => checkout.accept(other,free))).toBeNull();
    expect(await checkout.estimate(zero,free)).toMatchObject({
      kind:"estimate",originalMinor:10000,amountMinor:0,endsAtMs:due,
    });
    await rollback(zero,free);
    const grant = await take(zero,free);
    await freeProof(zero,grant,start,due);
    expect((await readPlanReturn(db,zero,"pro",() => start))?.lastPaidId).toBeNull();
    await db`UPDATE lab.coupons SET enabled=false WHERE code='ZERO'`;
    expect(await unchanged(() => take(zero,free))).toBe(grant);
    expect(await states("ZERO")).toEqual(["redeemed"]);
    expect((await first.status(zero))?.renewal.state).toBe("none");
    // Re-read the last completed order from the server, without a client payment identifier.
    const [lastGrant] = await db<{order_id:string}[]>`
      SELECT order_id FROM lab.last_grant(${zero.accountId},'pro')`;
    expect(lastGrant?.order_id).toBe(grant);
    const afterFree = await purchaseAgain(acceptedAt(due),zero,await quote(zero,undefined,due),lastGrant!.order_id);
    if (!afterFree || !("orderId" in afterFree)) throw Error("NO_REGULAR_SUCCESSOR");
    await settle(zero,afterFree.orderId,"after-free",due);
    expect((await next.status(zero))?.lesson).toMatchObject({open:true,untilMs:end});

    // A discount affects one charge only and stops neither access nor a valid older agreement.
    const p = actor("partial");
    await coupon("LESS",2000,[p]);
    const reviewed = await quote(p,"LESS");
    expect(await checkout.estimate(p,reviewed)).toMatchObject({
      kind:"estimate",originalMinor:10000,amountMinor:8000,currency:"EGP",endsAtMs:due,
    });
    expect(await states("LESS")).toEqual([]);
    const discounted = await take(p,reviewed);
    expect(await states("LESS")).toEqual(["reserved"]);
    expect((await first.status(p))?.lesson.open).toBe(false);
    await db`UPDATE lab.coupons SET enabled=false WHERE code='LESS'`;
    await settle(p,discounted,"less");
    expect(await states("LESS")).toEqual(["redeemed"]);
    expect((await first.status(p))?.lesson).toMatchObject({open:true,untilMs:due});
    const [amount] = await db`SELECT o.original_minor,o.amount,x.amount AS collected,
      o.completed_at=o.paid_at AS consistent FROM lab.orders o
      JOIN lab.allocations x USING(order_id) WHERE o.order_id=${discounted}`;
    expect(amount).toEqual({ original_minor:10000, amount:8000,collected:8000,consistent:true });

    const full = actor("member");
    const initial = await take(full,await quote(full));
    await settle(full,initial,"regular");
    await db`INSERT INTO lab.renewal_offers(product_id,plan,market,term,revision,currency,amount,
        quote_id,buyer,student,expires_at_ms,original_minor,issued_at_ms,terms_version)
      SELECT product_id,plan,market,term,revision,currency,amount,'consent-original-agreement',
        ${full.accountId},${full.accountId},${due + 86400000}::bigint,amount,${start}::bigint,'renewal-v1'
      FROM lab.terms WHERE product_id='pro' AND market='EG' AND term='month'`;
    expect(await seedAgreement(db,full.accountId,initial,() => start+1,"consent-original-agreement")).toBe(true);
    const untouched = await contents(true);
    await coupon("EXTEND",10000,[full]);
    const extra = await purchaseAgain(acceptedAt(due),full,await quote(full,"EXTEND",due),initial);
    if (!extra || !("orderId" in extra)) throw Error("NO_EXEMPT_SUCCESSOR");
    await freeProof(full,extra.orderId,due,end);
    expect((await contents(true)) === untouched).toBe(true);
    expect((await next.status(full))?.renewal).toMatchObject({state:"on",dueAtMs:end});
    expect((await reserveRenewal(db,full.accountId,initial,instant,due)).outcome).toBe("not_due");
    expect((await reserveRenewal(db,full.accountId,initial,() => end,end)).outcome).toBe("reserved");
    const dispatch = await claimRenewalDispatch(db,full.accountId,initial,() => end,end);
    if (!dispatch) throw Error("MISSING_NEXT_CYCLE");
    const [priced] = await db`SELECT previous_paid_id,amount,due_at_ms::text AS moment
      FROM lab.renewal_dispatches WHERE request_id=${dispatch}`;
    expect(priced).toEqual({ previous_paid_id:extra.orderId,amount:10000,moment:String(end) });

    // An inactive or altered offer cannot silently become a different price.
    const stale = actor("stale");
    await coupon("CHANGE",2000,[stale]);
    const gone = await quote(stale,"CHANGE");
    await db`UPDATE lab.coupons SET discount_minor=1000 WHERE code='CHANGE'`;
    expect(await unchanged(() => checkout.accept(stale,gone))).toBeNull();
    const again = await quote(stale,"CHANGE");
    await db`UPDATE lab.coupons SET enabled=false WHERE code='CHANGE'`;
    expect(await unchanged(() => checkout.accept(stale,again))).toBeNull();

    const wrong = actor("wrong");
    await coupon("MISMATCH",2000,[wrong]);
    const mismatched = await take(wrong,await quote(wrong,"MISMATCH"));
    expect(await first.start(wrong,mismatched)).toBe(true);
    await post(mismatched,"original-instead-of-net","paid",10000);
    expect(await apply("original-instead-of-net")).toBe("review");
    expect(await states("MISMATCH")).toEqual(["reserved"]);
    expect((await first.status(wrong))?.lesson.open).toBe(false);
    // Release is a final decision on the order, never a response to a transient decline.
    const expiry = start + 60000;
    const late = actor("late"), replacement = actor("released");
    await coupon("HELD",2000,[late,replacement]);
    const held = await take(late,await quote(late,"HELD"));
    expect(await first.start(late,held)).toBe(true);
    await post(held,"failed","failed");
    expect(await apply("failed")).toBe("failed");
    expect(await release(held,start+1)).toBe(false);
    await post(held,"closed-first","closed_unpaid");
    expect(await apply("closed-first")).toBe("closed");
    expect(await release(held,start+1000)).toBe(false);
    expect(await states("HELD")).toEqual(["reserved"]);
    expect(await makeMonthAccess(db,() => start+2000).start(late,held)).toBe(true);
    expect(await release(held,expiry)).toBe(false);
    await post(held,"closed-retry","closed_unpaid",8000,start+3000,expiry+1000);
    expect(await release(held,expiry+1000)).toBe(false);
    expect(await apply("closed-retry",expiry+1000)).toBe("closed");
    expect(await release(held,expiry+2000)).toBe(true);
    await unchanged(() => release(held,expiry+3000));
    expect(await states("HELD")).toEqual(["released"]);
    const later = expiry+4000;
    expect(await makeMonthAccess(db,() => later).start(late,held)).toBe(false);
    const newer = makeMonthOrder(db,() => later);
    const reclaimed = await newer.accept(replacement,await quote(replacement,"HELD",later));
    if (!reclaimed) throw Error("SLOT_NOT_RETURNED");
    await settle(replacement,reclaimed.orderId,"second-buyer",later);
    await post(held,"late-confirmation","paid",8000,start+2000,later+1000);
    expect(await apply("late-confirmation",later+1000)).toBe("review");
    expect(await states("HELD")).toEqual(["redeemed","released"]);
    expect((await makeMonthAccess(db,() => later+1000).status(late))?.lesson.open).toBe(false);

    const unused = actor("never");
    await coupon("UNUSED",2000,[unused]);
    const dormant = await take(unused,await quote(unused,"UNUSED"));
    expect(await release(dormant,expiry-1)).toBe(false);
    expect(await release(dormant,expiry)).toBe(true);
    expect(await makeMonthAccess(db,() => expiry).start(unused,dormant)).toBe(false);
    expect(await states("UNUSED")).toEqual(["released"]);

    const swapping = actor("swap");
    await coupon("SWAP",2000,[swapping]);
    const prior = await take(swapping,await quote(swapping,"SWAP"));
    const updated = await replacePersonalOrder(acceptedAt(start+1),swapping,
      await quote(swapping,"SWAP",start+1),prior);
    if (!updated || !("orderId" in updated)) throw Error("SWAP_FAILED");
    expect(updated.orderId).not.toBe(prior);
    expect(await states("SWAP")).toEqual(["released","reserved"]);
    await settle(swapping,updated.orderId,"swapped",start+1000);
    expect(await states("SWAP")).toEqual(["redeemed","released"]);
    await db`DELETE FROM lab.terms WHERE product_id='pro' AND market='EG' AND term='month'`;
    expect((await readPlanReturn(db,zero,"pro",instant))?.accessUntilMs).toBe(end);
    expect((await first.status(p))?.lesson).toMatchObject({open:true,untilMs:due});
    expect((await next.status(zero))?.lesson).toMatchObject({open:true,untilMs:end});
  } finally {
    await db.end({ timeout: 2 });
  }
}, 60000);
