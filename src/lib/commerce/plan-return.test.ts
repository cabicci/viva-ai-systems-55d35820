// @vitest-environment node
// One disposable PostgreSQL lab. Order and payment history use the original writers.
import { readFileSync } from "node:fs";
import postgres from "postgres";
import { expect, it } from "vitest";
import {
  acceptPersonalOrder, previewPendingOrder, purchaseAgain, readOwnedOrder, replacePersonalOrder,
  type AcceptanceResult, type Order,
} from "./personal-order";
import { makeOrderStore } from "./personal-order-store";
import { readPlanReturn } from "./plan-return";
import { verifyRenewalReturn } from "./return-renewal-case";

const url = "postgres://postgres@127.0.0.1:55432/journey_test";
const jan = Date.parse("2027-01-31T00:30:00+02:00");
const early = Date.parse("2027-02-12T12:00:00+02:00");
const feb = Date.parse("2027-02-28T00:30:00+02:00");
const mar = Date.parse("2027-03-31T00:30:00+02:00");
const actor = (accountId: string) => ({ accountId, adult: true });
type Actor = ReturnType<typeof actor>;
type Result = NonNullable<Awaited<ReturnType<typeof readPlanReturn>>>;

it("returns the current purchase without losing earlier plan coverage", async () => {
  if (process.env.DISPOSABLE_URL !== url) throw new Error("EXPECTED_DISPOSABLE_DB");
  const db = postgres(url, {
    max: 1, connect_timeout: 5, connection: { timezone: "UTC", statement_timeout: 9000 },
  });
  let now = jan;
  const clock = () => now;
  const stamp = () => new Date(now).toISOString().replace(".000Z", "Z");
  const store = makeOrderStore(db, clock, t => t + 60_000);

  // Compare complete sorted rows, including empty tables. Keep fixture contents out of reports.
  async function contents() {
    const tables = await db<{ tablename: string }[]>`
      SELECT tablename FROM pg_tables WHERE schemaname = 'lab' ORDER BY tablename
    `;
    expect(tables.length).toBeGreaterThanOrEqual(9);
    const queries = tables.map(({ tablename }) => {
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

  async function check(owner: Actor, plan: string, action: Result["action"],
    last: Order | null, until: number | null, current: Order | null = null) {
    let ticks = 0;
    const result = await unchanged(() => readPlanReturn(db, owner, plan, () => {
      ticks++;
      return now;
    }));
    expect(ticks).toBe(1);
    expect(result).toStrictEqual({
      asOfMs: now, action, covered: until !== null, accessUntilMs: until,
      lastPaidId: last?.orderId ?? null,
      open: current ? { orderId: current.orderId, quoteId: current.quoteId } : null,
    });
    return result;
  }

  function preview(owner: Actor, order: Order) {
    return unchanged(() => previewPendingOrder(store, owner, order.quoteId, order.orderId));
  }

  async function quote(owner: Actor, plan: string) {
    const [row] = await db<{ quote_id: string }[]>`
      INSERT INTO lab.quotes(product_id,plan,market,term,revision,currency,amount,
        quote_id,buyer,student,expires_at_ms,original_minor,issued_at_ms)
      SELECT product_id,plan,market,term,revision,currency,amount,
        gen_random_uuid()::text,${owner.accountId},${owner.accountId},${now + 180_000}::bigint,
        amount,${now}::bigint
      FROM lab.terms WHERE plan=${plan} AND market='EG' AND term='month'
      RETURNING quote_id
    `;
    if (!row) throw new Error("MISSING_OFFER");
    return row.quote_id;
  }

  function accepted(result: AcceptanceResult) {
    if (!result || !("orderId" in result)) throw new Error("MISSING_ACCEPTANCE");
    expect(result.collection).toBe("not_authorized");
    return result;
  }

  async function again(owner: Actor, previous: Order) {
    const q = await quote(owner, previous.plan);
    const order = accepted(await purchaseAgain(store, owner, q, previous.orderId));
    expect(order.previousPaidId).toBe(previous.orderId);
    return order;
  }

  async function start(owner: Actor, order: Order) {
    const rows = await db<{ attempt_id: string | null; current_id: string | null; action: string }[]>`
      SELECT attempt_id,current_id,action FROM lab.start_attempt(
        ${owner.accountId},${order.orderId},${stamp()}::timestamptz,true)
    `;
    expect(rows).toHaveLength(1);
    return { ...rows[0]! };
  }

  async function started(owner: Actor, order: Order) {
    const row = await start(owner, order);
    expect(row).toStrictEqual({
      attempt_id: expect.any(String), current_id: order.orderId, action: "continue",
    });
    return row.attempt_id!;
  }

  async function save(order: Order, attempt: string, delta = 0) {
    const event = "return-" + order.orderId;
    const [row] = await db<{ result: string }[]>`
      SELECT lab.save_event(${event},jsonb_build_object(
        'attemptId',t.attempt_id,'capture',t.capture,'amount',o.amount+${delta}::int,
        'currency',o.currency,'status','paid','occurredAt',${stamp()}::text
      ),${stamp()}::timestamptz,true,t.provider,t.merchant,t.environment) AS result
      FROM lab.orders o JOIN lab.attempts t ON t.order_id=o.order_id
      WHERE o.order_id=${order.orderId} AND t.attempt_id=${attempt} AND o.student=${order.student}
    `;
    expect(row?.result).toBe("saved");
    return event;
  }

  async function apply(event: string, expected: "granted" | "review") {
    const [row] = await db<{ result: string }[]>`
      SELECT lab.apply_event(${event},${stamp()}::timestamptz) AS result
    `;
    expect(row?.result).toBe(expected);
  }

  async function pay(owner: Actor, order: Order) {
    const attempt = await started(owner, order);
    await apply(await save(order, attempt), "granted");
    return order;
  }

  async function first(owner: Actor, plan = "pro") {
    const order = accepted(await acceptPersonalOrder(store, owner, await quote(owner, plan)));
    return pay(owner, order);
  }

  // A missing predecessor violates the FK. Change only the rows returned to this reader.
  // Execute the real selects inside its requested read-only transaction before injecting.
  async function altered(owner: Actor, tail: Order, fault: "read" | "chain" | "grant" | "current") {
    type Query = (parts: TemplateStringsArray, ...values: unknown[]) =>
      Promise<Record<string, unknown>[]>;
    let isolation = "";
    let ticks = 0;
    const clockAtQuery: number[] = [];
    let injected = false;
    const source = {
      begin(options: string, read: (query: Query) => Promise<Result | null>) {
        isolation = options;
        return db.begin(options, async tx => {
          const query = tx as unknown as Query;
          return read(async (parts, ...values) => {
            clockAtQuery.push(ticks);
            const rows = await query(parts, ...values);
            const sql = parts.join(" ");
            if (sql.includes("FROM lab.orders") && rows.some(r => r.order_id === tail.orderId)) {
              if (fault === "read") {
                injected = true;
                throw new Error("SIMULATED_READ_ERROR");
              }
              if (fault === "chain") {
                injected = true;
                return rows.map(r => r.order_id === tail.orderId
                  ? { ...r, previous_paid_id: "missing-predecessor" } : r);
              }
            }
            if (sql.includes("FROM lab.order_action") && rows.length === 1 &&
                (fault === "grant" || fault === "current")) {
              injected = true;
              const field = fault === "grant" ? "last_grant_id" : "current_id";
              return rows.map(r => ({ ...r, [field]: "unrelated-order" }));
            }
            return rows;
          });
        });
      },
    } as unknown as typeof db;
    const result = await unchanged(() => readPlanReturn(source, owner, "pro", () => {
      ticks++;
      return now;
    }));
    expect(injected).toBe(true);
    expect(isolation).toBe("isolation level repeatable read, read only");
    expect(ticks).toBe(1);
    expect(clockAtQuery.every(t => t === 1)).toBe(true);
    return result;
  }

  try {
    for (const file of ["schema", "settlement", "read", "renewal", "interlock", "dispatch"]) {
      await db.unsafe(readFileSync("tests/fixtures/journey-" + file + ".sql", "utf8"));
    }
    await db.unsafe(`
      INSERT INTO lab.terms(product_id,plan,market,term,revision,currency,amount)
      VALUES ('pro','pro','EG','month',1,'EGP',10000);
      INSERT INTO lab.plan_lessons VALUES ('pro','intro');
    `);
    await verifyRenewalReturn(db);
    await db.unsafe(`
      INSERT INTO lab.terms(product_id,plan,market,term,revision,currency,amount)
      VALUES ('pro_plus','pro_plus','EG','month',1,'EGP',10000);
      INSERT INTO lab.plan_lessons VALUES ('pro_plus','intro');
    `);

    // Two successful payments at exactly the same instant. The link decides which is last.
    const tied = actor("return-tied");
    const a = await first(tied);
    const b = await pay(tied, await again(tied, a));
    const [tie] = await db<{ same_time: boolean }[]>`
      SELECT a.paid_at=b.paid_at AS same_time FROM lab.orders a
      JOIN lab.orders b ON b.previous_paid_id=a.order_id
      WHERE a.order_id=${a.orderId} AND b.order_id=${b.orderId}
    `;
    expect(tie?.same_time).toBe(true);
    await check(tied, "pro", "none", b, mar);
    for (const fault of ["read", "chain", "current"] as const) {
      expect(await altered(tied, b, fault)).toBeNull();
    }
    expect(await altered(tied, b, "grant")).toStrictEqual({
      asOfMs: now, action: "review", covered: true, accessUntilMs: mar,
      lastPaidId: b.orderId, open: null,
    });

    const stranger = actor("return-empty");
    await check(stranger, "pro", "empty", null, null);
    expect(await unchanged(() => readOwnedOrder(store, stranger, b.orderId))).toBeNull();
    const withExtraInput = readPlanReturn as (...inputs: unknown[]) => ReturnType<typeof readPlanReturn>;
    expect(await unchanged(() => withExtraInput(db, stranger, "pro", clock, b.orderId))).toBeNull();
    expect(await unchanged(() => readPlanReturn(db, { ...tied, adult: false }, "pro", clock))).toBeNull();
    expect(await unchanged(() => readPlanReturn(db, actor(""), "pro", clock))).toBeNull();
    expect(await unchanged(() => readPlanReturn(db, tied, "", clock))).toBeNull();
    expect(await unchanged(() => readPlanReturn(db, tied, "unknown", clock))).toBeNull();
    expect(await unchanged(() => readPlanReturn(db, tied, "pro", () => NaN))).toBeNull();

    const buyer = actor("return-manual");
    const prior = await first(buyer);
    const both = actor("return-plans");
    const pro = await first(both);
    const plus = await first(both, "pro_plus");
    now = early;
    const disputed = await again(both, pro);
    const bad = await save(disputed, await started(both, disputed), 1);
    await check(both, "pro", "wait", pro, feb, disputed);
    await apply(bad, "review");
    await check(both, "pro", "review", pro, feb);
    await check(both, "pro_plus", "none", plus, feb);
    expect(await unchanged(() => readOwnedOrder(store, both, prior.orderId))).toBeNull();

    // The old balance survives the entire unpaid journey, including the exact retry limit.
    const pending = await again(buyer, prior);
    expect(pending.retryUntilMs).toBe(early + 60_000);
    now = pending.retryUntilMs - 1;
    const seen = await check(buyer, "pro", "pay", prior, feb, pending);
    if (!seen?.open) throw new Error("MISSING_OPEN_ORDER");
    expect(await preview(buyer, pending)).toMatchObject({
      kind: "pending_estimate", basis: "after_balance", startsAtMs: feb, endsAtMs: mar,
      retryUntilMs: pending.retryUntilMs, amountMinor: 10000, currency: "EGP",
    });
    now = pending.retryUntilMs;
    await check(buyer, "pro", "price", prior, feb, pending);
    expect(await preview(buyer, pending)).toStrictEqual({ reason: "price" });
    expect(await unchanged(() => start(buyer, pending))).toStrictEqual({
      attempt_id: null, current_id: pending.orderId, action: "price",
    });

    // A separate catalog edit, then an explicit new quote and acceptance.
    const changed = await db`
      UPDATE lab.terms SET amount=12000,revision=2
      WHERE product_id='pro' AND market='EG' AND term='month' AND revision=1 AND amount=10000
      RETURNING product_id
    `;
    expect(changed).toHaveLength(1);
    await check(buyer, "pro", "price", prior, feb, pending);
    const q = await quote(buyer, "pro");
    const current = accepted(await replacePersonalOrder(store, buyer, q, seen.open.orderId));
    expect(current).toMatchObject({ previousPaidId: prior.orderId, amountMinor: 12000, revision: 2 });
    expect(current.orderId).not.toBe(seen.open.orderId);
    await check(buyer, "pro", "pay", prior, feb, current);
    expect(await preview(buyer, current)).toMatchObject({
      kind: "pending_estimate", amountMinor: 12000, startsAtMs: feb, endsAtMs: mar,
    });
    expect(await preview(buyer, pending)).toStrictEqual({ reason: "replaced" });
    expect(await unchanged(() => start(buyer, pending))).toStrictEqual({
      attempt_id: null, current_id: current.orderId, action: "pay",
    });
    const staleQuote = await quote(buyer, "pro");
    expect(await unchanged(() => replacePersonalOrder(store, buyer, staleQuote, pending.orderId)))
      .toMatchObject({ reasonCode: "changed_order", existingOrderId: current.orderId });

    const ref = await started(buyer, current);
    now = current.retryUntilMs + 1000;
    await check(buyer, "pro", "continue", prior, feb, current);
    expect(await preview(buyer, current)).toStrictEqual({ reason: "continue" });
    expect(await unchanged(() => start(buyer, current))).toStrictEqual({
      attempt_id: null, current_id: current.orderId, action: "continue",
    });
    const receipt = await save(current, ref);
    await check(buyer, "pro", "wait", prior, feb, current);
    expect(await preview(buyer, current)).toStrictEqual({ reason: "wait" });
    await apply(receipt, "granted");
    await check(buyer, "pro", "none", current, mar);
    expect(await unchanged(() => start(buyer, current))).toStrictEqual({
      attempt_id: null, current_id: null, action: "none",
    });
    expect(await unchanged(() => replacePersonalOrder(store, buyer, staleQuote, current.orderId)))
      .toMatchObject({ reasonCode: "changed_order", existingOrderId: current.orderId });

    const purchases = await db`
      SELECT o.order_id,t.attempt_id,a.amount,g.starts_at,g.ends_at
      FROM lab.orders o LEFT JOIN lab.attempts t USING(order_id)
      LEFT JOIN lab.allocations a USING(order_id) LEFT JOIN lab.grants g USING(order_id)
      WHERE o.student=${buyer.accountId} AND o.plan='pro'
    `;
    expect(purchases).toHaveLength(3);
    expect(purchases).toEqual(expect.arrayContaining([
      { order_id: prior.orderId, attempt_id: expect.any(String), amount: 10000,
        starts_at: new Date(jan), ends_at: new Date(feb) },
      { order_id: pending.orderId, attempt_id: null, amount: null, starts_at: null, ends_at: null },
      { order_id: current.orderId, attempt_id: ref, amount: 12000,
        starts_at: new Date(feb), ends_at: new Date(mar) },
    ]));
    now = mar;
    await check(buyer, "pro", "none", current, null);
  } finally {
    await db.end({ timeout: 2 });
  }
}, 60000);
