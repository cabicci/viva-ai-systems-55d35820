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
  return { run, command, neutral, queue, count: () => transactions };
}
export const method = {
  code: "instapay", enabled: true, currencies: ["EGP"],
  instructions: "إيصال تجريبي جاهز. ما تحوّلش أي فلوس.",
  destination: "تجربة فقط"
};
