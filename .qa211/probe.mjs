import { PGlite } from "@electric-sql/pglite";
import { session, method } from "./session.mjs";
const out = document.getElementById("result");
let phase = "bundle";
async function start() {
  const data = JSON.parse(document.getElementById("seed").textContent);
  const bytes = key => Uint8Array.fromBase64(data[key]);
  phase = "engine";
  const db = await PGlite.create({
    pgliteWasmModule: await WebAssembly.compile(bytes("engine")),
    initdbWasmModule: await WebAssembly.compile(bytes("initdb")),
    fsBundle: new Blob([bytes("assets")]),
    loadDataDir: new Blob([bytes("database")], { type: "application/x-gzip" })
  });
  phase = "empty";
  const { rows: [r] } = await db.query(`SELECT
    (select count(*)::int from billing.commerce_orders) as orders,
    (select count(*)::int from billing.commerce_entitlements) as rights,
    (select count(*)::int from auth.users where id=any($1::uuid[])) as people,
    to_regprocedure('billing.monthly_book_due_freeze(uuid,text)') is not null as candidate,
    (billing.evaluate_access($2::uuid,'lesson','creator-m1-l2-attention-economy')->>'allowed')::boolean as lesson,
    exists(select 1 from billing.assistant_source_specs($2::uuid,'ai','ai',null,now())
      where source_key like 'commerce:%') as paid`, [Object.values(data.people), data.people.user]);
  if (r.orders || r.rights || r.people !== 3 || !r.candidate || r.lesson !== false || r.paid) throw Error();
  const boot = Math.round(performance.now());
  const ctx = session(db, data.people);
  const reject = async (invoke, reason) => {
    try { await invoke(); } catch (e) { if (e.message.includes(reason)) return; throw e; }
    throw Error("allowed");
  };
  const denied = () => reject(() => ctx.command("user", "confirm", {
    key: crypto.randomUUID(), method: "instapay", amount_minor: 16900, currency: "EGP",
    transaction_reference: crypto.randomUUID(), received_at: new Date().toISOString(),
    funds_verified: true, allocations: [{order_id: crypto.randomUUID(), amount_minor: 16900}]
  }), "COMMERCE_ADMIN_REQUIRED");
  phase = "admin";
  await ctx.command("admin", "configure_method", method);
  phase = "student";
  await denied();
  phase = "rollback";
  await reject(() => ctx.run("admin", "authenticated", conn => conn.query("select 1/0")), "division by zero");
  await denied();
  phase = "neutral";
  await ctx.neutral();
  phase = "guard";
  const before = ctx.count();
  await reject(() => ctx.command(null, "status"), "identity");
  if (ctx.count() !== before) throw Error();
  await db.close();
  out.textContent = "PASS " + boot + " 4";
}
start().catch(() => {out.textContent = "FAIL " + phase;});
