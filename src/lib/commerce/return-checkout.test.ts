// @vitest-environment node
// Disposable server fixture. No browser identity, live payment channel or real accounts.
import { readFileSync } from "node:fs";
import postgres from "postgres";
import { expect, it } from "vitest";
import { makeMonthOrder } from "./month-order";
import { makeMonthAccess, makeSimulatedReceipt } from "./month-access";
import { seedAgreement, reserveRenewal, chooseRenewal } from "./renewal-store";
import { claimRenewalDispatch } from "./dispatch";
import { makeOrderStore } from "./personal-order-store";
import { replacePersonalOrder } from "./personal-order";
import { readPlanReturn } from "./plan-return";
import { makeReturnCheckout } from "./return-checkout";

const url = "postgres://postgres@127.0.0.1:55432/journey_test";
const start = Date.parse("2027-01-31T00:30:00+02:00");
const due = Date.parse("2027-02-28T00:30:00+02:00");
const end = Date.parse("2027-03-31T00:30:00+02:00");
const instant = () => due;
const actor = (key: string) => ({ accountId: "return-1302-" + key, adult: true });
type Actor = ReturnType<typeof actor>;
type Cycle = {
  owner: Actor; anchor: string; closed: string; attempt: string; capture: string; oldQuote: string;
};
const view = { type: "view" };
const request = { type: "request" };
const accept = (code: string) => ({ type: "accept", code, confirmed: true });
const accepted = { kind: "accepted" };

function connect() {
  if (process.env.DISPOSABLE_URL !== url) throw new Error("EXPECTED_DISPOSABLE_DB");
  return postgres(url, {
    max: 1, connect_timeout: 5, connection: { timezone: "UTC", statement_timeout: 9000 },
  });
}

it("offers the same plan after proven renewal closure and keeps coverage without a sale price", async () => {
  const db = connect();
  const hidden = new Set<string>();
  const lesson = makeMonthAccess(db, instant);
  const channel = makeSimulatedReceipt(db, instant);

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

  // Recreate the service each time. A new caller only has its server session and the opaque code.
  async function send(owner: Actor, input: unknown, connection = db, plan = "pro", at = due,
    logs: string[] = []) {
    const reply = await makeReturnCheckout(connection, () => at, code => logs.push(code))
      .handle(owner, plan, input);
    const text = JSON.stringify({ reply, logs });
    expect([...hidden, owner.accountId].some(id => text.includes(id))).toBe(false);
    expect(logs.every(code => ["PLAN_READ_UNAVAILABLE", "CHECKOUT_UNAVAILABLE"].includes(code))).toBe(true);
    return reply;
  }

  async function denied(owner: Actor, input: unknown, plan = "pro", at = due) {
    expect(await unchanged(() => send(owner, input, db, plan, at))).toBeNull();
  }

  async function inspect(owner: Actor, action: string, until: number | null = null, at = due) {
    expect(await unchanged(() => send(owner, view, db, "pro", at))).toStrictEqual({
      kind: "view", action, covered: until !== null, accessUntilMs: until,
    });
  }

  async function signal(s: Cycle, status: "closed_unpaid" | "paid") {
    const event = status + "-" + s.owner.accountId;
    const at = new Date(due).toISOString().replace(".000Z", "Z");
    const body = { attemptId: s.attempt, capture: s.capture, status,
      currency: "EGP", amount: 10000, occurredAt: at };
    const [row] = await db.unsafe(
      "select lab.save_event($1,$2::jsonb,$3::timestamptz,true,'fake','merchant1','isolated') result",
      [event, db.json(body), at]);
    expect(row.result).toBe("saved");
    return event;
  }

  async function applyEvidence(event: string, expected: "closed" | "review") {
    const [row] = await db`SELECT lab.apply_event(${event},${new Date(due)}::timestamptz) AS result`;
    expect(row?.result).toBe(expected);
  }

  async function seed(key: string, checkBeforeClosure = false): Promise<Cycle> {
    const owner = actor(key);
    const initial = makeMonthOrder(db, () => start);
    const offer = await initial.issue(owner);
    if (!offer) throw Error("MISSING_INITIAL_QUOTE");
    const purchase = await initial.accept(owner, offer.quoteId);
    if (!purchase) throw Error("MISSING_INITIAL_ORDER");
    const anchor = purchase.orderId;
    const paid = makeSimulatedReceipt(db, () => start);
    expect(await makeMonthAccess(db, () => start).start(owner, anchor)).toBe(true);
    const payment = "first-" + key;
    expect(await paid.save(anchor, payment)).toBe("saved");
    expect(await paid.apply(payment)).toBe("granted");
    const consent = "consent-1302-" + key;
    await db`
      INSERT INTO lab.renewal_offers(product_id,plan,market,term,revision,currency,amount,
        quote_id,buyer,student,expires_at_ms,original_minor,issued_at_ms,terms_version)
      SELECT product_id,plan,market,term,revision,currency,amount,${consent},
        ${owner.accountId},${owner.accountId},${due + 86400000}::bigint,amount,${start}::bigint,'renewal-v1'
      FROM lab.terms WHERE plan='pro' AND market='EG' AND term='month'
    `;
    expect(await seedAgreement(db, owner.accountId, anchor, () => start + 1, consent)).toBe(true);
    // A regular, still-valid quote known before closure is not a replacement approval.
    const before = await makeMonthOrder(db, () => due - 1000).issue(owner);
    if (!before) throw Error("MISSING_EARLIER_QUOTE");
    for (const id of [anchor, offer.quoteId, consent, before.quoteId]) hidden.add(id);
    expect((await reserveRenewal(db, owner.accountId, anchor, instant, due)).outcome).toBe("reserved");
    if (checkBeforeClosure) await denied(owner, request);
    const dispatch = await claimRenewalDispatch(db, owner.accountId, anchor, instant, due);
    if (!dispatch) throw Error("MISSING_DISPATCH");
    const [row] = await db<{ order_id: string; quote_id: string; attempt_id: string; capture: string }[]>`
      SELECT d.order_id,d.quote_id,t.attempt_id,t.capture FROM lab.renewal_dispatches d
      JOIN lab.attempts t ON t.attempt_id=d.attempt_id AND t.order_id=d.order_id
      WHERE d.request_id=${dispatch}
    `;
    if (!row) throw Error("MISSING_RENEWAL_LINK");
    for (const id of [dispatch, row.order_id, row.quote_id, row.attempt_id, row.capture]) hidden.add(id);
    const s = { owner, anchor, closed: row.order_id, attempt: row.attempt_id,
      capture: row.capture, oldQuote: before.quoteId };
    if (checkBeforeClosure) await denied(owner, request);
    const proof = await signal(s, "closed_unpaid");
    if (checkBeforeClosure) await denied(owner, request);
    await applyEvidence(proof, "closed");
    return s;
  }

  async function offer(s: Cycle, amountMinor: number, renewalEnabled: boolean, at = due) {
    const reply = await send(s.owner, request, db, "pro", at);
    if (reply?.kind !== "offer") throw Error("MISSING_REPLACEMENT_OFFER");
    expect(reply).toStrictEqual({
      kind: "offer", code: expect.stringMatching(/^\S+$/), plan: "pro", interval: "month",
      market: "EG", amountMinor, currency: "EGP", startsAtMs: at,
      endsAtMs: at === due ? end : Date.parse("2027-03-28T00:33:00+02:00"),
      basis: "from_availability", timeZone: "Africa/Cairo", expiresAtMs: at + 180_000,
      oneTime: true, renewalEnabled,
    });
    const [binding] = await db<{ quote_id: string }[]>`
      SELECT quote_id FROM lab.closed_offers WHERE code=${reply.code}
        AND student=${s.owner.accountId} AND plan='pro' AND closed_order_id=${s.closed}
        AND previous_paid_id=${s.anchor}
    `;
    if (!binding) throw Error("UNBOUND_OFFER");
    expect(reply.code.includes(binding.quote_id)).toBe(false);
    hidden.add(binding.quote_id);
    return { code: reply.code, quoteId: binding.quote_id, expires: reply.expiresAtMs };
  }

  // Keep both real acceptances in flight for the same slot before releasing the observer.
  async function race(owner: Actor, code: string) {
    const clients = [connect(), connect()];
    const pending: Promise<unknown>[] = [];
    try {
      const pids = await Promise.all(clients.map(async client =>
        (await client.unsafe("select pg_backend_pid() as pid"))[0].pid as number));
      await db.begin(async tx => {
        const [gate] = await tx.unsafe(
          "select pg_backend_pid() pid, pg_advisory_xact_lock(hashtext($1),hashtext('pro'))",
          [owner.accountId]);
        expect(new Set([gate.pid, ...pids]).size).toBe(3);
        const limit = Date.now() + 5000;
        for (const [index, client] of clients.entries()) {
          const work = send(owner, accept(code), client);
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
      expect(await Promise.all(pending)).toStrictEqual([accepted, accepted]);
    } finally {
      await Promise.allSettled(pending);
      await Promise.all(clients.map(client => client.end({ timeout: 2 })));
    }
  }

  async function dropPrice() {
    const rows = await db`
      DELETE FROM lab.terms WHERE product_id='pro' AND market='EG' AND term='month'
      RETURNING product_id
    `;
    expect(rows).toHaveLength(1);
  }

  async function restorePrice(revision: number, amount: number) {
    await db`
      INSERT INTO lab.terms(product_id,plan,market,term,revision,currency,amount)
      VALUES ('pro','pro','EG','month',${revision},'EGP',${amount})
    `;
  }

  try {
    for (const file of ["schema", "settlement", "read", "renewal", "interlock", "dispatch", "closed-offer"]) {
      await db.unsafe(readFileSync("tests/fixtures/journey-" + file + ".sql", "utf8"));
    }
    await restorePrice(1, 10000);
    await db`INSERT INTO lab.plan_lessons VALUES ('pro','intro'),('pro_plus','intro')`;
    // Two eligible owners, each with a verified unpaid closure and an enabled agreement.
    const contiguous = await seed("continuous");
    const gap = await seed("gap");
    await inspect(contiguous.owner, "price");
    await inspect(gap.owner, "price");
    const owned = await offer(contiguous, 10000, true);
    await denied(gap.owner, accept(owned.code));
    async function settleReplacement(c: Cycle, code: string, at: number, until: number) {
      const clock = () => at;
      const access = makeMonthAccess(db, clock);
      const receipt = makeSimulatedReceipt(db, clock);
      expect(await send(c.owner, accept(code), db, "pro", at)).toEqual(accepted);
      const current = await readPlanReturn(db, c.owner, "pro", clock);
      if (!current?.open) throw Error("EXPECTED_MANUAL_ORDER");
      const id = current.open.orderId;
      hidden.add(id);
      expect(current.action).toBe("pay");
      expect(await access.start(c.owner, id)).toBe(true);
      const event = "next-" + c.owner.accountId;
      expect(await receipt.save(id, event)).toBe("saved");
      expect(await receipt.apply(event)).toBe("granted");
      await inspect(c.owner, "none", until, at);
      const [period] = await db`SELECT starts_at, ends_at FROM lab.grants WHERE order_id=${id}`;
      expect(period).toStrictEqual({ starts_at: new Date(at), ends_at: new Date(until) });
      expect((await access.status(c.owner))?.lesson).toMatchObject({ open: true, untilMs: until });
    }
    await settleReplacement(contiguous, owned.code, due, end);
    const { anchor, owner: currentOwner } = contiguous;
    const enabled = await lesson.status(currentOwner);
    expect(enabled?.renewal.dueAtMs).toBe(end);
    expect((await reserveRenewal(db, currentOwner.accountId, anchor, () => end - 1, end)).outcome)
      .toBe("not_due");
    expect((await reserveRenewal(db, currentOwner.accountId, anchor, () => end, end)).outcome)
      .toBe("reserved");
    const nextId = await claimRenewalDispatch(db, currentOwner.accountId, anchor, () => end, end);
    expect(nextId).toBeTruthy();
    const [nextCharge] = await db`SELECT amount,due_at_ms::text as moment
      FROM lab.renewal_dispatches WHERE request_id=${nextId!}`;
    expect(nextCharge).toEqual({ amount: 10000, moment: String(end) });
    const gapAt = due + 180_000;
    const afterGap = await offer(gap, 10000, true, gapAt);
    await settleReplacement(gap, afterGap.code, gapAt, Date.parse("2027-03-28T00:33:00+02:00"));
    const [gapCount] = await db`SELECT count(*)::int AS matches FROM lab.grants g
      JOIN lab.orders o USING(order_id) WHERE o.student=${gap.owner.accountId}
      AND g.starts_at < ${new Date(gapAt)} AND g.ends_at > ${new Date(due)}`;
    expect(gapCount.matches).toBe(0);

    const main = await seed("buyer", true);
    const late = await seed("late");
    const changed = await seed("changed");
    const { owner } = main;
    await inspect(owner, "price");
    expect((await lesson.status(owner))?.lesson.open).toBe(false);
    const beforeStop = await offer(main, 10000, true);
    expect((await chooseRenewal(db, owner.accountId, main.anchor, instant,
      { type: "stop", seenSeq: 0, commandId: "stop-1302" })).outcome).toBe("stopped");
    const consentHistory = await contents(true);
    await denied(owner, accept(beforeStop.code));

    // A verified late message interrupts an outstanding offer before and after processing.
    const held = await offer(late, 10000, true);
    const extra = await signal(late, "paid");
    await inspect(late.owner, "wait");
    await denied(late.owner, accept(held.code));
    await denied(late.owner, request);
    await applyEvidence(extra, "review");
    await inspect(late.owner, "review");
    await denied(late.owner, accept(held.code));
    await denied(late.owner, request);
    const [original] = await db`
      SELECT replaced_by,paid_at FROM lab.orders WHERE order_id=${late.closed}
    `;
    expect(original).toMatchObject({ replaced_by: null, paid_at: null });

    // An expired code cannot be accepted. Nor can a live code replace a different order.
    const expired = await offer(changed, 10000, true);
    const later = expired.expires;
    await denied(changed.owner, accept(expired.code), "pro", later);
    const live = await offer(changed, 10000, true, later);
    const other = await makeMonthOrder(db, () => later).issue(changed.owner);
    if (!other) throw Error("MISSING_ALTERNATIVE");
    const store = makeOrderStore(db, () => later, t => t + 60_000);
    const alternate = await replacePersonalOrder(store, changed.owner, other.quoteId, changed.closed);
    if (!alternate || !("orderId" in alternate)) throw Error("MISSING_ALTERNATIVE_ORDER");
    hidden.add(other.quoteId);
    hidden.add(alternate.orderId);
    await denied(changed.owner, accept(live.code), "pro", later);
    await inspect(changed.owner, "price", null, alternate.retryUntilMs);
    await denied(changed.owner, request, "pro", alternate.retryUntilMs);

    // Formal request, no caller-selected renewal, buyer, quote, market, amount or clock.
    await denied(owner, { ...view, orderId: main.closed });
    await denied(owner, { ...request, renewalId: main.closed });
    await denied(owner, accept(main.oldQuote));
    const initial = await offer(main, 10000, false);
    await denied(late.owner, accept(initial.code));
    await denied(owner, accept(initial.code), "pro_plus");
    await denied({ ...owner, adult: false }, accept(initial.code));
    for (const invalid of [
      { type: "accept", code: initial.code },
      { ...accept(initial.code), confirmed: false },
      { ...accept(initial.code), amountMinor: 1 },
      { ...accept(initial.code), orderId: main.closed },
      { ...accept(initial.code), accountId: owner.accountId },
      { ...accept(initial.code), market: "EG" },
      { ...accept(initial.code), now: due },
      accept(initial.quoteId),
    ]) await denied(owner, invalid);

    const failures: string[] = [];
    const broken = new Proxy(db, { get() { throw Error("simulated " + main.closed); } });
    expect(await unchanged(() => send(owner, view, broken, "pro", due, failures))).toBeNull();
    expect(failures).toStrictEqual(["PLAN_READ_UNAVAILABLE"]);

    // A missing sale price invalidates an unaccepted offer, not the existence of the plan.
    await dropPrice();
    await inspect(owner, "price");
    await denied(owner, request);
    await denied(owner, accept(initial.code));
    const empty = actor("empty");
    await inspect(empty, "empty");
    expect((await lesson.status(empty))?.lesson.open).toBe(false);
    await denied(empty, view, "unknown");
    await restorePrice(1, 10000);
    const old = await offer(main, 10000, false);
    expect(old.code).not.toBe(initial.code);
    await denied(owner, accept(initial.code));
    await db`UPDATE lab.terms SET amount=12000,revision=2 WHERE product_id='pro' AND term='month'`;
    await denied(owner, accept(old.code));
    const current = await offer(main, 12000, false);
    await denied(owner, accept(old.code));

    await race(owner, current.code);
    expect(await unchanged(() => send(owner, accept(current.code)))).toStrictEqual(accepted);
    const back = await unchanged(() => readPlanReturn(db, owner, "pro", instant));
    if (!back?.open) throw Error("MISSING_MANUAL_ORDER");
    const manual = back.open.orderId;
    hidden.add(manual);
    expect(back.open.quoteId).toBe(current.quoteId);
    expect(back.lastPaidId).toBe(main.anchor);
    expect(manual).not.toBe(main.closed);
    await inspect(owner, "pay");
    const rows = await db`
      SELECT o.order_id,o.previous_paid_id,o.amount,o.anchor_order_id,o.paid_at,old.replaced_by,
             NOT EXISTS (SELECT 1 FROM lab.attempts a WHERE a.order_id=o.order_id) AS untouched
      FROM lab.orders o JOIN lab.orders old ON old.replaced_by=o.order_id
      WHERE old.order_id=${main.closed} AND o.buyer=${owner.accountId} AND o.student=o.buyer
    `;
    expect([...rows]).toEqual([{ order_id: manual, previous_paid_id: main.anchor, amount: 12000,
      anchor_order_id: null, paid_at: null, replaced_by: manual, untouched: true }]);

    // A purchase accepted while available retains its own price during the retry window.
    await dropPrice();
    await inspect(owner, "pay");
    expect((await lesson.status(owner))?.lesson.open).toBe(false);
    expect(await lesson.start(owner, manual)).toBe(true);
    const event = "manual-paid-1302";
    expect(await channel.save(manual, event)).toBe("saved");
    expect((await lesson.status(owner))?.lesson.open).toBe(false);
    expect(await channel.apply(event)).toBe("granted");
    const opened = await lesson.status(owner);
    expect(opened).toMatchObject({
      lesson: { open: true, untilMs: end, review: false },
      renewal: { state: "stopped", stopSaved: true, dueAtMs: null, mayHaveCharged: false },
    });
    await inspect(owner, "none", end);
    await unchanged(async () => {
      expect(await channel.save(manual, event)).toBe("duplicate");
      expect(await channel.apply(event)).toBe("granted");
    });
    const history = await db`
      SELECT o.order_id,t.attempt_id,x.amount,g.starts_at,g.ends_at
      FROM lab.orders o LEFT JOIN lab.attempts t USING(order_id)
      LEFT JOIN lab.allocations x USING(order_id) LEFT JOIN lab.grants g USING(order_id)
      WHERE o.student=${owner.accountId}
    `;
    expect(history).toHaveLength(3);
    expect(history).toEqual(expect.arrayContaining([
      { order_id: main.anchor, attempt_id: expect.any(String), amount: 10000,
        starts_at: new Date(start), ends_at: new Date(due) },
      { order_id: main.closed, attempt_id: main.attempt, amount: null, starts_at: null, ends_at: null },
      { order_id: manual, attempt_id: expect.any(String), amount: 12000,
        starts_at: new Date(due), ends_at: new Date(end) },
    ]));
    await restorePrice(2, 12000);
    const covered = await lesson.status(owner);
    expect(covered).toEqual(opened);
    await dropPrice();
    expect(await lesson.status(owner)).toEqual(covered);
    await inspect(owner, "none", end);
    await denied(owner, request);
    expect((await contents(true)) === consentHistory).toBe(true);
    await restorePrice(2, 12000);
  } finally {
    await db.end({ timeout: 2 });
  }
}, 60000);
