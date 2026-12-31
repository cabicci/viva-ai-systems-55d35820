import { reportTestSchema } from "./connected-month-signatures";
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { accountDeletionSchemaSql } from "../__tests__/fixtures/account-deletion-db";
import { installCampaign, installCommerce, installLineAccess } from "./connected-month-schema";

const source = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const migration = (name: string) => source("drizzle/migrations/" + name + ".sql");

function section(text: string, begin: string, until: string) {
  const start = text.indexOf(begin);
  const end = text.indexOf(until, start + begin.length);
  if (start < 0 || end < start) throw new Error("Missing migration boundary: " + begin);
  return text.slice(start, end);
}

// Use the actual 0075 reader from this disposable database as the baseline.
// Replacing it within a savepoint keeps the comparison out of application code.
const baselineReaders = new WeakMap<PGlite, { clock: string; specs: string }>();

export async function compareMonthClock(db: PGlite, user: string, termId: string) {
  const original = baselineReaders.get(db)?.clock;
  if (!original) throw new Error("Missing original campaign clock");
  const snapshot = async () => {
    const { rows } = await db.query(
      `SELECT d,to_jsonb(c) AS reading
       FROM billing.commerce_entitlements e
       CROSS JOIN generate_series(-6,3) AS days(d)
       CROSS JOIN LATERAL billing.campaign_paid_clock(
         e.user_id,'commerce:'||e.id::text,e.starts_at,'ai',NULL,now()+make_interval(days=>d)
       ) c WHERE e.user_id=$1 AND e.id=$2 ORDER BY d`,
      [user, termId],
    );
    if (rows.length !== 10) throw new Error("Incomplete campaign clock sample");
    return JSON.stringify(rows);
  };
  const current = await snapshot();
  await db.exec("SAVEPOINT clock_comparison");
  try {
    await db.exec(original);
    if ((await snapshot()) !== current) throw new Error("Non-overlapping campaign clock changed");
  } finally {
    await db.exec("ROLLBACK TO SAVEPOINT clock_comparison; RELEASE SAVEPOINT clock_comparison");
  }
}

// Share the same schema and candidate in memory and on the disposable
// PostgreSQL service. Only the native concurrency test supplies a connection.
export async function openDatabase(
  user: string,
  admin: string,
  other: string,
  db: PGlite = new PGlite(),
) {
  try {
    const [bootstrap, ...remaining] = accountDeletionSchemaSql(true);
    await db.exec(bootstrap);
    await db.exec(
      source("supabase/migrations/20260525211055_df19c526-0d7d-448f-b5e5-d01745d495e4.sql"),
    );
    // Supabase defaults grant the server role access to public functions.
    await db.exec(
      "GRANT EXECUTE ON FUNCTION public.has_role(uuid,public.app_role) TO service_role",
    );
    await db.exec(
      section(
        source("supabase/migrations/20260603221717_663625ba-5a5c-4052-9037-27662ae79019.sql"),
        "CREATE OR REPLACE FUNCTION public.has_role",
        "-- 2)",
      ),
    );
    await db.exec(`CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$
      SELECT jsonb_build_object('role',auth.role(),'sub',auth.uid(),'aal',current_setting('request.jwt.claim.aal',true),
        'is_anonymous',current_setting('request.jwt.claim.is_anonymous',true)='true')
    $$;`);
    for (const part of remaining) await db.exec(part.replace(/\r\n/g, "\n"));
    await db.exec(`CREATE SCHEMA storage;
      CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
      CREATE TABLE storage.objects(id uuid DEFAULT gen_random_uuid(),bucket_id text,name text,owner_id text);`);
    await installCommerce(db, admin, user, other);
    await db.exec("BEGIN");
    for (const m of [
      "0033_commercial_family_lock_order",
      "0038_subscription_display_read",
      "0039_canonical_invitation_writers",
    ]) {
      await db.exec(migration(m));
    }

    // Same wrappers used by the published app. Omit unrelated vector import,
    // index workers and downstream deletion routines from this test DB.
    const consent = migration("0043_kids_ai_purpose_consent");
    await db.exec(
      section(
        consent,
        "CREATE TABLE public.kids_ai_consent_notices",
        "-- Existing general-consent withdrawal",
      ),
    );
    await installCampaign(db);
    await db.exec(migration("0059_campaign_paid_clock_freeze"));
    await installLineAccess(db, true);
    const course = migration("0034_course_intake");
    await db.exec(`DO $$ DECLARE fn text; BEGIN
      FOREACH fn IN ARRAY ARRAY['billing.assistant_content_allowed(uuid,text,text,text,text,uuid)',
        'billing.assistant_scope_allowed(uuid,text,text,uuid)','billing.commercial_curricula()']
      LOOP
        EXECUTE replace(pg_get_functiondef(fn::regprocedure),'FUNCTION billing.', 'FUNCTION curriculum_private.previous_');
      END LOOP;
    END $$;`);
    for (const fn of [
      "CREATE OR REPLACE FUNCTION billing.commercial_curricula(",
      "CREATE FUNCTION curriculum_private.child_allowed(",
      "CREATE OR REPLACE FUNCTION billing.assistant_content_allowed(",
      "CREATE OR REPLACE FUNCTION billing.assistant_scope_allowed(",
      "-- Preserve all settlement logic",
    ])
      await db.exec(section(course, fn, "--> statement-breakpoint"));
    await db.exec(section(course, "-- No new direct table access.", "--> statement-breakpoint"));
    // The historical fixture moves a reader to another schema before
    // rebuilding it. Reapply the private execute boundary from 0027.
    await db.exec(`REVOKE ALL ON FUNCTION
      billing.assistant_source_specs(uuid,text,text,uuid,timestamptz),
      billing.campaign_prior_assistant_sources(uuid,text,text,uuid,timestamptz)
      FROM PUBLIC,anon,authenticated,service_role`);
    await db.exec(migration("0080_admin_session_mfa"));
    const bridge = source("supabase/migrations/20260728140000_public_billing_rpc_bridge.sql");
    const readBridge = "CREATE OR REPLACE FUNCTION public.get_entitlement_snapshot(";
    if (!bridge.includes(readBridge)) throw new Error("Billing read bridge missing");
    await db.exec(bridge.slice(bridge.indexOf(readBridge)));
    await db.exec("UPDATE billing.commerce_control SET enabled=true, access_enabled=true");
    // Compare the unmodified starting point before applying the candidate.
    await reportTestSchema(db);
    // Rehearse restoration without changing orders: preserve the installed
    // writer and compare owner, ACL, identity and body after replacement.
    const writer = async (name = "billing.commerce_subscription_activate(uuid)") =>
      (
        await db.query<{ id: number; owner: number; grants: string; body: string }>(
          `SELECT oid::int AS id,proowner::int AS owner,proacl::text AS grants,
       pg_get_functiondef(oid) AS body FROM pg_proc
       WHERE oid=to_regprocedure($1)`,
          [name],
        )
      ).rows[0];
    const before = await writer();
    const worker = () => writer("public.award_campaign_manual_time()");
    const clock = () =>
      writer("billing.campaign_paid_clock(uuid,text,timestamptz,text,text,timestamptz)");
    const specs = () => writer("billing.assistant_source_specs(uuid,text,text,uuid,timestamptz)");
    const originalClock = await clock();
    const originalSpecs = await specs();
    baselineReaders.set(db, { clock: originalClock.body, specs: originalSpecs.body });
    const job = await worker();
    const candidate = source("drizzle/proposed/monthly_paid_start.sql");
    const helper = "billing.monthly_book_due_freeze(uuid,text,uuid)";
    const absent = async () =>
      (
        await db.query<{ absent: boolean }>("SELECT to_regprocedure($1) IS NULL AS absent", [
          helper,
        ])
      ).rows[0].absent;
    if (!(await absent())) throw new Error("Unexpected prior freeze helper");
    await db.exec(candidate);
    const permissions = await db.query<{ internal: boolean }>(
      `SELECT w.proowner=h.proowner AND w.prosecdef AND NOT h.prosecdef
        AND has_function_privilege(w.proowner,h.oid,'EXECUTE')
        AND NOT has_function_privilege('authenticated',h.oid,'EXECUTE')
        AND NOT has_function_privilege('anon',h.oid,'EXECUTE')
        AND NOT has_function_privilege('service_role',h.oid,'EXECUTE')
        AS internal
       FROM pg_proc w JOIN pg_proc h ON h.oid=to_regprocedure($1)
       WHERE w.oid='billing.commerce_subscription_activate(uuid)'::regprocedure`,
      [helper],
    );
    if (!permissions.rows[0]?.internal) throw new Error("Freeze helper must remain private");
    const patched = await writer();
    const same = (a: typeof before, b: typeof before) =>
      a.id === b.id && a.owner === b.owner && a.grants === b.grants;
    const compatibleClock = await clock();
    if (!same(originalClock, compatibleClock) || originalClock.body === compatibleClock.body)
      throw new Error("Clock identity or change mismatch");
    const compatibleSpecs = await specs();
    if (!same(originalSpecs, compatibleSpecs) || originalSpecs.body === compatibleSpecs.body)
      throw new Error("Assistant source reader identity or change mismatch");
    const changedWorker = await worker();
    if (!same(job, changedWorker) || job.body === changedWorker.body)
      throw new Error("Campaign worker identity or change mismatch");
    if (!same(before, patched) || before.body === patched.body)
      throw new Error("Writer identity or change mismatch");
    const rollback = source("drizzle/proposed/monthly_paid_start.rollback.sql");
    const state = async () =>
      (
        await db.query<{ snapshot: string }>(
          `SELECT jsonb_agg(jsonb_build_array(oid,proowner,proacl,pg_get_functiondef(oid))
                  ORDER BY oid)::text AS snapshot
           FROM pg_proc WHERE oid IN ('billing.commerce_subscription_activate(uuid)'::regprocedure,
              'public.award_campaign_manual_time()'::regprocedure,
              'billing.campaign_paid_clock(uuid,text,timestamptz,text,text,timestamptz)'::regprocedure,
              'billing.assistant_source_specs(uuid,text,text,uuid,timestamptz)'::regprocedure,
              to_regprocedure($1))`,
          [helper],
        )
      ).rows[0].snapshot;
    const helperBody = (
      await db.query<{ body: string }>("SELECT pg_get_functiondef(to_regprocedure($1)) AS body", [
        helper,
      ])
    ).rows[0].body;
    const reject = async (change: string, expected: string) => {
      await db.exec("SAVEPOINT fixture_change");
      await db.exec(change);
      const changed = await state();
      await db.exec("SAVEPOINT attempt_return");
      let rejected = false;
      try {
        await db.exec(rollback);
      } catch (error) {
        const { code, message } = error as { code?: string; message?: string };
        rejected = expected === "2BP01" ? code === expected : message === expected;
        await db.exec("ROLLBACK TO SAVEPOINT attempt_return");
      }
      if (!rejected || (await state()) !== changed)
        throw new Error("Monthly return did not fail closed: " + expected);
      await db.exec("ROLLBACK TO SAVEPOINT fixture_change; RELEASE SAVEPOINT fixture_change");
    };
    await reject(originalClock.body, "MONTH_RETURN_CLOCK");
    await reject(originalSpecs.body, "MONTH_RETURN_SPECS");
    await reject(changedWorker.body.replace("DECLARE ", "DECLARE  "), "MONTH_WORKER_MISMATCH");
    await reject(before.body, "MONTH_RETURN_INCOMPLETE");
    await reject("DROP FUNCTION " + helper, "MONTH_RETURN_INCOMPLETE");
    await reject(patched.body.replace("DECLARE ", "DECLARE  "), "MONTH_RETURN_WRITER_BODY");
    await reject(helperBody.replace("DECLARE ", "DECLARE  "), "MONTH_RETURN_HELPER_BODY");
    await reject(
      "ALTER FUNCTION " + helper + " SET search_path TO public",
      "MONTH_RETURN_HELPER_ATTRIBUTES",
    );
    await reject(
      "ALTER FUNCTION billing.commerce_subscription_activate(uuid) SET search_path TO billing",
      "MONTH_RETURN_WRITER_ATTRIBUTES",
    );
    // A dependency blocks DROP after the writer was restored. Both functions must survive.
    await reject(
      `CREATE TEMP VIEW month_dependency AS
        SELECT billing.monthly_book_due_freeze(NULL::uuid,'pro') IS NULL AS probe`,
      "2BP01",
    );
    // Both readers must continue to honor adjustments already booked by the worker.
    const checkReaders = async () => {
      const retained = await clock();
      if (!same(compatibleClock, retained) || retained.body !== compatibleClock.body)
        throw new Error("Rollback must retain the compatible campaign clock");
      const retainedSpecs = await specs();
      if (!same(compatibleSpecs, retainedSpecs) || retainedSpecs.body !== compatibleSpecs.body)
        throw new Error("Rollback must retain the compatible assistant source reader");
    };
    await db.exec("SAVEPOINT restore_writer");
    for (let attempt = 0; attempt < 2; attempt++) {
      await db.exec(rollback);
      if (!(await absent())) throw new Error("Freeze helper survived restoration");
      const restored = await writer();
      await checkReaders();
      const restoredWorker = await worker();
      if (!same(job, restoredWorker) || job.body !== restoredWorker.body)
        throw new Error("Cannot restore the original campaign worker");
      if (!same(before, restored) || before.body !== restored.body)
        throw new Error("Cannot restore the original writer");
    }
    await db.exec(candidate);
    const reapplied = await writer();
    await checkReaders();
    if ((await worker()).body !== changedWorker.body)
      throw new Error("Cannot reinstall campaign worker");
    if (!same(patched, reapplied) || reapplied.body !== patched.body || (await absent()))
      throw new Error("Monthly candidate could not be applied again");
    await db.exec("ROLLBACK TO SAVEPOINT restore_writer; RELEASE SAVEPOINT restore_writer");
    await checkReaders();
    if ((await writer()).body !== patched.body || (await absent()))
      throw new Error("Candidate not restored after rollback exercise");
    return db;
  } catch (error) {
    await db.close();
    throw error;
  }
}

const ledgerControls = async (db: PGlite, user: string, child: string) => {
  const { rows } = await db.query<{ source_key: string; reading: string }>(
    `SELECT s.source_key,jsonb_build_array(to_jsonb(s),to_jsonb(c))::text AS reading
       FROM (VALUES ('ai',NULL::uuid),('kids',$2::uuid)) AS scope(area,profile)
       CROSS JOIN LATERAL billing.assistant_source_specs($1,scope.area,scope.area,scope.profile,now()) s
       CROSS JOIN LATERAL billing.campaign_paid_clock($1,s.source_key,s.anchor,scope.area,scope.area,now()) c
      ORDER BY scope.area,s.source_key`,
    [user, child],
  );
  return rows;
};

// Both versions read exactly the same subscription, invitation and family rows.
export async function compareOtherAllowances(db: PGlite, user: string, child: string) {
  const baseline = baselineReaders.get(db);
  if (!baseline) throw new Error("Missing original readers");
  const current = await ledgerControls(db, user, child);
  await db.exec("SAVEPOINT allowance_comparison");
  try {
    await db.exec(baseline.clock);
    await db.exec(baseline.specs);
    if (JSON.stringify(current) !== JSON.stringify(await ledgerControls(db, user, child)))
      throw new Error("Unrelated allowance changed");
  } finally {
    await db.exec(
      "ROLLBACK TO SAVEPOINT allowance_comparison; RELEASE SAVEPOINT allowance_comparison",
    );
  }
  return current.map((row) => row.source_key);
}
