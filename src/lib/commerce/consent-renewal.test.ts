// @vitest-environment node
// Synthetic events, UTC instants and explicit Cairo endpoints. No payment provider.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import postgres from "postgres";
import { beforeAll, afterAll, expect, it } from "vitest";
import {
  acceptPersonalOrder, readOwnedOrder, replacePersonalOrder, purchaseAgain,
} from "./personal-order";
import { makeOrderStore } from "./personal-order-store";
import { claimRenewalDispatch } from "./dispatch";
import { seedAgreement, renewConsent, chooseRenewal, reserveRenewal, replaceAgreementAfterGap } from "./renewal-store";
import { readStatusSnapshot, resolveRenewalEvidence, resolveAgreementHistory, type AgreementHistoryRow } from "./renewal-snapshot";
import { readSubscriptionStatus } from "./renewal-status";
import { readPersonalCoverage } from "./personal-coverage";

const url = "postgres://postgres@127.0.0.1:55432/journey_test";
function connect() {
  if (process.env.DISPOSABLE_URL !== url) throw new Error("EXPECTED_DISPOSABLE_DB");
  return postgres(url, {
    max: 1, idle_timeout: 0, max_lifetime: 600, connect_timeout: 4,
    connection: { timezone: "UTC", statement_timeout: "9000" },
  });
}
type DB = ReturnType<typeof connect>;
async function session<T>(work: (db: DB) => Promise<T>) {
  const db = connect();
  try { return await work(db); } finally { await db.end({ timeout: 2 }); }
}
const actor = (i: number) => "buyer-" + i;
const user = (i: number) => ({ accountId: actor(i), adult: true });
const at = (value: string) => Date.parse(value + ":00+02:00"); // winter cases only
const iso = (ms: number) => new Date(ms).toISOString().replace(".000Z", "Z");
const jan = at("2027-01-31T00:30");
const feb = at("2027-02-28T00:30");
const mar = at("2027-03-31T00:30");
const early = at("2027-02-12T12:00");
const dbStore = (db: DB, ms: number) => makeOrderStore(db, () => ms, t => t + 60000);
const proof: string[] = [];
beforeAll(async () => {
  await session(async db => {
    for (const f of ["schema", "settlement", "read", "renewal", "interlock", "dispatch"]) {
      await db.unsafe(readFileSync("tests/fixtures/journey-" + f + ".sql", "utf8"));
    }
    await db.unsafe(`
      insert into lab.terms(product_id,plan,market,term,revision,currency,amount) values
        ('pro','pro','EG','month',1,'EGP',10000),
        ('pro_plus','pro_plus','EG','month',1,'EGP',10000);
      insert into lab.plan_lessons values ('pro','intro'),('pro_plus','intro');
    `);
  });
}, 20000);

async function quote(i: number, key: string, t: number, plan = "pro") {
  const q = "q-" + i + "-" + key;
  await session(db => db.unsafe(`insert into lab.quotes(
    product_id,plan,market,term,revision,currency,amount,quote_id,buyer,student,
    expires_at_ms,original_minor,issued_at_ms)
    select product_id,plan,market,term,revision,currency,amount,$1,$2,$2,
    $3::bigint,amount,$4::bigint from lab.terms where plan=$5 and term='month'`,
    [q, actor(i), t + 180000, t - 1000, plan]));
  return q;
}
const accept = (i: number, q: string, t: number) =>
  session(db => acceptPersonalOrder(dbStore(db,t), user(i), q));
const again = (i: number, q: string, id: string, t: number) =>
  session(db => purchaseAgain(dbStore(db,t), user(i), q, id));
function orderId(r: unknown) {
  expect(r).toMatchObject({ collection: "not_authorized", orderId: expect.any(String) });
  return (r as { orderId: string }).orderId;
}
const start = async (i: number, id: string, t: number) => {
  const rows = await session(db => db.unsafe(
    "select * from lab.start_attempt($1,$2,$3::timestamptz,true)", [actor(i),id,iso(t)]));
  expect(rows.length).toBeLessThanOrEqual(1);
  return rows[0] ?? null;
};
type Ref = { attemptId: string; capture: string };
async function begin(i: number, id: string, t: number): Promise<Ref> {
  const started = await start(i,id,t);
  expect(started).toMatchObject({current_id:id, action:"continue", attempt_id:expect.any(String)});
  const [row] = await session(db => db.unsafe(
    "select capture from lab.attempts where order_id=$1 and attempt_id=$2", [id,started!.attempt_id]));
  return {attemptId:started!.attempt_id, capture:row.capture};
}
async function save(key: string, ref: Ref, occurred: number, status = "paid") {
  const body = {...ref,amount:10000,currency:"EGP",occurredAt:iso(occurred),status};
  return session(async db => (await db.unsafe(
    "select lab.save_event($1,$2::jsonb,$3::timestamptz,true,'fake','merchant1','isolated') saved",
    [key,db.json(body),iso(occurred+1000)]))[0].saved);
}
const apply = (key: string, activated: number) => session(async db =>
  (await db.unsafe("select lab.apply_event($1,$2::timestamptz) result",
    [key,iso(activated)]))[0].result);
async function pay(i: number, id: string, paid: number, activated = paid + 2000) {
  const ref = await begin(i,id,paid-1000);
  const key = "paid-" + id;
  expect(await save(key,ref,paid)).toBe("saved");
  expect(await apply(key,activated)).toBe("granted");
  if (i >= 124101) await renewalOffer(i, consentId(id));
  return {id,ref,key,paid};
}
async function first(i: number, activated = jan) {
  const q = await quote(i,"first",activated-6000);
  const id = orderId(await accept(i,q,activated-5000));
  return {...await pay(i,id,activated-2000,activated),q};
}
async function additional(i: number, previous: string, t: number, key = "second") {
  const q = await quote(i,key,t);
  return { id:orderId(await again(i,q,previous,t)), q };
}
async function counts(i: number) {
  return session(async db => (await db.unsafe(`select count(distinct o.order_id)::int orders,
      count(distinct a.attempt_id)::int attempts, count(distinct g.order_id)::int grants,
      count(distinct p.order_id)::int payments
    from lab.orders o left join lab.attempts a using(order_id)
    left join lab.grants g using(order_id) left join lab.allocations p using(order_id)
    where o.student=$1`,[actor(i)]))[0]);
}
async function period(id: string, from: number, to: number) {
  const rows = await session(db => db.unsafe(
    "select starts_at,ends_at from lab.grants where order_id=$1", [id]));
  expect(rows).toHaveLength(1);
  expect(rows[0].starts_at.getTime()).toBe(from);
  expect(rows[0].ends_at.getTime()).toBe(to);
}

async function view(i: number, id: string, t: number, lesson = "intro") {
  const rows = await session(db => db.unsafe(
    "select * from lab.read_order($1,$2,$3,$4::timestamptz)", [actor(i),id,lesson,iso(t)]));
  const grants = await session(db => db.unsafe(
    "select * from lab.read_grants($1,$2,$3)", [actor(i),id,lesson]));
  expect(rows.length).toBeLessThanOrEqual(1);
  if (!rows.length) { expect(grants).toHaveLength(0); return null; }
  const r = rows[0];
  const scope = {studentId:actor(i),planId:r.plan,lessonScope:lesson};
  const access = readPersonalCoverage(scope, grants.map(g => ({
    studentId:g.student,planId:g.plan,lessonScope:g.lesson,grantId:g.order_id,
    startsAtMs:g.starts_at.getTime(),endsAtMs:g.ends_at.getTime(),status:"valid" as const,
  })),t);
  expect(access.needsReview).toBe(false);
  expect(r.covered).toBe(access.covered);
  expect(r.access_until?.getTime() ?? null).toBe(access.accessUntilMs);
  return {...r, until:access.accessUntilMs};
}
it("keeps access through decline, wait and duplicate confirmations of an early purchase", async () => {
  const a = await first(1);
  await period(a.id,jan,feb);
  expect(await view(1,a.id,early)).toMatchObject({
    action:"none",current_id:null,can_purchase_again:true,covered:true,until:feb});
  expect(await view(2,a.id,early)).toBeNull();
  expect(await view(1,a.id,early,"outside")).toBeNull();
  expect(await start(2,a.id,early)).toBeNull();
  const plus = await quote(1,"other",early,"pro_plus");
  expect(await again(1,plus,a.id,early)).toBeNull();
  expect(await counts(1)).toMatchObject({orders:1,attempts:1,grants:1,payments:1});
  const b = await additional(1,a.id,early);
  expect(await view(1,b.id,early)).toMatchObject({
    action:"pay",current_id:b.id,can_purchase_again:false,covered:true,until:feb});
  expect(await start(1,a.id,early)).toMatchObject({attempt_id:null});
  const ref = await begin(1,b.id,early+1000);
  expect(await save("decline",ref,early+2000,"failed")).toBe("saved");
  expect(await apply("decline",early+4000)).toBe("failed");
  expect(await view(1,b.id,early+5000)).toMatchObject({
    action:"continue",declined:true,covered:true,until:feb});
  expect(await start(1,b.id,early+5000)).toMatchObject({attempt_id:null,action:"continue"});
  const t = early+6000;
  for (const k of ["ok1","ok2"]) expect(await save(k,ref,t)).toBe("saved");
  expect(await view(1,b.id,t+1500)).toMatchObject({action:"wait",covered:true,until:feb});
  const outcomes = await contend(1,()=>apply("ok1",t+2000),()=>apply("ok2",t+2000));
  expect([...outcomes].sort()).toEqual(["duplicate","granted"]);
  expect(await apply("ok1",t+3000)).toBe(outcomes[0]);
  await period(b.id,feb,mar);
  for (const when of [t+4000,feb-1,feb,mar-1]) {
    expect(await view(1,b.id,when)).toMatchObject({
      action:"none",current_id:null,covered:true,until:mar,can_purchase_again:true});
  }
  expect(await view(1,b.id,mar)).toMatchObject({covered:false,until:null});
  expect(await counts(1)).toMatchObject({orders:2,attempts:2,grants:2,payments:2});
  proof.push("1|2027-02-28T00:30|2027-03-31T00:30");
},25000);

it("starts a fresh month on explicit purchase after a gap and preserves the gap", async () => {
  const a = await first(2);
  const activated = at("2027-03-05T12:00"), end = at("2027-04-05T12:00");
  expect(await view(2,a.id,feb)).toMatchObject({action:"none",covered:false,can_purchase_again:true});
  expect(await counts(2)).toMatchObject({orders:1,attempts:1});
  const b = await additional(2,a.id,activated-5000);
  expect(await view(2,b.id,activated-4000)).toMatchObject({action:"pay",covered:false});
  await pay(2,b.id,activated-2000);
  await period(b.id,activated,end);
  expect(await view(2,a.id,activated-1)).toMatchObject({covered:false});
  expect(await view(2,b.id,activated)).toMatchObject({covered:true,until:end});
  expect(await view(2,b.id,end)).toMatchObject({covered:false});
  proof.push("2|2027-03-05T12:00|2027-04-05T12:00");
},20000);

it("preserves a promised January month through delayed activation and resets the next anchor", async () => {
  const a = await first(3,at("2026-12-20T12:00"));
  const due = at("2027-01-20T12:00"), paid = at("2027-01-14T12:00");
  const opened = at("2027-02-04T12:00");
  const keep = at("2027-03-07T12:00"), next = at("2027-04-07T12:00");
  await period(a.id,at("2026-12-20T12:00"),due);
  const b = await additional(3,a.id,paid-4000);
  const ref = await begin(3,b.id,paid-1000);
  expect(await save("promised",ref,paid)).toBe("saved");
  expect(await view(3,b.id,due)).toMatchObject({action:"wait",covered:false});
  expect(await apply("promised",opened)).toBe("granted");
  await period(b.id,opened,keep);
  expect(await view(3,b.id,opened)).toMatchObject({covered:true,until:keep,paid_at:new Date(paid)});
  const c = await additional(3,b.id,early,"third");
  await pay(3,c.id,early+3000);
  await period(c.id,keep,next);
  expect(await view(3,c.id,keep)).toMatchObject({covered:true,until:next});
  proof.push("3|2027-03-07T12:00|2027-04-07T12:00");
},20000);

// Both independent database connections must be waiting for this student/plan
// before either proceeds. Merely constructing two Promises would not prove a race.
async function contend<A,B>(i: number, left: () => Promise<A>, right: () => Promise<B>) {
  const gate = connect();
  let pair: Promise<[A,B]> | undefined;
  try {
    await gate.unsafe("begin");
    await gate.unsafe("select pg_advisory_xact_lock(hashtext($1),hashtext('pro'))",[actor(i)]);
    pair = Promise.all([left(),right()]);
    void pair.catch(()=>undefined);
    const until = Date.now() + 5000;
    let waiting = 0;
    while (waiting < 2 && Date.now() < until) {
      const [row] = await gate.unsafe(`select count(distinct w.pid)::int n
        from pg_locks g join pg_locks w using (locktype,database,classid,objid,objsubid)
        where g.pid=pg_backend_pid() and g.locktype='advisory' and g.granted and not w.granted`);
      waiting = row.n;
      if (waiting < 2) await new Promise<void>(resolve => setTimeout(resolve,20));
    }
    await gate.unsafe("commit");
    const result = await pair;
    expect(waiting).toBe(2);
    return result;
  } finally { await gate.end({timeout:2}); }
}
it("serializes two offers, preserves the replacement link and rejects a stale tab", async () => {
  const a = await first(4);
  const one = await quote(4,"left",early), two = await quote(4,"right",early);
  const pair = await contend(4,()=>again(4,one,a.id,early),()=>again(4,two,a.id,early));
  const orders = pair.filter(r=>r && "orderId" in r);
  expect(orders).toHaveLength(1);
  const pending = orderId(orders[0]);
  expect(pair).toContainEqual(expect.objectContaining({reasonCode:"blocked",existingOrderId:pending}));
  expect(await counts(4)).toMatchObject({orders:2,payments:1,attempts:1});
  const t = early+62000;
  expect(await view(4,pending,t)).toMatchObject({action:"price",covered:true,until:feb});
  const q = await quote(4,"replacement",t);
  const r = await session(db=>replacePersonalOrder(dbStore(db,t),user(4),q,pending));
  const paid = orderId(r);
  expect(r).toMatchObject({previousPaidId:a.id});
  await pay(4,paid,t+3000);
  const next = await quote(4,"third",t+7000);
  expect(await again(4,next,a.id,t+7000)).toMatchObject({reasonCode:"changed_order"});
  expect(await accept(4,next,t+7000)).toMatchObject({reasonCode:"blocked"});
  expect(await accept(4,q,t+7000)).toMatchObject({orderId:paid,paidAtMs:t+3000});
  const c = orderId(await again(4,next,paid,t+8000));
  expect(await session(db=>readOwnedOrder(dbStore(db,t+9000),user(4),pending)))
    .toEqual({reason:"replaced",replacementOrderId:paid});
  expect(await view(4,pending,t+9000)).toMatchObject({
    order_id:paid,current_id:c,previous_paid_id:a.id,covered:true,until:mar});
  expect(await accept(4,a.q,t+9000)).toMatchObject({orderId:a.id,paidAtMs:a.paid});
  expect(await start(4,paid,t+9000)).toMatchObject({attempt_id:null,current_id:c});
  expect(await counts(4)).toMatchObject({orders:4,attempts:2,payments:2,grants:2});
  proof.push("4|one-pending|exact-replacement");
},25000);

it("blocks a second collection under review and honors a valid payment already in flight", async () => {
  const a = await first(5), q = await quote(5,"offer",early);
  expect(await save(a.key,a.ref,early,"failed")).toBe("conflict");
  expect(await view(5,a.id,early+2000)).toMatchObject({
    under_review:true,action:"review",covered:true,until:feb,can_purchase_again:false});
  expect(await again(5,q,a.id,early+2000)).toMatchObject({reasonCode:"blocked"});
  expect(await start(5,a.id,early+2000)).toMatchObject({attempt_id:null});
  expect(await counts(5)).toMatchObject({orders:1,attempts:1,payments:1,grants:1});
  const stopped = await first(52), pending = await additional(52,stopped.id,early);
  expect(await save(stopped.key,stopped.ref,early+1000,"failed")).toBe("conflict");
  expect(await start(52,pending.id,early+3000)).toMatchObject({action:"review",attempt_id:null});
  expect(await counts(52)).toMatchObject({orders:2,attempts:1,payments:1,grants:1});
  const x = await first(51), y = await additional(51,x.id,early);
  const ref = await begin(51,y.id,early+1000);
  expect(await save(x.key,x.ref,early+2000,"failed")).toBe("conflict");
  expect(await start(51,y.id,early+4000)).toMatchObject({action:"review",attempt_id:null});
  expect(await view(51,y.id,early+4000)).toMatchObject({covered:true,until:feb,under_review:true});
  expect(await save("inflight",ref,early+5000)).toBe("saved");
  expect(await apply("inflight",early+7000)).toBe("granted");
  expect(await view(51,y.id,early+8000)).toMatchObject({
    covered:true,until:mar,under_review:true,can_purchase_again:false});
  expect(await counts(51)).toMatchObject({orders:2,attempts:2,payments:2,grants:2});
  proof.push("5|blocked|honored-inflight");
},25000);

it("serializes settlement with another purchase and rejects a direct fork in the paid chain", async () => {
  const a = await first(6), b = await additional(6,a.id,early);
  const ref = await begin(6,b.id,early+1000);
  const t = early+6000;
  const q = await quote(6,"third",t);
  expect(await save("old-pending",a.ref,a.paid)).toBe("saved");
  expect(await view(6,b.id,t-2000)).toMatchObject({covered:true,action:"wait",until:feb});
  expect(await apply("old-pending",t-2000)).toBe("duplicate");
  expect(await save("second",ref,t-2000)).toBe("saved");
  const [settled, stale] = await contend(6,()=>apply("second",t),()=>again(6,q,a.id,t));
  expect(settled).toBe("granted");
  expect(stale).toMatchObject({reasonCode:expect.stringMatching(/^(blocked|changed_order)$/)});
  expect(await view(6,b.id,t+1000)).toMatchObject({covered:true,until:mar,current_id:null});
  async function direct(previous: string | null) {
    return session(db=>db.unsafe(`insert into lab.orders
      (product_id,plan,market,term,revision,currency,amount,quote_id,buyer,student,
       expires_at_ms,original_minor,issued_at_ms,accepted_at_ms,retry_until_ms,previous_paid_id)
      select product_id,plan,market,term,revision,currency,amount,quote_id,buyer,student,
       expires_at_ms,original_minor,issued_at_ms,$1::bigint,$2::bigint,$3
      from lab.quotes where quote_id=$4`,[t,t+60000,previous,q]));
  }
  for (const staleId of [a.id,null]) {
    await expect(direct(staleId)).rejects.toMatchObject({code:"23505",constraint_name:"one_purchase_per_predecessor"});
  }
  expect(await counts(6)).toMatchObject({orders:2,attempts:2,payments:2,grants:2});
  proof.push("6|serialized|no-fork");
},25000);

it("keeps the Cairo anchor through a short month, summer time and a leap year", async () => {
  const check = await session(db=>db.unsafe(`select
    to_char('2027-04-29T22:30:00Z'::timestamptz at time zone 'Africa/Cairo','YYYY-MM-DD HH24:MI') observed,
    to_char('2027-05-30T21:30:00Z'::timestamptz at time zone 'Africa/Cairo','YYYY-MM-DD HH24:MI') summer`));
  expect(check[0], "Check test environment Cairo timezone data before assessing the month rule")
    .toMatchObject({observed:"2027-04-30 01:30",summer:"2027-05-31 00:30"});
  const rows = await session(db=>db.unsafe(`select n, lab.cairo_month_end($1::timestamptz,n) endpoint
    from (values(1),(2),(3),(4),(13)) as months(n) order by n`,[iso(jan)]));
  expect(rows.map(r=>r.endpoint.getTime())).toEqual([
    feb,mar,Date.parse("2027-04-30T01:30:00+03:00"),
    Date.parse("2027-05-31T00:30:00+03:00"),at("2028-02-29T00:30"),
  ]);
  proof.push("7|Cairo|short-dst-leap");
});
afterAll(()=>{
  if (proof.length===7) {
    writeFileSync(join(process.env.HOME!,"renewal-proof.json"),JSON.stringify(proof.sort()),{flag:"wx"});
  }
});

// Additive tests below a byte-identical, reviewed renewal suite.
import { estimatePersonalOrder, type Intent } from "./personal-order";
const checks: string[] = [];
const addAfter = (id: string): Intent => ({ kind: "again", expectedPaidOrderId:id });
const forecast = (i:number,q:string,t:number,intent?: Intent) =>
  session(db=>estimatePersonalOrder(dbStore(db,t),user(i),q,intent));

async function paidNow(i: number, id:string, t:number, amount=10000) {
  const ref = await begin(i,id,t);
  const body = {...ref, amount, currency:"EGP", occurredAt:iso(t), status:"paid"};
  const key = "instant-"+id;
  await session(async db => {
    const [r] = await db.unsafe(
      "select lab.save_event($1,$2::jsonb,$3::timestamptz,true,'fake','merchant1','isolated') saved",
      [key,db.json(body),iso(t)]);
    expect(r.saved).toBe("saved");
  });
  expect(await apply(key,t)).toBe("granted");
}
async function compare(i:number, t:number, expectedFrom:number, expectedEnd:number,
                       previous?:string, yearly=false) {
  let q: string;
  if (yearly) {
    q="annual-"+i;
    await session(async db=>{
      await db.unsafe("insert into lab.terms values ('pro','pro','EG','year',1,'EGP',110000)");
      await db.unsafe(`insert into lab.quotes
         (product_id,plan,market,term,revision,currency,amount,quote_id,buyer,student,
          expires_at_ms,original_minor,issued_at_ms)
        select product_id,plan,market,term,revision,currency,amount,$1,$2,$2,$3,amount,$4
        from lab.terms where plan='pro' and term='year'`,[q,actor(i),t+180000,t-1000]);
    });
  } else q = await quote(i,"forecast",t);
  const est = await forecast(i,q,t,previous?addAfter(previous):undefined);
  expect(est).toEqual({
    kind:"estimate",basis:expectedFrom>t?"after_balance":"from_availability",
    plan:"pro",interval:yearly?"year":"month",market:"EG",currency:"EGP",amountMinor:yearly?110000:10000,
    startsAtMs:expectedFrom,endsAtMs:expectedEnd,calculatedAtMs:t,expiresAtMs:t+180000,timeZone:"Africa/Cairo"
  });
  const id = orderId(previous?await again(i,q,previous,t):await accept(i,q,t));
  await paidNow(i,id,t,yearly?110000:10000);
  await period(id,expectedFrom,expectedEnd);
  expect(await view(i,id,t)).toMatchObject({covered:true,until:expectedEnd,amount:yearly?110000:10000});
}
it("matches a current quote against the actual grant for five calendar situations",async()=>{
  await compare(101,jan,jan,feb);
  await compare(102,jan,jan,at("2028-01-31T00:30"),undefined,true);
  await compare(103,early,feb,mar,(await first(103)).id);
  const gap = at("2027-03-05T12:00");
  await compare(104,gap,gap,at("2027-04-05T12:00"),(await first(104)).id);
  const a = await first(105,at("2026-12-20T12:00"));
  const paid = at("2027-01-14T12:00");
  const b = await additional(105,a.id,paid-4000);
  await pay(105,b.id,paid,at("2027-02-04T12:00"));
  await compare(105,early,at("2027-03-07T12:00"),at("2027-04-07T12:00"),b.id);
  checks.push("1|five-matches");
},30000);

it("distinguishes a future extension from access starting on delayed confirmation",async()=>{
  const a = await first(106), q = await quote(106,"later",early);
  const f = await forecast(106,q,early,addAfter(a.id));
  expect(f).toMatchObject({basis:"after_balance",startsAtMs:feb,endsAtMs:mar});
  const id = orderId(await again(106,q,a.id,early));
  await pay(106,id,early+3000,early+86400000);
  await period(id,feb,mar);
  const b = await first(107), next = await quote(107,"edge",feb-30000);
  expect(await forecast(107,next,feb-30000,addAfter(b.id))).toMatchObject({
    basis:"after_balance",startsAtMs:feb,endsAtMs:mar});
  expect(await forecast(107,next,feb+1000,addAfter(b.id))).toMatchObject({
    basis:"from_availability",startsAtMs:feb+1000,endsAtMs:at("2027-03-28T00:30")+1000});
  const current = orderId(await again(107,next,b.id,feb+1000));
  await pay(107,current,feb+3000,feb+86400000);
  await period(current,at("2027-03-01T00:30"),at("2027-04-01T00:30"));
  checks.push("2|availability-shift");
},22000);

it("returns only a reason for changed, unowned, expired, used, waiting or reviewed quotes",async()=>{
  const q = await quote(108,"fresh",early);
  expect(await forecast(109,q,early)).toEqual({reason:"unavailable"});
  expect(await forecast(109,"missing",early)).toEqual({reason:"unavailable"});
  expect(await forecast(108,q,early+180000)).toEqual({reason:"expired"});
  const a = await first(110), other = await quote(110,"other",early);
  expect(await forecast(110,a.q,early)).toEqual({reason:"already_accepted"});
  expect(await forecast(110,other,early,addAfter("wrong"))).toEqual({reason:"changed_order"});
  const b = await additional(110,a.id,early);
  expect(await forecast(110,other,early,addAfter(a.id))).toEqual({reason:"pending_order"});
  expect(await forecast(110,other,early+62000,{kind:"replace",expectedOrderId:b.id}))
    .toMatchObject({kind:"estimate",basis:"after_balance",startsAtMs:feb,endsAtMs:mar});
  expect(await save("delay-for-estimate",a.ref,a.paid)).toBe("saved");
  expect(await forecast(110,other,early+63000,addAfter(a.id))).toEqual({reason:"wait"});
  expect(await save(a.key,a.ref,early+64000,"failed")).toBe("conflict");
  expect(await forecast(110,other,early+66000,addAfter(a.id))).toEqual({reason:"review"});
  const offer = await quote(111,"revision",early,"pro_plus");
  expect(await forecast(111,offer,early)).toMatchObject({kind:"estimate",amountMinor:10000});
  await session(db=>db.unsafe("update lab.terms set amount=11500,revision=2 where plan='pro_plus'"));
  expect(await forecast(111,offer,early+1000)).toEqual({reason:"price_changed"});
  expect(await accept(111,offer,early+1000)).toBeNull();
  expect(await counts(111)).toMatchObject({orders:0,attempts:0,payments:0,grants:0});
  checks.push("3|reject-without-dates");
},25000);

async function contents() {
  return session(async db=>{
    const all: Record<string,unknown> = {};
    const tables = await db.unsafe("select tablename from pg_tables where schemaname='lab' order by tablename");
    expect(tables.length).toBeGreaterThanOrEqual(9);
    for (const {tablename} of tables) {
      if(!/^[a-z_]+$/.test(tablename)) throw new Error("UNEXPECTED_TABLE");
      all[tablename] = await db.unsafe("select to_jsonb(t)::text as item from lab."+tablename+" t order by 1")
        .then(rows=>rows.map(r=>r.item));
    }
    return all;
  });
}
it("uses one read-only snapshot without waiting for the purchase slot",async()=>{
  const a=await first(112),q=await quote(112,"snapshot",early);
  const prev = await contents();
  await session(async gate=>{
    await gate.unsafe("begin");
    try {
      await gate.unsafe("select pg_advisory_xact_lock(hashtext($1),hashtext('pro'))",[actor(112)]);
      await gate.unsafe("select * from lab.orders where order_id=$1 for update",[a.id]);
      const f=await forecast(112,q,early,addAfter(a.id));
      expect(f).toMatchObject({kind:"estimate",startsAtMs:feb,endsAtMs:mar});
    } finally { await gate.unsafe("rollback"); }
  });
  await session(async db=>{
    let seen = false;
    const guarded = new Proxy(db,{get(target,k,receiver) {
      if(k!=="begin")return Reflect.get(target,k,receiver);
      return (mode:string, work:(tx:any)=>Promise<unknown>)=>db.begin(mode,async tx=>{
        const [flags]=await tx.unsafe(`select current_setting('transaction_isolation') iso,
          current_setting('transaction_read_only') ro`);
        expect(flags).toMatchObject({iso:"repeatable read",ro:"on"});
        await work(tx);
        seen=true;
        await tx.unsafe("update lab.orders set paid_at=paid_at where false");
        return true;
      });
    }});
    await expect(estimatePersonalOrder(dbStore(guarded,early),user(112),q,addAfter(a.id)))
      .rejects.toMatchObject({code:"25006"});
    expect(seen).toBe(true);
  });
  expect(await contents()).toEqual(prev);
  checks.push("4|read-only-snapshot");
},25000);

it("rechecks both the pending order and the most recent paid order after preview",async()=>{
  const a = await first(113),q=await quote(113,"one",early);
  expect(await forecast(113,q,early,addAfter(a.id))).toMatchObject({kind:"estimate"});
  const b=await additional(113,a.id,early+1000,"two");
  expect(await again(113,q,a.id,early+2000)).toMatchObject({reasonCode:"blocked"});
  await pay(113,b.id,early+4000);
  expect(await again(113,q,a.id,early+7000)).toMatchObject({reasonCode:"changed_order"});
  expect(await counts(113)).toMatchObject({orders:2,attempts:2,payments:2,grants:2});
  const qa = await quote(114,"one",early),qb = await quote(114,"two",early);
  expect(await forecast(114,qa,early)).toMatchObject({kind:"estimate"});
  const id=orderId(await accept(114,qb,early+1000));
  expect(await accept(114,qa,early+2000)).toMatchObject({reasonCode:"blocked"});
  expect(orderId(await accept(114,qb,early+2000))).toBe(id);
  expect(await counts(114)).toMatchObject({orders:1,attempts:0,payments:0,grants:0});
  checks.push("5|stale-tab-blocked");
},22000);

it("rolls back a paid marker or allocation without complete evidence",async()=>{
  const q=await quote(115,"guard",early),id=orderId(await accept(115,q,early));
  const ref=await begin(115,id,early+1000);
  expect(await save("incomplete",ref,early+2000)).toBe("saved");
  const prev=await contents();
  await expect(session(db=>db.unsafe("update lab.orders set paid_at=$1::timestamptz where order_id=$2",
    [iso(early+2000),id]))).rejects.toThrow("ORDER_PAYMENT_EVIDENCE_MISSING");
  await expect(session(db=>db.unsafe(`insert into lab.allocations
    (order_id,event_id,provider,merchant,environment,capture,amount,currency,occurred_at)
    select order_id,'incomplete',provider,merchant,environment,capture,10000,'EGP',$1::timestamptz
    from lab.attempts where attempt_id=$2`,[iso(early+2000),ref.attemptId])))
    .rejects.toThrow("INCOMPLETE_SETTLEMENT");
  expect(await contents()).toEqual(prev);
  expect(await apply("incomplete",early+4000)).toBe("granted");
  checks.push("6|incomplete-rolled-back");
},22000);
afterAll(()=>{
  if(checks.length===6)writeFileSync(join(process.env.HOME!,"forecast-proof.json"),JSON.stringify(checks.sort()),{flag:"wx"});
});

import { previewPendingOrder, type OrderStore } from "./personal-order";
const returned: string[] = [];
const revisit = (i:number, q:string, id:string, t:number) =>
  session(db=>previewPendingOrder(dbStore(db,t),user(i),q,id));

it("shows the saved price until the exclusive retry limit, independent of catalog or expired quote",async()=>{
  const q=await quote(116,"late",early,"pro_plus");
  const accepted=early+170000, limit=accepted+60000;
  const order=await accept(116,q,accepted);
  const id=orderId(order);
  if(!order || !("amountMinor" in order))throw new Error("ORDER_NOT_SAVED");
  const show=(t:number)=>({
    kind:"pending_estimate",basis:"from_availability",calculatedAtMs:t,
    startsAtMs:t,endsAtMs:at("2027-03-12T12:00")+(t-early),timeZone:"Africa/Cairo",
    retryUntilMs:limit,plan:"pro_plus",interval:"month",market:"EG",
    currency:"EGP",amountMinor:order.amountMinor,
  });
  expect(await revisit(116,q,id,accepted)).toEqual(show(accepted));
  const [original]=await session(db=>db.unsafe(
    "select * from lab.terms where plan='pro_plus' and market='EG' and term='month'"));
  expect(original.amount).toBe(order.amountMinor);
  try {
    await session(db=>db.unsafe("update lab.terms set amount=amount+800, revision=revision+1 where plan='pro_plus' and market='EG' and term='month'"));
    const before=await contents();
    expect(await forecast(116,q,early+200000)).toEqual({reason:"already_accepted"});
    expect(await revisit(116,q,id,early+200000)).toEqual(show(early+200000));
    expect(await contents()).toEqual(before);
    await session(db=>db.unsafe("delete from lab.terms where plan='pro_plus' and market='EG' and term='month'"));
    const absent=await contents();
    expect(await revisit(116,q,id,limit-1)).toEqual(show(limit-1));
    expect(await revisit(116,q,id,limit)).toEqual({reason:"price"});
    expect(await contents()).toEqual(absent);
  } finally {
    await session(db=>db.unsafe(`insert into lab.terms(product_id,plan,market,term,revision,currency,amount)
      values ($1,$2,$3,$4,$5,$6,$7) on conflict(product_id,market,term)
      do update set amount=excluded.amount, revision=excluded.revision`,
      [original.product_id,original.plan,original.market,original.term,original.revision,original.currency,original.amount]));
  }
  expect(await counts(116)).toEqual({orders:1,payments:0,attempts:0,grants:0});
  returned.push("1|held-price");
},24000);

it("resumes only the exact renewal and requires explicit replacement without a new charge",async()=>{
  const a=await first(117), b=await additional(117,a.id,early);
  const other=await quote(117,"instead",early);
  const t=early+60000, before=await contents();
  expect(await forecast(117,b.q,t-1,addAfter(a.id))).toEqual({reason:"already_accepted"});
  expect(await revisit(117,b.q,b.id,t-1)).toEqual({
    kind:"pending_estimate", plan:"pro",market:"EG",interval:"month",currency:"EGP",amountMinor:10000,
    basis:"after_balance",startsAtMs:feb,endsAtMs:mar,calculatedAtMs:t-1,retryUntilMs:t,timeZone:"Africa/Cairo",
  });
  expect(await revisit(117,b.q,b.id,t)).toEqual({reason:"price"});
  expect(await revisit(117,other,b.id,t)).toEqual({reason:"unavailable"});
  expect(await again(117,other,a.id,t)).toEqual({
    reason:"review_open_order",existingOrderId:b.id,action:"price",reasonCode:"needs_replacement",
  });
  expect(await contents()).toEqual(before);
  const replacement=orderId(await session(db=>replacePersonalOrder(dbStore(db,t+1000),user(117),other,b.id)));
  expect(await revisit(117,b.q,b.id,t+2000)).toEqual({reason:"replaced"});
  expect(await revisit(117,b.q,replacement,t+2000)).toEqual({reason:"unavailable"});
  expect(await revisit(117,other,replacement,t+2000)).toMatchObject({kind:"pending_estimate"});
  expect(await counts(117)).toEqual({orders:3,payments:1,attempts:1,grants:1});
  returned.push("2|explicit-replacement");
},24000);

it("does not leak dates or invite another charge after an attempt has started",async()=>{
  const a=await first(118), b=await additional(118,a.id,early);
  const prev=await contents();
  const denied={reason:"unavailable"};
  expect(await revisit(119,b.q,b.id,early)).toEqual(denied);
  expect(await revisit(119,"unknown",b.id,early)).toEqual(denied);
  expect(await revisit(118,b.q,a.id,early)).toEqual(denied);
  expect(await session(db=>previewPendingOrder(dbStore(db,early),{...user(118),adult:false},b.q,b.id))).toEqual(denied);
  expect(await revisit(118,a.q,a.id,early)).toEqual({reason:"paid"});
  expect(await contents()).toEqual(prev);
  const ref=await begin(118,b.id,early+1000);
  expect(await revisit(118,b.q,b.id,early+2000)).toEqual({reason:"continue"});
  expect(await save("pending-return-118",ref,early+3000)).toBe("saved");
  expect(await revisit(118,b.q,b.id,early+5000)).toEqual({reason:"wait"});
  expect(await save(a.key,a.ref,early+6000,"failed")).toBe("conflict");
  expect(await revisit(118,b.q,b.id,early+8000)).toEqual({reason:"review"});
  expect(await counts(118)).toEqual({orders:2,attempts:2,payments:1,grants:1});
  returned.push("3|no-second-charge");
},24000);

it("routes a missing matching period to review from both read paths without touching data",async()=>{
  const a=await first(120), fresh=await quote(120,"missing-period",early);
  let calls=0;
  const noPeriod=(store:OrderStore):OrderStore=>({
    ...store,
    withEstimate(owner,q,work){
      return store.withEstimate(owner,q,ctx=>work({...ctx,period:async()=>{calls++;return null;}}));
    },
  });
  const initial=await contents();
  await session(async db=>{
    const store=noPeriod(dbStore(db,early));
    expect(await estimatePersonalOrder(store,user(120),fresh,addAfter(a.id))).toEqual({reason:"review"});
  });
  expect(await contents()).toEqual(initial);
  const b=await additional(120,a.id,early), before=await contents();
  await session(async db=>{
    const store=noPeriod(dbStore(db,early+1000));
    expect(await previewPendingOrder(store,user(120),b.q,b.id)).toEqual({reason:"review"});
  });
  expect(calls).toBe(2);
  expect(await contents()).toEqual(before);
  returned.push("4|period-review");
},24000);
afterAll(()=>{
  if(returned.length===4)writeFileSync(join(process.env.HOME!,"return-proof.json"),JSON.stringify(returned.sort()),{flag:"wx"});
});

it("blocks a new attempt before a mismatched predecessor can charge and keeps the valid lesson", async () => {
  const a = await first(121);
  const b = await additional(121,a.id,early);
  const next = await quote(121,"third-before-evidence",early+1000);
  const now = early+5000;
  const valid = {action:"pay",current_id:b.id,covered:true,until:feb};
  expect(await view(121,b.id,now)).toMatchObject(valid);
  const before = await contents();
  let forced = false;
  await expect(session(db => db.begin("isolation level read committed", async tx => {
    // Simulate the gap before the deferred evidence check. Never commit this transaction.
    const actorId = actor(121);
    const marked = await tx.unsafe(
      "update lab.orders set paid_at=$1::timestamptz where order_id=$2 returning order_id",
      [iso(early+1000),b.id]);
    expect(marked).toHaveLength(1);
    const [third] = await tx.unsafe(`insert into lab.orders
      (product_id,plan,market,term,revision,currency,amount,quote_id,buyer,student,
       expires_at_ms,original_minor,issued_at_ms,accepted_at_ms,retry_until_ms,previous_paid_id)
      select product_id,plan,market,term,revision,currency,amount,quote_id,buyer,student,
       expires_at_ms,original_minor,issued_at_ms,$1::bigint,$2::bigint,$3
      from lab.quotes where quote_id=$4 returning order_id`,
      [early+2000,early+62000,b.id,next]);
    const id = third.order_id;
    const [status] = await tx.unsafe(`
      with relevant as (
        select x.* from lab.attempts x join lab.orders p using(order_id)
        where p.student=$1 and p.plan='pro'
      )
      select o.previous_paid_id,
        (select g.order_id from lab.last_grant($1,'pro') g) last_id,
        (o.accepted_at_ms <= $3::bigint and o.retry_until_ms > $3::bigint
          and o.paid_at is null and o.replaced_by is null) eligible,
        (select count(*)::int from relevant) attempts,
        not exists (select from relevant where order_id=o.order_id) clean,
        not exists (select from lab.allocations where order_id=o.order_id) unpaid,
        not exists (select from lab.events e join relevant using(attempt_id)
          where e.outcome in ('pending','review')) clear_events,
        not exists (select from lab.conflicts join relevant using(attempt_id)) clear_conflicts
      from lab.orders o where o.student=$1 and o.plan='pro' and o.order_id=$2`,
      [actorId,id,now]);
    expect(status).toEqual({previous_paid_id:b.id,last_id:a.id,eligible:true,
      attempts:1,clean:true,unpaid:true,clear_events:true,clear_conflicts:true});
    const [result] = await tx.unsafe(
      "select * from lab.start_attempt($1,$2,$3::timestamptz,true)",[actorId,id,iso(now)]);
    expect(result).toMatchObject({attempt_id:null,current_id:id,action:"review",under_review:true});
    const [check] = await tx.unsafe(`
      select count(*)::int n, count(*) filter(where order_id=$1)::int extra
      from lab.attempts where started_by=$2`,[id,actorId]);
    expect(check).toEqual({n:1,extra:0});
    const [lesson] = await tx.unsafe(
      "select * from lab.read_order($1,$2,'intro',$3::timestamptz)",[actorId,id,iso(now)]);
    expect(lesson).toMatchObject({current_id:id,action:"review",under_review:true,
      covered:true,access_until:new Date(feb),can_purchase_again:false});
    forced = true;
    await tx.unsafe("set constraints all immediate");
    throw new Error("EXPECTED_EVIDENCE_REJECTION");
  }))).rejects.toThrow("ORDER_PAYMENT_EVIDENCE_MISSING");
  expect(forced).toBe(true);
  expect(await contents()).toEqual(before);
  expect(await view(121,b.id,now)).toMatchObject(valid);
  writeFileSync(join(process.env.HOME!,"guard-proof.json"),JSON.stringify(["1|stopped-before-charge"]),{flag:"wx"});
},24000);

// Only the simulated agreement and its reservation may change in these tests.
type RenewalWork = (db: DB, clock: () => number) => ReturnType<typeof chooseRenewal>;
const choice = (i: number, id: string, type: "stop" | "resume", seenSeq: number,
  commandId: string): RenewalWork => (db, clock) =>
  chooseRenewal(db, actor(i), id, clock, {type, seenSeq, commandId});
const due = (i: number, id: string, end = feb): RenewalWork => (db, clock) =>
  reserveRenewal(db, actor(i), id, clock, end);
const device = (work: RenewalWork, now: number) => session(db => work(db, () => now));
const reply = (outcome: string, enabled: boolean | null, lastSeq: number | null) =>
  ({outcome, enabled, lastSeq});
// An independent server offer, never copied from the purchase price.
const consentId = (id: string) => "consent-" + id;
async function renewalOffer(i: number, key: string,
  from = at("2026-01-01T00:00"), until = at("2028-01-01T00:00"),
  plan = "pro", delta = 0, version = "renewal-v1") {
  const rows = await session(db => db.unsafe(`insert into lab.renewal_offers(
      product_id,plan,market,term,revision,currency,amount,quote_id,buyer,student,
      expires_at_ms,original_minor,issued_at_ms,terms_version)
    select product_id,plan,market,term,revision,currency,amount+$6::int,$1,$2,$2,
      $3::bigint,amount+$6::int,$4::bigint,$7 from lab.terms
    where plan=$5 and market='EG' and term='month' returning 1`,
    [key, actor(i), until, from, plan, delta, version]));
  expect(rows).toHaveLength(1);
  return key;
}
const consent = (i: number, id: string, clock: () => number, offer = consentId(id)) =>
  session(db => seedAgreement(db, actor(i), id, clock, offer));

async function agreement(i: number, id: string, enabled: boolean, seq: number,
  reservedAt: number | null = null) {
  await session(async db => {
    const rows = await db.unsafe(`select anchor_order_id=$2 as matching, plan, lesson,
        anchor_ms::text as anchor, enabled, last_seq, attempt_at_ms::text as pending
      from lab.renewal_agreements where student=$1`, [actor(i), id]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      matching: true, plan: "pro", lesson: "intro", anchor: String(jan), enabled,
      last_seq: seq, pending: reservedAt === null ? null : String(reservedAt),
    });
    const reservations = await db.unsafe(`select anchor_order_id=$2 as matching,
        plan, due_at_ms::text as due from lab.renewal_reservations where student=$1`,
      [actor(i), id]);
    expect(reservations).toHaveLength(reservedAt === null ? 0 : 1);
    if (reservedAt !== null) {
      expect(reservations[0]).toMatchObject({matching: true, plan: "pro", due: String(reservedAt)});
    }
    const commands = await db.unsafe(`select seq from lab.renewal_commands
      where anchor_order_id=$1 order by seq`, [id]);
    expect(commands.map(c => Number(c.seq))).toEqual(Array.from({length: seq}, (_, n) => n + 1));
  });
}

async function enrolled(i: number) {
  const a = await first(i);
  expect(await consent(i, a.id, () => jan + 1)).toBe(true);
  await agreement(i, a.id, true, 0);
  return a;
}

// Compare complete rows, including counts, exact server timestamps and evidence.
// Keep identifiers and synthetic payment details out of the assertion output.
async function ledger(i: number): Promise<string> {
  return session(async db => {
    const [row] = await db.unsafe(`with o as (select * from lab.orders where student=$1),
      a as (select * from lab.attempts where order_id in (select order_id from o))
      select jsonb_build_array(
        (select jsonb_agg(o order by order_id) from o),
        (select jsonb_agg(a order by attempt_id) from a),
        (select jsonb_agg(g order by order_id) from lab.grants g
           where order_id in (select order_id from o)),
        (select jsonb_agg(p order by order_id) from lab.allocations p
           where order_id in (select order_id from o)),
        (select jsonb_agg(e order by event_id) from lab.events e
           where attempt_id in (select attempt_id from a)),
        (select jsonb_agg(c order by to_jsonb(c)) from lab.conflicts c
           where attempt_id in (select attempt_id from a))
      )::text as snapshot`, [actor(i)]);
    expect(typeof row.snapshot).toBe("string");
    return row.snapshot;
  });
}

async function unchanged(i: number, before: string) {
  expect((await ledger(i)) === before).toBe(true);
}

// Each worker owns a distinct single-connection client. A separate gate
// holds the slot until PostgreSQL reports all waiters in the intended order.
type SlotWorker = (...args: Parameters<RenewalWork>) => Promise<unknown>;
async function queued(
  i: number,
  left: SlotWorker,
  right: SlotWorker,
  instant = feb,
  expectedReads: [number, number, number?] = [1, 1],
  third?: SlotWorker,
) {
  const tasks = third ? [left, right, third] : [left, right];
  async function run(gate: DB, workers: DB[]) {
    const pids = await Promise.all(workers.map(async db =>
      (await db.unsafe("select pg_backend_pid() as pid"))[0].pid));
    let released = false;
    const reads = workers.map(() => 0);
    const clock = (n: number) => () => {
      reads[n]++;
      return released ? instant : instant - 1;
    };
    const results: Promise<unknown>[] = [];
    try {
      await gate.begin(async tx => {
        const [holder] = await tx.unsafe(`select pg_backend_pid() as pid,
          pg_advisory_xact_lock(hashtext($1),hashtext('pro'))`, [actor(i)]);
        expect(new Set([holder.pid, ...pids]).size).toBe(tasks.length + 1);
        const deadline = Date.now() + 5000;
        async function blocked(waiter: number, ahead: number) {
          while (Date.now() < deadline) {
            const [row] = await tx.unsafe(`select $2::int = any(pg_blocking_pids($1::int))
              and exists (select 1 from pg_locks where pid=$1::int and locktype='advisory'
              and not granted) as waiting`, [waiter, ahead]);
            if (row.waiting) return;
          }
          throw new Error("EXPECTED_RENEWAL_LOCK_QUEUE");
        }
        for (let n = 0; n < tasks.length; n++) {
          const work = tasks[n](workers[n], clock(n));
          results.push(work);
          void work.catch(() => undefined);
          await blocked(pids[n], n === 0 ? holder.pid : pids[n - 1]);
        }
        for (let n = tasks.length - 2; n >= 0; n--) {
          await blocked(pids[n], n === 0 ? holder.pid : pids[n - 1]);
        }
        expect(reads).toEqual(workers.map(() => 0));
        released = true;
      });
      const replies = await Promise.all(results);
      expect(reads).toEqual(expectedReads);
      return replies;
    } finally {
      await Promise.allSettled(results);
    }
  }
  return session(gate => session(one => session(two => third
    ? session(three => run(gate, [one, two, three]))
    : run(gate, [one, two]))));
}

it("requires explicit consent on an owned paid anchor and conceals foreign agreements", async () => {
  const i = 124101, other = 124102;
  const id = orderId(await accept(i, await quote(i, "anchor", jan - 6000), jan - 5000));
  const unpaid = await renewalOffer(i, "consent-unpaid");
  expect(await consent(i, id, () => jan + 1, unpaid)).toBe(false);
  await pay(i, id, jan - 2000);
  const before = await ledger(i);
  const denied = reply("denied", null, null);
  expect(await device(due(i, id), feb)).toEqual(denied);
  expect(await consent(other, id, () => jan + 1)).toBe(false);
  expect(await consent(i, id, () => jan + 1)).toBe(true);
  expect(await consent(i, id, () => jan + 1)).toBe(false);
  const noRead = () => { throw new Error("DENIED_ACCESS_READ_CLOCK"); };
  await session(async db => {
    expect(await choice(other, id, "stop", 0, "foreign-stop")(db, noRead)).toEqual(denied);
    expect(await due(other, id)(db, noRead)).toEqual(denied);
    const forged = {type: "due", commandId: "student-due", seenSeq: 0, dueAtMs: feb};
    expect(await chooseRenewal(db, actor(i), id, () => feb,
      forged as Parameters<typeof chooseRenewal>[4])).toEqual(denied);
    expect(await choice(i, "absent-anchor", "resume", 0, "absent-resume")(db, noRead))
      .toEqual(denied);
  });
  await agreement(i, id, true, 0);
  await unchanged(i, before);
}, 20000);

it("persists a stop across sessions through the paid end without reserving or losing access", async () => {
  const i = 124103, {id} = await enrolled(i);
  const before = await ledger(i);
  expect(await device(choice(i, id, "stop", 0, "keep-stop"), early))
    .toEqual(reply("stopped", false, 1));
  await agreement(i, id, false, 1);
  expect(await view(i, id, feb - 1)).toMatchObject({covered: true, until: feb});
  expect(await device(due(i, id), feb)).toEqual(reply("disabled", false, 1));
  expect(await view(i, id, feb)).toMatchObject({covered: false, until: null});
  await agreement(i, id, false, 1);
  await unchanged(i, before);
}, 20000);

it("resumes on another device and rejects delayed stops, reused keys and future revisions", async () => {
  const i = 124104, {id} = await enrolled(i);
  const before = await ledger(i);
  const stop = choice(i, id, "stop", 0, "device-stop");
  expect(await device(stop, early)).toEqual(reply("stopped", false, 1));
  expect(await device(choice(i, id, "resume", 1, "device-resume"), early + 1))
    .toEqual(reply("resumed", true, 2));
  const stale = reply("stale", true, 2);
  expect(await device(stop, early + 2)).toEqual(stale);
  expect(await device(choice(i, id, "stop", 1, "delayed-stop"), early + 3)).toEqual(stale);
  expect(await device(choice(i, id, "stop", 2, "device-stop"), early + 4)).toEqual(stale);
  expect(await device(choice(i, id, "stop", 10000, "future-stop"), early + 5)).toEqual(stale);
  expect(await view(i, id, feb - 1)).toMatchObject({covered: true, until: feb});
  await agreement(i, id, true, 2);
  await unchanged(i, before);
}, 20000);

it("serializes two devices with the same seen revision and keeps only the first decision", async () => {
  const i = 124105, {id} = await enrolled(i);
  const before = await ledger(i);
  expect(await queued(i, choice(i, id, "stop", 0, "first-stop"),
    choice(i, id, "resume", 0, "stale-resume"), early))
    .toEqual([reply("stopped", false, 1), reply("stale", false, 1)]);
  await agreement(i, id, false, 1);
  await unchanged(i, before);
}, 25000);

it("moves the due date to the end of a prepaid month and rejects a second agreement", async () => {
  const i = 124106, {id} = await enrolled(i);
  const second = await additional(i, id, early);
  await pay(i, second.id, early + 3000);
  await period(second.id, feb, mar);
  const before = await ledger(i);
  expect(await consent(i, second.id, () => feb + 1)).toBe(false);
  expect(await device(due(i, id), feb)).toEqual(reply("not_due", true, 0));
  await agreement(i, id, true, 0);
  expect(await view(i, id, feb)).toMatchObject({covered: true, until: mar});
  expect(await view(i, id, mar - 1)).toMatchObject({covered: true, until: mar});
  expect(await device(due(i, id, mar), mar)).toEqual(reply("reserved", true, 0));
  await agreement(i, id, true, 0, mar);
  expect(await view(i, id, mar)).toMatchObject({covered: false, until: null});
  await unchanged(i, before);
}, 20000);

it("defers an unsettled early payment and uses its new end after timely settlement", async () => {
  const i = 124107, {id} = await enrolled(i);
  const second = await additional(i, id, early);
  const ref = await begin(i, second.id, early + 1000);
  expect(await save("waiting-month", ref, early + 2000)).toBe("saved");
  expect(await view(i, id, feb)).toMatchObject({action: "wait", covered: false});
  const pending = await ledger(i);
  expect(await device(due(i, id), feb)).toEqual(reply("review", true, 0));
  await agreement(i, id, true, 0);
  await unchanged(i, pending);
  // Same boundary, after the due decision: there is no gap in this fixture.
  expect(await apply("waiting-month", feb)).toBe("granted");
  await period(second.id, feb, mar);
  const paid = await ledger(i);
  expect(await device(due(i, id), feb)).toEqual(reply("not_due", true, 0));
  await agreement(i, id, true, 0);
  expect(await device(due(i, id, mar), mar)).toEqual(reply("reserved", true, 0));
  await agreement(i, id, true, 0, mar);
  await unchanged(i, paid);
}, 20000);

it("refuses a reservation while a purchase attempt is still open without evidence", async () => {
  const i = 124108, {id} = await enrolled(i);
  const second = await additional(i, id, early);
  await begin(i, second.id, early + 1000);
  expect(await view(i, id, feb)).toMatchObject({action: "continue", under_review: false});
  const before = await ledger(i);
  expect(await device(due(i, id), feb)).toEqual(reply("review", true, 0));
  await agreement(i, id, true, 0);
  await unchanged(i, before);
}, 20000);

it("refuses a reservation on conflicting payment evidence without revoking the paid month", async () => {
  const i = 124109, a = await enrolled(i);
  expect(await save(a.key, a.ref, early, "failed")).toBe("conflict");
  expect(await view(i, a.id, feb - 1)).toMatchObject({
    action: "review", under_review: true, covered: true, until: feb,
  });
  const before = await ledger(i);
  expect(await device(due(i, a.id), feb)).toEqual(reply("review", true, 0));
  await agreement(i, a.id, true, 0);
  await unchanged(i, before);
}, 20000);

it("queues two due workers at the same instant and persists exactly one reservation", async () => {
  const i = 124110, {id} = await enrolled(i);
  const before = await ledger(i);
  expect(await queued(i, due(i, id), due(i, id)))
    .toEqual([reply("reserved", true, 0), reply("reconcile", true, 0)]);
  await agreement(i, id, true, 0, feb);
  expect(await view(i, id, feb)).toMatchObject({covered: false, until: null});
  await unchanged(i, before);
}, 25000);

it("blocks the queued due worker when a stop obtains the slot first", async () => {
  const i = 124111, {id} = await enrolled(i);
  const before = await ledger(i);
  expect(await queued(i, choice(i, id, "stop", 0, "stop-first"), due(i, id)))
    .toEqual([reply("stopped", false, 1), reply("disabled", false, 1)]);
  await agreement(i, id, false, 1);
  await unchanged(i, before);
}, 25000);

it("keeps a later stop and defers resume if the due worker has already reserved", async () => {
  const i = 124112, {id} = await enrolled(i);
  const before = await ledger(i);
  expect(await queued(i, due(i, id), choice(i, id, "stop", 0, "stop-second")))
    .toEqual([reply("reserved", true, 0), reply("reconcile", false, 1)]);
  await agreement(i, id, false, 1, feb);
  expect(await device(choice(i, id, "resume", 1, "resume-pending"), feb + 1))
    .toEqual(reply("reconcile", false, 1));
  expect(await device(due(i, id), feb + 2)).toEqual(reply("reconcile", false, 1));
  await agreement(i, id, false, 1, feb);
  expect(await view(i, id, feb - 1)).toMatchObject({covered: true, until: feb});
  expect(await view(i, id, feb)).toMatchObject({covered: false, until: null});
  await unchanged(i, before);
}, 25000);

it("rejects a queued resume after a disabled due worker reaches the exact end", async () => {
  const i = 124113, {id} = await enrolled(i);
  const before = await ledger(i);
  expect(await device(choice(i, id, "stop", 0, "boundary-stop-a"), early))
    .toEqual(reply("stopped", false, 1));
  expect(await queued(i, due(i, id), choice(i, id, "resume", 1, "boundary-resume-a")))
    .toEqual([reply("disabled", false, 1), reply("new_purchase", false, 2)]);
  await agreement(i, id, false, 2);
  await unchanged(i, before);
}, 25000);

it("does not reenable a stopped agreement when resume wins the queue at the exact end", async () => {
  const i = 124114, {id} = await enrolled(i);
  const before = await ledger(i);
  expect(await device(choice(i, id, "stop", 0, "boundary-stop-b"), early))
    .toEqual(reply("stopped", false, 1));
  expect(await queued(i, choice(i, id, "resume", 1, "boundary-resume-b"), due(i, id)))
    .toEqual([reply("new_purchase", false, 2), reply("disabled", false, 2)]);
  await agreement(i, id, false, 2);
  await unchanged(i, before);
}, 25000);

it("rolls back the agreement and reservation together on a specific insert failure", async () => {
  const i = 124115, {id} = await enrolled(i);
  const before = await ledger(i);
  expect(await device(choice(i, id, "stop", 0, "rollback-stop"), early))
    .toEqual(reply("stopped", false, 1));
  expect(await device(choice(i, id, "resume", 1, "rollback-resume"), early + 1))
    .toEqual(reply("resumed", true, 2));
  await agreement(i, id, true, 2);
  const persisted = () => session(async db => (await db.unsafe(
    "select to_jsonb(r)::text as snapshot from lab.renewal_agreements r where anchor_order_id=$1",
    [id]))[0].snapshot);
  const original = await persisted();
  // Fail only this synthetic reservation, after the matching agreement update.
  await session(db => db.begin(async tx => {
    await tx.unsafe(`create function lab.fail_124115() returns trigger
      language plpgsql set search_path = pg_catalog as $test$
      begin
        if not exists (select 1 from lab.renewal_agreements r
                       where r.anchor_order_id=new.anchor_order_id
                       and r.attempt_at_ms=new.due_at_ms and r.enabled and r.last_seq=2)
        then raise exception 'EXPECTED_AGREEMENT_UPDATE_FIRST'; end if;
        raise exception 'LAB_TEST_RESERVATION_FAILED';
      end; $test$`);
    await tx.unsafe(`create trigger fail_124115 after insert on lab.renewal_reservations
      for each row when (new.student='buyer-124115') execute function lab.fail_124115()`);
  }));
  try {
    await expect(device(due(i, id), feb)).rejects.toMatchObject({
      code: "P0001", message: "LAB_TEST_RESERVATION_FAILED",
    });
    expect((await persisted()) === original).toBe(true);
    await agreement(i, id, true, 2);
    await unchanged(i, before);
  } finally {
    await session(db => db.begin(async tx => {
      await tx.unsafe("drop trigger fail_124115 on lab.renewal_reservations");
      await tx.unsafe("drop function lab.fail_124115()");
    }));
  }
  expect(await device(due(i, id), feb)).toEqual(reply("reserved", true, 2));
  await agreement(i, id, true, 2, feb);
  await unchanged(i, before);
}, 25000);

it("reviews submillisecond grant boundaries instead of rounding them and still allows stop", async () => {
  const i = 124116, {id} = await enrolled(i);
  const second = await additional(i, id, early);
  const ref = await begin(i, second.id, early + 1000);
  expect(await save("fractional-period", ref, early + 2000)).toBe("saved");
  // Truncation would make this half-millisecond gap disappear and suggest March 31.
  await session(async db => {
    const [out] = await db.unsafe(`select lab.apply_event('fractional-period',
      $1::timestamptz + interval '500 microseconds') as result`, [iso(feb)]);
    expect(out.result).toBe("granted");
    const [grant] = await db.unsafe(`select
      starts_at=$2::timestamptz + interval '500 microseconds' as fractional_start,
      ends_at=$3::timestamptz + interval '500 microseconds' as fractional_end
      from lab.grants where order_id=$1`, [second.id, iso(feb), iso(mar)]);
    expect(grant).toMatchObject({fractional_start: true, fractional_end: true});
  });
  const before = await ledger(i);
  expect(await device(due(i, id, mar), mar)).toEqual(reply("review", true, 0));
  await agreement(i, id, true, 0);
  expect(await device(choice(i, id, "stop", 0, "fractional-stop"), mar + 1))
    .toEqual(reply("stopped", false, 1));
  await agreement(i, id, false, 1);
  await unchanged(i, before);
}, 20000);

it("keeps a new paid month after a gap separate from the stopped agreement", async () => {
  const i = 124117, {id} = await enrolled(i);
  expect(await device(choice(i, id, "stop", 0, "gap-stop"), early))
    .toEqual(reply("stopped", false, 1));
  const opened = at("2027-03-05T12:00"), end = at("2027-04-05T12:00");
  const second = await additional(i, id, opened - 5000);
  await pay(i, second.id, opened - 2000);
  await period(second.id, opened, end);
  const before = await ledger(i);
  expect(await view(i, id, feb)).toMatchObject({covered: false, until: null});
  expect(await view(i, id, opened)).toMatchObject({covered: true, until: end});
  expect(await device(choice(i, id, "resume", 1, "gap-resume"), opened + 1))
    .toEqual(reply("new_purchase", false, 2));
  await agreement(i, id, false, 2);
  await unchanged(i, before);
}, 20000);

// Exercise the manual writer itself on the exact connection observed by queued.
// Its timestamp is supplied to SQL, so only the scheduler reads the JS clock.
type PurchaseConnection = Pick<DB, "unsafe">;
async function startOn(db: PurchaseConnection, i: number, id: string, t: number) {
  const rows = await db.unsafe(
    "select * from lab.start_attempt($1,$2,$3::timestamptz,true)", [actor(i), id, iso(t)]);
  expect(rows).toHaveLength(1);
  return rows[0];
}

function insertOn(db: PurchaseConnection, i: number, id: string, t: number) {
  return db.unsafe(`insert into lab.attempts
    (order_id, provider, merchant, environment, started_by, started_at, authorized)
    values ($1,'fake','merchant1','isolated',$2,$3::timestamptz,true)
    returning attempt_id`, [id, actor(i), iso(t)]);
}

async function payableAtRenewal(i: number) {
  const anchor = await enrolled(i);
  const {id} = await additional(i, anchor.id, feb - 30000, "near-due");
  const [price] = await session(db => db.unsafe(`select
    o.accepted_at_ms < $3::bigint and o.retry_until_ms > $3::bigint + 5000 as payable,
    o.expires_at_ms=q.expires_at_ms and q.expires_at_ms > $3::bigint + 5000 as valid_quote,
    o.amount=q.amount and o.currency=q.currency as same_price
    from lab.orders o join lab.quotes q using (quote_id)
    where o.student=$1 and o.order_id=$2 and o.plan='pro'`, [actor(i), id, feb]));
  expect(price).toMatchObject({payable: true, valid_quote: true, same_price: true});
  for (const t of [feb - 1, feb + 1]) {
    expect(await view(i, id, t)).toMatchObject({
      current_id: id, action: "pay", under_review: false, amount: 10000, currency: "EGP",
      covered: t < feb, until: t < feb ? feb : null,
    });
  }
  expect(await counts(i)).toMatchObject({orders: 2, attempts: 1, payments: 1, grants: 1});
  return {anchor: anchor.id, id, before: await ledger(i)};
}

// Roll back a proven successful start on the very same order. No committed
// attempt or suppressed insert may be mistaken for an effective interlock.
async function rollbackStart(i: number, id: string, before: string, direct = false) {
  const sentinel = new Error("ROLLBACK_SUCCESSFUL_START");
  await expect(session(db => db.begin("isolation level read committed", async tx => {
    if (direct) {
      const rows = await insertOn(tx, i, id, feb);
      expect(rows).toHaveLength(1);
      expect(rows[0].attempt_id).toEqual(expect.any(String));
    } else {
      expect(await startOn(tx, i, id, feb)).toMatchObject({
        current_id: id, action: "continue", attempt_id: expect.any(String),
      });
    }
    const [row] = await tx.unsafe(
      "select count(*)::int as n from lab.attempts where order_id=$1", [id]);
    expect(row.n).toBe(1);
    throw sentinel;
  }))).rejects.toBe(sentinel);
  await unchanged(i, before);
  expect(await view(i, id, feb)).toMatchObject({current_id: id, action: "pay"});
}

const blockedStart = {
  current_id: null, action: "wait", attempt_id: null, under_review: false, declined: false,
};

async function reviewOpenOrder(i: number, anchor: string, id: string, before: string) {
  expect(await device(due(i, anchor), feb)).toEqual(reply("review", true, 0));
  await agreement(i, anchor, true, 0);
  await unchanged(i, before);
  expect(await view(i, id, feb)).toMatchObject({
    current_id: id, action: "pay", amount: 10000, currency: "EGP", under_review: false,
  });
  const gateway = fakeGateway(i, anchor);
  await gateway.verify(0);
  return gateway;
}

async function manualWithoutClaim(i: number) {
  const open = await payableAtRenewal(i);
  const denied = await reviewOpenOrder(i, open.anchor, open.id, open.before);
  expect(await denied.run()).toBeNull();
  await denied.verify(0);
  await unchanged(i, open.before);
  await begin(i, open.id, feb);
  await oneManual(i, open.anchor, open.id);
}

async function oneManual(i: number, anchor: string, id: string) {
  expect(await counts(i)).toMatchObject({orders: 2, attempts: 2, payments: 1, grants: 1});
  expect(await view(i, id, feb + 5)).toMatchObject({
    current_id: id, action: "continue", paid_at: null, amount: 10000, currency: "EGP",
    can_purchase_again: false, declined: false, under_review: false, covered: false, until: null,
  });
  await period(anchor, jan, feb);
}

it("keeps the saved manual order payable when renewal checks its slot first", async () => {
  const i = 124501, {anchor, id, before} = await payableAtRenewal(i);
  await rollbackStart(i, id, before);
  const [renewal, manual] = await queued(i, due(i, anchor),
    db => startOn(db, i, id, feb), feb, [1, 0]);
  expect(renewal).toEqual(reply("review", true, 0));
  expect(manual).toMatchObject({current_id: id, action: "continue", attempt_id: expect.any(String)});
  const started = await ledger(i);
  expect(await device(due(i, anchor), feb)).toEqual(reply("review", true, 0));
  const gateway = fakeGateway(i, anchor);
  expect(await gateway.run()).toBeNull();
  await gateway.verify(0);
  await agreement(i, anchor, true, 0);
  await unchanged(i, started);
  await oneManual(i, anchor, id);
}, 25000);

it("sends the renewal to review when manual start gets the same slot first", async () => {
  const i = 124502, {anchor, id} = await payableAtRenewal(i);
  const [manual, renewal] = await queued(i, db => startOn(db, i, id, feb),
    due(i, anchor), feb, [0, 1]);
  expect(manual).toMatchObject({
    current_id: id, action: "continue", attempt_id: expect.any(String), under_review: false,
  });
  expect(renewal).toEqual(reply("review", true, 0));
  await agreement(i, anchor, true, 0);
  expect(await counts(i)).toMatchObject({orders: 2, attempts: 2, payments: 1, grants: 1});
  expect(await view(i, id, feb + 1)).toMatchObject({
    current_id: id, action: "continue", paid_at: null, covered: false, until: null,
  });
  await period(anchor, jan, feb);
}, 25000);

// Inspect the committed bundle from a different connection before any fake call.
type CycleLink = Ref & {
  orderId: string; quoteId: string; requestId: string; amount: number; currency: string;
  consentSeq: number; previousId: string;
};
async function linkedCycle(i: number, anchor: string, time: number,
  key?: string): Promise<CycleLink> {
  const rows = await session(db => db.unsafe(`select d.request_id, d.order_id, d.quote_id,
      d.attempt_id, d.consent_seq, d.previous_paid_id, d.amount, d.currency, t.capture
    from lab.renewal_dispatches d
    join lab.renewal_reservations r using (student,plan,due_at_ms,anchor_order_id)
    join lab.renewal_agreements a using (student,plan,anchor_order_id)
    join lab.renewal_consents c on c.anchor_order_id=d.anchor_order_id and c.consent_seq=d.consent_seq
    join lab.renewal_offers f on f.quote_id=c.consent_quote_id
    join lab.quotes q on q.quote_id=d.quote_id
    join lab.orders o on o.order_id=d.order_id and o.quote_id=d.quote_id
    join lab.attempts t on t.order_id=o.order_id and t.attempt_id=d.attempt_id
    join lab.grants g on g.order_id=d.previous_paid_id
    where d.student=$1 and d.plan='pro' and d.anchor_order_id=$2 and d.due_at_ms=$3::bigint
      and d.claimed_at_ms=d.due_at_ms and a.attempt_at_ms=d.due_at_ms
      and d.consent_seq=(select max(s.consent_seq) from lab.renewal_consents s
                          where s.anchor_order_id=d.anchor_order_id)
      and c.consented_at_ms>=f.issued_at_ms and c.consented_at_ms<f.expires_at_ms
      and c.consented_at_ms<d.due_at_ms and f.terms_version='renewal-v1' and f.amount_unit='minor'
      and f.quote_id<>q.quote_id and q.issued_at_ms=d.due_at_ms and q.expires_at_ms=d.due_at_ms+1
      and o.retry_until_ms=q.expires_at_ms
      and (f.buyer,f.student,f.plan,f.amount,f.currency)=(d.student,d.student,d.plan,d.amount,d.currency)
      and f.original_minor=d.amount and f.term='month'
      and (q.product_id,q.plan,q.market,q.term,q.revision,q.currency,q.amount,q.original_minor,q.buyer,q.student)
        =(f.product_id,f.plan,f.market,f.term,f.revision,f.currency,f.amount,f.original_minor,f.buyer,f.student)
      and (o.product_id,o.plan,o.market,o.term,o.revision,o.currency,o.amount,o.original_minor,o.buyer,o.student)
        =(q.product_id,q.plan,q.market,q.term,q.revision,q.currency,q.amount,q.original_minor,q.buyer,q.student)
      and o.issued_at_ms=q.issued_at_ms and o.expires_at_ms=q.expires_at_ms
      and o.accepted_at_ms=d.due_at_ms and o.paid_at is null and o.replaced_by is null
      and o.previous_paid_id=d.previous_paid_id and extract(epoch from g.ends_at)*1000=d.due_at_ms
      and d.previous_paid_id=(select z.order_id from lab.last_grant(d.student,d.plan) z)
      and (o.anchor_order_id,o.consent_seq,t.anchor_order_id,t.consent_seq,t.amount,t.currency)
        =(d.anchor_order_id,d.consent_seq,d.anchor_order_id,d.consent_seq,d.amount,d.currency)
      and t.authorized and t.started_by=d.student and t.closed_event_id is null
      and extract(epoch from t.started_at)*1000=d.due_at_ms
      and (t.provider,t.merchant,t.environment)=('fake','merchant1','isolated')
      and (select count(*) from lab.attempts x where x.order_id=o.order_id)=1
      and not exists (select 1 from lab.allocations x where x.order_id=o.order_id)
      and not exists (select 1 from lab.grants x where x.order_id=o.order_id)`,
    [actor(i), anchor, time]));
  expect(rows).toHaveLength(1);
  const row = rows[0];
  if (key !== undefined) expect(row.request_id === key).toBe(true);
  return {orderId:row.order_id, quoteId:row.quote_id, requestId:row.request_id,
    attemptId:row.attempt_id, capture:row.capture, previousId:row.previous_paid_id,
    amount:row.amount, currency:row.currency, consentSeq:row.consent_seq};
}

// Exactly the identified order and attempt may be added. All prior rows, including
// evidence and timestamps, must still match the snapshot exactly.
async function dispatched(i: number, anchor: string, before: string, time = feb) {
  const link = await linkedCycle(i, anchor, time);
  const previous: (Record<string, unknown>[] | null)[] = JSON.parse(before);
  const saved: (Record<string, unknown>[] | null)[] = JSON.parse(await ledger(i));
  for (const [n, field, value] of [
    [0, "order_id", link.orderId], [1, "attempt_id", link.attemptId],
  ] as const) {
    const rows = saved[n] ?? [];
    expect(rows).toHaveLength((previous[n]?.length ?? 0) + 1);
    expect(rows.filter(r => r[field] === value)).toHaveLength(1);
    const prior = rows.filter(r => r[field] !== value);
    saved[n] = prior.length ? prior : null;
  }
  expect(JSON.stringify(saved) === JSON.stringify(previous)).toBe(true);
  return link;
}

function fakeGateway(i: number, anchor: string, time = feb) {
  const calls: string[] = [];
  async function committed(key: unknown) {
    if (typeof key !== "string" || !key.trim()) throw new Error("MISSING_DISPATCH_KEY");
    await linkedCycle(i, anchor, time, key);
  }
  async function send(db: DB, clock: () => number) {
    const key = await claimRenewalDispatch(db, actor(i), anchor, clock, time);
    if (key === null) return null;
    await committed(key);
    calls.push(key);
    return key;
  }
  async function verify(rows: number, expectedCalls = rows) {
    expect(calls).toHaveLength(expectedCalls);
    const saved = await session(db => db.unsafe(
      "select request_id from lab.renewal_dispatches where student=$1", [actor(i)]));
    expect(saved).toHaveLength(rows);
    for (const key of calls) expect(saved.some(row => row.request_id === key)).toBe(true);
  }
  const run = (now = time) => session(db => send(db, () => now));
  return {send, run, verify, committed};
}

it("keeps manual starts and direct inserts blocked when dispatch wins the race with stop", async () => {
  // A valid open order cannot be displaced, even if dispatch reaches the lock before stop.
  const j = 126537, payable = await payableAtRenewal(j);
  await rollbackStart(j, payable.id, payable.before, true);
  const deniedGateway = await reviewOpenOrder(j, payable.anchor, payable.id, payable.before);
  const [deniedKey, savedStop] = await queued(j, deniedGateway.send,
    choice(j, payable.anchor, "stop", 0, "stop-with-manual"));
  expect(deniedKey).toBeNull();
  expect(savedStop).toEqual(reply("stopped", false, 1));
  await unchanged(j, payable.before);
  await agreement(j, payable.anchor, false, 1);
  await begin(j, payable.id, feb + 1);
  await oneManual(j, payable.anchor, payable.id);
  await deniedGateway.verify(0);

  // With only an offer, the legitimate dispatch still wins and blocks both entry points.
  const i = 124503, {anchor, offer, before, gateway} = await reservedSlot(i);
  await blockedPurchase(i, anchor, offer, feb);
  const [key, stop] = await queued(i, gateway.send, choice(i, anchor, "stop", 0, "stop-held-slot"));
  expect(key).toEqual(expect.any(String));
  expect(stop).toEqual(reply("reconcile", false, 1));
  await gateway.verify(1);
  await blockedPurchase(i, anchor, offer, feb + 2, (await linkedCycle(i, anchor, feb)).orderId);
  await agreement(i, anchor, false, 1, feb);
  await dispatched(i, anchor, before);
}, 25000);

it("suppresses another purchase during a reservation even without an open order", async () => {
  const i = 124504, {id} = await enrolled(i);
  const before = await ledger(i);
  expect(await view(i, id, feb)).toMatchObject({
    current_id: null, action: "none", can_purchase_again: true,
  });
  expect(await device(due(i, id), feb)).toEqual(reply("reserved", true, 0));
  expect(await view(i, id, feb)).toMatchObject({
    current_id: null, action: "wait", can_purchase_again: false, under_review: false,
    declined: false, covered: false, until: null,
  });
  await agreement(i, id, true, 0, feb);
  await unchanged(i, before);
}, 20000);

it("isolates a reserved slot from another learner and from another plan of the same learner", async () => {
  const i = 124505, other = 124506, {id} = await enrolled(i);
  const t = feb - 30000;
  const plus = orderId(await accept(i, await quote(i, "other-plan", t, "pro_plus"), t));
  const peer = orderId(await accept(other, await quote(other, "other-learner", t), t));
  expect(await device(due(i, id), feb)).toEqual(reply("reserved", true, 0));
  for (const [buyer, order] of [[i, plus], [other, peer]] as const) {
    expect(await view(buyer, order, feb)).toMatchObject({action: "pay", current_id: order});
    expect(await start(buyer, order, feb)).toMatchObject({
      action: "continue", current_id: order, attempt_id: expect.any(String),
    });
  }
  expect(await view(i, id, feb)).toMatchObject({action: "wait", can_purchase_again: false});
  await agreement(i, id, true, 0, feb);
  expect(await counts(i)).toMatchObject({orders: 2, attempts: 2, payments: 1, grants: 1});
  expect(await counts(other)).toMatchObject({orders: 1, attempts: 1, payments: 0, grants: 0});
  await period(id, jan, feb);
}, 20000);

// A quote is available, but there is no competing order when dispatch is authorized.
async function reservedSlot(i: number) {
  const {id: anchor} = await enrolled(i);
  const offer = await quote(i, "unaccepted", feb - 30000);
  const before = await ledger(i);
  expect(await counts(i)).toMatchObject({orders: 1, attempts: 1, payments: 1, grants: 1});
  expect(await device(due(i, anchor), feb)).toEqual(reply("reserved", true, 0));
  await agreement(i, anchor, true, 0, feb);
  const gateway = fakeGateway(i, anchor);
  await gateway.verify(0);
  expect(await view(i, anchor, feb)).toMatchObject({
    current_id: null, action: "wait", can_purchase_again: false,
  });
  await unchanged(i, before);
  return {anchor, offer, before, gateway};
}

const heldReview = (anchor: string) => ({
  reason: "review_open_order", existingOrderId: anchor, reasonCode: "blocked", action: "wait",
});

async function blockedPurchase(i: number, anchor: string, offer: string, t: number,
  current: string | null = null) {
  expect(await again(i, offer, anchor, t)).toEqual(heldReview(current ?? anchor));
  for (const order of current ? [anchor, current] : [anchor]) {
    expect(await start(i, order, t)).toMatchObject({...blockedStart, current_id:current});
    expect(await session(db => insertOn(db, i, order, t))).toHaveLength(0);
  }
  expect(await view(i, anchor, t)).toMatchObject({
    current_id: current, action: "wait", can_purchase_again: false,
  });
  await expect(directOrder(i, anchor, offer, t)).rejects.toMatchObject({
    code: "P0001", message: "RENEWAL_SLOT_HELD",
  });
}

async function manualOnly(i: number, anchor: string, id: string, when: number) {
  expect(await view(i, id, when)).toMatchObject({
    current_id: id, action: "pay", under_review: false, amount: 10000, currency: "EGP",
  });
  expect(await start(i, id, when)).toMatchObject({
    action: "continue", current_id: id, attempt_id: expect.any(String),
  });
  await agreement(i, anchor, false, 1, feb);
  await period(anchor, jan, feb);
  expect(await counts(i)).toMatchObject({orders: 2, attempts: 2, grants: 1, payments: 1});
}

it("keeps a saved manual price available and releases a reserved slot only after an unsent stop", async () => {
  const j = 126540, saved = await payableAtRenewal(j);
  const denied = await reviewOpenOrder(j, saved.anchor, saved.id, saved.before);
  const [decision, noKey] = await queued(j, choice(j, saved.anchor, "stop", 0, "manual-stop"), denied.send);
  expect(decision).toEqual(reply("stopped", false, 1));
  expect(noKey).toBeNull();
  expect(await device(choice(j, saved.anchor, "resume", 1, "manual-resume"), feb))
    .toEqual(reply("new_purchase", false, 2));
  await agreement(j, saved.anchor, false, 2);
  await unchanged(j, saved.before);
  await begin(j, saved.id, feb + 1);
  await oneManual(j, saved.anchor, saved.id);
  await denied.verify(0);

  const i = 124801, {anchor, offer, before, gateway} = await reservedSlot(i);
  const [stop, key] = await queued(i, choice(i, anchor, "stop", 0, "stop-unsent"), gateway.send);
  expect(stop).toEqual(reply("reconcile", false, 1));
  expect(key).toBeNull();
  expect(await device(choice(i, anchor, "resume", 1, "resume-unsent"), feb))
    .toEqual(reply("reconcile", false, 1));
  await agreement(i, anchor, false, 1, feb);
  expect(await gateway.run()).toBeNull();
  await expect(session(db => db.unsafe(`insert into lab.renewal_dispatches
    (student,plan,due_at_ms,request_id,claimed_at_ms)
    values ($1,'pro',$2::bigint,gen_random_uuid()::text,$2::bigint)`, [actor(i), feb])))
    .rejects.toMatchObject({code: "P0001", message: "RENEWAL_NOT_SENDABLE"});
  await gateway.verify(0);
  await unchanged(i, before);
  const id = orderId(await again(i, offer, anchor, feb + 1));
  await manualOnly(i, anchor, id, feb + 1);
  const started = await ledger(i);
  expect(await gateway.run(feb + 2)).toBeNull();
  await gateway.verify(0);
  await unchanged(i, started);
}, 25000);

it("allows one dispatch worker and protects its committed row from updates and deletion", async () => {
  const j = 126541, open = await payableAtRenewal(j);
  const denied = await reviewOpenOrder(j, open.anchor, open.id, open.before);
  expect(await queued(j, denied.send, denied.send)).toEqual([null, null]);
  await denied.verify(0);
  await agreement(j, open.anchor, true, 0);
  await unchanged(j, open.before);
  await begin(j, open.id, feb);
  await oneManual(j, open.anchor, open.id);

  const i = 124802, {anchor, offer, before, gateway} = await reservedSlot(i);
  const [firstKey, otherKey] = await queued(i, gateway.send, gateway.send);
  expect(firstKey).toEqual(expect.any(String));
  expect(otherKey).toBeNull();
  await gateway.verify(1);
  const immutable = {code: "P0001", message: "IMMUTABLE snapshot in renewal_dispatches"};
  await expect(session(db => db.unsafe(
    "update lab.renewal_dispatches set request_id=gen_random_uuid()::text where student=$1",
    [actor(i)]))).rejects.toMatchObject(immutable);
  await expect(session(db => db.unsafe(
    "delete from lab.renewal_dispatches where student=$1", [actor(i)])))
    .rejects.toMatchObject(immutable);
  await gateway.committed(firstKey);
  await blockedPurchase(i, anchor, offer, feb, (await linkedCycle(i, anchor, feb)).orderId);
  await agreement(i, anchor, true, 0, feb);
  await dispatched(i, anchor, before);
}, 25000);

async function raceThree(i: number, dispatchFirst: boolean) {
  // Preserve both real three-worker queues on the original payable-order fixture.
  const open = await payableAtRenewal(i);
  const gate = await reviewOpenOrder(i, open.anchor, open.id, open.before);
  const stop = choice(i, open.anchor, "stop", 0, "three-way-stop-" + i);
  const manual = (db: DB) => startOn(db, i, open.id, feb);
  const result = dispatchFirst
    ? await queued(i, gate.send, stop, feb, [1, 1, 0], manual)
    : await queued(i, stop, manual, feb, [1, 0, 1], gate.send);
  expect(result[dispatchFirst ? 0 : 2]).toBeNull();
  expect(result[dispatchFirst ? 1 : 0]).toEqual(reply("stopped", false, 1));
  expect(result[dispatchFirst ? 2 : 1]).toMatchObject({
    current_id: open.id, action: "continue", attempt_id: expect.any(String),
  });
  await agreement(i, open.anchor, false, 1);
  await oneManual(i, open.anchor, open.id);
  await gate.verify(0);

  // A reserved slot has a quote only. Race acceptance itself, then start only if accepted.
  const j = dispatchFirst ? 126542 : 126543;
  const {anchor, offer, before, gateway} = await reservedSlot(j);
  const release = choice(j, anchor, "stop", 0, "stop-held-" + j);
  const buy = (db: DB, clock: () => number) =>
    purchaseAgain(makeOrderStore(db, clock, ms => ms + 60000), user(j), offer, anchor);
  if (dispatchFirst) {
    const [key, stopped, denied] = await queued(j, gateway.send, release, feb, [1, 1, 1], buy);
    expect(key).toEqual(expect.any(String));
    expect(stopped).toEqual(reply("reconcile", false, 1));
    const link = await dispatched(j, anchor, before);
    expect(denied).toEqual(heldReview(link.orderId));
    await blockedPurchase(j, anchor, offer, feb, link.orderId);
    await dispatched(j, anchor, before);
  } else {
    const [stopped, accepted, key] = await queued(j, release, buy, feb, [1, 1, 1], gateway.send);
    expect(stopped).toEqual(reply("reconcile", false, 1));
    expect(key).toBeNull();
    await manualOnly(j, anchor, orderId(accepted), feb);
  }
  const [actual] = await session(db => db.unsafe(`select
    (select count(*)::int from lab.attempts a join lab.orders o using(order_id)
      where o.student=$1 and o.paid_at is null and not exists (
        select 1 from lab.renewal_dispatches d where d.order_id=o.order_id
          and d.attempt_id=a.attempt_id)) as manual,
    (select count(*)::int from lab.renewal_dispatches where student=$1) as dispatched`,
    [actor(j)]));
  expect(actual).toMatchObject(dispatchFirst
    ? {manual: 0, dispatched: 1} : {manual: 1, dispatched: 0});
  await gateway.verify(dispatchFirst ? 1 : 0);
  await agreement(j, anchor, false, 1, feb);
}

it("serializes dispatch then stop then manual start in one three-worker queue", async () => {
  await raceThree(124803, true);
}, 25000);

it("serializes stop then manual start then dispatch in one three-worker queue", async () => {
  await raceThree(124804, false);
}, 25000);

it("does not call the gateway on a deferred commit failure and permits manual pay after stop", async () => {
  await manualWithoutClaim(126544);
  const i = 124805, {anchor, offer, before, gateway} = await reservedSlot(i);
  const original = await contents();
  // The INSERT can return a key. Only COMMIT raises this fixture-specific error.
  await session(db => db.begin(async tx => {
    await tx.unsafe(`create function lab.fail_dispatch_124805() returns trigger
      language plpgsql set search_path = pg_catalog as $test$
      begin
        if not exists(select 1 from lab.orders o join lab.quotes q using(quote_id)
          join lab.attempts a using(order_id) where o.order_id=new.order_id
          and q.quote_id=new.quote_id and a.attempt_id=new.attempt_id)
        then raise exception 'MISSING_BEFORE_COMMIT'; end if;
        raise exception 'LAB_TEST_DISPATCH_COMMIT_FAILED';
      end; $test$`);
    await tx.unsafe(`create constraint trigger fail_dispatch_124805
      after insert on lab.renewal_dispatches deferrable initially deferred
      for each row when (new.student='buyer-124805')
      execute function lab.fail_dispatch_124805()`);
  }));
  try {
    await expect(gateway.run()).rejects.toMatchObject({
      code: "P0001", message: "LAB_TEST_DISPATCH_COMMIT_FAILED",
    });
    await gateway.verify(0);
    expect(await contents()).toEqual(original);
    await agreement(i, anchor, true, 0, feb);
    await blockedPurchase(i, anchor, offer, feb);
  } finally {
    await session(db => db.begin(async tx => {
      await tx.unsafe("drop trigger fail_dispatch_124805 on lab.renewal_dispatches");
      await tx.unsafe("drop function lab.fail_dispatch_124805()");
    }));
  }
  expect(await device(choice(i, anchor, "stop", 0, "stop-failed-commit"), feb + 1))
    .toEqual(reply("reconcile", false, 1));
  await unchanged(i, before);
  const id = orderId(await again(i, offer, anchor, feb + 2));
  await manualOnly(i, anchor, id, feb + 2);
  await gateway.verify(0);
}, 25000);

it("keeps an ambiguous committed dispatch blocked after a worker crash without a call", async () => {
  await manualWithoutClaim(126545);
  const i = 124806, {anchor, offer, before, gateway} = await reservedSlot(i);
  // The worker stops after commit. No invocation is made with this key.
  const key = await session(db => claimRenewalDispatch(db, actor(i), anchor, () => feb, feb));
  await gateway.committed(key);
  await gateway.verify(1, 0);
  const link = await dispatched(i, anchor, before);
  expect(await gateway.run()).toBeNull();
  await blockedPurchase(i, anchor, offer, feb, link.orderId);
  expect(await device(choice(i, anchor, "stop", 0, "stop-uncertain"), feb))
    .toEqual(reply("reconcile", false, 1));
  expect(await gateway.run()).toBeNull();
  await blockedPurchase(i, anchor, offer, feb + 1, link.orderId);
  const later = await quote(i, "after-crash", feb + 180000);
  await blockedPurchase(i, anchor, later, feb + 180000, link.orderId);
  expect(await view(i, anchor, feb + 180000)).toMatchObject({
    action: "wait", current_id: link.orderId, can_purchase_again: false,
  });
  await gateway.verify(1, 0);
  await gateway.committed(key);
  await agreement(i, anchor, false, 1, feb);
  await dispatched(i, anchor, before);
}, 25000);

it("denies dispatch on pending evidence even when the reservation already reports wait", async () => {
  const i = 124807, a = await enrolled(i);
  const gateway = fakeGateway(i, a.id);
  expect(await device(due(i, a.id), feb)).toEqual(reply("reserved", true, 0));
  const [saved] = await session(db => db.unsafe(`select lab.save_event(
    'dispatch-pending',e.body,$2::timestamptz,true,'fake','merchant1','isolated') as result
    from lab.events e where event_id=$1`, [a.key, iso(feb)]));
  expect(saved.result).toBe("saved");
  const [event] = await session(db => db.unsafe(
    "select outcome from lab.events where event_id='dispatch-pending'"));
  expect(event.outcome).toBe("pending");
  expect(await view(i, a.id, feb)).toMatchObject({action: "wait", under_review: false});
  const pending = await ledger(i);
  expect(await gateway.run()).toBeNull();
  await gateway.verify(0);
  await unchanged(i, pending);
  // Clearing just that message leaves the same wait and allows one fresh decision.
  expect(await apply("dispatch-pending", feb)).toBe("duplicate");
  const settled = await ledger(i);
  expect(await view(i, a.id, feb)).toMatchObject({action: "wait", under_review: false});
  expect(await gateway.run()).toEqual(expect.any(String));
  await gateway.verify(1);
  await dispatched(i, a.id, settled);
}, 25000);

it("denies dispatch on a newly conflicting message without changing paid access", async () => {
  const i = 124808, a = await enrolled(i);
  const gateway = fakeGateway(i, a.id);
  expect(await device(due(i, a.id), feb)).toEqual(reply("reserved", true, 0));
  expect(await save(a.key, a.ref, feb - 1000, "failed")).toBe("conflict");
  expect(await view(i, a.id, feb)).toMatchObject({action: "review", under_review: true});
  const before = await ledger(i);
  expect(await gateway.run()).toBeNull();
  await gateway.verify(0);
  await agreement(i, a.id, true, 0, feb);
  await period(a.id, jan, feb);
  await unchanged(i, before);
}, 20000);

it("refuses a foreign or mistimed claim and leaves the active unsent reservation on hold", async () => {
  const j = 126548, open = await payableAtRenewal(j);
  const denied = await reviewOpenOrder(j, open.anchor, open.id, open.before);
  expect(await session(db => claimRenewalDispatch(db, actor(124810), open.anchor, () => feb, feb)))
    .toBeNull();
  expect(await session(db => claimRenewalDispatch(db, actor(j), open.anchor, () => feb + 1, feb + 1)))
    .toBeNull();
  expect(await denied.run(feb + 1)).toBeNull();
  await denied.verify(0);
  await agreement(j, open.anchor, true, 0);
  await unchanged(j, open.before);
  await begin(j, open.id, feb + 1);
  await oneManual(j, open.anchor, open.id);

  const i = 124809, {anchor, offer, before, gateway} = await reservedSlot(i);
  expect(await session(db => claimRenewalDispatch(db, actor(124810), anchor, () => feb, feb)))
    .toBeNull();
  expect(await session(db => claimRenewalDispatch(db, actor(i), anchor, () => feb + 1, feb + 1)))
    .toBeNull();
  expect(await gateway.run(feb + 1)).toBeNull();
  await gateway.verify(0);
  await blockedPurchase(i, anchor, offer, feb + 1);
  await agreement(i, anchor, true, 0, feb);
  await unchanged(i, before);
}, 20000);

// Agreement eligibility uses the server instant after the slot has been locked.
const seedWorker = (i: number, id: string): SlotWorker => (db, clock) =>
  seedAgreement(db, actor(i), id, clock, consentId(id));

async function decideAt(i: number, id: string, now: number) {
  let reads = 0;
  const accepted = await consent(i, id, () => { reads++; return now; });
  expect(reads).toBe(1);
  return accepted;
}

async function stillUnenrolled(i: number, before: string) {
  const saved = await session(db => db.unsafe(
    "select 1 from lab.renewal_agreements where student=$1", [actor(i)]));
  expect(saved).toHaveLength(0);
  await unchanged(i, before);
}

async function adjacentPaidMonths(i: number) {
  const anchor = await first(i);
  const next = await additional(i, anchor.id, early);
  await pay(i, next.id, early + 3000);
  await period(anchor.id, jan, feb);
  await period(next.id, feb, mar);
  return {anchor: anchor.id, next: next.id, before: await ledger(i)};
}

it("accepts explicit consent at the very first instant of the paid order", async () => {
  const i = 125301, {id} = await first(i);
  const before = await ledger(i);
  expect(await decideAt(i, id, jan)).toBe(true);
  await agreement(i, id, true, 0);
  await unchanged(i, before);
}, 20000);

it("accepts explicit consent in the final millisecond of the paid order", async () => {
  const i = 125302, {id} = await first(i);
  const before = await ledger(i);
  expect(await decideAt(i, id, feb - 1)).toBe(true);
  await agreement(i, id, true, 0);
  await unchanged(i, before);
}, 20000);

it("rejects consent at the exclusive end and one millisecond later without creating an agreement", async () => {
  const i = 125303, {id} = await first(i);
  const before = await ledger(i);
  for (const now of [feb, feb + 1]) {
    expect(await decideAt(i, id, now)).toBe(false);
    await stillUnenrolled(i, before);
  }
}, 20000);

it("accepts the first order during its contiguous prepaid month and reserves at the new end", async () => {
  const i = 125304, {anchor, before} = await adjacentPaidMonths(i);
  expect(await decideAt(i, anchor, feb + 1)).toBe(true);
  await agreement(i, anchor, true, 0);
  expect(await device(due(i, anchor, mar), mar)).toEqual(reply("reserved", true, 0));
  await agreement(i, anchor, true, 0, mar);
  await unchanged(i, before);
}, 20000);

it("rejects the old anchor after a gap and accepts the new order through its own end", async () => {
  const i = 125305, old = await first(i);
  const opened = at("2027-03-05T12:00"), end = at("2027-04-05T12:00");
  const fresh = await additional(i, old.id, opened - 5000);
  await pay(i, fresh.id, opened - 2000);
  await period(old.id, jan, feb);
  await period(fresh.id, opened, end);
  const before = await ledger(i);
  expect(await decideAt(i, old.id, opened + 1)).toBe(false);
  await stillUnenrolled(i, before);
  expect(await decideAt(i, fresh.id, opened + 1)).toBe(true);
  expect(await device(due(i, fresh.id, end), end)).toEqual(reply("reserved", true, 0));
  const rows = await session(db => db.unsafe(`select a.anchor_order_id=$2 as correct_order,
      a.anchor_ms=$3::bigint as correct_start, a.attempt_at_ms=$4::bigint as correct_end,
      r.due_at_ms=$4::bigint as correct_due, a.enabled, a.last_seq
    from lab.renewal_agreements a left join lab.renewal_reservations r
      using (anchor_order_id, student, plan)
    where a.student=$1`, [actor(i), fresh.id, opened, end]));
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    correct_order: true, correct_start: true, correct_end: true, correct_due: true,
    enabled: true, last_seq: 0,
  });
  await unchanged(i, before);
}, 20000);

it("refuses a future paid anchor but permits consent on the currently active order", async () => {
  const i = 125306, {anchor, next, before} = await adjacentPaidMonths(i);
  const now = early + 6000;
  expect(await decideAt(i, next, now)).toBe(false);
  await stillUnenrolled(i, before);
  expect(await decideAt(i, anchor, now)).toBe(true);
  expect(await device(due(i, anchor), feb)).toEqual(reply("not_due", true, 0));
  await agreement(i, anchor, true, 0);
  await unchanged(i, before);
}, 20000);

it("rejects consent queued before expiry when the slot is released at the paid end", async () => {
  const i = 125307, {id} = await first(i);
  const before = await ledger(i);
  // queued would supply feb - 1 before release and asserts zero early reads.
  expect(await queued(i, seedWorker(i, id), seedWorker(i, id), feb, [1, 1]))
    .toEqual([false, false]);
  await stillUnenrolled(i, before);
}, 25000);

it("rereads a contiguous early settlement before admitting the waiting consent", async () => {
  const i = 125308, {id} = await first(i);
  const next = await additional(i, id, early);
  const ref = await begin(i, next.id, early + 1000);
  expect(await save("consent-boundary", ref, early + 2000)).toBe("saved");
  expect(await view(i, id, feb)).toMatchObject({action: "wait", covered: false});
  const settle: SlotWorker = async db => {
    const [row] = await db.unsafe(
      "select lab.apply_event($1,$2::timestamptz) as outcome", ["consent-boundary", iso(feb)]);
    return row.outcome;
  };
  expect(await queued(i, settle, seedWorker(i, id), feb + 1, [0, 1]))
    .toEqual(["granted", true]);
  await period(id, jan, feb);
  await period(next.id, feb, mar);
  expect(await counts(i)).toMatchObject({orders: 2, attempts: 2, payments: 2, grants: 2});
  await agreement(i, id, true, 0);
  const paid = await ledger(i);
  expect(await device(due(i, id, mar), mar)).toEqual(reply("reserved", true, 0));
  await agreement(i, id, true, 0, mar);
  await unchanged(i, paid);
}, 25000);

it("admits only the first concurrent consent and rejects the second before reading time", async () => {
  const i = 125309, {id} = await first(i);
  const before = await ledger(i);
  expect(await queued(i, seedWorker(i, id), seedWorker(i, id), early, [1, 0]))
    .toEqual([true, false]);
  await agreement(i, id, true, 0);
  await unchanged(i, before);
}, 25000);

it("rejects a foreign consent before reading the clock or changing either account", async () => {
  const i = 125310, other = 125311, {id} = await first(i);
  const ownerLedger = await ledger(i), otherLedger = await ledger(other);
  let reads = 0;
  expect(await consent(other, id, () => { reads++; return early; })).toBe(false);
  expect(reads).toBe(0);
  await stillUnenrolled(i, ownerLedger);
  await stillUnenrolled(other, otherLedger);
}, 20000);

// Check the reader against the stored grants, without manufacturing a snapshot.
async function statusRead(i: number, now: number, plan = "pro") {
  return session(async db => {
    let reads = 0;
    const frame = await readStatusSnapshot(db, actor(i), plan, "intro", () => {
      reads++;
      return now;
    });
    expect(reads).toBe(1);
    if (!frame) throw new Error("MISSING_OWNED_SNAPSHOT");
    expect(frame.asOfMs).toBe(now);
    expect(frame.ownerStudentId).toBe(actor(i));
    expect(frame.scope).toEqual({studentId: actor(i), planId: plan, lessonScope: "intro"});
    return frame;
  });
}

// Observe the original transaction without any SQL probe before its first domain query.
async function readDuringSettlement(reader: DB, i: number, now: number) {
  let reads = 0, transactions = 0, inside = false;
  const monitored = new Proxy(reader, {
    get(db, key, receiver) {
      if (key !== "begin") return Reflect.get(db, key, receiver);
      return (mode: string, read: (tx: PurchaseConnection) => Promise<unknown>) =>
        db.begin(mode, async tx => {
          transactions++;
          inside = true;
          try {
            const watched = new Proxy(tx, {
              apply(target, self, args) {
                expect(reads).toBe(1);
                return Reflect.apply(target, self, args);
              },
              get(target, property, receiver) {
                if (property === "unsafe") expect(reads).toBe(1);
                return Reflect.get(target, property, receiver);
              },
            });
            const value = await read(watched);
            const [flags] = await tx.unsafe(`select current_setting('transaction_isolation') iso,
              current_setting('transaction_read_only') ro`);
            expect(flags).toMatchObject({iso: "repeatable read", ro: "on"});
            return value;
          } finally {
            inside = false;
          }
        });
    },
  });
  const frame = await readStatusSnapshot(monitored, actor(i), "pro", "intro", () => {
    expect(inside).toBe(true);
    reads++;
    return now;
  });
  expect(transactions).toBe(1);
  expect(reads).toBe(1);
  if (!frame) throw new Error("EXPECTED_PRE_SETTLEMENT_SNAPSHOT");
  return frame;
}

it("holds one read-only subscription snapshot across a committed early settlement", async () => {
  const i = 125501, {id} = await enrolled(i);
  const second = await additional(i, id, early);
  const ref = await begin(i, second.id, early + 1000);
  const key = "snapshot-early-payment", now = early + 4000;
  expect(await save(key, ref, early + 2000)).toBe("saved");
  const old = await session(reader => session(async writer => {
    const [client] = await reader.unsafe("select pg_backend_pid() as pid");
    const work: ReturnType<typeof readDuringSettlement>[] = [];
    try {
      // begin commits on success and rolls back on any error before the reader is joined.
      await writer.begin("isolation level read committed", async tx => {
        await tx.unsafe("lock table lab.events in access exclusive mode");
        const reading = readDuringSettlement(reader, i, now);
        work.push(reading);
        void reading.catch(() => undefined);
        const deadline = Date.now() + 5000;
        let waiting = false;
        while (!waiting && Date.now() < deadline) {
          const [lock] = await tx.unsafe(`select exists (
            select 1 from pg_locks l where l.pid=$1::int
              and l.locktype='relation' and l.relation='lab.events'::regclass
              and not l.granted and pg_backend_pid()=any(pg_blocking_pids(l.pid))
          ) as waiting`, [client.pid]);
          waiting = lock.waiting;
        }
        expect(waiting).toBe(true);
        const [result] = await tx.unsafe(
          "select lab.apply_event($1,$2::timestamptz) as settled", [key, iso(now)]);
        expect(result.settled).toBe("granted");
      });
      return await work[0];
    } finally {
      await Promise.allSettled(work);
    }
  }));
  expect(old).toMatchObject({asOfMs: now, complete: true, underReview: false, paymentOpen: true});
  expect(old.grants.map(g => g.grantId)).toEqual([id]);
  expect(readSubscriptionStatus(old)).toMatchObject({
    asOfMs: now, lesson: {open: true, untilMs: feb, review: false},
    renewal: {state: "on", dueAtMs: null, mayHaveCharged: true},
  });
  const before = JSON.stringify(await contents());
  const fresh = await statusRead(i, now);
  expect(fresh).toMatchObject({complete: true, underReview: false, paymentOpen: false});
  expect(fresh.grants.map(g => g.grantId).sort()).toEqual([id, second.id].sort());
  expect(readSubscriptionStatus(fresh)).toMatchObject({
    asOfMs: now, lesson: {open: true, untilMs: mar, review: false},
    renewal: {state: "on", dueAtMs: mar, mayHaveCharged: false},
  });
  expect(JSON.stringify(await contents()) === before).toBe(true);
}, 25000);

it("isolates the owner and plan from other open payments, conflicts and dispatch evidence", async () => {
  const i = 125502, other = 125503, empty = 125504;
  const {anchor} = await adjacentPaidMonths(i);
  const paidWithoutConsent = await statusRead(i, early + 6000);
  expect(paidWithoutConsent).toMatchObject({agreement: null, complete: true});
  expect(paidWithoutConsent.grants).toHaveLength(2);
  expect(readSubscriptionStatus(paidWithoutConsent)).toMatchObject({
    lesson: {open: true, untilMs: mar, review: false},
    renewal: {state: "none", dueAtMs: null, mayHaveCharged: false},
  });
  expect(await consent(i, anchor, () => early + 6000)).toBe(true);
  const clean = await statusRead(i, feb);
  expect(clean).toMatchObject({complete: true, underReview: false, paymentOpen: false});
  expect(readSubscriptionStatus(clean)).toMatchObject({
    lesson: {open: true, untilMs: mar}, renewal: {state: "on", dueAtMs: mar},
  });

  const plusQuote = await quote(i, "snapshot-plus", feb - 5000, "pro_plus");
  const plusId = orderId(await accept(i, plusQuote, feb - 5000));
  await begin(i, plusId, feb - 1000);
  const a = await enrolled(other);
  expect(await device(due(other, a.id), feb)).toEqual(reply("reserved", true, 0));
  const gateway = fakeGateway(other, a.id);
  const peerLedger = await ledger(other);
  expect(await gateway.run()).toEqual(expect.any(String));
  await gateway.verify(1);
  await dispatched(other, a.id, peerLedger);
  expect(await save(a.key, a.ref, feb - 1000, "failed")).toBe("conflict");
  expect(await save("snapshot-peer-pending", a.ref, feb - 1000)).toBe("saved");

  const before = JSON.stringify(await contents());
  const peer = await statusRead(other, feb);
  expect(peer).toMatchObject({
    agreement: {anchorOrderId: a.id, sent: "maybe", attemptAtMs: feb},
    underReview: true, paymentOpen: true,
  });
  expect(peer.grants.map(g => g.grantId)).toEqual([a.id]);
  const plus = await statusRead(i, feb, "pro_plus");
  expect(plus).toMatchObject({
    agreement: null, grants: [], complete: true, underReview: false, paymentOpen: true,
  });
  expect(await statusRead(i, feb)).toEqual(clean);
  const missing = await statusRead(empty, feb);
  expect(missing).toMatchObject({
    agreement: null, grants: [], complete: true, underReview: false, paymentOpen: false,
  });
  expect(readSubscriptionStatus(missing)).toMatchObject({
    lesson: {open: false}, renewal: {state: "none", mayHaveCharged: false},
  });
  expect(await session(db => readStatusSnapshot(db, actor(i), "pro", "outside", () => feb)))
    .toBeNull();
  expect(await session(db => readStatusSnapshot(db, actor(i), "pro", "intro", () => NaN)))
    .toBeNull();
  expect(JSON.stringify(await contents()) === before).toBe(true);
}, 25000);

it("distinguishes pending money, review, an unsent reservation and a dispatch followed by stop", async () => {
  const i = 125505, a = await enrolled(i);
  expect(await save("snapshot-review", a.ref, early)).toBe("saved");
  expect(await apply("snapshot-review", early + 2000)).toBe("review");
  expect(await save("snapshot-pending", a.ref, early + 3000)).toBe("saved");
  const events = await session(db => db.unsafe(`select outcome from lab.events
    where event_id in ('snapshot-review','snapshot-pending') order by outcome`));
  expect(events.map(e => e.outcome)).toEqual(["pending", "review"]);
  const before = JSON.stringify(await contents());
  const disputed = await statusRead(i, early + 5000);
  expect(disputed).toMatchObject({
    underReview: true, paymentOpen: true, agreement: {attemptAtMs: null, sent: "no"},
  });
  expect(readSubscriptionStatus(disputed)).toMatchObject({
    lesson: {open: true, untilMs: feb, review: false},
    renewal: {state: "review", dueAtMs: null, mayHaveCharged: true},
  });
  expect(JSON.stringify(await contents()) === before).toBe(true);

  const j = 125506, {anchor, gateway, before: paid} = await reservedSlot(j);
  const unsent = await statusRead(j, feb);
  expect(unsent).toMatchObject({
    underReview: false, paymentOpen: false,
    agreement: {anchorOrderId: anchor, attemptAtMs: feb, sent: "no", enabled: true},
  });
  expect(readSubscriptionStatus(unsent)).toMatchObject({
    renewal: {state: "pending", dueAtMs: null, mayHaveCharged: false},
  });
  expect(await gateway.run()).toEqual(expect.any(String));
  expect(await device(choice(j, anchor, "stop", 0, "snapshot-stop"), feb + 1))
    .toEqual(reply("reconcile", false, 1));
  const afterStop = JSON.stringify(await contents());
  const uncertain = await statusRead(j, feb + 1);
  expect(uncertain).toMatchObject({
    underReview: false, paymentOpen: true,
    agreement: {anchorOrderId: anchor, attemptAtMs: feb, sent: "maybe", enabled: false},
  });
  expect(readSubscriptionStatus(uncertain)).toMatchObject({
    renewal: {state: "pending", stopSaved: true, mayHaveCharged: true, dueAtMs: null},
  });
  await gateway.verify(1);
  await dispatched(j, anchor, paid);
  expect(JSON.stringify(await contents()) === afterStop).toBe(true);

  // Foreign keys prevent these inconsistent row combinations from being committed.
  const evidence = {
    attemptAtMs: feb, reservationAtMs: feb, dispatchAtMs: null, reviews: [false], paymentOpen: false,
  };
  for (const mismatch of [
    {reservationAtMs: null}, {attemptAtMs: null}, {reservationAtMs: mar},
    {dispatchAtMs: mar}, {attemptAtMs: null, reservationAtMs: null, dispatchAtMs: feb},
    {reviews: []}, {reviews: [false, false]}, {ambiguous: true},
  ]) {
    expect(resolveRenewalEvidence({...evidence, ...mismatch}))
      .toEqual({underReview: true, paymentOpen: true, sent: "maybe"});
  }
}, 25000);

it("omits a submillisecond period and retains the exact paid periods without promising dates", async () => {
  const i = 125507, {id} = await enrolled(i);
  const second = await additional(i, id, early);
  const ref = await begin(i, second.id, early + 1000);
  expect(await save("snapshot-fractional", ref, early + 2000)).toBe("saved");
  await session(async db => {
    const [decision] = await db.unsafe(`select lab.apply_event('snapshot-fractional',
      $1::timestamptz + interval '500 microseconds') as result`, [iso(feb)]);
    expect(decision.result).toBe("granted");
    const [interval] = await db.unsafe(`select
      starts_at=$2::timestamptz + interval '500 microseconds' as fractional_start,
      ends_at=$3::timestamptz + interval '500 microseconds' as fractional_end
      from lab.grants where order_id=$1`, [second.id, iso(feb), iso(mar)]);
    expect(interval).toMatchObject({fractional_start: true, fractional_end: true});
  });
  const firstOnly = await statusRead(i, feb + 1);
  expect(firstOnly.complete).toBe(false);
  expect(firstOnly.grants.map(g => g.grantId)).toEqual([id]);
  expect(readSubscriptionStatus(firstOnly)).toMatchObject({
    lesson: {open: false, review: true, untilMs: null, nextStartMs: null},
    renewal: {state: "review", dueAtMs: null},
  });

  // A fresh purchase after the gap has exact boundaries and must still open the lesson.
  const activated = at("2027-04-05T12:00");
  const third = await additional(i, second.id, activated - 5000, "snapshot-third");
  await pay(i, third.id, activated - 2000);
  expect(await counts(i)).toMatchObject({orders: 3, attempts: 3, payments: 3, grants: 3});
  const before = JSON.stringify(await contents());
  const partial = await statusRead(i, activated);
  expect(partial.complete).toBe(false);
  expect(partial.grants.map(g => g.grantId).sort()).toEqual([id, third.id].sort());
  expect(readSubscriptionStatus(partial)).toMatchObject({
    lesson: {open: true, review: true, untilMs: null, nextStartMs: null},
    renewal: {state: "review", dueAtMs: null},
  });
  expect(JSON.stringify(await contents()) === before).toBe(true);
}, 25000);

// Synthetic only. A paid period must not inherit consent across a real gap.
const gapStart = at("2027-03-05T12:00"), gapEnd = at("2027-04-05T12:00");
async function nextAfterGap(i: number, previous: string, when = gapStart, key = "gap-order") {
  const {id} = await additional(i, previous, when - 6000, key);
  await pay(i, id, when - 2000, when);
  return id;
}
const replaceGap = (i: number, previous: string, next: string): SlotWorker =>
  (db, clock) => replaceAgreementAfterGap(db, actor(i), previous, next, clock, consentId(next));
const grantAgain = (i: number, previous: string, next: string, time: number, offer = consentId(next)) =>
  session(db => replaceAgreementAfterGap(db, actor(i), previous, next, () => time, offer));
const gapHistory = (i: number) => session(async db =>
  [...await db.unsafe(`select anchor_order_id as id, superseded_by as replacement, enabled,
    last_seq as seq, attempt_at_ms::text as due from lab.renewal_agreements
    where student=$1 and plan='pro' order by anchor_ms`, [actor(i)])]);

it("requires new consent from the correct owner inside the actual replacement month", async () => {
  const i = 126001, a = await enrolled(i);
  const b = await nextAfterGap(i, a.id);
  await period(b, gapStart, gapEnd);
  await expect(session(db => db.unsafe(
    `insert into lab.renewal_agreements(anchor_order_id,student,plan,lesson,anchor_ms)
     values ($1,$2,'pro','intro',$3::bigint)`, [b,actor(i),String(gapStart)])))
    .rejects.toMatchObject({code:"23505",constraint_name:"one_current_renewal"});
  const before = await contents();
  expect(await consent(i, b, () => gapStart)).toBe(false);
  expect(await grantAgain(i + 100, a.id, b, gapStart)).toBe(false);
  expect(await grantAgain(i, "unknown-previous", b, gapStart)).toBe(false);
  expect(await grantAgain(i, a.id, "unknown-next", gapStart)).toBe(false);
  expect(await grantAgain(i, a.id, b, gapStart - 1)).toBe(false);
  expect(await grantAgain(i, a.id, b, gapEnd)).toBe(false);
  expect(await contents()).toEqual(before);
  const paid = await ledger(i);
  expect(await grantAgain(i, a.id, b, gapStart)).toBe(true);
  expect(await grantAgain(i, a.id, b, gapStart + 1)).toBe(false);
  expect(await gapHistory(i)).toEqual([
    {id:a.id, replacement:b, enabled:true, seq:0, due:null},
    {id:b, replacement:null, enabled:true, seq:0, due:null},
  ]);
  expect(await ledger(i)).toEqual(paid);
}, 25000);

it("rejects touching periods and rejects a replacement month expired inside a longer chain", async () => {
  const i = 126002, a = await enrolled(i);
  const b = await additional(i, a.id, early);
  await pay(i, b.id, early + 3000);
  await period(b.id, feb, mar);
  await expect(session(db => db.unsafe(
    "update lab.renewal_agreements set superseded_by=$2 where anchor_order_id=$1",
    [a.id,b.id]))).rejects.toMatchObject({code:"P0001",message:"INVALID_RENEWAL_TRANSITION"});
  expect(await grantAgain(i, a.id, b.id, feb)).toBe(false);
  const c = await additional(i, b.id, feb + 10000, "gap-touch-third");
  await pay(i, c.id, feb + 13000);
  expect(await grantAgain(i, a.id, c.id, mar)).toBe(false);
  await agreement(i, a.id, true, 0);

  const j = 126003, old = await enrolled(j);
  const second = await nextAfterGap(j, old.id);
  const third = await additional(j, second, gapStart + 10000, "gap-linked-third");
  await pay(j, third.id, gapStart + 13000);
  await period(second, gapStart, gapEnd);
  const before = await contents();
  expect(await grantAgain(j, old.id, second, gapEnd)).toBe(false);
  expect(await contents()).toEqual(before);
  expect(await grantAgain(j, old.id, third.id, gapEnd)).toBe(true);
  expect((await gapHistory(j))[1]).toMatchObject({id:third.id,enabled:true,seq:0});
}, 25000);

it("serializes concurrent replacement consents and rejects a stale stop behind them", async () => {
  const i = 126004, a = await enrolled(i), b = await nextAfterGap(i, a.id);
  const op = replaceGap(i, a.id, b);
  expect(await queued(i, op, op, gapStart + 1, [1, 0, 0],
    choice(i, a.id, "stop", 0, "gap-delayed-stop")))
    .toEqual([true, false, reply("denied", null, null)]);
  const history = await gapHistory(i);
  expect(history).toHaveLength(2);
  expect(history[1]).toEqual({id:b, replacement:null, enabled:true, seq:0, due:null});
  await expect(session(db => db.unsafe(
    "update lab.renewal_agreements set enabled=false,last_seq=last_seq+1 where anchor_order_id=$1",
    [a.id]))).rejects.toMatchObject({code:"P0001",message:"INVALID_RENEWAL_TRANSITION"});
  expect(await gapHistory(i)).toEqual(history);
}, 25000);

it("rolls back history and commands when the new agreement fails to save", async () => {
  const i = 126005, a = await enrolled(i);
  expect(await device(choice(i, a.id, "stop", 0, "gap-stop-rollback"), early))
    .toEqual(reply("stopped", false, 1));
  const b = await nextAfterGap(i, a.id);
  const before = await contents();
  await session(db => db.begin(async tx => {
    await tx.unsafe(`create function lab.fail_gap_126005() returns trigger
      language plpgsql set search_path=pg_catalog as $test$
      begin
        if not exists(select 1 from lab.renewal_agreements p where p.student=new.student
          and p.plan=new.plan and p.superseded_by=new.anchor_order_id)
        then raise exception 'MISSING_FROZEN_PREDECESSOR'; end if;
        raise exception 'LAB_SUCCESSOR_FAILED';
      end; $test$`);
    await tx.unsafe(`create trigger fail_gap_126005 after insert on lab.renewal_agreements
      for each row when (new.student='buyer-126005') execute function lab.fail_gap_126005()`);
  }));
  try {
    await expect(grantAgain(i, a.id, b, gapStart)).rejects.toMatchObject({
      code:"P0001",message:"LAB_SUCCESSOR_FAILED",
    });
    expect(await contents()).toEqual(before);
  } finally {
    await session(db => db.begin(async tx => {
      await tx.unsafe("drop trigger fail_gap_126005 on lab.renewal_agreements");
      await tx.unsafe("drop function lab.fail_gap_126005()");
    }));
  }
  await expect(session(db => db.unsafe(
    "update lab.renewal_agreements set superseded_by=$2,last_seq=last_seq+1 where anchor_order_id=$1",
    [a.id,b]))).rejects.toMatchObject({code:"P0001",message:"INVALID_RENEWAL_TRANSITION"});
  expect(await grantAgain(i, a.id, b, gapStart)).toBe(true);
  expect((await gapHistory(i))[0]).toEqual({id:a.id, replacement:b, enabled:false, seq:1, due:null});
}, 25000);

it("guards active reservations and unresolved dispatches before accepting a successor", async () => {
  for (const i of [126006,126007]) {
    const {anchor,gateway} = await reservedSlot(i);
    const sent = i === 126007;
    if (sent) {
      const original = await ledger(i);
      expect(await gateway.run()).toEqual(expect.any(String));
      await dispatched(i, anchor, original);
      expect(await device(choice(i, anchor, "stop", 0, "gap-uncertain-stop"), feb+1))
        .toEqual(reply("reconcile",false,1));
    }
    const before = await contents();
    await expect(session(db => db.unsafe(
      "update lab.renewal_agreements set superseded_by=$2 where anchor_order_id=$1",
      [anchor,"gap-blocked-"+i]))).rejects.toMatchObject({
        code:"P0001",message: sent ? "RENEWAL_DISPATCH_UNRESOLVED" : "RENEWAL_RESERVATION_ACTIVE",
      });
    expect(await contents()).toEqual(before);
    await gateway.verify(sent ? 1 : 0);
  }
}, 25000);

it("keeps a stopped unsent slot and all historic payment evidence across two gaps", async () => {
  const i = 126008;
  const nov = at("2026-11-05T12:00"), dec = at("2026-12-05T12:00");
  const b0 = at("2026-12-10T12:00"), b1 = at("2027-01-10T12:00");
  const c0 = at("2027-01-15T12:00"), c1 = at("2027-02-15T12:00");
  const a = await first(i, nov);
  expect(await consent(i, a.id, () => nov + 1)).toBe(true);
  expect(await device(due(i,a.id,dec),dec)).toEqual(reply("reserved",true,0));
  expect(await device(choice(i,a.id,"stop",0,"gap-first-stop"),dec+1))
    .toEqual(reply("reconcile",false,1));
  const b = await nextAfterGap(i,a.id,b0,"gap-second");
  expect(await grantAgain(i,a.id,b,b0)).toBe(true);
  const c = await nextAfterGap(i,b,c0,"gap-third");
  expect(await queued(i,replaceGap(i,b,c),choice(i,b,"stop",0,"gap-stop-second"),c0+1,[1,0]))
    .toEqual([true,reply("denied",null,null)]);
  expect(await gapHistory(i)).toEqual([
    {id:a.id,replacement:b,enabled:false,seq:1,due:String(dec)},
    {id:b,replacement:c,enabled:true,seq:0,due:null},
    {id:c,replacement:null,enabled:true,seq:0,due:null},
  ]);
  const send = (id: string,t: number) =>
    session(db => claimRenewalDispatch(db,actor(i),id,() => t,t));
  expect(await send(a.id,dec)).toBeNull();
  expect(await device(due(i,c,c1),c1)).toEqual(reply("reserved",true,0));
  expect(await save("gap-paid-replay",a.ref,a.paid)).toBe("saved");
  expect(await send(c,c1)).toBeNull();
  expect(await apply("gap-paid-replay",c1)).toBe("duplicate");
  const paidHistory = await ledger(i);
  const request = await send(c,c1);
  expect(request).toEqual(expect.any(String));
  const link = await dispatched(i, c, paidHistory, c1);
  expect(link.requestId === request).toBe(true);
  expect(await send(c,c1)).toBeNull();
  await dispatched(i, c, paidHistory, c1);
  await period(a.id,nov,dec);
  await period(b,b0,b1);
  await period(c,c0,c1);
  const slots = await session(db => db.unsafe(
    `select r.anchor_order_id as id, d.request_id is not null as sent
     from lab.renewal_reservations r left join lab.renewal_dispatches d
     using(student,plan,due_at_ms) where r.student=$1 order by r.due_at_ms`,[actor(i)]));
  expect([...slots]).toEqual([{id:a.id,sent:false},{id:c,sent:true}]);
}, 25000);

// History is read from the same synthetic purchase and renewal paths as the base suite.
const historyStart = at("2026-11-05T12:00"), historyEnd = at("2026-12-05T12:00");
const historyMid = at("2026-12-10T12:00"), historyMidEnd = at("2027-01-10T12:00");

async function stopUnsentHistory(i: number, id: string, end: number, command: string) {
  expect(await device(due(i, id, end), end)).toEqual(reply("reserved", true, 0));
  expect(await device(choice(i, id, "stop", 0, command), end + 1))
    .toEqual(reply("reconcile", false, 1));
}

it("reads the current renewal across two stopped unsent reservations and one dispatch", async () => {
  const i = 126201, a = await first(i, historyStart);
  expect(await consent(i, a.id, () => historyStart + 1)).toBe(true);
  await stopUnsentHistory(i, a.id, historyEnd, "history-stop-first");
  const b = await nextAfterGap(i, a.id, historyMid, "history-second");
  expect(await grantAgain(i, a.id, b, historyMid)).toBe(true);
  await stopUnsentHistory(i, b, historyMidEnd, "history-stop-second");
  const c = await nextAfterGap(i, b, jan, "history-third");
  expect(await grantAgain(i, b, c, jan)).toBe(true);
  await period(a.id, historyStart, historyEnd);
  await period(b, historyMid, historyMidEnd);
  await period(c, jan, feb);
  const original = await ledger(i);
  const past = [
    {id: a.id, replacement: b, enabled: false, seq: 1, due: String(historyEnd)},
    {id: b, replacement: c, enabled: false, seq: 1, due: String(historyMidEnd)},
  ];
  expect(await gapHistory(i)).toEqual([
    ...past, {id: c, replacement: null, enabled: true, seq: 0, due: null},
  ]);

  const gateway = fakeGateway(i, c);
  await gateway.verify(0);
  const active = await statusRead(i, feb - 1);
  expect(active.grants.map(g => g.grantId).sort()).toEqual([a.id, b, c].sort());
  expect(active).toMatchObject({
    complete: true, paymentOpen: false, underReview: false,
    agreement: {anchorOrderId: c, anchorMs: jan, enabled: true, attemptAtMs: null, sent: "no"},
  });
  expect(readSubscriptionStatus(active)).toMatchObject({
    lesson: {open: true, review: false, untilMs: feb, nextStartMs: null},
    renewal: {state: "on", dueAtMs: feb, stopSaved: false, mayHaveCharged: false},
  });

  expect(await device(due(i, c), feb)).toEqual(reply("reserved", true, 0));
  const unsent = await statusRead(i, feb);
  expect(unsent).toMatchObject({
    underReview: false, paymentOpen: false,
    agreement: {anchorOrderId: c, attemptAtMs: feb, enabled: true, sent: "no"},
  });
  expect(readSubscriptionStatus(unsent)).toMatchObject({
    lesson: {open: false, untilMs: null},
    renewal: {state: "pending", dueAtMs: null, stopSaved: false, mayHaveCharged: false},
  });
  expect(await gateway.run()).toEqual(expect.any(String));
  expect(await device(choice(i, c, "stop", 0, "history-stop-current"), feb + 1))
    .toEqual(reply("reconcile", false, 1));
  const beforeRead = JSON.stringify(await contents());
  const stopped = await statusRead(i, feb + 1);
  expect(stopped).toMatchObject({
    complete: true, underReview: false, paymentOpen: true,
    agreement: {anchorOrderId: c, anchorMs: jan, attemptAtMs: feb, enabled: false, sent: "maybe"},
  });
  expect(readSubscriptionStatus(stopped)).toMatchObject({
    lesson: {open: false, review: false, untilMs: null},
    renewal: {state: "pending", dueAtMs: null, stopSaved: true, mayHaveCharged: true},
  });
  expect(await gapHistory(i)).toEqual([
    ...past, {id: c, replacement: null, enabled: false, seq: 1, due: String(feb)},
  ]);
  await gateway.verify(1);
  await dispatched(i, c, original);
  expect(JSON.stringify(await contents()) === beforeRead).toBe(true);
}, 25000);

async function historyPlusOrder(i: number, time: number, previous?: string) {
  const q = await quote(i, previous ? "history-plus-new" : "history-plus-first",
    time - 5000, "pro_plus");
  const result = previous
    ? await again(i, q, previous, time - 4000)
    : await accept(i, q, time - 4000);
  const id = orderId(result);
  if (!result || !("amountMinor" in result) || typeof result.amountMinor !== "number") {
    throw new Error("MISSING_SAVED_PLUS_PRICE");
  }
  await paidNow(i, id, time, result.amountMinor);
  await renewalOffer(i, consentId(id), undefined, undefined, "pro_plus");
  return id;
}

it("isolates agreement history by learner and plan even at the same due instant", async () => {
  const i = 126202, other = 126203;
  const a = await first(i, historyStart);
  expect(await consent(i, a.id, () => historyStart + 1)).toBe(true);
  const b = await nextAfterGap(i, a.id, jan, "history-clean");
  expect(await grantAgain(i, a.id, b, jan)).toBe(true);
  const clean = await statusRead(i, feb + 1);
  expect(clean).toMatchObject({
    complete: true, underReview: false, paymentOpen: false,
    agreement: {anchorOrderId: b, enabled: true, attemptAtMs: null, sent: "no"},
  });
  expect(clean.grants.map(g => g.grantId).sort()).toEqual([a.id, b].sort());
  expect(readSubscriptionStatus(clean)).toMatchObject({
    renewal: {state: "ended", dueAtMs: null, stopSaved: false, mayHaveCharged: false},
  });

  const oldPlus = await historyPlusOrder(i, historyStart);
  expect(await consent(i, oldPlus, () => historyStart + 1)).toBe(true);
  await stopUnsentHistory(i, oldPlus, historyEnd, "history-plus-old-stop");
  const currentPlus = await historyPlusOrder(i, jan, oldPlus);
  expect(await grantAgain(i, oldPlus, currentPlus, jan)).toBe(true);
  await stopUnsentHistory(i, currentPlus, feb, "history-plus-new-stop");

  const peer = await enrolled(other);
  expect(await device(due(other, peer.id), feb)).toEqual(reply("reserved", true, 0));
  const gateway = fakeGateway(other, peer.id);
  const peerLedger = await ledger(other);
  expect(await gateway.run()).toEqual(expect.any(String));
  await gateway.verify(1);
  await dispatched(other, peer.id, peerLedger);
  expect(await save(peer.key, peer.ref, feb - 1000, "failed")).toBe("conflict");
  expect(await save("history-peer-open", peer.ref, feb - 1000)).toBe("saved");
  const beforeRead = JSON.stringify(await contents());
  const foreign = await statusRead(other, feb + 1);
  expect(foreign).toMatchObject({
    underReview: true, paymentOpen: true, agreement: {anchorOrderId: peer.id, sent: "maybe"},
  });
  const plus = await statusRead(i, feb + 1, "pro_plus");
  expect(plus.grants.map(g => g.grantId).sort()).toEqual([oldPlus, currentPlus].sort());
  expect(plus).toMatchObject({
    underReview: false, paymentOpen: false,
    agreement: {anchorOrderId: currentPlus, attemptAtMs: feb, enabled: false, sent: "no"},
  });
  expect(readSubscriptionStatus(plus)).toMatchObject({
    renewal: {state: "stopped", stopSaved: true, mayHaveCharged: false},
  });
  expect(await statusRead(i, feb + 1)).toEqual(clean);
  expect(await session(db => readStatusSnapshot(db, actor(i), "pro", "outside", () => feb + 1)))
    .toBeNull();
  expect(JSON.stringify(await contents()) === beforeRead).toBe(true);
}, 25000);

// The following malformed histories cannot be committed through the guarded store.
function syntheticHistory() {
  const scope = {studentId: actor(126204), planId: "pro", lessonScope: "intro"};
  function row(id: string, startMs: number, next: string | null): AgreementHistoryRow {
    return {
      anchor_order_id: id, student: scope.studentId, plan: scope.planId, lesson: scope.lessonScope,
      enabled: true, anchor_ms: String(startMs), superseded_by: next,
      attempt_ms: null, reservation_anchor: null, reserved_ms: null, dispatched_ms: null,
    };
  }
  const a = row("prior-a", historyStart, "prior-b");
  const b = row("prior-b", historyMid, "current");
  const c = row("current", jan, null);
  const paid = new Set([a.anchor_order_id, b.anchor_order_id, c.anchor_order_id]);
  const resolve = (rows: readonly AgreementHistoryRow[], owned = paid) =>
    resolveAgreementHistory(rows, scope, owned);
  return {a, b, c, resolve, scope};
}

it("rejects broken renewal chains even with one apparent current agreement", () => {
  const {a, b, c, resolve} = syntheticHistory();
  expect(resolve([])).toEqual({current: null, ambiguous: false});
  // Storage order is arbitrary. The references determine the only valid path.
  expect(resolve([c, a, b])).toEqual({current: c, ambiguous: false});
  expect(resolve([a, {...b, superseded_by: a.anchor_order_id}, c])).toBeNull();
  expect(resolve([a, {...b, superseded_by: null}, c])).toBeNull();
  expect(resolve([a, {...b, superseded_by: "missing"}, c])).toBeNull();
  expect(resolve([{...a, superseded_by: c.anchor_order_id}, b, c])).toBeNull();
  expect(resolve([{...a, anchor_ms: historyMid + 1}, b, c])).toBeNull();
  expect(resolve([{...a, anchor_ms: historyMid}, b, c])).toBeNull();
  expect(resolve([a, b, c], new Set([b.anchor_order_id, c.anchor_order_id]))).toBeNull();
  for (const mismatch of [{student: actor(126205)}, {plan: "pro_plus"}, {lesson: "outside"}]) {
    expect(resolve([{...a, ...mismatch}, b, c])).toBeNull();
  }
  // A broken chain stays unverifiable even with a dispatch. Never turn it into "none".
  const sent = {...c, attempt_ms: feb, reserved_ms: feb, reservation_anchor: c.anchor_order_id,
    dispatched_ms: feb};
  expect(resolve([a, {...b, superseded_by: "missing"}, sent])).toBeNull();
});

it("flags uncertain historical reservations without losing the current agreement", () => {
  const {a, b, c, resolve, scope} = syntheticHistory();
  const stopped = {
    ...a, enabled: false, attempt_ms: historyEnd, reservation_anchor: a.anchor_order_id,
    reserved_ms: String(historyEnd),
  };
  expect(resolve([b, c, stopped])).toEqual({current: c, ambiguous: false});
  for (const mismatch of [
    {enabled: true},
    {reservation_anchor: null, reserved_ms: null},
    {reservation_anchor: b.anchor_order_id},
    {reserved_ms: historyEnd + 1},
    {dispatched_ms: historyEnd},
    {dispatched_ms: historyEnd + 1},
    {attempt_ms: null},
  ]) {
    const evidence = resolve([c, {...stopped, ...mismatch}, b]);
    expect(evidence).toEqual({current: c, ambiguous: true});
    if (!evidence) throw new Error("EXPECTED_CURRENT_AGREEMENT");
    const flags = resolveRenewalEvidence({
      attemptAtMs: null, reservationAtMs: null, dispatchAtMs: null, reviews: [false],
      paymentOpen: false, ambiguous: evidence.ambiguous,
    });
    expect(flags).toEqual({underReview: true, paymentOpen: true, sent: "maybe"});
    expect(readSubscriptionStatus({
      ownerStudentId: scope.studentId, scope, complete: true, asOfMs: early,
      underReview: flags.underReview, paymentOpen: flags.paymentOpen,
      grants: [
        {...scope, grantId: a.anchor_order_id, startsAtMs: historyStart, endsAtMs: historyEnd, status: "valid"},
        {...scope, grantId: b.anchor_order_id, startsAtMs: historyMid, endsAtMs: historyMidEnd, status: "valid"},
        {...scope, grantId: c.anchor_order_id, startsAtMs: jan, endsAtMs: feb, status: "valid"},
      ],
      agreement: {scope, anchorOrderId: c.anchor_order_id, anchorMs: jan,
        consent: "valid", enabled: c.enabled, attemptAtMs: null, sent: flags.sent},
    })).toMatchObject({
      lesson: {open: true, untilMs: feb},
      renewal: {state: "review", dueAtMs: null, mayHaveCharged: true},
    });
  }
  const current = {...c, attempt_ms: feb, reservation_anchor: c.anchor_order_id, reserved_ms: feb + 1};
  expect(resolve([a, b, current])).toEqual({current, ambiguous: true});
});

// These writes use an independent connection and valid owner, offer and predecessor.
// The same direct order must succeed after a stopped, provably unsent reservation.
async function directOrder(i: number, anchor: string, offer: string, t: number) {
  return session(db => db.unsafe(`insert into lab.orders
    (product_id,plan,market,term,revision,currency,amount,quote_id,buyer,student,
     expires_at_ms,original_minor,issued_at_ms,accepted_at_ms,retry_until_ms,previous_paid_id)
    select product_id,plan,market,term,revision,currency,amount,quote_id,buyer,student,
     expires_at_ms,original_minor,issued_at_ms,$1::bigint,$2::bigint,$3
    from lab.quotes where quote_id=$4 and buyer=$5 and student=$5 and plan='pro'
      and issued_at_ms <= $1::bigint and $1::bigint < expires_at_ms
    returning order_id`, [t, t + 60000, anchor, offer, actor(i)]));
}

async function rejectDirectReservation(i: number, anchor: string,
  message = "RENEWAL_OPEN_ORDER", when = feb) {
  await expect(session(db => db.begin("isolation level read committed", async tx => {
    const marked = await tx.unsafe(`update lab.renewal_agreements set attempt_at_ms=$2::bigint
      where anchor_order_id=$1 and student=$3 and plan='pro' and enabled
        and superseded_by is null and attempt_at_ms is null returning anchor_order_id`,
      [anchor, when, actor(i)]);
    expect(marked).toHaveLength(1);
    await tx.unsafe(`insert into lab.renewal_reservations(anchor_order_id, student, plan, due_at_ms)
      values ($1,$2,'pro',$3::bigint)`, [anchor, actor(i), when]);
  }))).rejects.toMatchObject({code: "P0001", message});
  await agreement(i, anchor, true, 0);
}

it("keeps an open manual order exclusive even after its retry price and quote expire", async () => {
  // At the exact retry boundary the quote is valid. Later both limits have passed.
  for (const [i, age] of [[126573, 60000], [126574, 180001]] as const) {
    const {id: anchor} = await enrolled(i);
    const {id, q} = await additional(i, anchor, feb - age, "expired-order");
    const before = await ledger(i);
    const gateway = fakeGateway(i, anchor);
    expect(await view(i, id, feb - age + 59999)).toMatchObject({current_id: id, action: "pay"});
    expect(await revisit(i, q, id, feb)).toEqual({reason: "price"});
    expect(await device(due(i, anchor), feb)).toEqual(reply("review", true, 0));
    await agreement(i, anchor, true, 0);
    await rejectDirectReservation(i, anchor);
    expect(await gateway.run()).toBeNull();
    await gateway.verify(0);
    expect(await start(i, id, feb)).toMatchObject({action: "price", current_id: id, attempt_id: null});
    expect(await session(db => insertOn(db, i, id, feb))).toHaveLength(0);
    expect(await view(i, id, feb)).toMatchObject({
      action: "price", current_id: id, amount: 10000, currency: "EGP", covered: false, until: null,
    });
    await period(anchor, jan, feb);
    await unchanged(i, before);
  }
}, 25000);

it("permits direct manual insertion and explicit replacement only after a proven unsent stop", async () => {
  const i = 126575, {id: anchor} = await enrolled(i);
  const offer = await quote(i, "unaccepted", feb - 30000);
  const before = await ledger(i);
  const gateway = fakeGateway(i, anchor);
  // A separate, time-bounded connection must fail fast, not wait on the occupied slot.
  await session(db => db.begin(async tx => {
    await tx.unsafe("select pg_advisory_xact_lock(hashtext($1),hashtext('pro'))", [actor(i)]);
    await expect(directOrder(i, anchor, offer, feb)).rejects.toMatchObject({
      code: "P0001", message: "RENEWAL_SLOT_BUSY",
    });
  }));
  await unchanged(i, before);
  await gateway.verify(0);
  expect(await device(due(i, anchor), feb)).toEqual(reply("reserved", true, 0));
  await agreement(i, anchor, true, 0, feb);
  expect(await view(i, anchor, feb)).toMatchObject({
    current_id: null, action: "wait", can_purchase_again: false,
  });
  const held = {code: "P0001", message: "RENEWAL_SLOT_HELD"};
  await expect(directOrder(i, anchor, offer, feb)).rejects.toMatchObject(held);
  await unchanged(i, before);
  expect(await device(choice(i, anchor, "stop", 0, "direct-stop"), feb))
    .toEqual(reply("reconcile", false, 1));
  const accepted = await directOrder(i, anchor, offer, feb);
  expect(accepted).toHaveLength(1);
  const original = accepted[0].order_id;
  expect(original).toEqual(expect.any(String));
  expect(await view(i, original, feb)).toMatchObject({current_id: original, action: "pay"});
  expect(await gateway.run()).toBeNull();
  expect(await view(i, original, feb + 60000)).toMatchObject({current_id: original, action: "price"});
  const nextOffer = await quote(i, "replace-after-stop", feb + 60000);
  const replacement = orderId(await session(db =>
    replacePersonalOrder(dbStore(db, feb + 60000), user(i), nextOffer, original)));
  expect(replacement).not.toBe(original);
  expect(await revisit(i, offer, original, feb + 60001)).toEqual({reason: "replaced"});
  expect(await start(i, original, feb + 60001)).toMatchObject({
    current_id: replacement, attempt_id: null, action: "pay",
  });
  await begin(i, replacement, feb + 60001);
  await agreement(i, anchor, false, 1, feb);
  await gateway.verify(0);
  await period(anchor, jan, feb);
  expect(await counts(i)).toMatchObject({orders: 3, attempts: 2, payments: 1, grants: 1});

  const j = 126576, unresolved = await reservedSlot(j);
  expect(await unresolved.gateway.run()).toEqual(expect.any(String));
  expect(await device(choice(j, unresolved.anchor, "stop", 0, "direct-sent-stop"), feb + 1))
    .toEqual(reply("reconcile", false, 1));
  await expect(directOrder(j, unresolved.anchor, unresolved.offer, feb + 1)).rejects.toMatchObject(held);
  await unresolved.gateway.verify(1);
  await agreement(j, unresolved.anchor, false, 1, feb);
  await dispatched(j, unresolved.anchor, unresolved.before);
}, 25000);

it("rereads manual acceptance and renewal reservation in both orders after the slot lock", async () => {
  for (const [i, manualFirst] of [[126577, true], [126578, false]] as const) {
    const {id: anchor} = await enrolled(i);
    const offer = await quote(i, "queued-accept", feb - 1000);
    const before = await ledger(i);
    const gateway = fakeGateway(i, anchor);
    const buy = (db: DB, clock: () => number) =>
      purchaseAgain(makeOrderStore(db, clock, ms => ms + 60000), user(i), offer, anchor);
    if (manualFirst) {
      const [accepted, renewal] = await queued(i, buy, due(i, anchor));
      const id = orderId(accepted);
      expect(renewal).toEqual(reply("review", true, 0));
      await agreement(i, anchor, true, 0);
      await rejectDirectReservation(i, anchor);
      expect(await gateway.run()).toBeNull();
      await gateway.verify(0);
      await begin(i, id, feb);
      await oneManual(i, anchor, id);
    } else {
      const [renewal, denied] = await queued(i, due(i, anchor), buy);
      expect(renewal).toEqual(reply("reserved", true, 0));
      expect(denied).toEqual(heldReview(anchor));
      await agreement(i, anchor, true, 0, feb);
      await blockedPurchase(i, anchor, offer, feb);
      await unchanged(i, before);
      expect(await gateway.run()).toEqual(expect.any(String));
      await gateway.verify(1);
      await dispatched(i, anchor, before);
    }
  }
}, 25000);

// An attempted direct reservation must reach its own guard even without a manual order.
it("rejects a direct reservation on pending evidence until the duplicate is resolved", async () => {
  const i = 126701, a = await enrolled(i);
  expect(await save("reserve-pending", a.ref, a.paid)).toBe("saved");
  const [event] = await session(db => db.unsafe(
    "select outcome from lab.events where event_id='reserve-pending'"));
  expect(event.outcome).toBe("pending");
  expect(await view(i, a.id, feb)).toMatchObject({action:"wait", current_id:null, under_review:false});
  const before = await ledger(i);
  await rejectDirectReservation(i, a.id, "RENEWAL_SLOT_UNAVAILABLE");
  await unchanged(i, before);
  expect(await apply("reserve-pending", feb)).toBe("duplicate");
  const settled = await ledger(i);
  expect(await device(due(i, a.id), feb)).toEqual(reply("reserved", true, 0));
  await agreement(i, a.id, true, 0, feb);
  await fakeGateway(i, a.id).verify(0);
  await unchanged(i, settled);
}, 25000);

it("rejects a direct reservation on contradictory evidence without removing the grant", async () => {
  const i = 126702, a = await enrolled(i);
  expect(await save(a.key, a.ref, feb - 1000, "failed")).toBe("conflict");
  expect(await view(i, a.id, feb)).toMatchObject({action:"review", current_id:null, under_review:true});
  const before = await ledger(i);
  await rejectDirectReservation(i, a.id, "RENEWAL_SLOT_UNAVAILABLE");
  await period(a.id, jan, feb);
  await fakeGateway(i, a.id).verify(0);
  await unchanged(i, before);
}, 25000);

it("rejects a busy direct reservation and a wrong due instant on a valid agreement", async () => {
  const i = 126703, {id} = await enrolled(i), before = await ledger(i);
  await session(db => db.begin(async tx => {
    await tx.unsafe("select pg_advisory_xact_lock(hashtext($1),hashtext('pro'))", [actor(i)]);
    await rejectDirectReservation(i, id, "RENEWAL_SLOT_BUSY");
  }));
  await rejectDirectReservation(i, id, "INVALID_RENEWAL_CONSENT", feb + 1);
  expect(await device(due(i, id), feb)).toEqual(reply("reserved", true, 0));
  await agreement(i, id, true, 0, feb);
  await fakeGateway(i, id).verify(0);
  await unchanged(i, before);
}, 25000);

it("rejects missing, purchase, foreign, wrong-plan and wrong-amount renewal offers", async () => {
  const i = 126704, a = await first(i), peer = await first(126705);
  const plus = await renewalOffer(i, "consent-plus", jan, feb, "pro_plus");
  const higher = await renewalOffer(i, "consent-higher", jan, feb, "pro", 1);
  const outdated = await renewalOffer(i, "consent-old-terms", jan, feb, "pro", 0, "renewal-v0");
  const purchase = await quote(i, "purchase-only", early);
  const before = await contents();
  for (const key of ["", "consent-absent", purchase, consentId(peer.id), plus, higher, outdated]) {
    expect(await consent(i, a.id, () => early, key)).toBe(false);
  }
  await expect(session(db => db.unsafe(`insert into lab.quotes
    select product_id,plan,market,term,revision,currency,amount,quote_id,buyer,student,
      expires_at_ms,original_minor,issued_at_ms from lab.renewal_offers where quote_id=$1`,
    [consentId(a.id)]))).rejects.toMatchObject({code:"23514", constraint_name:"purchase_quote_namespace"});
  expect(await contents()).toEqual(before);
  expect(await consent(i, a.id, () => early)).toBe(true);
  await agreement(i, a.id, true, 0);
}, 25000);

async function agreed(i: number, id: string, key: string, time: number, amount = 10000, rev = 1) {
  const rows = await session(db => db.unsafe(`select a.consented_at_ms::text as accepted,
      o.amount, o.original_minor, o.currency, o.term, o.product_id, o.market, o.revision,
      o.amount_unit, o.terms_version, o.quote_id=$3 as matched, o.student=a.student and o.buyer=a.student as owned
    from lab.renewal_agreements a join lab.renewal_offers o
      on o.quote_id=a.consent_quote_id and o.plan=a.plan
    where a.student=$1 and a.anchor_order_id=$2 and a.plan='pro'`, [actor(i), id, key]));
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    accepted:String(time), amount, original_minor:amount, currency:"EGP", term:"month",
    product_id:"pro", market:"EG", amount_unit:"minor", revision:rev, terms_version:"renewal-v1", matched:true, owned:true,
  });
}

it("records the exact post-lock consent instant and keeps approval after offer expiry", async () => {
  const i = 126706, {id} = await first(i);
  const key = await renewalOffer(i, "consent-one-ms", early, early + 1);
  const before = await ledger(i);
  expect(await consent(i, id, () => early - 1, key)).toBe(false);
  const request: SlotWorker = (db, clock) => seedAgreement(db, actor(i), id, clock, key);
  expect(await queued(i, request, request, early, [1, 0])).toEqual([true, false]);
  await agreed(i, id, key, early);
  expect(await device(due(i, id), feb)).toEqual(reply("reserved", true, 0));
  const gateway = fakeGateway(i, id);
  expect(await gateway.run()).toEqual(expect.any(String));
  await gateway.verify(1);
  await dispatched(i, id, before);
}, 25000);

it("rejects an expired or previously accepted offer for the successor after a gap", async () => {
  const i = 126707, a = await enrolled(i), b = await nextAfterGap(i, a.id);
  const expired = await renewalOffer(i, "consent-gap-expired", early, gapStart);
  const before = await contents();
  for (const key of [expired, consentId(a.id), "consent-unknown"]) {
    expect(await grantAgain(i, a.id, b, gapStart, key)).toBe(false);
  }
  expect(await contents()).toEqual(before);
  expect(await grantAgain(i, a.id, b, gapStart)).toBe(true);
  await agreed(i, a.id, consentId(a.id), jan + 1);
  await agreed(i, b, consentId(b), gapStart);
}, 25000);

function directDispatch(i: number) {
  return session(db => db.unsafe(`insert into lab.renewal_dispatches
    (student,plan,due_at_ms,claimed_at_ms) values ($1,'pro',$2::bigint,$2::bigint)
    returning 1`, [actor(i), feb]));
}

it("blocks partial proof and denies reservation and dispatch for a legacy agreement", async () => {
  const i = 126708, {id} = await first(i), before = await ledger(i);
  const insert = (key: string | null, time: number | null) =>
    session(db => db.unsafe(`insert into lab.renewal_agreements
      (anchor_order_id,student,plan,lesson,anchor_ms,consent_quote_id,consented_at_ms)
      values ($1,$2,'pro','intro',$3::bigint,$4,$5::bigint)`, [id, actor(i), jan, key, time]));
  const invalid = {code:"P0001", message:"INVALID_RENEWAL_CONSENT"};
  await expect(insert(consentId(id), null)).rejects.toMatchObject(invalid);
  await expect(insert(null, early)).rejects.toMatchObject(invalid);
  await stillUnenrolled(i, before);
  await insert(null, null);
  await expect(session(db => db.unsafe(`update lab.renewal_agreements
      set consent_quote_id=$2,consented_at_ms=$3::bigint where anchor_order_id=$1`,
    [id, consentId(id), early]))).rejects.toMatchObject({
      code:"P0001", message:"IMMUTABLE_RENEWAL_CONSENT",
    });
  expect(await device(due(i, id), feb)).toEqual(reply("review", true, 0));
  await rejectDirectReservation(i, id, invalid.message);
  const gateway = fakeGateway(i, id);
  expect(await gateway.run()).toBeNull();
  await expect(directDispatch(i)).rejects.toMatchObject({code:"P0001", message:"RENEWAL_NOT_SENDABLE"});
  await gateway.verify(0);
  await agreement(i, id, true, 0);
  await unchanged(i, before);
}, 25000);

it("leaves no consent after a deferred failure and permits a clean retry", async () => {
  const i = 126709, {id} = await first(i), before = await contents();
  await session(db => db.begin(async tx => {
    await tx.unsafe(`create function lab.fail_consent_126709() returns trigger
      language plpgsql set search_path=pg_catalog as $test$
      begin
        if new.consent_quote_id is null or new.consented_at_ms is null
          then raise exception 'MISSING_CONSENT'; end if;
        raise exception 'LAB_CONSENT_FAILED';
      end; $test$`);
    await tx.unsafe(`create constraint trigger fail_consent_126709
      after insert on lab.renewal_agreements deferrable initially deferred
      for each row when (new.student='buyer-126709') execute function lab.fail_consent_126709()`);
  }));
  try {
    await expect(consent(i, id, () => early)).rejects.toMatchObject({
      code:"P0001", message:"LAB_CONSENT_FAILED",
    });
    expect(await contents()).toEqual(before);
  } finally {
    await session(db => db.begin(async tx => {
      await tx.unsafe("drop trigger fail_consent_126709 on lab.renewal_agreements");
      await tx.unsafe("drop function lab.fail_consent_126709()");
    }));
  }
  expect(await consent(i, id, () => early + 1)).toBe(true);
  await agreed(i, id, consentId(id), early + 1);
  await agreement(i, id, true, 0);
}, 25000);

const catalogKey = "product_id='pro' and market='EG' and term='month'";
const revisionChange = "update lab.terms set revision=revision+1 where " + catalogKey + " returning 1";
async function withCatalog(work: () => Promise<void>) {
  const [row] = await session(db => db.unsafe(
    "select amount,revision from lab.terms where " + catalogKey));
  expect(row).toMatchObject({amount:10000, revision:1});
  try { await work(); } finally {
    await session(db => db.unsafe(
      "update lab.terms set amount=$1,revision=$2 where " + catalogKey, [row.amount, row.revision]));
  }
}

it("keeps a separately approved price immutable and refuses changed terms before dispatch", async () => {
  const i = 126710, {id} = await first(i), before = await ledger(i);
  await withCatalog(async () => {
    await session(db => db.unsafe(
      "update lab.terms set amount=12000,revision=2 where " + catalogKey));
    const key = await renewalOffer(i, "consent-current", early, early + 1);
    expect(await consent(i, id, () => early)).toBe(false);
    expect(await consent(i, id, () => early, key)).toBe(true);
    await agreed(i, id, key, early, 12000, 2);
    const immutable = {code:"P0001", message:"IMMUTABLE snapshot in renewal_offers"};
    await expect(session(db => db.unsafe(
      "update lab.renewal_offers set amount=12001 where quote_id=$1", [key])))
      .rejects.toMatchObject(immutable);
    await expect(session(db => db.unsafe("delete from lab.renewal_offers where quote_id=$1", [key])))
      .rejects.toMatchObject(immutable);
    expect(await device(due(i, id), feb)).toEqual(reply("reserved", true, 0));
    await session(db => db.unsafe("update lab.terms set amount=12001 where " + catalogKey));
    const gateway = fakeGateway(i, id);
    expect(await gateway.run()).toBeNull();
    expect(await directDispatch(i)).toHaveLength(0);
    await gateway.verify(0);
    await agreed(i, id, key, early, 12000, 2);
    await unchanged(i, before);
    expect(await device(choice(i, id, "stop", 0, "consent-stale-stop"), feb + 1))
      .toEqual(reply("reconcile", false, 1));
    const next = await additional(i, id, feb + 2, "new-personal-offer");
    expect(await view(i, next.id, feb + 2)).toMatchObject({action:"pay", amount:12001});
    expect(await counts(i)).toMatchObject({orders:2, attempts:1, grants:1, payments:1});
    await gateway.verify(0);
  });
}, 25000);

// Only the target catalog row is held by the first writer. Observe the actual
// PostgreSQL waiter, not elapsed time or promise construction order.
async function catalogWait(tx: PurchaseConnection, pid: number) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const [row] = await tx.unsafe(
      "select pg_backend_pid() = any(pg_blocking_pids($1::int)) as blocked", [pid]);
    if (row.blocked) return;
  }
  throw new Error("EXPECTED_CATALOG_LOCK_QUEUE");
}

async function behindCatalog(work: SlotWorker, time: number, revise: boolean) {
  return session(gate => session(async worker => {
    const [{pid}] = await worker.unsafe("select pg_backend_pid() as pid");
    let waiting = true, reads = 0;
    let result: Promise<unknown> | undefined;
    await gate.begin(async tx => {
      const lock = revise ? revisionChange : "select 1 from lab.terms where " + catalogKey + " for update";
      expect(await tx.unsafe(lock)).toHaveLength(1);
      result = work(worker, () => {
        reads++;
        return waiting ? time - 1 : time;
      });
      void result.catch(() => undefined);
      await catalogWait(tx, pid);
      expect(reads).toBe(0);
      waiting = false;
    });
    const value = await result;
    expect(reads).toBe(1);
    return value;
  }));
}

it("rejects consent expiring while blocked on the exact catalog row", async () => {
  const i = 126711, {id} = await first(i);
  const key = await renewalOffer(i, "consent-expiring", jan, early);
  const before = await contents();
  expect(await behindCatalog((db, clock) =>
    seedAgreement(db, actor(i), id, clock, key), early, false)).toBe(false);
  expect(await contents()).toEqual(before);
  expect(await consent(i, id, () => early)).toBe(true);
  await agreed(i, id, consentId(id), early);
}, 25000);

it("rejects stale consent after waiting for a revision-only catalog update", async () => {
  const i = 126712, {id} = await first(i), before = await ledger(i);
  await withCatalog(async () => {
    expect(await behindCatalog(seedWorker(i, id), early, true)).toBe(false);
    await stillUnenrolled(i, before);
    const fresh = await renewalOffer(i, "consent-revised", early, feb);
    expect(await consent(i, id, () => early, fresh)).toBe(true);
    await agreed(i, id, fresh, early, 10000, 2);
  });
}, 25000);

it("suppresses dispatch when a revision-only writer wins the catalog lock", async () => {
  const i = 126713, {id} = await enrolled(i), before = await ledger(i);
  expect(await device(due(i, id), feb)).toEqual(reply("reserved", true, 0));
  const gateway = fakeGateway(i, id);
  await withCatalog(async () => {
    expect(await behindCatalog(gateway.send, feb, true)).toBeNull();
    expect(await directDispatch(i)).toHaveLength(0);
    await gateway.verify(0);
    await agreement(i, id, true, 0, feb);
    await agreed(i, id, consentId(id), jan + 1);
    await unchanged(i, before);
  });
}, 25000);

it("holds the catalog row through consent commit and refuses renewal after its revision", async () => {
  const i = 126714, {id} = await first(i), before = await ledger(i);
  await withCatalog(async () => {
    await session(db => session(async writer => {
      const [{pid}] = await writer.unsafe("select pg_backend_pid() as pid");
      let updating: Promise<number> | undefined;
      const held = new Proxy(db, {
        get(target, key, receiver) {
          if (key !== "begin") return Reflect.get(target, key, receiver);
          return (mode: string, acceptOffer: (tx: PurchaseConnection) => Promise<unknown>) =>
            target.begin(mode, async tx => {
              const result = await acceptOffer(tx);
              const saved = await tx.unsafe(`select 1 from lab.renewal_agreements
                where anchor_order_id=$1 and consent_quote_id=$2`, [id, consentId(id)]);
              expect(saved).toHaveLength(1);
              updating = writer.unsafe(revisionChange).then(rows => rows.length);
              void updating.catch(() => undefined);
              await catalogWait(tx, pid);
              return result;
            });
        },
      });
      expect(await seedAgreement(held, actor(i), id, () => early, consentId(id))).toBe(true);
      expect(await updating).toBe(1);
    }));
    await agreed(i, id, consentId(id), early);
    expect(await device(due(i, id), feb)).toEqual(reply("review", true, 0));
    await rejectDirectReservation(i, id, "INVALID_RENEWAL_CONSENT");
    const gateway = fakeGateway(i, id);
    expect(await gateway.run()).toBeNull();
    await gateway.verify(0);
    await unchanged(i, before);
  });
}, 25000);

it("cannot send a valid reservation when current terms disappear", async () => {
  const i = 126715, {id} = await enrolled(i), before = await ledger(i);
  expect(await device(due(i, id), feb)).toEqual(reply("reserved", true, 0));
  const gateway = fakeGateway(i, id);
  const [row] = await session(db => db.unsafe(
    "delete from lab.terms where " + catalogKey + " returning *"));
  try {
    expect(await gateway.run()).toBeNull();
    expect(await directDispatch(i)).toHaveLength(0);
    await gateway.verify(0);
    await agreed(i, id, consentId(id), jan + 1);
    await unchanged(i, before);
    expect(await device(choice(i, id, "stop", 0, "stop-without-terms"), feb))
      .toEqual(reply("reconcile", false, 1));
    await agreement(i, id, false, 1, feb);
    await gateway.verify(0);
  } finally {
    await session(db => db.unsafe(`insert into lab.terms
      (product_id,plan,market,term,revision,currency,amount) values ($1,$2,$3,$4,$5,$6,$7)`,
      [row.product_id, row.plan, row.market, row.term, row.revision, row.currency, row.amount]));
  }
  expect(await gateway.run()).toBeNull();
  await expect(directDispatch(i)).rejects.toMatchObject({
    code:"P0001", message:"RENEWAL_NOT_SENDABLE",
  });
  await gateway.verify(0);
  await agreement(i, id, false, 1, feb);
  await unchanged(i, before);
}, 25000);

// Consent history and command history have separate sequences.
const invalidConsent = {code:"P0001", message:"INVALID_RENEWAL_CONSENT"};
const approveAgain = (i: number, id: string, key: string): SlotWorker =>
  (db, clock) => renewConsent(db, actor(i), id, clock, key);
const approveAt = (i: number, id: string, key: string, time: number) =>
  session(db => renewConsent(db, actor(i), id, () => time, key));
async function consentLog(id: string, records: [string, number][]) {
  const rows = await session(db => db.unsafe(`select consent_seq as seq,
      consent_quote_id as offer, consented_at_ms::text as accepted
    from lab.renewal_consents where anchor_order_id=$1 order by consent_seq`, [id]));
  expect([...rows]).toEqual(records.map(([offer, ms], index) => ({
    seq:index + 1, offer, accepted:String(ms),
  })));
}
function directConsent(id: string, seq: number, key: string, time: number) {
  return session(db => db.unsafe(`insert into lab.renewal_consents
    (anchor_order_id,consent_seq,consent_quote_id,consented_at_ms)
    values ($1,$2,$3,$4::bigint)`, [id, seq, key, time]));
}
function directAgreement(db: PurchaseConnection, i: number, id: string,
  time: number, key: string | null) {
  return db.unsafe(`insert into lab.renewal_agreements
    (anchor_order_id,student,plan,lesson,anchor_ms,consent_quote_id,consented_at_ms)
    values ($1,$2,'pro','intro',$3::bigint,$4,$5::bigint)`,
    [id, actor(i), time, key, key === null ? null : time]);
}

it("rejects foreign and previously used offers on direct agreement inserts", async () => {
  const i = 126901, a = await first(i), peer = await first(126902);
  const before = await contents();
  await expect(session(db => directAgreement(db, i, a.id, jan, consentId(peer.id))))
    .rejects.toMatchObject(invalidConsent);
  expect(await contents()).toEqual(before);
  expect(await consent(i, a.id, () => jan + 1)).toBe(true);
  await consentLog(a.id, [[consentId(a.id), jan + 1]]);
  const b = await nextAfterGap(i, a.id), prior = await contents();
  await expect(session(db => db.begin("isolation level read committed", async tx => {
    const linked = await tx.unsafe(`update lab.renewal_agreements set superseded_by=$2
      where anchor_order_id=$1 returning 1`, [a.id, b]);
    expect(linked).toHaveLength(1);
    await directAgreement(tx, i, b, gapStart, consentId(a.id));
  }))).rejects.toMatchObject(invalidConsent);
  expect(await contents()).toEqual(prior);
  expect(await grantAgain(i, a.id, b, gapStart)).toBe(true);
  await consentLog(b, [[consentId(b), gapStart]]);
  const old = await renewalOffer(i, "consent-superseded");
  expect(await approveAt(i, a.id, old, gapStart)).toBe(false);
}, 25000);

it("records fresh consent on a stopped legacy agreement without backfilling its origin", async () => {
  const i = 126903, {id} = await first(i), before = await ledger(i);
  await session(db => directAgreement(db, i, id, jan, null));
  await consentLog(id, []);
  const missing = await statusRead(i, early);
  expect(missing.agreement).toMatchObject({consent:"missing"});
  expect(readSubscriptionStatus(missing)).toMatchObject({
    lesson:{open:true, untilMs:feb, review:false},
    renewal:{state:"needs_consent", consentIssue:"missing", dueAtMs:null},
  });
  expect(await device(choice(i, id, "stop", 0, "legacy-stop"), early))
    .toEqual(reply("stopped", false, 1));
  expect(await device(choice(i, id, "resume", 1, "legacy-denied"), early + 1))
    .toEqual({...reply("needs_consent", false, 1), consentIssue:"missing"});
  await expect(session(db => db.unsafe(`update lab.renewal_agreements
    set enabled=true,last_seq=last_seq+1 where anchor_order_id=$1`, [id])))
    .rejects.toMatchObject(invalidConsent);
  await agreement(i, id, false, 1);
  const key = await renewalOffer(i, "consent-legacy-now", early + 2, feb);
  expect(await approveAt(i, id, key, early + 2)).toBe(true);
  await consentLog(id, [[key, early + 2]]);
  const [origin] = await session(db => db.unsafe(`select consent_quote_id, consented_at_ms
    from lab.renewal_agreements where anchor_order_id=$1`, [id]));
  expect(origin).toMatchObject({consent_quote_id:null, consented_at_ms:null});
  const stopped = await statusRead(i, early + 2);
  expect(stopped.agreement).toMatchObject({consent:"valid"});
  expect(readSubscriptionStatus(stopped)?.renewal).toMatchObject({
    state:"stopped", stopSaved:true, dueAtMs:null,
  });
  expect(await device(choice(i, id, "resume", 1, "legacy-resume"), early + 3))
    .toEqual(reply("resumed", true, 2));
  await agreement(i, id, true, 2);
  expect(readSubscriptionStatus(await statusRead(i, early + 3))?.renewal)
    .toMatchObject({state:"on", dueAtMs:feb});
  await unchanged(i, before);
}, 25000);

it("reads consent without locking the price and preserves the paid lesson on revision change", async () => {
  const i = 126904, {id} = await enrolled(i), before = await ledger(i);
  await withCatalog(async () => {
    await session(writer => writer.begin(async tx => {
      expect(await tx.unsafe(revisionChange)).toHaveLength(1);
      const frame = await session(reader => readDuringSettlement(reader, i, early));
      expect(frame.agreement).toMatchObject({consent:"valid"});
      expect(readSubscriptionStatus(frame)?.renewal).toMatchObject({state:"on", dueAtMs:feb});
    }));
    const unchangedTables = await contents();
    const frame = await session(reader => readDuringSettlement(reader, i, early + 1));
    expect(frame.agreement).toMatchObject({consent:"changed"});
    expect(readSubscriptionStatus(frame)).toMatchObject({
      lesson:{open:true, untilMs:feb, review:false},
      renewal:{state:"needs_consent", consentIssue:"changed", dueAtMs:null, mayHaveCharged:false},
    });
    expect(await contents()).toEqual(unchangedTables);
    expect(await device(choice(i, id, "stop", 0, "changed-stop"), early + 2))
      .toEqual(reply("stopped", false, 1));
    expect(await device(choice(i, id, "resume", 1, "changed-resume"), early + 3))
      .toEqual({...reply("needs_consent", false, 1), consentIssue:"changed"});
    await agreement(i, id, false, 1);
    expect(readSubscriptionStatus(await statusRead(i, feb - 1))).toMatchObject({
      lesson:{open:true, untilMs:feb}, renewal:{state:"stopped", stopSaved:true, dueAtMs:null},
    });
    expect(readSubscriptionStatus(await statusRead(i, feb))?.lesson)
      .toMatchObject({open:false, untilMs:null});
    await unchanged(i, before);
  });
}, 25000);

it("never falls back to an older acceptance when the original catalog price returns", async () => {
  const i = 126905, {id} = await enrolled(i), before = await ledger(i);
  await withCatalog(async () => {
    await session(db => db.unsafe("update lab.terms set amount=12000,revision=2 where " + catalogKey));
    const higher = await renewalOffer(i, "consent-return-higher", early, feb);
    expect(await approveAt(i, id, higher, early)).toBe(true);
    await consentLog(id, [[consentId(id), jan + 1], [higher, early]]);
    const active = await statusRead(i, early);
    expect(active.agreement).toMatchObject({consent:"valid"});
    expect(readSubscriptionStatus(active)?.renewal).toMatchObject({state:"on", dueAtMs:feb});
    await session(db => db.unsafe("update lab.terms set amount=10000,revision=1 where " + catalogKey));
    const skew = await statusRead(i, early - 1);
    expect(skew.agreement).toMatchObject({consent:"unavailable"});
    expect(readSubscriptionStatus(skew)).toMatchObject({
      lesson:{open:true, untilMs:feb, review:false}, renewal:{state:"review", dueAtMs:null},
    });
    const reverted = await statusRead(i, early + 1);
    expect(reverted.agreement).toMatchObject({consent:"changed"});
    expect(readSubscriptionStatus(reverted)?.renewal)
      .toMatchObject({state:"needs_consent", consentIssue:"changed", dueAtMs:null});
    expect(await device(due(i, id), feb)).toEqual(reply("review", true, 0));
    await rejectDirectReservation(i, id, invalidConsent.message);
    const gateway = fakeGateway(i, id);
    expect(await gateway.run()).toBeNull();
    await gateway.verify(0);
    await agreement(i, id, true, 0);
    await unchanged(i, before);
  });
}, 25000);

it("honors a simultaneous stop in either lock order independently of consent numbering", async () => {
  for (const [i, firstStop] of [[126906, true], [126907, false]] as const) {
    const {id} = await enrolled(i), before = await ledger(i);
    await withCatalog(async () => {
      await session(db => db.unsafe(revisionChange));
      const key = await renewalOffer(i, "consent-stop-race-" + i, early, feb);
      const stop = choice(i, id, "stop", 0, "stop-race");
      const approve = approveAgain(i, id, key);
      const result = await queued(i, firstStop ? stop : approve, firstStop ? approve : stop, early);
      const stopped = reply("stopped", false, 1);
      expect(result).toEqual(firstStop ? [stopped, true] : [true, stopped]);
      await consentLog(id, [[consentId(id), jan + 1], [key, early]]);
      await agreement(i, id, false, 1);
      expect(readSubscriptionStatus(await statusRead(i, early))).toMatchObject({
        lesson:{open:true, untilMs:feb},
        renewal:{state:"stopped", stopSaved:true, dueAtMs:null},
      });
      expect(await device(choice(i, id, "resume", 1, "independent-resume"), early + 1))
        .toEqual(reply("resumed", true, 2));
      await agreement(i, id, true, 2);
      await unchanged(i, before);
    });
  }
}, 25000);

it("serializes reuse, rejects expired and foreign approvals and protects every log entry", async () => {
  const i = 126908, {id} = await enrolled(i), before = await ledger(i);
  const peer = await first(126909);
  const expiring = await renewalOffer(i, "consent-reapprove-expiry", jan, early);
  expect(await behindCatalog(approveAgain(i, id, expiring), early, false)).toBe(false);
  const key = await renewalOffer(i, "consent-log-unique", early, feb);
  const wrong = await renewalOffer(i, "consent-log-plan", early, feb, "pro_plus");
  const prior = await contents();
  expect(await approveAt(126909, id, key, early)).toBe(false);
  expect(await approveAt(i, id, consentId(peer.id), early)).toBe(false);
  expect(await approveAt(i, id, wrong, early)).toBe(false);
  await expect(directConsent(id, 3, key, early)).rejects.toMatchObject(invalidConsent);
  expect(await contents()).toEqual(prior);
  const repeat = approveAgain(i, id, key);
  expect(await queued(i, repeat, repeat, early, [1, 1])).toEqual([true, false]);
  const another = await renewalOffer(i, "consent-log-order", jan, feb);
  await expect(directConsent(id, 3, another, early - 1)).rejects.toMatchObject(invalidConsent);
  const protectedRow = {code:"P0001", message:"IMMUTABLE snapshot in renewal_consents"};
  await expect(session(db => db.unsafe(`update lab.renewal_consents
    set consented_at_ms=consented_at_ms+1 where anchor_order_id=$1 and consent_seq=2`, [id])))
    .rejects.toMatchObject(protectedRow);
  await expect(session(db => db.unsafe(`delete from lab.renewal_consents
    where anchor_order_id=$1 and consent_seq=1`, [id]))).rejects.toMatchObject(protectedRow);
  await consentLog(id, [[consentId(id), jan + 1], [key, early]]);
  await agreement(i, id, true, 0);
  await unchanged(i, before);
}, 25000);

it("binds dispatch to the latest consent even with equal timestamps and blocks later edits", async () => {
  const i = 126910, {id} = await enrolled(i), before = await ledger(i);
  const second = await renewalOffer(i, "consent-second");
  const third = await renewalOffer(i, "consent-third");
  expect(await approveAt(i, id, second, early)).toBe(true);
  await withCatalog(async () => {
    await session(db => db.unsafe("update lab.terms set revision=2,amount=12000 where " + catalogKey));
    const latest = await renewalOffer(i, "consent-third-at-new-price");
    const later = await renewalOffer(i, "consent-fourth-at-new-price");
    expect(await approveAt(i, id, third, early)).toBe(false);
    expect(await approveAt(i, id, latest, early)).toBe(true);
    await consentLog(id, [[consentId(id), jan + 1], [second, early], [latest, early]]);
    expect(await device(due(i, id), feb)).toEqual(reply("reserved", true, 0));
    expect(await approveAt(i, id, later, feb)).toBe(false);
    await expect(directConsent(id, 4, later, feb - 1)).rejects.toMatchObject(invalidConsent);
    await expect(session(db => db.unsafe(`insert into lab.renewal_dispatches
      (student,plan,due_at_ms,claimed_at_ms,anchor_order_id,consent_seq)
      values ($1,'pro',$2::bigint,$2::bigint,$3,2)`, [actor(i), feb, id])))
      .rejects.toMatchObject(invalidConsent);
    const gateway = fakeGateway(i, id);
    expect(await gateway.run()).toEqual(expect.any(String));
    await gateway.verify(1);
    expect(await approveAt(i, id, later, feb)).toBe(false);
    await expect(directConsent(id, 4, later, feb - 1)).rejects.toMatchObject(invalidConsent);
    const linked = await session(db => db.unsafe(`select d.consent_seq, o.amount, o.currency
      from lab.renewal_dispatches d join lab.renewal_consents c using(anchor_order_id,consent_seq)
      join lab.renewal_offers o on o.quote_id=c.consent_quote_id
      where d.anchor_order_id=$1 and d.student=$2 and d.plan='pro' and c.consent_quote_id=$3`,
      [id, actor(i), latest]));
    expect([...linked]).toEqual([{consent_seq:3, amount:12000, currency:"EGP"}]);
    await agreement(i, id, true, 0, feb);
    await dispatched(i, id, before);
  });
}, 25000);

it("prioritizes a pending payment and a conflict over changed consent without closing lessons", async () => {
  const i = 126911, a = await enrolled(i);
  await withCatalog(async () => {
    await session(db => db.unsafe(revisionChange));
    expect(await save("consent-payment-pending", a.ref, a.paid)).toBe("saved");
    const pending = await statusRead(i, early);
    expect(pending).toMatchObject({
      paymentOpen:true, underReview:false, agreement:{consent:"changed", attemptAtMs:null},
    });
    expect(readSubscriptionStatus(pending)).toMatchObject({
      lesson:{open:true, untilMs:feb}, renewal:{state:"pending", dueAtMs:null, mayHaveCharged:true},
    });
    expect(await save(a.key, a.ref, early, "failed")).toBe("conflict");
    const review = await statusRead(i, early + 2000);
    expect(review.underReview).toBe(true);
    expect(readSubscriptionStatus(review)).toMatchObject({
      lesson:{open:true, untilMs:feb}, renewal:{state:"review", dueAtMs:null},
    });
    await agreement(i, a.id, true, 0);
  });
}, 25000);

it("distinguishes missing catalog evidence from a missing acceptance on the real reader", async () => {
  const i = 126912, {id} = await enrolled(i), before = await ledger(i);
  const j = 126913, held = await enrolled(j);
  expect(await device(due(j, held.id), feb)).toEqual(reply("reserved", true, 0));
  const [row] = await session(db => db.unsafe(
    "delete from lab.terms where " + catalogKey + " returning *"));
  try {
    const frame = await session(reader => readDuringSettlement(reader, i, early));
    expect(frame.agreement).toMatchObject({consent:"unavailable"});
    expect(readSubscriptionStatus(frame)).toMatchObject({
      lesson:{open:true, untilMs:feb, review:false}, renewal:{state:"review", dueAtMs:null},
    });
    const pending = await statusRead(j, feb);
    expect(pending.agreement).toMatchObject({consent:"unavailable", sent:"no"});
    expect(readSubscriptionStatus(pending)?.renewal).toMatchObject({
      state:"pending", consentIssue:"unavailable", canStopReservation:true, dueAtMs:null,
    });
    expect(await device(choice(j, held.id, "stop", 0, "stop-unavailable"), feb))
      .toEqual(reply("reconcile", false, 1));
    const stopped = readSubscriptionStatus(await statusRead(j, feb))?.renewal;
    expect(stopped).toMatchObject({state:"stopped", stopSaved:true, dueAtMs:null});
    expect(stopped).not.toHaveProperty("canStopReservation");
    expect(await device(choice(i, id, "stop", 0, "missing-price-stop"), early + 1))
      .toEqual(reply("stopped", false, 1));
    expect(await device(choice(i, id, "resume", 1, "missing-price-resume"), early + 2))
      .toEqual(reply("review", false, 1));
    await agreement(i, id, false, 1);
    await unchanged(i, before);
  } finally {
    await session(db => db.unsafe(`insert into lab.terms
      (product_id,plan,market,term,revision,currency,amount) values ($1,$2,$3,$4,$5,$6,$7)`,
      [row.product_id, row.plan, row.market, row.term, row.revision, row.currency, row.amount]));
  }
}, 25000);

it("offers a stop for a changed unsent reservation without treating it as fresh consent", async () => {
  const i = 126914, {id} = await enrolled(i), before = await ledger(i);
  expect(await device(due(i, id), feb)).toEqual(reply("reserved", true, 0));
  await withCatalog(async () => {
    await session(db => db.unsafe(revisionChange));
    const pending = await statusRead(i, feb);
    expect(pending.agreement).toMatchObject({consent:"changed", sent:"no"});
    expect(readSubscriptionStatus(pending)).toMatchObject({
      lesson:{open:false, untilMs:null},
      renewal:{state:"pending", consentIssue:"changed", canStopReservation:true,
        mayHaveCharged:false, dueAtMs:null},
    });
    expect(await device(choice(i, id, "stop", 0, "changed-reservation"), feb))
      .toEqual(reply("reconcile", false, 1));
    const stopped = readSubscriptionStatus(await statusRead(i, feb))?.renewal;
    expect(stopped).toMatchObject({state:"stopped", stopSaved:true, dueAtMs:null});
    expect(stopped).not.toHaveProperty("canStopReservation");
    await agreement(i, id, false, 1, feb);
    await fakeGateway(i, id).verify(0);
    await unchanged(i, before);
  });
}, 25000);

it("keeps the touching paid month stopped until explicit resume and skips the old due", async () => {
  const i = 126915, {id} = await enrolled(i), gateway = fakeGateway(i, id);
  expect(await device(due(i, id), feb)).toEqual(reply("reserved", true, 0));
  expect(await device(choice(i, id, "stop", 0, "adjacent-stop"), feb))
    .toEqual(reply("reconcile", false, 1));
  // Distinct committed operations at the same synthetic instant. No backdating.
  const next = await additional(i, id, feb, "adjacent-paid");
  const ref = await begin(i, next.id, feb);
  const body = {...ref, amount:10000, currency:"EGP", occurredAt:iso(feb), status:"paid"};
  const [saved] = await session(db => db.unsafe(
    "select lab.save_event('adjacent-paid', $1::jsonb, $2::timestamptz, true,'fake','merchant1','isolated') as result",
    [db.json(body), iso(feb)]));
  expect(saved.result).toBe("saved");
  expect(await apply("adjacent-paid", feb)).toBe("granted");
  await period(id, jan, feb);
  await period(next.id, feb, mar);
  await released(id, next.id);
  const immutable = {code:"P0001", message:"IMMUTABLE snapshot in renewal_releases"};
  await expect(session(db => db.unsafe(`update lab.renewal_releases
    set released_at_ms=released_at_ms+1 where anchor_order_id=$1`, [id])))
    .rejects.toMatchObject(immutable);
  await expect(session(db => db.unsafe(
    "delete from lab.renewal_releases where anchor_order_id=$1", [id])))
    .rejects.toMatchObject(immutable);
  await renewalOffer(i, consentId(next.id), feb, mar);
  const before = await ledger(i);
  expect(await grantAgain(i, id, next.id, feb)).toBe(false);
  await cycleStatus(id, feb, "stopped");
  await retainedAgreement(i, id, jan, false, 1, 1);
  expect(await statusRead(i, feb)).toMatchObject({paymentOpen:false, underReview:false});
  expect(await gateway.run()).toBeNull();
  await gateway.verify(0);
  const frame = await statusRead(i, feb + 1);
  expect(frame.agreement).toMatchObject({anchorOrderId:id, enabled:false, sent:"no"});
  expect(readSubscriptionStatus(frame)).toMatchObject({
    lesson:{open:true, untilMs:mar, review:false}, renewal:{stopSaved:true, dueAtMs:null},
  });
  expect(await approveAt(i, id, consentId(next.id), feb + 1)).toBe(true);
  await consentLog(id, [[consentId(id), jan + 1], [consentId(next.id), feb + 1]]);
  await retainedAgreement(i, id, jan, false, 1, 1);
  expect(readSubscriptionStatus(await statusRead(i, feb + 1))?.renewal)
    .toMatchObject({state:"stopped", stopSaved:true, dueAtMs:null});
  expect(await device(choice(i, id, "resume", 1, "adjacent-resume"), feb + 2))
    .toEqual(reply("resumed", true, 2));
  await retainedAgreement(i, id, jan, true, 2, 1);
  expect(readSubscriptionStatus(await statusRead(i, feb + 2))?.renewal)
    .toMatchObject({state:"on", dueAtMs:mar, stopSaved:false});
  await cycleStatus(id, feb, "stopped");
  expect(await gateway.run()).toBeNull();
  await gateway.verify(0);
  expect(await view(i, next.id, mar - 1)).toMatchObject({covered:true, until:mar});
  expect(await view(i, next.id, mar)).toMatchObject({covered:false, until:null});
  await unchanged(i, before);
  expect(await device(due(i, id, mar), mar)).toEqual(reply("reserved", true, 2));
  expect(await gateway.run(mar)).toBeNull();
  await expect(directDispatch(i)).rejects.toMatchObject({code:"P0001", message:"RENEWAL_NOT_SENDABLE"});
  await gateway.verify(0);
  await cycleStatus(id, feb, "stopped");
  await cycleStatus(id, mar, "reserved");
  await released(id, next.id);
  expect(readSubscriptionStatus(await statusRead(i, mar))?.renewal)
    .toMatchObject({state:"pending", mayHaveCharged:false});
  const current = fakeGateway(i, id, mar);
  expect(await current.run()).toEqual(expect.any(String));
  const link = await dispatched(i, id, before, mar);
  expect(link.previousId === next.id && link.consentSeq === 2).toBe(true);
  await current.verify(1);
  await cycleStatus(id, feb, "stopped");
  await released(id, next.id);
}, 25000);

// Confirm immediate synthetic payments only. The times below are winter instants in Cairo.
async function cycleStatus(anchor: string, time: number, expected: string) {
  const [row] = await session(db => db.unsafe(
    "select lab.renewal_cycle_state($1,$2::bigint) as state", [anchor, time]));
  expect(row.state).toBe(expected);
}
async function retainedAgreement(i: number, id: string, startTime: number,
  enabled: boolean, seq: number, reservations: number) {
  const rows = await session(db => db.unsafe(`select anchor_order_id=$2 as same,
    anchor_ms=$3::bigint as fixed, enabled, last_seq, attempt_at_ms,
    (select count(*)::int from lab.renewal_commands where anchor_order_id=$2) as commands,
    (select count(*)::int from lab.renewal_reservations where anchor_order_id=$2) as history
    from lab.renewal_agreements where student=$1 and plan='pro'`, [actor(i), id, startTime]));
  expect([...rows]).toEqual([{same:true, fixed:true, enabled, last_seq:seq,
    attempt_at_ms:null, commands:seq, history:reservations}]);
}
async function renewalReceipt(link: CycleLink, event: string, paid: number, received = paid) {
  const body = {attemptId:link.attemptId, capture:link.capture, amount:link.amount,
    currency:link.currency, occurredAt:iso(paid), status:"paid"};
  const [row] = await session(db => db.unsafe(
    "select lab.save_event($1,$2::jsonb,$3::timestamptz,true,'fake','merchant1','isolated') as result",
    [event, db.json(body), iso(received)]));
  return row.result;
}
async function cycleCharge(i: number, anchor: string, time: number, previous: string, prior = 0) {
  const before = await ledger(i);
  const gateway = fakeGateway(i, anchor, time);
  await cycleStatus(anchor, time, "missing");
  expect(await device(due(i, anchor, time), time)).toEqual(reply("reserved", true, 0));
  await cycleStatus(anchor, time, "reserved");
  await unchanged(i, before);
  const key = await gateway.run();
  expect(key).toEqual(expect.any(String));
  const link = await dispatched(i, anchor, before, time);
  expect(link.previousId === previous && link.requestId === key).toBe(true);
  expect(await gateway.run()).toBeNull();
  await gateway.verify(prior + 1, 1);
  await cycleStatus(anchor, time, "pending");
  const pending = await statusRead(i, time);
  expect(pending).toMatchObject({
    paymentOpen:true, underReview:false,
    agreement:{anchorOrderId:anchor, attemptAtMs:time, sent:"maybe"},
  });
  expect(readSubscriptionStatus(pending)?.renewal)
    .toMatchObject({state:"pending", dueAtMs:null, mayHaveCharged:true});
  expect(await view(i, previous, time)).toMatchObject({
    action:"wait", current_id:link.orderId, can_purchase_again:false,
  });
  return {link, gateway};
}
async function proveGrant(i: number, anchor: string, link: CycleLink,
  time: number, end: number, event: string) {
  expect(await renewalReceipt(link, event, time)).toBe("saved");
  expect(await apply(event, time)).toBe("granted");
  await cycleStatus(anchor, time, "granted");
  await period(link.orderId, time, end);
  const paid = await ledger(i);
  expect(await renewalReceipt(link, event, time)).toBe("duplicate");
  expect(await apply(event, time)).toBe("granted");
  await unchanged(i, paid);
  expect(await renewalReceipt(link, event + "-copy", time)).toBe("saved");
  expect(await apply(event + "-copy", time)).toBe("duplicate");
  await cycleStatus(anchor, time, "granted");
  const [receipt] = await session(db => db.unsafe(`select 1 from lab.allocations p
    join lab.grants g using(order_id) join lab.orders o using(order_id)
    where p.order_id=$1 and p.event_id=$2 and p.capture=$3 and p.amount=$4
      and p.currency=$5 and p.occurred_at=$6::timestamptz and g.processed_at=p.occurred_at
      and o.paid_at=p.occurred_at`,
    [link.orderId, event, link.capture, link.amount, link.currency, iso(time)]));
  expect(receipt).toBeDefined();
  const frame = await statusRead(i, time);
  expect(frame).toMatchObject({
    paymentOpen:false, underReview:false, complete:true,
    agreement:{anchorOrderId:anchor, attemptAtMs:null, sent:"no"},
  });
  expect(frame.grants.filter(g => g.grantId === link.orderId)).toHaveLength(1);
  expect(readSubscriptionStatus(frame)?.lesson).toMatchObject({open:true, untilMs:end, review:false});
}

it("grants two consecutive cycles from one acceptance and keeps distinct purchase evidence", async () => {
  const i = 127301, {id} = await first(i, historyStart);
  const secondDue = at("2027-01-05T12:00"), thirdDue = at("2027-02-05T12:00");
  expect(await consent(i, id, () => historyStart + 1)).toBe(true);
  const a = await cycleCharge(i, id, historyEnd, id);
  await proveGrant(i, id, a.link, historyEnd, secondDue, "renew-first");
  await retainedAgreement(i, id, historyStart, true, 0, 1);
  expect(readSubscriptionStatus(await statusRead(i, historyEnd))?.renewal)
    .toMatchObject({state:"on", dueAtMs:secondDue});
  expect(await a.gateway.run()).toBeNull();
  await a.gateway.verify(1);
  const b = await cycleCharge(i, id, secondDue, a.link.orderId, 1);
  for (const k of ["orderId","attemptId","capture","requestId","quoteId"] as const) {
    expect(a.link[k] !== b.link[k]).toBe(true);
  }
  expect([a.link.consentSeq,b.link.consentSeq]).toEqual([1,1]);
  await proveGrant(i, id, b.link, secondDue, thirdDue, "renew-second");
  await consentLog(id, [[consentId(id), historyStart + 1]]);
  await retainedAgreement(i, id, historyStart, true, 0, 2);
  await cycleStatus(id, historyEnd, "granted");
  expect(await counts(i)).toMatchObject({orders:3, attempts:3, payments:3, grants:3});
  const frame = await statusRead(i, secondDue);
  expect(frame.grants.map(g => g.grantId).sort()).toEqual([id,a.link.orderId,b.link.orderId].sort());
  expect(readSubscriptionStatus(frame)?.renewal)
    .toMatchObject({state:"on", dueAtMs:thirdDue, stopSaved:false, mayHaveCharged:false});
  expect(await b.gateway.run()).toBeNull();
  await b.gateway.verify(2, 1);
}, 25000);

it("moves renewal after an early personal purchase and skips the displaced due instant", async () => {
  const i = 127302, {id} = await first(i, historyStart);
  const oldDue = at("2027-01-05T12:00"), later = at("2027-02-05T12:00");
  const end = at("2027-03-05T12:00");
  expect(await consent(i, id, () => historyStart + 1)).toBe(true);
  const a = await cycleCharge(i, id, historyEnd, id);
  await proveGrant(i, id, a.link, historyEnd, oldDue, "renew-before-early");
  const personal = await additional(i, a.link.orderId, historyMid, "early-paid");
  await pay(i, personal.id, historyMid + 3000);
  await period(personal.id, oldDue, later);
  const before = await ledger(i);
  expect(readSubscriptionStatus(await statusRead(i, historyMid + 6000))).toMatchObject({
    renewal:{state:"on", dueAtMs:later}, lesson:{open:true, untilMs:later},
  });
  expect(await device(due(i, id, oldDue), oldDue)).toEqual(reply("not_due", true, 0));
  const skipped = fakeGateway(i, id, oldDue);
  expect(await skipped.run()).toBeNull();
  await skipped.verify(1, 0);
  await cycleStatus(id, oldDue, "missing");
  await unchanged(i, before);
  const b = await cycleCharge(i, id, later, personal.id, 1);
  await proveGrant(i, id, b.link, later, end, "renew-after-early");
  await retainedAgreement(i, id, historyStart, true, 0, 2);
  await consentLog(id, [[consentId(id), historyStart + 1]]);
  expect(await counts(i)).toMatchObject({orders:4, attempts:4, payments:4, grants:4});
}, 25000);

it("settles a dispatched renewal after a stop without re-enabling future charges", async () => {
  const i = 127303, {id} = await enrolled(i);
  const a = await cycleCharge(i, id, feb, id);
  expect(await device(choice(i, id, "stop", 0, "stop-dispatched"), feb))
    .toEqual(reply("reconcile", false, 1));
  await proveGrant(i, id, a.link, feb, mar, "renew-stopped");
  await retainedAgreement(i, id, jan, false, 1, 1);
  expect(readSubscriptionStatus(await statusRead(i, feb + 1))).toMatchObject({
    lesson:{open:true, untilMs:mar}, renewal:{state:"stopped", stopSaved:true, dueAtMs:null},
  });
  expect(await device(due(i, id, mar), mar)).toEqual(reply("disabled", false, 1));
  expect(await a.gateway.run()).toBeNull();
  await a.gateway.verify(1);
  expect(await counts(i)).toMatchObject({orders:2, attempts:2, payments:2, grants:2});
}, 25000);

it("replays only the saved payment after grant rollback without another gateway call", async () => {
  const i = 127304, {id} = await enrolled(i);
  const {link, gateway} = await cycleCharge(i, id, feb, id);
  const event = "renew-rollback";
  expect(await renewalReceipt(link, event, feb)).toBe("saved");
  const pending = await contents();
  await session(db => db.begin(async tx => {
    await tx.unsafe(`create function lab.fail_grant_127304() returns trigger
      language plpgsql set search_path=pg_catalog as $test$
      begin
        if exists(select 1 from lab.renewal_dispatches d
          where d.order_id=new.order_id and d.student='buyer-127304') then
          raise exception 'LAB_RENEWAL_GRANT_FAILED';
        end if;
        return new;
      end; $test$`);
    await tx.unsafe(`create constraint trigger fail_grant_127304 after insert on lab.grants
      deferrable initially deferred for each row execute function lab.fail_grant_127304()`);
  }));
  try {
    await expect(apply(event, feb)).rejects.toMatchObject({
      code:"P0001", message:"LAB_RENEWAL_GRANT_FAILED",
    });
    expect(await contents()).toEqual(pending);
    await agreement(i, id, true, 0, feb);
    expect(await gateway.run()).toBeNull();
  } finally {
    await session(db => db.begin(async tx => {
      await tx.unsafe("drop trigger fail_grant_127304 on lab.grants");
      await tx.unsafe("drop function lab.fail_grant_127304()");
    }));
  }
  expect(await apply(event, feb)).toBe("granted");
  await period(link.orderId, feb, mar);
  await retainedAgreement(i, id, jan, true, 0, 1);
  await cycleStatus(id, feb, "granted");
  await gateway.verify(1);
  expect(await counts(i)).toMatchObject({orders:2, attempts:2, payments:2, grants:2});
}, 25000);

it("forbids a caller-selected link and rolls back a bundle missing its attempt", async () => {
  const i = 127305, {anchor, gateway, before} = await reservedSlot(i);
  const original = await contents();
  await expect(session(db => db.unsafe(`insert into lab.renewal_dispatches
    (student,plan,due_at_ms,claimed_at_ms,order_id) values ($1,'pro',$2::bigint,$2::bigint,$3)`,
    [actor(i), feb, anchor]))).rejects.toMatchObject({
      code:"P0001", message:"INVALID_RENEWAL_LINK",
    });
  await session(db => db.begin(async tx => {
    await tx.unsafe(`create function lab.omit_attempt_127305() returns trigger
      language plpgsql set search_path=pg_catalog as $test$
      begin return null; end; $test$`);
    await tx.unsafe(`create trigger zz_omit_attempt_127305 before insert on lab.attempts
      for each row when (new.started_by='buyer-127305') execute function lab.omit_attempt_127305()`);
  }));
  try {
    await expect(gateway.run()).rejects.toMatchObject({code:"P0001", message:"INCOMPLETE_RENEWAL_LINK"});
    expect(await contents()).toEqual(original);
    await gateway.verify(0);
    await cycleStatus(anchor, feb, "reserved");
  } finally {
    await session(db => db.begin(async tx => {
      await tx.unsafe("drop trigger zz_omit_attempt_127305 on lab.attempts");
      await tx.unsafe("drop function lab.omit_attempt_127305()");
    }));
  }
  expect(await gateway.run()).toEqual(expect.any(String));
  await dispatched(i, anchor, before);
  await gateway.verify(1);
}, 25000);

it("retains early, delayed and fractional renewal evidence for review without a new grant", async () => {
  // Payment, receipt and availability offsets relative to the exact paid boundary.
  for (const [i, paid, received, activated] of [
    [127306,-1000,0,0], [127307,1000,1000,1000], [127308,0,1000,1000],
    [127309,0,0,1000], [127310,0,0,1], [127311,1,1,1],
  ] as const) {
    const {id} = await enrolled(i);
    const {link, gateway} = await cycleCharge(i, id, feb, id);
    const key = "review-timing-" + i;
    expect(await renewalReceipt(link, key, feb + paid, feb + received)).toBe("saved");
    expect(await apply(key, feb + activated)).toBe("review");
    const held = await ledger(i);
    expect(await apply(key, feb + activated)).toBe("review");
    await cycleStatus(id, feb, "review");
    await agreement(i, id, true, 0, feb);
    expect(await counts(i)).toMatchObject({orders:2, attempts:2, payments:1, grants:1});
    expect(await gateway.run()).toBeNull();
    await gateway.verify(1);
    await period(id, jan, feb);
    await unchanged(i, held);
  }
}, 45000);

it("preserves settled access and flags a later conflict even with the active pointer cleared", async () => {
  const i = 127312, {id} = await enrolled(i);
  const {link, gateway} = await cycleCharge(i, id, feb, id);
  const key = "renew-history-conflict";
  await proveGrant(i, id, link, feb, mar, key);
  expect(await save(key, {attemptId:link.attemptId, capture:link.capture}, feb, "failed")).toBe("conflict");
  await cycleStatus(id, feb, "review");
  await retainedAgreement(i, id, jan, true, 0, 1);
  const held = await ledger(i);
  await expect(session(db => db.unsafe(
    "update lab.renewal_agreements set superseded_by=$2 where anchor_order_id=$1",
    [id, "unresolved-successor"]))).rejects.toMatchObject({
      code:"P0001", message:"RENEWAL_DISPATCH_UNRESOLVED",
    });
  const frame = await statusRead(i, feb + 2000);
  expect(frame).toMatchObject({
    paymentOpen:true, underReview:true, agreement:{attemptAtMs:null, sent:"maybe"},
  });
  expect(readSubscriptionStatus(frame)).toMatchObject({
    lesson:{open:true, untilMs:mar}, renewal:{state:"review", dueAtMs:null, mayHaveCharged:true},
  });
  expect(await device(due(i, id, mar), mar)).toEqual(reply("review", true, 0));
  expect(await fakeGateway(i, id, mar).run()).toBeNull();
  await gateway.verify(1);
  await unchanged(i, held);
}, 25000);

it("binds the third consent in A B A and keeps the settled bundle fixed after a fourth consent", async () => {
  const i = 127321, {id} = await enrolled(i);
  await withCatalog(async () => {
    const priceB = "update lab.terms set amount=12000,revision=2 where " + catalogKey;
    await session(db => db.unsafe(priceB));
    const b = await renewalOffer(i, "consent-aba-b", early, feb);
    expect(await approveAt(i, id, b, early)).toBe(true);
    await session(db => db.unsafe("update lab.terms set amount=10000,revision=1 where " + catalogKey));
    const a = await renewalOffer(i, "consent-aba-return", early + 1, feb);
    expect(await approveAt(i, id, a, early + 1)).toBe(true);
    const {link, gateway} = await cycleCharge(i, id, feb, id);
    expect(link).toMatchObject({consentSeq:3, amount:10000, currency:"EGP"});
    await proveGrant(i, id, link, feb, mar, "frozen-aba");
    const evidence = () => session(async db => {
      const rows = await db.unsafe(`select jsonb_build_array(d,q,o,t,c,f)::text as proof
        from lab.renewal_dispatches d join lab.quotes q on q.quote_id=d.quote_id
        join lab.orders o on o.order_id=d.order_id
        join lab.attempts t on t.order_id=o.order_id and t.attempt_id=d.attempt_id
        join lab.renewal_consents c on c.anchor_order_id=d.anchor_order_id and c.consent_seq=d.consent_seq
        join lab.renewal_offers f on f.quote_id=c.consent_quote_id
        where d.anchor_order_id=$1 and d.consent_seq=3 and f.quote_id=$2 and d.order_id=$3
          and (o.anchor_order_id,o.consent_seq,t.anchor_order_id,t.consent_seq)=($1,3,$1,3)
          and (o.amount,o.currency,t.amount,t.currency)=(10000,'EGP',10000,'EGP')`,
        [id, a, link.orderId]);
      expect(rows).toHaveLength(1);
      return rows[0].proof;
    });
    const frozen = await evidence(), paid = await ledger(i);
    await session(db => db.unsafe(priceB));
    const after = await renewalOffer(i, "consent-aba-next", feb + 1, mar);
    expect(await approveAt(i, id, after, feb + 1)).toBe(true);
    await consentLog(id, [[consentId(id),jan + 1],[b,early],[a,early + 1],[after,feb + 1]]);
    expect((await evidence()) === frozen).toBe(true);
    await unchanged(i, paid);
    await cycleStatus(id, feb, "granted");
    await gateway.verify(1);
  });
}, 30000);

it("rolls back changed consent numbers amounts and currencies on either linked row before any call", async () => {
  const i = 127322, {id} = await enrolled(i), gateway = fakeGateway(i, id);
  const key = await renewalOffer(i, "consent-tamper-second", early, feb);
  expect(await approveAt(i, id, key, early)).toBe(true);
  await consentLog(id, [[consentId(id), jan + 1], [key, early]]);
  expect(await device(due(i, id), feb)).toEqual(reply("reserved", true, 0));
  const original = await contents();
  // Simulate a later BEFORE INSERT trigger changing one field after the normal checks.
  // Sequence 1 is a real acceptance for this anchor, but no longer the current one.
  await session(db => db.unsafe(`create function lab.alter_link_127322() returns trigger
    language plpgsql set search_path=pg_catalog as $test$
    begin
      case tg_argv[0]
        when 'number' then new.consent_seq := 1;
        when 'currency' then new.currency := 'USD';
        when 'amount' then
          new.amount := new.amount + 1;
          if tg_table_name='orders' then new.original_minor := new.amount; end if;
      end case;
      return new;
    end; $test$`));
  try {
    for (const table of ["orders", "attempts"] as const) {
      for (const field of ["number", "amount", "currency"] as const) {
        await session(db => db.unsafe(`create trigger zz_alter_link_127322 before insert on lab.${table}
          for each row when (new.anchor_order_id is not null)
          execute function lab.alter_link_127322('${field}')`));
        try {
          await expect(gateway.run()).rejects.toMatchObject({
            code:"P0001", message:"INCOMPLETE_RENEWAL_LINK",
          });
          expect(await contents()).toEqual(original);
          await cycleStatus(id, feb, "reserved");
          await gateway.verify(0);
        } finally {
          await session(db => db.unsafe("drop trigger zz_alter_link_127322 on lab." + table));
        }
      }
    }
  } finally {
    await session(db => db.unsafe("drop function lab.alter_link_127322()"));
  }
  expect(await gateway.run()).toEqual(expect.any(String));
  expect((await linkedCycle(i, id, feb)).consentSeq).toBe(2);
  await gateway.verify(1);
}, 45000);

async function released(anchor: string, next: string) {
  const rows = await session(db => db.unsafe(`select r.order_id=$2 as correct,
      r.released_at_ms=r.due_at_ms and r.released_at_ms=extract(epoch from g.processed_at)*1000 as exact,
      not exists (select 1 from lab.renewal_dispatches d where d.anchor_order_id=r.anchor_order_id
        and d.due_at_ms=r.due_at_ms) as unsent
    from lab.renewal_releases r join lab.renewal_reservations v using(anchor_order_id,due_at_ms)
    join lab.orders o on o.order_id=r.order_id and o.student=v.student and o.plan=v.plan
    join lab.grants g on g.order_id=o.order_id
    where r.anchor_order_id=$1 and r.due_at_ms=$3::bigint`, [anchor, next, feb]));
  expect([...rows]).toEqual([{correct:true, exact:true, unsent:true}]);
}

// A third worker uses the real start and payment path while it owns the same slot lock.
// A dispatch ahead of it must prevent purchase and release even after an explicit stop.
function touchingPayment(i: number, anchor: string, offer: string): SlotWorker {
  return async (db, clock) => {
    try {
      return await db.begin("isolation level read committed", async tx => {
        await tx.unsafe("select pg_advisory_xact_lock(hashtext($1),hashtext('pro'))", [actor(i)]);
        const t = clock();
        expect(t).toBe(feb);
        const [order] = await tx.unsafe(`insert into lab.orders
          (product_id,plan,market,term,revision,currency,amount,quote_id,buyer,student,
           expires_at_ms,original_minor,issued_at_ms,accepted_at_ms,retry_until_ms,previous_paid_id)
          select product_id,plan,market,term,revision,currency,amount,quote_id,buyer,student,
           expires_at_ms,original_minor,issued_at_ms,$1::bigint,$2::bigint,$3 from lab.quotes
          where quote_id=$4 and buyer=$5 and student=$5 and plan='pro'
            and issued_at_ms <= $1::bigint and $1::bigint < expires_at_ms returning order_id`,
          [t, t + 60000, anchor, offer, actor(i)]);
        const attempt = await startOn(tx, i, order.order_id, t);
        expect(attempt).toMatchObject({action:"continue", attempt_id:expect.any(String)});
        const event = "adjacent-queue-" + i;
        const [stored] = await tx.unsafe(`select lab.save_event($1,jsonb_build_object(
          'attemptId',attempt_id,'capture',capture,'amount',10000,'currency','EGP',
          'occurredAt',$2::text,'status','paid'),$2::text::timestamptz,true,'fake','merchant1','isolated')
          as result from lab.attempts where attempt_id=$3 and order_id=$4`,
          [event, iso(t), attempt.attempt_id, order.order_id]);
        expect(stored.result).toBe("saved");
        const [paid] = await tx.unsafe("select lab.apply_event($1,$2::timestamptz) as result",
          [event, iso(t)]);
        expect(paid.result).toBe("granted");
        return {orderId:order.order_id as string};
      });
    } catch (error) {
      const failure = error as {code?:string; message?:string};
      if (failure?.code === "P0001" && failure.message === "RENEWAL_SLOT_HELD") return null;
      throw error;
    }
  };
}

it("serializes dispatch against the actual adjacent grant and release in either lock order", async () => {
  for (const [i, sentFirst] of [[127323,true],[127324,false]] as const) {
    const {anchor, offer, gateway, before} = await reservedSlot(i);
    const stop = choice(i, anchor, "stop", 0, "touching-stop-" + i);
    const touch = touchingPayment(i, anchor, offer);
    if (sentFirst) {
      const [key, stopped, manual] = await queued(i, gateway.send, stop, feb, [1,1,1], touch);
      expect(key).toEqual(expect.any(String));
      expect(stopped).toEqual(reply("reconcile", false, 1));
      expect(manual).toBeNull();
      const link = await dispatched(i, anchor, before);
      await expect(session(db => db.unsafe(`insert into lab.renewal_releases
        (anchor_order_id,due_at_ms,order_id,released_at_ms) values ($1,$2::bigint,$3,$2::bigint)`,
        [anchor, feb, link.orderId]))).rejects.toMatchObject({
          code:"P0001", message:"INVALID_RENEWAL_RELEASE",
        });
      const releases = await session(db => db.unsafe(
        "select 1 from lab.renewal_releases where anchor_order_id=$1", [anchor]));
      expect(releases).toHaveLength(0);
      await agreement(i, anchor, false, 1, feb);
      await cycleStatus(anchor, feb, "pending");
      await gateway.verify(1);
    } else {
      const [stopped, manual, key] = await queued(i, stop, touch, feb, [1,1,1], gateway.send);
      expect(stopped).toEqual(reply("reconcile", false, 1));
      expect(manual).toMatchObject({orderId:expect.any(String)});
      const next = (manual as {orderId:string}).orderId;
      expect(key).toBeNull();
      await released(anchor, next);
      await period(next, feb, mar);
      await retainedAgreement(i, anchor, jan, false, 1, 1);
      await cycleStatus(anchor, feb, "stopped");
      await gateway.verify(0);
      expect(await counts(i)).toMatchObject({orders:2, attempts:2, payments:2, grants:2});
    }
  }
}, 45000);

async function settledHistory(i: number) {
  const {id: a} = await first(i, historyStart);
  expect(await consent(i, a, () => historyStart + 1)).toBe(true);
  const {link, gateway} = await cycleCharge(i, a, historyEnd, a);
  const key = "prior-cycle-" + i;
  await proveGrant(i, a, link, historyEnd, at("2027-01-05T12:00"), key);
  const b = await nextAfterGap(i, link.orderId, jan, "later-anchor");
  expect(await grantAgain(i, a, b, jan)).toBe(true);
  expect(await device(choice(i, b, "stop", 0, "stop-b-" + i), early))
    .toEqual(reply("stopped", false, 1));
  await period(b, jan, feb);
  return {a, b, link, key, gateway};
}

async function blockedSuccessor(i: number, b: string, c: string, now: number) {
  const before = await ledger(i), history = await gapHistory(i);
  expect(history).toHaveLength(2);
  expect(history[0].replacement === b && history[1].id === b).toBe(true);
  expect(history[1]).toMatchObject({replacement:null, enabled:false, seq:1, due:null});
  expect(await grantAgain(i, b, c, now)).toBe(false);
  await expect(session(db => db.unsafe(
    "update lab.renewal_agreements set superseded_by=$2 where anchor_order_id=$1",
    [b, c]))).rejects.toMatchObject({code:"P0001", message:"RENEWAL_DISPATCH_UNRESOLVED"});
  expect(await gapHistory(i)).toEqual(history);
  await unchanged(i, before);
  await period(c, gapStart, gapEnd);
  const frame = await statusRead(i, now);
  expect(frame.agreement).toMatchObject({anchorOrderId:b, enabled:false, attemptAtMs:null});
  expect(readSubscriptionStatus(frame)?.lesson).toMatchObject({open:true, untilMs:gapEnd});
}

it("blocks B to C when a late conflict arrives on superseded A without revoking C", async () => {
  const i = 127325, {a, b, link, key, gateway} = await settledHistory(i);
  const c = await nextAfterGap(i, b);
  const proof = await renewalOffer(i, "consent-after-conflict", gapStart, gapEnd);
  const arrival = gapStart + 1000, now = arrival + 1000;
  expect(await save(key, {attemptId:link.attemptId,capture:link.capture}, arrival, "failed"))
    .toBe("conflict");
  await cycleStatus(a, historyEnd, "review");
  await blockedSuccessor(i, b, c, now);
  const held = await ledger(i);
  expect(await approveAt(i, b, proof, now)).toBe(false);
  expect(await device(choice(i, b, "resume", 1, "blocked-on-a"), now))
    .toEqual(reply("review", false, 1));
  expect(readSubscriptionStatus(await statusRead(i, now))).toMatchObject({
    lesson:{open:true, untilMs:gapEnd},
    renewal:{state:"review", dueAtMs:null, mayHaveCharged:true},
  });
  expect(await device(due(i, b, gapEnd), gapEnd)).toEqual(reply("review", false, 1));
  const next = fakeGateway(i, b, gapEnd);
  expect(await next.run()).toBeNull();
  await next.verify(1, 0);
  await gateway.verify(1);
  expect((await gapHistory(i))[1]).toMatchObject({replacement:null, enabled:false, seq:1, due:null});
  await unchanged(i, held);
}, 35000);

it("holds succession for a pending repeat until proof matches and rejects false evidence outcomes", async () => {
  const i = 127326, {a, b, link, gateway} = await settledHistory(i);
  // B is still eligible here. Its own time window cannot explain the refusal.
  const approval = await renewalOffer(i, "consent-b-while-pending", early, feb);
  expect(await renewalReceipt(link, "repeat-during-b", historyEnd, early + 1000)).toBe("saved");
  await cycleStatus(a, historyEnd, "pending");
  expect(await approveAt(i, b, approval, early + 1000)).toBe(false);
  expect(await apply("repeat-during-b", early + 2000)).toBe("duplicate");
  await cycleStatus(a, historyEnd, "granted");
  expect(await approveAt(i, b, approval, early + 2000)).toBe(true);
  const c = await nextAfterGap(i, b);
  const now = gapStart + 1000;
  expect(await renewalReceipt(link, "repeat-after-c", historyEnd, now)).toBe("saved");
  await cycleStatus(a, historyEnd, "pending");
  await blockedSuccessor(i, b, c, now);
  expect(await apply("repeat-after-c", now + 1000)).toBe("duplicate");
  await cycleStatus(a, historyEnd, "granted");
  expect(await grantAgain(i, b, c, now + 1000)).toBe(true);
  const mismatch = {...link, amount:link.amount + 1};
  expect(await renewalReceipt(mismatch, "unmatched-repeat", historyEnd, now + 2000)).toBe("saved");
  const pending = await ledger(i);
  for (const outcome of ["failed","duplicate"]) {
    await expect(session(db => db.unsafe(
      "update lab.events set outcome=$1 where event_id='unmatched-repeat'", [outcome])))
      .rejects.toMatchObject({code:"P0001", message:"IMMUTABLE_RENEWAL_EVIDENCE"});
    await unchanged(i, pending);
  }
  expect(await apply("unmatched-repeat", now + 3000)).toBe("review");
  await cycleStatus(a, historyEnd, "review");
  await period(c, gapStart, gapEnd);
  expect(await counts(i)).toMatchObject({orders:4, attempts:4, payments:4, grants:4});
  await gateway.verify(1);
}, 40000);

// Verified closure is separate from a decline, a time-out or a user's stop.
// Synthetic only. One initial dispatch is required before its outcome can be known.
type ClosureSubject = Awaited<ReturnType<typeof openRenewal>>;
type MessageKind = "paid" | "closed_unpaid" | "failed";
async function openRenewal(i: number) {
  const {id} = await enrolled(i);
  const {link, gateway} = await cycleCharge(i, id, feb, id);
  return {i, id, link, gateway, event:"closure-" + i};
}
async function recordOutcome(db: DB, ref: Ref, event: string, status: MessageKind,
  received = feb, patch: Record<string, string | number> = {}, verified = true) {
  const body = {attemptId:ref.attemptId, capture:ref.capture, status,
    currency:"EGP", amount:10000, occurredAt:iso(feb), ...patch};
  const [row] = await db.unsafe(
    "select lab.save_event($1,$2::jsonb,$3::timestamptz,$4,'fake','merchant1','isolated') as result",
    [event, db.json(body), iso(received), verified]);
  return row.result;
}
const recordClose = (s: ClosureSubject, event = s.event, received = feb) =>
  session(db => recordOutcome(db, s.link, event, "closed_unpaid", received));
const replacing = (id: string): Intent => ({kind:"replace", expectedOrderId:id});
const replacementWorker = (s: ClosureSubject, q: string): SlotWorker => (db, clock) =>
  replacePersonalOrder(makeOrderStore(db, clock, t => t + 60000), user(s.i), q, s.link.orderId);
const replaceClosed = (s: ClosureSubject, q: string, time = feb) =>
  session(db => replacementWorker(s, q)(db, () => time));
async function blockedQuote(s: ClosureSubject, q: string, t: number, action: "wait" | "review") {
  expect(await forecast(s.i, q, t, replacing(s.link.orderId))).toEqual({reason:action});
  expect(await replaceClosed(s, q, t)).toEqual({
    reason:"review_open_order", existingOrderId:s.link.orderId, action, reasonCode:"blocked",
  });
  expect(await start(s.i, s.link.orderId, t)).toMatchObject({
    action, current_id:s.link.orderId, attempt_id:null,
  });
}
async function assertClosed(s: ClosureSubject, successor: string | null = null) {
  const rows = await session(db => db.unsafe(`select t.closed_event_id=$2 as proof,
    o.replaced_by is not distinct from $3::text as successor, o.paid_at is null as unpaid,
    not exists(select from lab.allocations x where x.order_id=o.order_id) as unallocated,
    not exists(select from lab.grants g where g.order_id=o.order_id) as ungranted,
    (select count(*)::int from lab.attempts x where x.order_id=o.order_id) as attempts
    from lab.renewal_dispatches d join lab.orders o using(order_id)
    join lab.attempts t on t.order_id=o.order_id and t.attempt_id=d.attempt_id
    join lab.events e on e.event_id=t.closed_event_id and e.attempt_id=t.attempt_id
    join lab.verified_closure_receipts v on v.event_id=e.event_id and v.attempt_id=e.attempt_id
      and (v.provider,v.merchant,v.environment)=(t.provider,t.merchant,t.environment)
      and v.body=e.body and v.received_at=e.received_at
    where o.order_id=$1 and e.outcome='closed' and e.body->>'status'='closed_unpaid'
      and d.anchor_order_id=$4 and d.consent_seq=1 and d.amount=10000 and d.currency='EGP'
      and d.request_id=$5 and t.capture=$6 and o.previous_paid_id=$4
      and (o.anchor_order_id,o.consent_seq,o.amount,o.currency)=(d.anchor_order_id,1,10000,'EGP')
      and (t.anchor_order_id,t.consent_seq,t.amount,t.currency)=(d.anchor_order_id,1,10000,'EGP')`,
    [s.link.orderId, s.event, successor, s.id, s.link.requestId, s.link.capture]));
  expect([...rows]).toEqual([{proof:true, successor:true, unpaid:true, unallocated:true,
    ungranted:true, attempts:1}]);
}
async function closeRenewal(s: ClosureSubject, stopped = false) {
  expect(await recordClose(s)).toBe("saved");
  expect(await apply(s.event, feb)).toBe("closed");
  await assertClosed(s);
  await cycleStatus(s.id, feb, "closed");
  await retainedAgreement(s.i, s.id, jan, !stopped, stopped ? 1 : 0, 1);
  expect(await view(s.i, s.link.orderId, feb)).toMatchObject({
    current_id:s.link.orderId, state:"closed", action:"price", under_review:false, covered:false,
  });
  await s.gateway.verify(1);
}
async function closedSubject(i: number) {
  const s = await openRenewal(i);
  await closeRenewal(s);
  return s;
}

it("keeps a silent or repeatedly declined renewal reserved without allowing replacement", async () => {
  const s = await openRenewal(127901);
  const q = await quote(s.i, "declined", feb);
  expect(await session(db => recordOutcome(db, s.link, "unverified-close", "closed_unpaid",
    feb, {}, false))).toBe("ignored");
  for (let n = 0; n <= 2; n++) {
    const t = feb + n * 1000;
    if (n) {
      const key = "decline-only-" + n;
      expect(await session(db => recordOutcome(db, s.link, key, "failed", t))).toBe("saved");
      expect(await apply(key, t)).toBe("failed");
    }
    const held = await ledger(s.i);
    await blockedQuote(s, q, t, "wait");
    await cycleStatus(s.id, feb, "pending");
    expect(await s.gateway.run(t)).toBeNull();
    await unchanged(s.i, held);
  }
  await expect(session(db => db.unsafe(
    "update lab.attempts set closed_event_id='decline-only-2' where attempt_id=$1", [s.link.attemptId])))
    .rejects.toMatchObject({code:"P0001", message:"IMMUTABLE attempt"});
  await expect(session(db => db.unsafe(
    "update lab.orders set replaced_by='no-proof' where order_id=$1", [s.link.orderId])))
    .rejects.toMatchObject({code:"P0001", message:"INVALID_RENEWAL_LINK"});
  await blockedQuote(s, await quote(s.i, "timeout", mar), mar, "wait");
  await s.gateway.verify(1);
  await agreement(s.i, s.id, true, 0, feb);

  // A raw row with an exact body is still missing the verified channel receipt.
  const raw = await openRenewal(127928);
  await session(db => db.unsafe(`insert into lab.events(event_id,attempt_id,body,received_at,outcome)
    select $1,attempt_id,jsonb_build_object('attemptId',attempt_id,'capture',capture,'amount',10000,
      'currency','EGP','occurredAt',$2::text,'status','closed_unpaid'),$2::text::timestamptz,'pending'
    from lab.attempts where attempt_id=$3`, [raw.event, iso(feb), raw.link.attemptId]));
  const receipts = await session(db => db.unsafe(
    "select 1 from lab.verified_closure_receipts where event_id=$1", [raw.event]));
  expect(receipts).toHaveLength(0);
  await expect(session(db => db.unsafe(
    "update lab.events set outcome='closed' where event_id=$1", [raw.event])))
    .rejects.toMatchObject({code:"P0001", message:"IMMUTABLE_RENEWAL_EVIDENCE"});
  expect(await apply(raw.event, feb)).toBe("review");
  await cycleStatus(raw.id, feb, "review");
  await agreement(raw.i, raw.id, true, 0, feb);
  await blockedQuote(raw, await quote(raw.i, "unverified", feb), feb, "review");
}, 35000);

it("allows only an explicit fresh offer after closure and grants a touching manual month once", async () => {
  const s = await closedSubject(127902), {i, id, link} = s;
  const q = await quote(i, "fresh", feb);
  const before = await contents();
  expect(await start(i, link.orderId, feb)).toMatchObject({
    action:"price", current_id:link.orderId, attempt_id:null,
  });
  expect(await insertOnIsolated(i, link.orderId, feb)).toHaveLength(0);
  expect(await accept(i, q, feb)).toMatchObject({reasonCode:"needs_replacement", action:"price"});
  expect(await again(i, q, id, feb)).toMatchObject({reasonCode:"needs_replacement", action:"price"});
  expect(await forecast(i, q, feb, replacing(link.orderId))).toMatchObject({
    kind:"estimate", amountMinor:10000, currency:"EGP", startsAtMs:feb, endsAtMs:mar,
  });
  expect(await contents()).toEqual(before);
  const accepted = await replaceClosed(s, q);
  expect(accepted).toMatchObject({previousPaidId:id, quoteId:q, amountMinor:10000});
  const fresh = orderId(accepted);
  expect(orderId(await replaceClosed(s, q)) === fresh).toBe(true);
  expect(await start(i, link.orderId, feb)).toMatchObject({current_id:fresh, attempt_id:null});
  await assertClosed(s, fresh);
  const [old] = await session(db => db.unsafe(
    "select lab.payment_state($1,$2::timestamptz) as state", [link.orderId, iso(feb)]));
  expect(old.state).toBe("replaced");
  await paidNow(i, fresh, feb);
  expect(await apply("instant-" + fresh, feb)).toBe("granted");
  await period(id, jan, feb);
  await period(fresh, feb, mar);
  await cycleStatus(id, feb, "closed");
  await assertClosed(s, fresh);
  expect(await counts(i)).toMatchObject({orders:3, attempts:3, payments:2, grants:2});
  expect(readSubscriptionStatus(await statusRead(i, feb))).toMatchObject({
    lesson:{open:true, untilMs:mar}, renewal:{state:"on", stopSaved:false, dueAtMs:mar},
  });
  await s.gateway.verify(1);
}, 30000);

const insertOnIsolated = (i: number, id: string, time: number) =>
  session(db => insertOn(db, i, id, time));
const applyWorker = (event: string, time = feb): SlotWorker => async db => {
  const [row] = await db.unsafe("select lab.apply_event($1,$2::timestamptz) as value", [event, iso(time)]);
  return row.value;
};

it("reviews queued paid and closure evidence in either order before finalizing either result", async () => {
  for (const [i, paidFirst, manual] of [
    [127903,true,false], [127904,false,false], [127905,true,true], [127906,false,true],
  ] as const) {
    const source = manual ? null : await openRenewal(i);
    const id = source?.link.orderId ?? orderId(await accept(i, await quote(i, "ordinary", feb), feb));
    const ref = source?.link ?? await begin(i, id, feb);
    const paid = "paired-paid-" + i, closed = "paired-close-" + i;
    const firstKey = paidFirst ? paid : closed, secondKey = paidFirst ? closed : paid;
    for (const key of [firstKey, secondKey]) {
      expect(await session(db => recordOutcome(db, ref, key, key === paid ? "paid" : "closed_unpaid")))
        .toBe("saved");
    }
    // Both receipts exist. Apply the later one first while both workers wait for the slot.
    expect(await queued(i, applyWorker(secondKey), applyWorker(firstKey), feb, [0,0]))
      .toEqual(["review","review"]);
    const rows = await session(db => db.unsafe(`select e.outcome, t.closed_event_id
      from lab.events e join lab.attempts t using(attempt_id) where e.attempt_id=$1`, [ref.attemptId]));
    expect([...rows]).toEqual(Array(2).fill({outcome:"review", closed_event_id:null}));
    expect(await view(i, id, feb)).toMatchObject({action:"review", under_review:true, covered:false});
    expect(await counts(i)).toMatchObject({orders:manual ? 1 : 2, attempts:manual ? 1 : 2,
      payments:manual ? 0 : 1, grants:manual ? 0 : 1});
    if (source) {
      await cycleStatus(source.id, feb, "review");
      await blockedQuote(source, await quote(i, "paired-blocked", feb), feb, "review");
      await source.gateway.verify(1);
    }
  }
}, 45000);

it("keeps matching closure receipts idempotent across replacement and reviews mismatches", async () => {
  const s = await closedSubject(127907);
  expect(await recordClose(s)).toBe("duplicate");
  expect(await apply(s.event, feb)).toBe("closed");
  const repeat = async (event: string) => {
    expect(await recordClose(s, event)).toBe("saved");
    expect(await apply(event, feb)).toBe("duplicate");
    expect(await apply(event, feb)).toBe("duplicate");
    await cycleStatus(s.id, feb, "closed");
  };
  await repeat("repeat-before-replace");
  const next = orderId(await replaceClosed(s, await quote(s.i, "after-repeat", feb)));
  await repeat("repeat-after-replace");
  await assertClosed(s, next);
  expect(await view(s.i, next, feb)).toMatchObject({action:"pay", current_id:next});
  expect(await counts(s.i)).toMatchObject({orders:3, attempts:2, payments:1, grants:1});
  for (const [i, patch] of [[127908,{amount:10001}], [127909,{occurredAt:iso(feb + 1000)}],
    [127910,{currency:"USD"}], [127911,{capture:"different-operation"}]] as const) {
    const held = await closedSubject(i), event = "changed-close-" + i;
    expect(await session(db => recordOutcome(db, held.link, event, "closed_unpaid", feb + 1000, patch)))
      .toBe("saved");
    expect(await apply(event, feb + 1000)).toBe("review");
    await cycleStatus(held.id, feb, "review");
    await assertClosed(held);
    await blockedQuote(held, await quote(i, "mismatch", feb), feb + 1000, "review");
  }
}, 55000);

it("commits one successor when two different fresh offers race to replace the same closed order", async () => {
  const s = await closedSubject(127912), {i, id, link} = s;
  const left = await quote(i, "race-left", feb), right = await quote(i, "race-right", feb);
  const [accepted, stale] = await queued(i, replacementWorker(s, left), replacementWorker(s, right));
  const successor = orderId(accepted);
  expect(accepted).toMatchObject({previousPaidId:id, quoteId:left});
  expect(stale).toEqual({reason:"review_open_order", reasonCode:"changed_order",
    existingOrderId:successor, action:"pay"});
  expect(orderId(await replaceClosed(s, left)) === successor).toBe(true);
  expect(await session(db => readOwnedOrder(dbStore(db, feb), user(i), link.orderId)))
    .toEqual({reason:"replaced", replacementOrderId:successor});
  await assertClosed(s, successor);
  expect(await counts(i)).toMatchObject({orders:3, attempts:2, payments:1, grants:1});
  await s.gateway.verify(1);
}, 25000);

it("rolls back a broken replacement link and reuses the same valid offer after insertion failure", async () => {
  const s = await closedSubject(127913), {i, link} = s;
  const q = await quote(i, "recoverable", feb);
  const original = await contents();
  await expect(session(db => db.unsafe(
    "update lab.orders set replaced_by='absent-next-order' where order_id=$1", [link.orderId])))
    .rejects.toMatchObject({code:"23503"});
  expect(await contents()).toEqual(original);
  await session(db => db.begin(async tx => {
    await tx.unsafe(`create function lab.reject_successor_127913() returns trigger
      language plpgsql set search_path=pg_catalog as $test$
      begin
        if exists(select 1 from lab.orders o join lab.renewal_dispatches d on d.order_id=o.order_id
          where o.student=new.student and o.replaced_by=new.order_id and o.plan=new.plan)
        then raise exception 'LAB_REPLACEMENT_INSERT_FAILED'; end if;
        raise exception 'LAB_MISSING_REPLACEMENT_LINK';
      end; $test$`);
    await tx.unsafe(`create trigger zz_reject_successor_127913 before insert on lab.orders
      for each row when (new.student='buyer-127913') execute function lab.reject_successor_127913()`);
  }));
  try {
    await expect(replaceClosed(s, q)).rejects.toMatchObject({
      code:"P0001", message:"LAB_REPLACEMENT_INSERT_FAILED",
    });
    expect(await contents()).toEqual(original);
    await assertClosed(s);
  } finally {
    await session(db => db.begin(async tx => {
      await tx.unsafe("drop trigger zz_reject_successor_127913 on lab.orders");
      await tx.unsafe("drop function lab.reject_successor_127913()");
    }));
  }
  const successor = orderId(await replaceClosed(s, q, feb + 1));
  await assertClosed(s, successor);
  await s.gateway.verify(1);
}, 30000);

async function finishStarted(i: number, next: string, attempt: string, time: number) {
  const [row] = await session(db => db.unsafe(
    "select capture from lab.attempts where order_id=$1 and attempt_id=$2", [next, attempt]));
  const key = "in-flight-" + i;
  expect(await save(key, {attemptId:attempt, capture:row.capture}, time)).toBe("saved");
  expect(await apply(key, time + 2000)).toBe("granted");
  const paid = await ledger(i);
  expect(await apply(key, time + 2000)).toBe("granted");
  await unchanged(i, paid);
  await period(next, time + 2000, gapEnd);
}
const saveSuccess = (s: ClosureSubject, time: number): SlotWorker =>
  db => recordOutcome(db, s.link, "late-success-" + s.i, "paid", time);
const settleLate = async (s: ClosureSubject, time: number) => {
  expect(await apply("late-success-" + s.i, time)).toBe("review");
  await cycleStatus(s.id, feb, "review");
  await s.gateway.verify(1);
};

it("serializes late success against closure acceptance and start and preserves in-flight or settled rights", async () => {
  for (const [i, paidFirst] of [[127914,true], [127915,false]] as const) {
    const s = await openRenewal(i);
    expect(await recordClose(s)).toBe("saved");
    const close = applyWorker(s.event), savePaid = saveSuccess(s, feb);
    if (paidFirst) {
      expect(await queued(i, savePaid, close, feb, [0,0])).toEqual(["saved","review"]);
    } else {
      expect(await queued(i, close, savePaid, feb, [0,0])).toEqual(["closed","saved"]);
      await assertClosed(s);
      await blockedQuote(s, await quote(i, "overlap", feb), feb, "wait");
    }
    await settleLate(s, feb);
    await blockedQuote(s, await quote(i, "after-proof", feb), feb, "review");
    expect(await counts(i)).toMatchObject({orders:2, attempts:2, payments:1, grants:1});
  }
  for (const [i, paidFirst] of [[127916,true], [127917,false]] as const) {
    const s = await closedSubject(i), q = await quote(i, "explicit", feb);
    const acceptOffer = replacementWorker(s, q), savePaid = saveSuccess(s, feb);
    if (paidFirst) {
      const [saved, denied] = await queued(i, savePaid, acceptOffer, feb, [0,1]);
      expect(saved).toBe("saved");
      expect(denied).toMatchObject({reasonCode:"blocked", action:"wait", existingOrderId:s.link.orderId});
      await blockedQuote(s, q, feb, "wait");
      await settleLate(s, feb);
      await blockedQuote(s, q, feb, "review");
      await assertClosed(s);
    } else {
      const [accepted, saved] = await queued(i, acceptOffer, savePaid, feb, [1,0]);
      expect(saved).toBe("saved");
      const next = orderId(accepted);
      expect(await start(i, next, feb)).toMatchObject({action:"wait", attempt_id:null});
      await settleLate(s, feb);
      expect(await start(i, next, feb)).toMatchObject({action:"review", attempt_id:null});
      await assertClosed(s, next);
    }
    expect(await counts(i)).toMatchObject({orders:paidFirst ? 2 : 3, attempts:2, payments:1, grants:1});
  }
  for (const [i, paidFirst] of [[127918,true], [127919,false]] as const) {
    const s = await closedSubject(i), t = gapStart - 2000;
    const next = orderId(await replaceClosed(s, await quote(i, "ready", t), t));
    const beginNext: SlotWorker = db => startOn(db, i, next, t);
    const savePaid = saveSuccess(s, t);
    if (paidFirst) {
      const [saved, denied] = await queued(i, savePaid, beginNext, t, [0,0]);
      expect(saved).toBe("saved");
      expect(denied).toMatchObject({current_id:next, action:"wait", attempt_id:null});
      await settleLate(s, t);
      expect(await insertOnIsolated(i, next, t)).toHaveLength(0);
      expect(await counts(i)).toMatchObject({orders:3, attempts:2, payments:1, grants:1});
    } else {
      const [started, saved] = await queued(i, beginNext, savePaid, t, [0,0]);
      expect(started).toMatchObject({current_id:next, action:"continue", attempt_id:expect.any(String)});
      expect(saved).toBe("saved");
      await settleLate(s, t);
      expect(await start(i, next, t)).toMatchObject({action:"review", attempt_id:null});
      await finishStarted(i, next, (started as {attempt_id:string}).attempt_id, t);
      expect(await counts(i)).toMatchObject({orders:3, attempts:3, payments:2, grants:2});
      expect(readSubscriptionStatus(await statusRead(i, gapStart))).toMatchObject({
        lesson:{open:true, untilMs:gapEnd}, renewal:{state:"review", dueAtMs:null},
      });
    }
    await assertClosed(s, next);
  }
  const s = await closedSubject(127920);
  const next = orderId(await replaceClosed(s, await quote(s.i, "already-paid", feb)));
  await paidNow(s.i, next, feb);
  const fixed = await session(db => db.unsafe(
    "select to_jsonb(g)::text as record from lab.grants g where order_id=$1", [next]));
  expect(fixed).toHaveLength(1);
  expect(await session(db => saveSuccess(s, feb + 1000)(db, () => feb + 1000))).toBe("saved");
  await settleLate(s, feb + 1000);
  const after = await session(db => db.unsafe(
    "select to_jsonb(g)::text as record from lab.grants g where order_id=$1", [next]));
  expect([...after]).toEqual([...fixed]);
  await period(next, feb, mar);
  await assertClosed(s, next);
  expect(await counts(s.i)).toMatchObject({orders:3, attempts:3, payments:2, grants:2});
  expect(await view(s.i, next, feb + 1000)).toMatchObject({covered:true, until:mar, action:"review"});
}, 65000);

it("retains an explicit stop on either side of closure and after a touching manual purchase", async () => {
  for (const [i, stopFirst] of [[127921,true],[127922,false]] as const) {
    const s = await openRenewal(i);
    const stopped = choice(i, s.id, "stop", 0, "final-stop-" + i);
    if (stopFirst) expect(await device(stopped, feb)).toEqual(reply("reconcile", false, 1));
    await closeRenewal(s, stopFirst);
    if (!stopFirst) expect(await device(stopped, feb)).toEqual(reply("stopped", false, 1));
    await retainedAgreement(i, s.id, jan, false, 1, 1);
    expect(readSubscriptionStatus(await statusRead(i, feb))?.renewal)
      .toMatchObject({state:"stopped", stopSaved:true, dueAtMs:null, mayHaveCharged:false});
    const next = orderId(await replaceClosed(s, await quote(i, "while-stopped", feb)));
    await paidNow(i, next, feb);
    await retainedAgreement(i, s.id, jan, false, 1, 1);
    expect(readSubscriptionStatus(await statusRead(i, feb))).toMatchObject({
      lesson:{open:true, untilMs:mar},
      renewal:{state:"stopped", stopSaved:true, dueAtMs:null, mayHaveCharged:false},
    });
    await cycleStatus(s.id, feb, "closed");
    await assertClosed(s, next);
    await s.gateway.verify(1);
  }
}, 35000);

it("does not rebook a closed due or permit a stale worker to dispatch or start another attempt", async () => {
  const s = await closedSubject(127923);
  const original = await contents();
  expect(await device(due(s.i, s.id), feb)).toEqual(reply("already_attempted", true, 0));
  const stale = fakeGateway(s.i, s.id);
  expect(await stale.run()).toBeNull();
  await stale.verify(1, 0);
  await expect(directDispatch(s.i)).rejects.toMatchObject({code:"P0001", message:"RENEWAL_NOT_SENDABLE"});
  expect(await insertOnIsolated(s.i, s.link.orderId, feb)).toHaveLength(0);
  expect(await start(s.i, s.link.orderId, feb + 1000)).toMatchObject({
    current_id:s.link.orderId, action:"price", attempt_id:null,
  });
  expect(await contents()).toEqual(original);
}, 25000);

it("ends a clean unpaid cycle without pending money or another renewal date on the reader", async () => {
  const s = await closedSubject(127924);
  const saved = await ledger(s.i);
  for (const t of [feb, feb + 1, mar]) {
    const frame = await statusRead(s.i, t);
    expect(frame).toMatchObject({underReview:false, paymentOpen:false, complete:true,
      agreement:{anchorOrderId:s.id, enabled:true, sent:"no", attemptAtMs:null}});
    expect(readSubscriptionStatus(frame)).toMatchObject({
      lesson:{open:false, untilMs:null, review:false},
      renewal:{state:"ended", stopSaved:false, dueAtMs:null, mayHaveCharged:false},
    });
    expect(await view(s.i, s.link.orderId, t)).toMatchObject({
      action:"price", current_id:s.link.orderId, can_purchase_again:false, covered:false,
    });
    expect(await revisit(s.i, s.link.quoteId, s.link.orderId, t)).toEqual({reason:"price"});
  }
  await unchanged(s.i, saved);
}, 25000);

it("keeps a new lesson after a gap independent until an explicit successor consent", async () => {
  const s = await closedSubject(127925), t = gapStart - 6000;
  const fresh = orderId(await replaceClosed(s, await quote(s.i, "later", t), t));
  await pay(s.i, fresh, gapStart - 2000, gapStart);
  await period(s.id, jan, feb);
  await period(fresh, gapStart, gapEnd);
  expect(await view(s.i, fresh, gapStart - 1)).toMatchObject({covered:false});
  expect(readSubscriptionStatus(await statusRead(s.i, gapStart))).toMatchObject({
    lesson:{open:true, untilMs:gapEnd}, renewal:{state:"ended", dueAtMs:null, mayHaveCharged:false},
  });
  expect(await grantAgain(s.i, s.id, fresh, gapStart, consentId(s.id))).toBe(false);
  expect(await grantAgain(s.i, s.id, fresh, gapStart + 1)).toBe(true);
  expect(readSubscriptionStatus(await statusRead(s.i, gapStart + 1))).toMatchObject({
    lesson:{open:true, untilMs:gapEnd}, renewal:{state:"on", dueAtMs:gapEnd},
  });
  await assertClosed(s, fresh);
  await cycleStatus(s.id, feb, "closed");
  await s.gateway.verify(1);
}, 30000);

it("isolates a dispute on cycle one from a temporary price change during cycle two", async () => {
  const secondDue = at("2027-01-05T12:00"), thirdDue = at("2027-02-05T12:00");
  for (const [i, dispute] of [[127926,false],[127927,true]] as const) {
    const {id} = await first(i, historyStart);
    expect(await consent(i, id, () => historyStart + 1)).toBe(true);
    const firstKey = "controlled-first-" + i, secondKey = "controlled-second-" + i;
    const one = await cycleCharge(i, id, historyEnd, id);
    await proveGrant(i, id, one.link, historyEnd, secondDue, firstKey);
    const two = await cycleCharge(i, id, secondDue, one.link.orderId, 1);
    expect(two.link).toMatchObject({amount:10000, currency:"EGP", consentSeq:1});
    await withCatalog(async () => {
      await session(db => db.unsafe("update lab.terms set amount=12000,revision=2 where " + catalogKey));
      expect((await statusRead(i, secondDue)).agreement?.consent).toBe("changed");
      if (dispute) {
        expect(await session(db => recordOutcome(db, one.link, firstKey, "failed", secondDue,
          {occurredAt:iso(historyEnd)}))).toBe("conflict");
        await cycleStatus(id, historyEnd, "review");
      }
      // The same second charge was committed before either change and remains payable at A.
      expect(await renewalReceipt(two.link, secondKey, secondDue)).toBe("saved");
      expect(await apply(secondKey, secondDue)).toBe("granted");
      await cycleStatus(id, secondDue, "granted");
      const rows = await session(db => db.unsafe(`select x.amount, x.currency
        from lab.allocations x join lab.renewal_dispatches d using(order_id)
        where x.event_id=$1 and d.attempt_id=$2 and x.amount=d.amount and x.currency=d.currency`,
        [secondKey, two.link.attemptId]));
      expect([...rows]).toEqual([{amount:10000, currency:"EGP"}]);
      await period(two.link.orderId, secondDue, thirdDue);
      expect(readSubscriptionStatus(await statusRead(i, secondDue))?.lesson)
        .toMatchObject({open:true, untilMs:thirdDue});
    });
    const restored = await statusRead(i, thirdDue - 1);
    expect(restored.agreement).toMatchObject({
      anchorOrderId:id, attemptAtMs:null, enabled:true, consent:"valid",
    });
    expect(restored.underReview).toBe(dispute);
    await cycleStatus(id, historyEnd, dispute ? "review" : "granted");
    await cycleStatus(id, secondDue, "granted");
    await one.gateway.verify(2, 1);
    await two.gateway.verify(2, 1);
    const third = fakeGateway(i, id, thirdDue);
    const original = await ledger(i);
    if (dispute) {
      expect(await device(due(i, id, thirdDue), thirdDue)).toEqual(reply("review", true, 0));
      expect(await third.run()).toBeNull();
      await third.verify(2, 0);
      await cycleStatus(id, thirdDue, "missing");
      await unchanged(i, original);
    } else {
      expect(await device(due(i, id, thirdDue), thirdDue)).toEqual(reply("reserved", true, 0));
      expect(await third.run()).toEqual(expect.any(String));
      const link = await dispatched(i, id, original, thirdDue);
      expect(link).toMatchObject({amount:10000, currency:"EGP", consentSeq:1});
      expect(link.previousId === two.link.orderId).toBe(true);
      await third.verify(3, 1);
    }
  }
}, 45000);
