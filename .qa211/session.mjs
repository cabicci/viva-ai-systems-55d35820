// Local to the disposable database. There are no hosted identities here.
export function session(db, people) {
  let tail = Promise.resolve();
  let transactions = 0;
  async function neutral() {
    const { rows: [r] } = await db.query(`select current_user=session_user as initial,
      coalesce(current_setting('request.jwt.claim.sub', true),'')='' and
      coalesce(current_setting('request.jwt.claim.role', true),'')='' and
      coalesce(current_setting('request.jwt.claim.aal', true),'')='' as clear`);
    if (!r.initial || !r.clear) throw Error("context");
  }
  async function withIdentity(identity, role, fn) {
    if (!(identity === "user" || identity === "admin") || !people[identity] ||
        !(role === "authenticated" || (role === "service_role" && identity === "user"))) {
      throw Error("identity");
    }
    await neutral();
    transactions++;
    await db.exec("BEGIN");
    try {
      await db.query(`select set_config('request.jwt.claim.sub',$1,true),
        set_config('request.jwt.claim.role',$2,true),set_config('request.jwt.claim.aal',$3,true)`,
        [people[identity], role, identity === "admin" ? "aal2" : "aal1"]);
      await db.exec("SET LOCAL ROLE " + role);
      const { rows: [r] } = await db.query(`select current_user::text as actual,
        current_setting('request.jwt.claim.sub') as subject`);
      if (r.actual !== role || r.subject !== people[identity]) throw Error("role");
      const answer = await fn(db);
      await db.exec("COMMIT");
      return answer;
    } catch (error) {
      await db.exec("ROLLBACK");
      throw error;
    } finally {
      await neutral();
    }
  }
  function queue(fn) {
    const result = tail.then(fn);
    tail = result.then(() => {}, () => {});
    return result;
  }
  function run(who, role, fn) {
    return queue(() => withIdentity(who, role, fn));
  }
  function command(who, action, data = {}) {
    return run(who, "authenticated", async (connection) => {
      const { rows: [r] } = await connection.query(
        "SELECT public.commerce_command($1,$2::jsonb) as value", [action, JSON.stringify(data)]);
      return r.value;
    });
  }
  // These two fixed internal readers need the fixture owner and service claims.
  // Never grant access to the private ledger or accept user-provided SQL.
  function lessonAccess(stage = () => {}) {
    return queue(async () => {
      await neutral();
      await db.exec("BEGIN");
      try {
        stage("claims");
        await db.query(`select set_config('request.jwt.claim.sub',$1,true),
          set_config('request.jwt.claim.role','service_role',true),
          set_config('request.jwt.claim.aal','aal1',true)`, [people.user]);
        stage("lesson");
        const {rows:[{decision}]} = await db.query(
          "SELECT billing.evaluate_access($1,'lesson',$2) AS decision",
          [people.user, "creator-m1-l2-attention-economy"]);
        stage("sources");
        const {rows:[{sources}]} = await db.query(
          "SELECT ARRAY(SELECT source_key FROM billing.assistant_source_specs($1,'ai','ai',NULL,now())) AS sources",
          [people.user]);
        return {decision, sources};
      } finally {
        await db.exec("ROLLBACK");
        await neutral();
      }
    });
  }
  return { run, command, neutral, queue, lessonAccess, count: () => transactions };
}
export const method = {
  code: "instapay", enabled: true, currencies: ["EGP"],
  instructions: "إيصال تجريبي جاهز. ما تحوّلش أي فلوس.",
  destination: "تجربة فقط ٠٠٠ ١٢٣ ٤٥٦"
};

export function errorCode(e) {
  return typeof e?.code==="string" && /^[0-9A-Z]{5}$/.test(e.code) ? e.code : "NONE";
}

export async function verifySeed(db, people, stage) {
  const ctx = session(db, people);
  stage("counts");
  const { rows:[r] } = await db.query(`SELECT
    (select count(*)::int from billing.commerce_orders) as orders,
    (select count(*)::int from billing.commerce_entitlements) as rights`);
  if (r.orders !== 0 || r.rights !== 0) throw Error();
  stage("people");
  const { rows:[u] } = await db.query(
    "select count(*)::int as n from auth.users where id in ($1::uuid,$2::uuid,$3::uuid)",
    [people.user, people.admin, people.other]);
  if (u.n !== 3) throw Error();
  stage("candidate");
  const { rows:[fn] } = await db.query(
    "select to_regprocedure('billing.monthly_book_due_freeze(uuid,text,uuid)') is not null as installed");
  if (fn.installed !== true) throw Error();
  const {decision, sources} = await ctx.lessonAccess(stage);
  stage("locked");
  if (decision?.allowed !== false) throw Error();
  stage("unpaid");
  if (!Array.isArray(sources) || sources.some(k=>k.startsWith("commerce:"))) throw Error();
  const reject = async (invoke, reason) => {
    try { await invoke(); } catch (e) { if (e.message.includes(reason)) return; throw e; }
    throw Error("allowed");
  };
  const denied = () => reject(() => ctx.command("user", "confirm", {
    key: crypto.randomUUID(), method: "instapay", amount_minor: 1, currency: "EGP",
    transaction_reference: crypto.randomUUID(), received_at: new Date().toISOString(),
    funds_verified: true, allocations: [{order_id: crypto.randomUUID(), amount_minor: 1}]
  }), "COMMERCE_ADMIN_REQUIRED");
  stage("identityreset");
  await denied();
  stage("admin");
  await ctx.command("admin", "configure_method", method);
  stage("student");
  await denied();
  stage("rollback");
  await reject(() => ctx.run("admin", "authenticated", conn => conn.query("select 1/0")), "division by zero");
  stage("postrollback");
  await denied();
  stage("neutral");
  await ctx.neutral();
  stage("guard");
  const before = ctx.count();
  await reject(() => ctx.command(null, "status"), "identity");
  if (ctx.count() !== before) throw Error();
}
