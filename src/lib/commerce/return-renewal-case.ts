// One disposable catalog, no external billing. Reads a plan balance, not permission to open a lesson.
import postgres from "postgres";
import { expect } from "vitest";
import { makeMonthOrder } from "./month-order";
import { makeMonthAccess, makeSimulatedReceipt } from "./month-access";
import { seedAgreement, reserveRenewal } from "./renewal-store";
import { claimRenewalDispatch } from "./dispatch";
import { readPlanReturn } from "./plan-return";

type DB = ReturnType<typeof postgres>;
const url = "postgres://postgres@127.0.0.1:55432/journey_test";
const start = Date.parse("2027-01-31T00:30:00+02:00");
const due = Date.parse("2027-02-28T00:30:00+02:00");
const owner = { accountId: "return-renewal", adult: true };

async function ledger(db: DB) {
  const names = await db.unsafe("select tablename from pg_tables where schemaname='lab' order by tablename");
  expect(names.length).toBeGreaterThan(10);
  const rows: string[][] = [];
  for (const { tablename: name } of names) {
    if (!/^[a-z_]+$/.test(name)) throw Error("unexpected table");
    rows.push((await db.unsafe("select to_jsonb(t)::text as v from lab." + name + " t order by 1")).map(x => x.v));
  }
  return rows;
}

export async function verifyRenewalReturn(db: DB) {
  if (process.env.DISPOSABLE_URL !== url) throw Error("isolated runner required");
  const order = makeMonthOrder(db, () => start);
  const offer = await order.issue(owner);
  if (!offer) throw Error("missing offer");
  const accepted = await order.accept(owner, offer.quoteId);
  if (!accepted) throw Error("missing acceptance");
  const anchor = accepted.orderId;
  expect(await makeMonthAccess(db, () => start).start(owner, anchor)).toBe(true);
  expect(await makeSimulatedReceipt(db, () => start).save(anchor, "initial-return")).toBe("saved");

  // Force a second real connection to commit after the reader established its snapshot.
  const other = postgres(url, { max: 1, connect_timeout: 4, connection: { timezone: "UTC", statement_timeout: 9000 } });
  let applied = 0, clocks = 0, transactions = 0;
  try {
    const boundary = new Proxy(db, {
      get(target, key) {
        if (key !== "begin") throw Error("read outside transaction");
        return (mode: string, run: (tx: unknown) => Promise<unknown>) => target.begin(mode, async tx => {
          transactions++;
          const wrapped = new Proxy(tx, {
            apply(session, self, args) {
              const query: unknown = Reflect.apply(session, self, args);
              if (applied || !Array.isArray(args[0]) || !("raw" in args[0])) return query;
              return (async () => {
                const result = await query;
                expect(clocks).toBe(1);
                const [flags] = await tx.unsafe("select current_setting('transaction_read_only') as ro, current_setting('transaction_isolation') as isolation");
                expect(flags.ro).toBe("on");
                expect(flags.isolation).toBe("repeatable read");
                expect(await makeSimulatedReceipt(other, () => start).apply("initial-return")).toBe("granted");
                applied++;
                return result;
              })();
            },
          });
          return run(wrapped);
        });
      },
    });
    expect(await readPlanReturn(boundary, owner, "pro", () => { clocks++; return start; }))
      .toMatchObject({ action: "wait", covered: false, lastPaidId: null, open: { orderId: anchor } });
    expect([transactions, clocks, applied]).toEqual([1, 1, 1]);
  } finally {
    await other.end({ timeout: 2 });
  }

  async function verify(at: number, action: string, covered: boolean) {
    const before = await ledger(db);
    expect(await readPlanReturn(db, owner, "pro", () => at)).toEqual({
      asOfMs: at, action, covered, accessUntilMs: covered ? due : null,
      lastPaidId: anchor, open: null,
    });
    expect(await ledger(db)).toEqual(before);
  }

  await verify(start, "none", true);
  await db.unsafe(`insert into lab.renewal_offers(
    product_id,plan,market,term,revision,currency,amount,quote_id,buyer,student,
    expires_at_ms,original_minor,issued_at_ms,terms_version)
    select product_id,plan,market,term,revision,currency,amount,'consent-return',$1,$1,
      $2::bigint,amount,$3::bigint,'renewal-v1' from lab.terms
    where plan='pro' and market='EG' and term='month'`, [owner.accountId, due + 86400000, start]);
  expect(await seedAgreement(db, owner.accountId, anchor, () => start + 1, "consent-return")).toBe(true);
  expect((await reserveRenewal(db, owner.accountId, anchor, () => due, due)).outcome).toBe("reserved");
  await verify(due, "wait", false);
  const request = await claimRenewalDispatch(db, owner.accountId, anchor, () => due, due);
  if (!request) throw Error("missing dispatch");
  await verify(due, "wait", false);
  const [attempt] = await db.unsafe(`select t.attempt_id, t.capture from lab.renewal_dispatches d
    join lab.attempts t on t.attempt_id=d.attempt_id and t.order_id=d.order_id
    where d.request_id=$1`, [request]);
  const at = new Date(due).toISOString().replace(".000Z", "Z");
  const body = {attemptId: String(attempt.attempt_id), capture: String(attempt.capture),
    status: "closed_unpaid", currency: "EGP", amount: 10000, occurredAt: at};
  const [receipt] = await db.unsafe(`select lab.save_event('closed-return',$1::jsonb,$2::timestamptz,
    true,'fake','merchant1','isolated') saved`, [db.json(body), at]);
  expect(receipt.saved).toBe("saved");
  await verify(due, "wait", false);
  const [closed] = await db.unsafe("select lab.apply_event('closed-return',$1::timestamptz) result", [at]);
  expect(closed.result).toBe("closed");
  await verify(due, "price", false);
}
