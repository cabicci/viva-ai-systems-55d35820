// @vitest-environment node
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { accountDeletionTestDb } from "../__tests__/fixtures/account-deletion-db";
import { manualPurchaseDbCases } from "./manual-purchases-db-cases";
let db: Awaited<ReturnType<typeof accountDeletionTestDb>>;
const admin = randomUUID(),
  user = randomUUID(),
  other = randomUUID();
const sql = (file: string) => readFileSync(file, "utf8");
const actor = async (id: string = user, service = false) => {
  await db.query(
    "select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role',$2,false),set_config('masaarat.stripe_environment',$3,false)",
    [id, service ? "service_role" : "authenticated", service ? "live" : "test"],
  );
};
async function recover<T>(run: () => Promise<T>): Promise<T> {
  await db.exec("SAVEPOINT attempt");
  try {
    const result = await run();
    await db.exec("RELEASE SAVEPOINT attempt");
    return result;
  } catch (e) {
    await db.exec("ROLLBACK TO SAVEPOINT attempt; RELEASE SAVEPOINT attempt");
    throw e;
  }
}
const value = async (q: string, args: unknown[] = []) =>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Legacy fixture queries return heterogeneous PostgreSQL scalar/JSON values.
  recover(async () => (await db.query<{ v: any }>(q, args)).rows[0].v);
const command = (action: string, data: Record<string, unknown> = {}) =>
  value("select public.commerce_command($1,$2::jsonb) v", [action, JSON.stringify(data)]);
beforeAll(async () => {
  db = await accountDeletionTestDb(true);
  await db.exec(
    "CREATE SCHEMA storage; CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]); CREATE TABLE storage.objects(id uuid DEFAULT gen_random_uuid(),bucket_id text,name text,owner_id text);",
  );
  for (const name of [
    "20261004010000_commerce_foundation.sql",
    "20261004011000_commerce_commands.sql",
    "20261004012000_commerce_access.sql",
    "20261004013000_commerce_receipts_mail.sql",
    "20261004014000_commerce_account_retention.sql",
    "20261004015000_commerce_payment_mail.sql",
    "20261004016000_commerce_simple_offers.sql",
    "20261005100000_technical_education_integration.sql",
    "20261005101000_technical_stripe_test.sql",
    "20261005102000_technical_subscription_mail.sql",
    "20261005110000_admin_kids_lesson_review.sql",
    "20261006110000_academic_commerce.sql",
    "20261006111000_academic_content.sql",
    "20261006112000_academic_stripe_test.sql",
    "20261006113000_academic_mail_retention.sql",
    "20261006120000_academic_admin_review.sql",
  ])
    await db.exec(sql(`supabase/migrations/${name}`));
  await db.exec(sql("scripts/email-access/email-access-candidate.sql"));
  await db.exec(sql("docs/billing/20260920_stripe_refunds.sql"));
  const rag = sql("scripts/academic-education/assistant-rag-candidate.sql");
  await db.exec(
    "ALTER TABLE public.academic_courses ADD COLUMN assistant_review_enabled boolean NOT NULL DEFAULT false;" +
      rag.slice(
        rag.indexOf("CREATE TABLE public.academic_content_course_grants"),
        rag.indexOf("-- Return the authoritative access mode"),
      ),
  );
  // Replay the exact installed commerce/assistant billing segment; RAG import
  // functions after this boundary are unrelated to coupon journeys.
  await db.exec(
    sql("scripts/academic-education/assistant-native-candidate.sql").split(
      "CREATE FUNCTION public.academic_import_chunks",
    )[0] + "COMMIT;",
  );
  // Include the installed privacy classification/erasure chain as well as the
  // billing segment; importing vector content remains outside this fixture.
  const academicNative = sql("scripts/academic-education/assistant-native-candidate.sql");
  await db.exec(
    academicNative.slice(
      academicNative.indexOf("-- Classify the new user-owned question ledger"),
      academicNative.lastIndexOf("COMMIT;"),
    ),
  );
  for (const name of [
    "0008_stripe_live_environment_separation.sql",
    "0009_stripe_live_guard_lifecycle.sql",
    "0010_stripe_live_rpc_environment.sql",
    "0011_stripe_live_atomic_risk_holds.sql",
    "0012_stripe_live_risk_guard_binding_closure.sql",
    "0013_stripe_live_refund_lock_order.sql",
    "0014_stripe_live_offer_mapping_prerequisite.sql",
    "0015_stripe_live_offer_reservations.sql",
    "0016_stripe_live_offer_retention_and_replay.sql",
    "0017_stripe_live_offer_retention_stage_fix.sql",
    "0018_stripe_live_offer_binding_lifetime_closure.sql",
    "0019_stripe_live_offer_catalogue_binding.sql",
    "0020_stripe_live_offer_retry_input_closure.sql",
    "0021_stripe_live_offer_cross_channel_phone_guard.sql",
  ])
    try {
      if (name === "0010_stripe_live_rpc_environment.sql") {
        const names = Array.from(
          sql(`drizzle/migrations/${name}`).matchAll(/\('public','([^']+)'/g),
          (match) => match[1],
        );
        const missing: string[] = [];
        for (const fn of new Set(names))
          if (
            !(
              await db.query(
                "select 1 from pg_proc where pronamespace='public'::regnamespace and proname=$1",
                [fn],
              )
            ).rows.length
          )
            missing.push(fn);
        if (missing.length)
          throw new Error(`Missing installed fixture prerequisites: ${missing.join(",")}`);
      }
      await db.exec(sql(`drizzle/migrations/${name}`));
    } catch (error) {
      console.error("Fixture migration", name);
      throw error;
    }
  await db.exec(
    `INSERT INTO auth.users(id,email,email_confirmed_at) VALUES('${admin}','admin@example.test',now()),('${user}','member@example.test',now()),('${other}','other@example.test',now()); INSERT INTO public.user_roles VALUES('${admin}','admin');`,
  );
  await db.exec(sql("drizzle/migrations/0025_shared_coupon_rail_eligibility_and_attempts.sql"));
  // Rehearse free access on the actual current payment/risk wrapper stack,
  // preserving all offer, portal and cross-rail contracts before composition.
  for (const name of [
    "0022_live_offer_admin_operations.sql",
    "0023_billing_portal_environment_continuity.sql",
    "0024_live_offer_admin_list_alias_closure.sql",
  ])
    await db.exec(sql(`drizzle/migrations/${name}`));
  await db.exec(sql("scripts/free-access/free-access-candidate.sql"));

  await db.exec("ALTER TABLE auth.users ADD COLUMN created_at timestamptz DEFAULT now()");
  await db.exec(sql("supabase/migrations/20261021120000_assistant_card_content_access.sql"));
  const cards = sql("scripts/card-assistant/assistant-candidate.sql");
  await db.exec(
    cards.slice(
      cards.indexOf("CREATE TABLE public.card_assistant_policy"),
      cards.indexOf("CREATE TABLE public.card_assistant_chunks"),
    ),
  );
  const windowStart = cards.indexOf("CREATE TABLE public.card_assistant_question_windows");
  await db.exec(cards.slice(windowStart, cards.indexOf("DO $$", windowStart)));
  await db.exec(
    cards.slice(
      cards.indexOf("-- Classify the operational user-owned window"),
      cards.lastIndexOf("COMMIT;"),
    ),
  );
  await db.exec(sql("drizzle/migrations/0027_commercial_policy_20261102.sql"));
  await db.exec(sql("drizzle/migrations/0028_commercial_offer_policy.sql"));
  await db.exec(sql("drizzle/migrations/0030_unified_manual_purchase_rails.sql"));
  // Rehearse the next learning layer on the installed commerce/privacy stack.
  // The old fixture's minimal progress table omitted these learner columns.
  await db.exec(
    "ALTER TABLE public.lesson_progress ADD COLUMN status text DEFAULT 'not-started', ADD COLUMN updated_at timestamptz DEFAULT now()",
  );
  const notes = sql("supabase/migrations/20260509012347_6670908b-5c45-46ea-a953-2bdbb5d91eeb.sql");
  await db.exec(notes.slice(notes.indexOf("-- Lesson notes per user")));
  await db.exec(sql("supabase/migrations/20260511203303_c68e200d-6663-4d38-bec1-54fdfa31ab1f.sql"));
  await db.exec(sql("supabase/migrations/20260512122051_b9cb43de-e8ea-4c33-99db-911192104d86.sql"));
  await db.exec(sql("supabase/migrations/20260520201444_9de74f71-3ab1-4408-811f-c96177dfdf75.sql"));
  await db.exec(sql("supabase/migrations/20261007072809_unified_learning_journey.sql"));
  await db.exec(sql("drizzle/migrations/0031_student_learning_records.sql"));
}, 60000);
afterAll(async () => db?.close());
beforeEach(async () => {
  await db.exec("BEGIN; UPDATE billing.commerce_control SET enabled=true");
  await actor(admin);
  await command("configure_method", {
    code: "bank",
    enabled: true,
    instructions: "Fixture only",
    destination: "Fixture",
    currencies: ["EGP"],
  });
});
afterEach(async () => db.exec("ROLLBACK"));
manualPurchaseDbCases({
  user,
  other,
  admin,
  actor,
  command,
  value,
  retentionEvidence: async () => {
    const term = await offer({ discount_duration: "forever" });
    await manualPurchase();
    const live = await offer({ code: "RETENTIONLIVE" });
    await mapping(live);
    await actor(user, true);
    const reservation = await value(
      "SELECT public.reserve_stripe_live_offer($1,'RETENTIONLIVE','pro','EG','month','+201012345678',$2,false) v",
      [user, randomUUID()],
    );
    return { termOfferId: term.id as string, reservationId: reservation.id as string };
  },
});

describe("campaign access, questions and email notices", () => {
  beforeEach(async () => {
    const intake = sql("drizzle/migrations/0034_course_intake.sql");
    const sourceStart = intake.indexOf(
      "CREATE OR REPLACE FUNCTION billing.assistant_source_specs(",
    );
    const sourceEnd = intake.indexOf("--> statement-breakpoint", sourceStart);
    const pause = sql("drizzle/migrations/0051_communications_drain_gate.sql");
    const contact = sql("drizzle/migrations/0050_contact_automation.sql");
    await db.exec(`
      ALTER TABLE auth.users ADD COLUMN is_anonymous boolean DEFAULT false;
      CREATE SCHEMA curriculum_private;
      CREATE TABLE curriculum_private.courses(area text,id text);
      ALTER FUNCTION billing.assistant_source_specs(uuid,text,text,uuid,timestamptz)
        SET SCHEMA curriculum_private;
      ALTER FUNCTION curriculum_private.assistant_source_specs(uuid,text,text,uuid,timestamptz)
        RENAME TO previous_assistant_source_specs;
    `);
    await db.exec(intake.slice(sourceStart, sourceEnd));
    await db.exec(
      pause.slice(0, pause.indexOf("CREATE FUNCTION public.set_communications_starts_paused")),
    );
    await db.exec(
      contact.slice(
        contact.indexOf("CREATE FUNCTION billing.lock_contact_accounts"),
        contact.indexOf("-- Resolve the full request family"),
      ),
    );
    await db.exec(sql("drizzle/migrations/0055_free_access_campaign_notices.sql"));
    await db.exec(sql("drizzle/migrations/0056_campaign_manual_paid_time.sql"));
    await db.exec(sql("drizzle/migrations/0057_campaign_stripe_renewal.sql"));
    await db.exec(
      "UPDATE auth.users SET created_at=now()-interval '30 days',email_confirmed_at=now()-interval '29 days'",
    );
  });

  const free = (action: string, data: Record<string, unknown>) =>
    value("SELECT public.free_access_window_command($1,$2::jsonb) v", [
      action,
      JSON.stringify(data),
    ]);
  const notices = (action: string, data: Record<string, unknown> = {}) =>
    value("SELECT public.access_notice_mail($1,$2::jsonb) v", [action, JSON.stringify(data)]);
  const control = (action: string, data: Record<string, unknown> = {}) =>
    value("SELECT public.access_notice_control($1,$2::jsonb) v", [action, JSON.stringify(data)]);
  const opening = () => ({
    key: randomUUID(),
    title: "Synthetic learning period",
    targets: ["ai:business"],
    starts_at: new Date(Date.now() - 3_600_000).toISOString(),
    ends_at: new Date(Date.now() + 13 * 86_400_000).toISOString(),
    enabled: true,
    assistant_questions: 25,
    email_notices: true,
  });

  describe("signup offer email consent", () => {
    beforeEach(async () => {
      await db.exec("ALTER TABLE auth.users ADD COLUMN raw_app_meta_data jsonb DEFAULT '{}'");
      await db.exec(sql("drizzle/migrations/0060_signup_offer_email_consent.sql"));
    });

    async function signup(email: string, metadata: Record<string, unknown> = {}) {
      const id = randomUUID();
      await db.query(
        `INSERT INTO auth.users(id,email,raw_user_meta_data,raw_app_meta_data)
         VALUES($1,$2,$3::jsonb,'{"provider":"email"}')`,
        [id, email, JSON.stringify(metadata)],
      );
      return id;
    }

    const confirm = (id: string) =>
      db.query("UPDATE auth.users SET email_confirmed_at=now() WHERE id=$1", [id]);
    const consent = (email: string) =>
      value(
        "SELECT (SELECT campaign_opted_in_at FROM billing.commerce_mail_preferences WHERE email=$1) v",
        [email],
      );
    const affirmative = { offer_email_consent: "signup-offer-email-v1" };

    it("activates a recorded affirmative choice only at the first email confirmation", async () => {
      const email = "signup-opt-in@example.test";
      const id = await signup(email, affirmative);
      expect(await consent(email)).toBeNull();
      const recorded = await value(
        "SELECT raw_app_meta_data->'masaarat_signup_offer_email'->>'at' v FROM auth.users WHERE id=$1",
        [id],
      );
      expect(recorded).toBeTruthy();
      await confirm(id);
      await actor(id);
      expect(await control("preferences")).toEqual({ opted_in: true });
      expect(new Date(await consent(email)).toISOString()).toBe(new Date(recorded).toISOString());
      expect(await control("preferences", { opted_in: false })).toEqual({ opted_in: false });
      await confirm(id);
      expect(await control("preferences")).toEqual({ opted_in: false });
    });

    it("leaves the default and later user-metadata edits unsubscribed", async () => {
      const email = "signup-no-choice@example.test";
      const id = await signup(email);
      await db.query("UPDATE auth.users SET raw_user_meta_data=$2::jsonb WHERE id=$1", [
        id,
        JSON.stringify(affirmative),
      ]);
      await confirm(id);
      await actor(id);
      expect(await control("preferences")).toEqual({ opted_in: false });
      expect(await consent(email)).toBeNull();
    });

    it("binds consent to the original address and preserves delivery suppression", async () => {
      const changed = await signup("original-address@example.test", affirmative);
      await db.query("UPDATE auth.users SET email='new-address@example.test' WHERE id=$1", [
        changed,
      ]);
      await confirm(changed);
      expect(await consent("new-address@example.test")).toBeNull();

      const email = "suppressed-signup@example.test";
      await db.query(
        "INSERT INTO billing.commerce_mail_preferences(email,suppressed) VALUES($1,true)",
        [email],
      );
      await confirm(await signup(email, affirmative));
      expect(await consent(email)).toBeNull();
    });
  });

  it("publishes only the end time of an active platform-wide offer to visitors", async () => {
    await db.exec(sql("drizzle/migrations/0061_free_access_public_announcement.sql"));
    const read = () => value("SELECT public.get_free_access_announcement() v");
    expect(await read()).toBeNull();
    await actor(admin);
    await free("create", opening());
    expect(await read()).toBeNull();

    const targets = await value(`SELECT jsonb_agg(t->>'id') v
      FROM jsonb_array_elements(billing.free_access_targets()) t
      WHERE t->'published'='true'::jsonb AND t->>'id' NOT LIKE 'ai:%'`);
    const { id } = await free("create", { ...opening(), targets });
    const publicRead = await recover(async () => {
      await db.exec("SET LOCAL ROLE anon");
      const result = (await db.query("SELECT public.get_free_access_announcement() v")).rows[0];
      await db.exec("RESET ROLE");
      return result;
    });
    expect(publicRead).toEqual({
      v: { id, ends_at: expect.any(String), server_time: expect.any(String) },
    });
    await db.query("UPDATE billing.free_access_windows SET enabled=false WHERE id=$1", [id]);
    expect(await read()).toBeNull();
  });

  it("queues one opted-in announcement and one notice after an in-period signup is confirmed", async () => {
    const signup = randomUUID();
    await actor(user);
    expect(await control("preferences", { opted_in: true })).toEqual({ opted_in: true });
    await expect(control("status", { source_id: randomUUID() })).rejects.toThrow(
      "ACCESS_NOTICE_ADMIN_REQUIRED",
    );
    await expect(notices("claim")).rejects.toThrow("ACCESS_NOTICE_SERVER_ONLY");
    await actor(admin);
    const input = opening();
    const created = await free("create", input);
    expect(await free("create", input)).toEqual(created);
    await db.query(
      "INSERT INTO auth.users(id,email,created_at) VALUES($1,'signup@example.test',now())",
      [signup],
    );
    await actor(user, true);
    const [first] = await notices("claim");
    expect(first).toMatchObject({
      recipient: "member@example.test",
      payload: { kind: "campaign_start", questions: 25 },
    });
    const claim = { id: first.id, lease: first.lease };
    expect(await notices("authorize", claim)).toBe(true);
    expect(await notices("authorize", claim)).toBe(false);
    expect(await notices("result", { ...claim, provider_id: "synthetic-confirmed-id" })).toBe(true);
    await db.query("UPDATE auth.users SET email_confirmed_at=now() WHERE id=$1", [signup]);
    const second = await notices("claim");
    expect(second).toHaveLength(1);
    expect(second[0]).toMatchObject({
      recipient: "signup@example.test",
      payload: { kind: "campaign_signup" },
    });
    expect(await notices("claim")).toEqual([]);
    expect(
      await value(
        "SELECT public.record_contact_mail_receipt('event-fixture','synthetic-confirmed-id','member@example.test','email.delivered',now()) v",
      ),
    ).toBe("recorded");
    await actor(admin);
    expect(await control("status", { source_id: created.id })).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ recipient: "member@example.test", status: "email.delivered" }),
      ]),
    );
  });

  it("keeps the same assistant pool when edits change its limit and revokes it at pause", async () => {
    await actor(admin);
    const input = opening();
    const { id, version } = await free("create", input);
    const pool = () =>
      value(
        "SELECT (SELECT row_to_json(s) FROM billing.free_access_question_specs($1,'ai','ai',NULL,now()) s) v",
        [user],
      );
    expect(await pool()).toMatchObject({ source_key: "free-window:" + id, units: 25 });
    await db.query("SELECT billing.assistant_sync_periods($1,'ai','ai',NULL)", [user]);
    await db.query(
      "UPDATE billing.assistant_allowance_periods SET used=4 WHERE user_id=$1 AND source_key=$2",
      [user, "free-window:" + id],
    );
    const base = {
      ...input,
      id,
      expected_version: version,
      key: randomUUID(),
      assistant_questions: 30,
    };
    const updated = await free("update", base);
    await db.query("SELECT billing.assistant_sync_periods($1,'ai','ai',NULL)", [user]);
    expect(
      await value(
        "SELECT jsonb_build_array(unit_limit,used) v FROM billing.assistant_allowance_periods WHERE user_id=$1 AND source_key=$2",
        [user, "free-window:" + id],
      ),
    ).toEqual([30, 4]);
    expect(
      await value("SELECT billing.assistant_source_permits($1,'intro-m1-l1-what-is-ai') v", [
        "free-window:" + id,
      ]),
    ).toBe(false);
    await free("update", {
      ...base,
      enabled: false,
      expected_version: updated.version,
      key: randomUUID(),
    });
    expect(await pool()).toBeNull();
    expect(
      await value("SELECT billing.assistant_source_permits($1,'__course__') v", [
        "free-window:" + id,
      ]),
    ).toBe(false);
  });

  it("queues targeted coupons once and honors opt-out before a send", async () => {
    const issued = await offer();
    await actor(user);
    await control("preferences", { opted_in: false });
    await actor(user, true);
    expect(await notices("claim")).toEqual([]);
    await actor(user);
    await control("preferences", { opted_in: true });
    await actor(user, true);
    expect(await notices("claim")).toEqual([
      expect.objectContaining({
        recipient: "member@example.test",
        payload: expect.objectContaining({ kind: "coupon", code: "TEST" }),
      }),
    ]);
    expect(
      await value(
        "SELECT count(*)::integer v FROM billing.access_notice_outbox WHERE source_id=$1",
        [issued.id],
      ),
    ).toBe(1);
  });

  it("updates a pending end reminder after a date edit and skips last-day signup reminders", async () => {
    const recent = randomUUID();
    await actor(user);
    await control("preferences", { opted_in: true });
    await actor(admin);
    const input = {
      ...opening(),
      starts_at: new Date(Date.now() - 2 * 86_400_000).toISOString(),
      ends_at: new Date(Date.now() + 10 * 3_600_000).toISOString(),
    };
    const created = await free("create", input);
    await db.query(
      "INSERT INTO auth.users(id,email,created_at,email_confirmed_at) VALUES($1,'recent@example.test',now(),now())",
      [recent],
    );
    await actor(user, true);
    const openingNotices = await notices("claim");
    expect(openingNotices).toHaveLength(2);
    for (const row of openingNotices) {
      const claim = { id: row.id, lease: row.lease };
      expect(await notices("authorize", claim)).toBe(true);
      expect(await notices("result", { ...claim, provider_id: "sent-" + row.id })).toBe(true);
    }
    await db.query(
      "UPDATE billing.access_notice_outbox SET first_attempt_at=now()-interval '2 days' WHERE kind='campaign_start'",
    );
    const [reminder] = await notices("claim");
    expect(reminder).toMatchObject({
      recipient: "member@example.test",
      payload: { kind: "campaign_end" },
    });
    await actor(admin);
    const extended = new Date(Date.now() + 3 * 86_400_000).toISOString();
    await free("update", {
      ...input,
      id: created.id,
      expected_version: created.version,
      key: randomUUID(),
      ends_at: extended,
    });
    await actor(user, true);
    expect(await notices("authorize", { id: reminder.id, lease: reminder.lease })).toBe(false);
    expect(await notices("claim")).toEqual([]);
  });

  it("appends campaign time once to a paid manual purchase confirmed after the start", async () => {
    await actor(admin);
    const window = await free("create", opening());
    await offer();
    const { order } = await manualPurchase();
    const award = () => value("SELECT public.award_campaign_manual_time() v");
    await expect(award()).rejects.toThrow("COMMERCIAL_SERVICE_ONLY");
    await actor(user, true);
    expect(await award()).toEqual({ awarded: 1 });
    expect(await award()).toEqual({ awarded: 0 });
    expect(
      await value(
        `SELECT (a.new_end-a.old_end)=(w.ends_at-w.starts_at)
          AND e.ends_at=a.new_end AND a.user_id=$3 v
         FROM billing.campaign_manual_time_awards a
         JOIN billing.free_access_windows w ON w.id=a.window_id
         JOIN billing.commerce_entitlements e ON e.id=a.entitlement_id
         WHERE w.id=$1 AND e.order_id=$2`,
        [window.id, order.id, user],
      ),
    ).toBe(true);
  });
  it("claims a paid Live term once and keeps the gift access and question clocks separate", async () => {
    await actor(admin);
    const window = await free("create", opening());
    const claim = () => value("SELECT public.claim_campaign_stripe_renewals() v");
    await expect(claim()).rejects.toThrow("COMMERCIAL_SERVICE_ONLY");
    await actor(user, true);
    const internal = randomUUID();
    await db.exec(
      "INSERT INTO billing.stripe_live_control(singleton,live_enabled) VALUES(true,true) ON CONFLICT(singleton) DO UPDATE SET live_enabled=true",
    );
    expect(await claim()).toEqual([]);
    await db.query(
      `INSERT INTO billing.subscriptions(id,user_id,plan_version_id,market_price_id,access_state,billing_state,
          current_period_start,current_period_end,market_code,currency_code,billing_interval,idempotency_key)
        SELECT $1,$2,v.id,m.id,'paid_active','active',date_trunc('second',now())-interval '20 days',
          date_trunc('second',now())+interval '1 day','EG','EGP','month','campaign-test-core'
        FROM billing.market_prices m JOIN billing.plan_versions v ON v.id=m.plan_version_id
          JOIN billing.plan_catalog p ON p.id=v.plan_id
        WHERE p.plan_key='pro' AND v.billing_interval='month' AND m.market_code='EG' AND m.status='active' LIMIT 1`,
      [internal, user],
    );
    await db.query(
      `INSERT INTO billing.gateway_subscriptions(subscription_id,gateway_code,gateway_subscription_id,
          gateway_customer_id,status,stripe_environment)
        VALUES($1,'stripe_us_live','sub_campaign','cus_campaign','active','live')`,
      [internal],
    );
    expect(await claim()).toEqual([]);
    await db.query(
      `INSERT INTO billing.payment_transactions(subscription_id,user_id,gateway_code,gateway_transaction_id,
          transaction_type,status,amount_minor,currency_code,idempotency_key,initiated_at,succeeded_at,stripe_environment)
        VALUES($1,$2,'stripe_us_live','in_campaign','checkout','succeeded',1000,'EGP','campaign-paid-fixture',
          now(),now(),'live')`,
      [internal, user],
    );
    const [job] = await claim();
    expect(job).toMatchObject({
      scope: "core",
      internalId: internal,
      userId: user,
      subscriptionId: "sub_campaign",
      invoiceId: "in_campaign",
      state: "pending",
    });
    expect(await claim()).toEqual([]);
    expect(job.giftEnd - job.paidEnd).toBeCloseTo(
      await value(
        "SELECT extract(epoch from ends_at-starts_at)::integer v FROM billing.free_access_windows WHERE id=$1",
        [window.id],
      ),
      0,
    );
    const step = (action: string, lease = job.lease) =>
      value(
        "SELECT public.step_campaign_stripe_renewal($1,$2,$3,'sub_sched_campaign','price_campaign',$4) v",
        [job.id, lease, action, job.paidEnd - 21 * 86_400],
      );
    expect(await step("create", randomUUID())).toBe(false);
    expect(await step("create")).toBe(true);
    expect(await step("bind")).toBe(true);
    expect(await step("authorize")).toBe(true);
    expect(await step("scheduled")).toBe(true);
    expect(
      await value(
        "SELECT public.get_campaign_stripe_cancellation($1::uuid,md5($1::uuid::text||':ai:'||$2::text)) v",
        [user, internal],
      ),
    ).toMatchObject({ id: job.id, scheduleId: "sub_sched_campaign" });
    expect(
      await value(
        "SELECT public.get_campaign_stripe_cancellation($1,md5($2::text||':ai:'||$3::text)) v",
        [other, user, internal],
      ),
    ).toBeNull();
    const activate = () =>
      value("SELECT public.activate_campaign_stripe_renewal($1,'sub_sched_campaign') v", [job.id]);
    expect(await activate()).toBe(false);
    await db.query(
      `UPDATE billing.campaign_stripe_renewals SET paid_end=date_trunc('second',now())-interval '1 second',
          gift_end=date_trunc('second',now())+interval '13 days' WHERE id=$1`,
      [job.id],
    );
    await db.query(
      `UPDATE billing.subscriptions SET current_period_end=date_trunc('second',now())-interval '1 second' WHERE id=$1`,
      [internal],
    );
    expect(await activate()).toBe(true);
    expect(await activate()).toBe(true);
    expect(
      await value(
        `SELECT s.current_period_end=a.gift_end AND s.current_period_start=a.paid_start v
       FROM billing.subscriptions s JOIN billing.campaign_stripe_renewals a ON a.internal_id=s.id WHERE a.id=$1`,
        [job.id],
      ),
    ).toBe(true);
    expect(
      await value(
        "SELECT EXISTS(SELECT 1 FROM billing.assistant_source_specs($1,'ai','ai',NULL,now()) WHERE source_key=$2 AND units=25) v",
        [user, "free-window:" + window.id],
      ),
    ).toBe(true);
    expect(
      await value(
        "SELECT EXISTS(SELECT 1 FROM billing.assistant_source_specs($1,'ai','ai',NULL,now()) WHERE source_key=$2) v",
        [user, "ai:" + internal],
      ),
    ).toBe(false);
    await db.query(
      "UPDATE billing.free_access_windows SET ends_at=now()-interval '1 second' WHERE id=$1",
      [window.id],
    );
    expect(
      await value(
        "SELECT EXISTS(SELECT 1 FROM billing.assistant_source_specs($1,'ai','ai',NULL,now()) WHERE source_key=$2) v",
        [user, "free-window:" + window.id],
      ),
    ).toBe(false);
    expect(
      await value("SELECT current_period_end>now() v FROM billing.subscriptions WHERE id=$1", [
        internal,
      ]),
    ).toBe(true);
  });

  it("extends scoped access only for the same paid Live invoice and honors a refund", async () => {
    await actor(admin);
    const window = await free("create", opening());
    await actor(user, true);
    await db.exec(
      "INSERT INTO billing.stripe_live_control(singleton,live_enabled) VALUES(true,true) ON CONFLICT(singleton) DO UPDATE SET live_enabled=true",
    );
    const insert = `INSERT INTO billing.academic_stripe_subscriptions(user_id,subscription_id,customer_id,price_id,status,
        last_event_at,paid_invoice_id,starts_at,ends_at,stripe_environment)
      VALUES($1,$2,'cus_academic','price_academic','active',now(),'in_academic',
        date_trunc('second',now())-interval '1 month',date_trunc('second',now())+interval '1 day',$3)`;
    await actor(user);
    await db.query(insert, [user, "sub_academictest", "test"]);
    await actor(user, true);
    await db.query(insert, [user, "sub_academiclive", "live"]);
    await db.query(
      "UPDATE billing.free_access_windows SET ends_at=now()-interval '1 second' WHERE id=$1",
      [window.id],
    );
    const jobs = await value("SELECT public.claim_campaign_stripe_renewals() v");
    expect(jobs).toHaveLength(1);
    const [job] = jobs;
    expect(job).toMatchObject({ scope: "academic", subscriptionId: "sub_academiclive" });
    await db.query(
      `UPDATE billing.campaign_stripe_renewals SET state='scheduled',schedule_id='sub_sched_academic',
          price_id='price_academic',paid_start=date_trunc('second',now())-interval '1 month',
          paid_end=date_trunc('second',now())-interval '1 second',
          gift_end=date_trunc('second',now())+interval '13 days' WHERE id=$1`,
      [job.id],
    );
    await db.query(
      `UPDATE billing.academic_stripe_subscriptions SET ends_at=date_trunc('second',now())-interval '1 second',
          refunded=true WHERE subscription_id='sub_academiclive'`,
    );
    const activate = () =>
      value("SELECT public.activate_campaign_stripe_renewal($1,'sub_sched_academic') v", [job.id]);
    expect(await activate()).toBe(false);
    await db.query(
      "UPDATE billing.academic_stripe_subscriptions SET refunded=false WHERE subscription_id='sub_academiclive'",
    );
    expect(await activate()).toBe(true);
    expect(
      await value(
        "SELECT ends_at=date_trunc('second',now())+interval '13 days' AND paid_invoice_id='in_academic' v FROM billing.academic_stripe_subscriptions WHERE subscription_id='sub_academiclive'",
      ),
    ).toBe(true);
  });
  it("keeps Kids access tied to the existing paid family entitlement", async () => {
    await actor(admin);
    await free("create", opening());
    await actor(user, true);
    await db.exec(
      "INSERT INTO billing.stripe_live_control(singleton,live_enabled) VALUES(true,true) ON CONFLICT(singleton) DO UPDATE SET live_enabled=true",
    );
    await db.exec(
      `INSERT INTO public.kids_stripe_prices(market_code,billing_interval,discounted,currency_code,
         amount_minor,gateway_product_id,gateway_price_id,stripe_environment)
       VALUES('EG','month',false,'egp',1000,'prod_kids','price_kids','live')`,
    );
    await db.query(
      `INSERT INTO public.kids_stripe_subscriptions(parent_id,gateway_subscription_id,gateway_customer_id,
          gateway_price_id,status,latest_paid_invoice_id,paid_through,last_event_at,stripe_environment)
        VALUES($1,'sub_kidscampaign','cus_kids','price_kids','active','in_kids',
          date_trunc('second',now())+interval '1 day',now(),'live')`,
      [user],
    );
    const claim = () => value("SELECT public.claim_campaign_stripe_renewals() v");
    expect(await claim()).toEqual([]);
    await db.query(
      `INSERT INTO public.kids_family_entitlements(parent_id,active_from,active_until,entitlement_reference)
        VALUES($1,date_trunc('second',now())-interval '1 month',date_trunc('second',now())+interval '1 day',
          'stripe-live:sub_kidscampaign')`,
      [user],
    );
    const [job] = await claim();
    expect(job.scope).toBe("kids");
    await db.query(
      `UPDATE billing.campaign_stripe_renewals SET state='scheduled',schedule_id='sub_sched_kids',
          price_id='price_kids',paid_start=date_trunc('second',now())-interval '1 month',
          paid_end=date_trunc('second',now())-interval '1 second',
          gift_end=date_trunc('second',now())+interval '13 days' WHERE id=$1`,
      [job.id],
    );
    await db.query(
      `UPDATE public.kids_stripe_subscriptions SET paid_through=date_trunc('second',now())-interval '1 second'
          WHERE parent_id=$1 AND stripe_environment='live'`,
      [user],
    );
    await db.query(
      `UPDATE public.kids_family_entitlements SET active_until=date_trunc('second',now())-interval '1 second',
          entitlement_reference='manual:other-grant' WHERE parent_id=$1`,
      [user],
    );
    const activate = () =>
      value("SELECT public.activate_campaign_stripe_renewal($1,'sub_sched_kids') v", [job.id]);
    expect(await activate()).toBe(false);
    await db.query(
      "UPDATE public.kids_family_entitlements SET entitlement_reference='stripe-live:sub_kidscampaign' WHERE parent_id=$1",
      [user],
    );
    expect(await activate()).toBe(true);
    expect(
      await value(
        `SELECT s.paid_through=e.active_until AND e.active_until=date_trunc('second',now())+interval '13 days'
          AND s.latest_paid_invoice_id='in_kids' v
        FROM public.kids_stripe_subscriptions s JOIN public.kids_family_entitlements e USING(parent_id)
        WHERE s.parent_id=$1 AND s.stripe_environment='live'`,
        [user],
      ),
    ).toBe(true);
  });
  describe("paid time frozen during the campaign", () => {
    beforeEach(async () => {
      await db.exec(sql("drizzle/migrations/0059_campaign_paid_clock_freeze.sql"));
    });

    async function installLineAccess() {
      await db.exec(`ALTER TABLE curriculum_private.courses ADD COLUMN active_version text,
        ADD COLUMN titles jsonb DEFAULT '{}', ADD COLUMN locales text[] DEFAULT ARRAY['en'];
        CREATE TABLE curriculum_private.versions(area text, course text, version text);
        CREATE TABLE curriculum_private.lessons(area text,course text,version text,lesson text,locale text);`);
      const protectedIntake = sql("drizzle/migrations/0036_curriculum_password_lock.sql");
      await db.exec(
        protectedIntake.slice(
          0,
          protectedIntake.indexOf("CREATE FUNCTION public.curriculum_password_state"),
        ),
      );
      const journey = sql("drizzle/migrations/0040_curriculum_journey_read_model.sql").replace(
        /\r\n/g,
        "\n",
      );
      const from = journey.indexOf("anchor:='FROM public.academic_courses c)");
      const accessFrom = journey.indexOf(
        "original:=pg_get_functiondef('curriculum_private.access(",
      );
      const accessEnd = journey.indexOf(
        "original:=pg_get_functiondef('billing.free_access_targets()",
        accessFrom,
      );
      const until = journey.indexOf("END;\n$patch$;", from);
      await db.exec(
        "DO $patch$ DECLARE original text; anchor text; addition text; BEGIN " +
          journey.slice(accessFrom, accessEnd) +
          " original:=pg_get_functiondef('billing.free_access_targets()'::regprocedure); " +
          journey.slice(from, until) +
          " END; $patch$;",
      );
      await db.exec(sql("drizzle/migrations/0061_free_access_public_announcement.sql"));
      await db.exec(sql("drizzle/migrations/0075_platform_and_learning_line_access.sql"));
    }
    it("applies platform and line scopes to new editions while preserving individual selections and expiry", async () => {
      await installLineAccess();
      const adminView = await free("list", {});
      expect(adminView.targets.map((t: { id: string }) => t.id)).toEqual(
        expect.arrayContaining(["platform", "ai", "line:kids", "line:technical", "line:academic"]),
      );
      const campaign = await free("create", {
        ...opening(),
        targets: ["platform"],
        assistant_questions: 100,
      });
      await db.exec(`INSERT INTO curriculum_private.courses(area,id,active_version) VALUES
        ('academic','AC-FUTURE','v1'),('technical','TECH-NEW','v1'),('ai','AI-NEW','v1'),('kids','KIDS-NEW','v1');
        INSERT INTO curriculum_private.versions SELECT area,id,active_version FROM curriculum_private.courses`);
      const has = (target: string) =>
        value("SELECT billing.free_access_has($1,$2) v", [user, target]);
      const pool = (area: string, course: string) =>
        value(
          "SELECT coalesce(sum(units),0)::integer v FROM billing.free_access_question_specs($1,$2,$3,NULL,now())",
          [user, area, course],
        );
      for (const target of [
        "curriculum:academic:AC-FUTURE",
        "curriculum:technical:TECH-NEW",
        "curriculum:ai:AI-NEW",
        "curriculum:kids:KIDS-NEW",
      ]) {
        expect(await has(target)).toBe(true);
      }
      expect(await pool("academic", "AC-FUTURE")).toBe(100);
      expect(await pool("ai", "AI-NEW")).toBe(100);
      expect(await pool("kids", "KIDS-NEW")).toBe(0);
      const child = randomUUID();
      await db.query(
        "INSERT INTO public.kids_profiles(id,parent_id,display_name,level_id) VALUES($1,$2,'Test','level-1')",
        [child, user],
      );
      for (const [parent, expected] of [
        [user, 100],
        [other, 0],
      ] as const) {
        expect(
          await value(
            "SELECT coalesce(sum(units),0)::integer v FROM billing.free_access_question_specs($1,'kids','KIDS-NEW',$2,now())",
            [parent, child],
          ),
        ).toBe(expected);
      }
      await actor(user);
      expect((await value("SELECT public.get_my_free_access() v")).targets).toContain(
        "curriculum:academic:AC-FUTURE",
      );
      await actor(admin);
      expect(await value("SELECT (public.get_free_access_announcement()->>'id') v")).toBe(
        campaign.id,
      );
      await free("update", {
        ...opening(),
        id: campaign.id,
        expected_version: campaign.version,
        targets: ["line:academic"],
        assistant_questions: 100,
      });
      expect(await has("curriculum:academic:AC-FUTURE")).toBe(true);
      expect(await has("technical:furniture")).toBe(false);
      expect(await pool("ai", "AI-NEW")).toBe(0);
      await free("update", {
        ...opening(),
        id: campaign.id,
        expected_version: campaign.version + 1,
        targets: ["curriculum:academic:AC-FUTURE"],
        assistant_questions: 100,
      });
      expect(await has("curriculum:academic:AC-FUTURE")).toBe(true);
      expect(await has("curriculum:academic:AC-ANOTHER")).toBe(false);
      await db.query("UPDATE billing.free_access_windows SET ends_at=now() WHERE id=$1", [
        campaign.id,
      ]);
      expect(await has("curriculum:academic:AC-FUTURE")).toBe(false);
      expect(await pool("academic", "AC-FUTURE")).toBe(0);
    });

    it("converts only the agreed existing window and retains its dates and shared allowance", async () => {
      const selected = await free("create", {
        ...opening(),
        targets: ["ai:business"],
        assistant_questions: 7,
      });
      const id = "573a7817-3af3-40d3-991e-aecc940aad50";
      await db.query(
        `INSERT INTO billing.free_access_windows
        (id,title,targets,starts_at,ends_at,enabled,version,assistant_questions,created_by)
        VALUES($1,'Existing offer',ARRAY['academic:AC-BUS','ai','curriculum:academic:AC-FATE','kids','technical:furniture'],
        '2026-11-11 11:26Z','2026-12-10 11:26Z',true,2,100,$2)`,
        [id, admin],
      );
      await installLineAccess();
      expect(
        await value(
          `SELECT targets=ARRAY['platform'] AND version=3 AND assistant_questions=100
        AND starts_at='2026-11-11 11:26Z' AND ends_at='2026-12-10 11:26Z' v FROM billing.free_access_windows WHERE id=$1`,
          [id],
        ),
      ).toBe(true);
      expect(
        await value("SELECT targets v FROM billing.free_access_windows WHERE id=$1", [selected.id]),
      ).toEqual(["ai:business"]);
    });

    it("covers a new academic course under an active Stripe subscription and closes it on refund", async () => {
      await installLineAccess();
      await actor(user, true);
      await db.exec(`INSERT INTO curriculum_private.courses(area,id,active_version) VALUES('academic','AC-FUTURE','v1');
        INSERT INTO billing.academic_stripe_prices(market_code,billing_interval,amount_minor,currency_code,
          gateway_product_id,gateway_price_id,course_id,stripe_environment)
        VALUES('EG','month',22200,'egp','prod_line','price_line','AC-BUS','live')`);
      await db.query(
        `INSERT INTO billing.academic_stripe_subscriptions(user_id,subscription_id,customer_id,
        price_id,status,last_event_at,paid_invoice_id,starts_at,ends_at,stripe_environment)
        VALUES($1,'sub_line','cus_line','price_line','active',now(),'in_line',now()-interval '1 day',now()+interval '1 day','live')`,
        [user],
      );
      const paid = (who: string) =>
        value(
          `SELECT count(*)::integer v FROM billing.assistant_source_specs(
        $1,'academic','AC-FUTURE',NULL,now()) WHERE source_key LIKE 'academic:%'`,
          [who],
        );
      expect(await paid(user)).toBe(1);
      expect(await paid(other)).toBe(0);
      await db.exec(
        "INSERT INTO curriculum_private.lessons VALUES('academic','AC-FUTURE','v1','L1','en')",
      );
      const lesson = () =>
        value("SELECT curriculum_private.access($1,'academic','AC-FUTURE','L1','en',NULL) v", [
          user,
        ]);
      expect(await lesson()).toBe(true);
      await db.exec(
        "INSERT INTO curriculum_private.password_locks(area,course) VALUES('academic','AC-FUTURE')",
      );
      expect(await lesson()).toBe(false);
      await db.query(
        "INSERT INTO curriculum_private.password_unlocks(account_id,area,course) VALUES($1,'academic','AC-FUTURE')",
        [user],
      );
      expect(await lesson()).toBe(true);
      await db.exec(
        "UPDATE billing.academic_stripe_subscriptions SET refunded=true WHERE subscription_id='sub_line'",
      );
      expect(await paid(user)).toBe(0);
      expect(await lesson()).toBe(false);
    });

    it("includes published Builder lessons for a paid Pro account without turning a course purchase into a subscription", async () => {
      await installLineAccess();
      await offer();
      await manualPurchase();
      await db.exec("UPDATE billing.commerce_control SET access_enabled=true");
      await actor(user);
      const builder = await value(
        "SELECT lesson_id v FROM billing.commerce_lesson_catalog WHERE path_id='builder' LIMIT 1",
      );
      const snapshot = await value("SELECT public.get_my_commercial_access() v");
      expect(snapshot.ai_lifetime_access).toBe(false);
      expect(snapshot.ai_paid_line_access).toBe(true);
      expect(snapshot.ai_lesson_ids).toContain(builder);
      await actor(user, true);
      expect(
        (await value("SELECT billing.evaluate_access($1,'lesson',$2) v", [user, builder])).allowed,
      ).toBe(true);
      await actor(other);
      expect((await value("SELECT public.get_my_commercial_access() v")).ai_paid_line_access).toBe(
        false,
      );
    });

    describe("questions follow the paid card period that opens the lesson page", () => {
      const fingerprint = "a".repeat(64);
      let lessons: Record<"builder" | "business" | "intro", string>;
      beforeEach(async () => {
        await installLineAccess();
        // The course-access wrapper and delivery reader come from 0034 and 0043.
        await db.exec(`
          ALTER FUNCTION billing.assistant_content_allowed(uuid,text,text,text,text,uuid)
            SET SCHEMA curriculum_private;
          ALTER FUNCTION curriculum_private.assistant_content_allowed(uuid,text,text,text,text,uuid)
            RENAME TO previous_assistant_content_allowed;
        `);
        const statement = (file: string, start: string) => {
          const text = sql("drizzle/migrations/" + file);
          const from = text.indexOf(start);
          if (from < 0) throw new Error("Missing statement: " + start);
          return text.slice(from, text.indexOf("--> statement-breakpoint", from));
        };
        await db.exec(
          statement(
            "0034_course_intake.sql",
            "CREATE OR REPLACE FUNCTION billing.assistant_content_allowed(",
          ),
        );
        await db.exec(
          statement(
            "0034_course_intake.sql",
            "DO $$ DECLARE d text; old_text text:=$q$billing.assistant_content_allowed(",
          ),
        );
        await db.exec(
          statement(
            "0043_kids_ai_purpose_consent.sql",
            "CREATE FUNCTION public.assistant_question_delivery(",
          ),
        );
        const pick = (path: string, free = false) =>
          value(
            `SELECT lesson_id v FROM billing.commerce_lesson_catalog
             WHERE path_id=$1 AND billing.assistant_free_lesson(lesson_id)=$2 ORDER BY 1 LIMIT 1`,
            [path, free],
          );
        lessons = {
          builder: await pick("builder"),
          business: await pick("business"),
          intro: await pick("intro", true),
        };
      });
      const install = () =>
        db.exec(sql("drizzle/migrations/0101_assistant_paid_line_questions.sql"));
      const card = (from: string, to: string, state = "paid_active") =>
        db.query(
          `INSERT INTO billing.subscriptions(user_id,plan_version_id,market_price_id,access_state,billing_state,
            current_period_start,current_period_end,market_code,currency_code,billing_interval,idempotency_key)
          SELECT $1,v.id,m.id,$2,'active',now()+$3::interval,now()+$4::interval,'EG','EGP','month','question-card'
          FROM billing.market_prices m JOIN billing.plan_versions v ON v.id=m.plan_version_id
           JOIN billing.plan_catalog p ON p.id=v.plan_id
          WHERE p.plan_key='pro' AND v.billing_interval='month' AND m.market_code='EG' AND m.status='active' LIMIT 1`,
          [user, state, from, to],
        );
      const record = (
        entitlement: Record<string, unknown>,
        columns: { state?: string; denial?: string; invalidation?: string } = {},
      ) =>
        db.query(
          `INSERT INTO billing.user_entitlement_snapshots(user_id,snapshot_version,access_state,entitlement_json,
            generated_at,expires_at,denial_reason_code,invalidation_reason)
          VALUES($1,1,$2,$3::jsonb,now()-interval '9 days',now()-interval '1 day',$4,$5)`,
          [
            user,
            columns.state ?? "paid_active",
            JSON.stringify(entitlement),
            columns.denial ?? null,
            columns.invalidation ?? null,
          ],
        );
      const manual = async () => {
        await offer();
        await manualPurchase();
        await db.exec("UPDATE billing.commerce_control SET access_enabled=true");
      };
      const campaign = async () => {
        await card("-40 days", "-1 day");
        await actor(admin);
        await free("create", { ...opening(), targets: ["ai"] });
      };
      const reserve = (who: string, lesson: string, id: string = randomUUID()) =>
        value("SELECT public.reserve_assistant_question($1,'ai','ai',$2,'ar-EG',NULL,$3,$4) v", [
          who,
          lesson,
          id,
          fingerprint,
        ]);
      const settle = (id: string, lesson: string) =>
        value("SELECT public.settle_assistant_question($1,$2,$3,'answered',$4::jsonb) v", [
          user,
          id,
          fingerprint,
          JSON.stringify({ proof: [{ lessonId: lesson }] }),
        ]);
      const asked = (who: string, lesson: string) =>
        recover(() => reserve(who, lesson)).then(
          (result) => result.status,
          (error: Error) => error.message,
        );
      const saved = (lesson: string) =>
        recover(() =>
          value(
            "SELECT public.record_learning_assessment($1,$2,NULL,'ai','ai',$3,'ar-EG',$4,'{}','{}','{}','quiz') v",
            [user, randomUUID(), lesson, "b".repeat(64)],
          ),
        ).then(
          () => "saved",
          (error: Error) => error.message,
        );
      const open = { builder: true, business: true, intro: true };
      const introOnly = { builder: false, business: false, intro: true };
      const check = async (who: string, want: typeof open) => {
        await actor(who, true);
        const listed = (
          await value("SELECT public.assistant_card_content_access($1,'business') v", [who])
        ).lessons?.entitled_lesson_ids;
        for (const key of ["builder", "business", "intro"] as const) {
          expect(listed?.includes(lessons[key]) ?? false, key + " card list").toBe(want[key]);
          expect(await asked(who, lessons[key]), key + " question").toBe(
            want[key] ? "reserved" : "ASSISTANT_ACCESS_DENIED",
          );
        }
      };

      const periods: [string, () => Promise<unknown>, typeof open][] = [
        ["one day left", () => card("-29 days", "1 day"), open],
        ["one second left", () => card("-30 days", "1 second"), open],
        ["the exact end", () => card("-30 days", "0 seconds"), introOnly],
        ["one second past", () => card("-30 days", "-1 second"), introOnly],
        ["one day past", () => card("-40 days", "-1 day"), introOnly],
        [
          "cancelled with time left",
          () => card("-1 day", "20 days", "canceled_at_period_end"),
          open,
        ],
        [
          "cancelled and past",
          () => card("-30 days", "-1 day", "canceled_at_period_end"),
          introOnly,
        ],
        ["a manual order", manual, open],
        [
          "an expired manual order",
          async () => {
            await manual();
            await db.exec(
              "UPDATE billing.commerce_entitlements SET starts_at=now()-interval '40 days',ends_at=now()-interval '1 day'",
            );
          },
          introOnly,
        ],
        [
          "a manual order beside an old card",
          async () => {
            await manual();
            await card("-40 days", "-1 day");
          },
          open,
        ],
      ];
      it.each(periods)("answers the buyer only: %s", async (_, setup, want) => {
        await setup();
        await install();
        await check(user, want);
        await check(other, introOnly);
      });

      it("keeps an open campaign available to everyone after an old card", async () => {
        await campaign();
        await install();
        await check(user, open);
        await check(other, open);
      });

      const ordinary = { paid_content_entitled: true, denial_reason_code: null };
      const paid = () => card("-1 day", "20 days");
      const closed = { builder: false, business: false, intro: false };
      const denials: [string, () => Promise<unknown>, typeof open][] = [
        ...["refunded", "refund_pending", "past_due", "expired", "paid_scheduled"].map(
          (state): [string, () => Promise<unknown>, typeof open] => [
            state,
            () => card("-1 day", "20 days", state),
            introOnly,
          ],
        ),
        ["suspended", () => card("-1 day", "20 days", "suspended"), closed],
        [
          "an unconfirmed email",
          async () => {
            await paid();
            await db.query("UPDATE auth.users SET email_confirmed_at=NULL WHERE id=$1", [user]);
          },
          closed,
        ],
        [
          "a recorded denial",
          async () => {
            await paid();
            await record({ paid_content_entitled: false, denial_reason_code: "ADMIN_DENIED" });
          },
          introOnly,
        ],
        [
          "a denial in its own column",
          async () => {
            await paid();
            await record(ordinary, { denial: "ADMIN_DENIED" });
          },
          introOnly,
        ],
        [
          "an invalidated record",
          async () => {
            await paid();
            await record(ordinary, { invalidation: "REVOKED" });
          },
          introOnly,
        ],
        [
          "an unknown recorded state",
          async () => {
            await paid();
            await record(ordinary, { state: "mystery" });
          },
          introOnly,
        ],
        [
          "a record without its reason key",
          async () => {
            await paid();
            await record({ paid_content_entitled: true });
          },
          introOnly,
        ],
        [
          "a record without its entitlement key",
          async () => {
            await paid();
            await record({ denial_reason_code: null });
          },
          introOnly,
        ],
        ["an ordinary record without a card", () => record(ordinary), introOnly],
      ];
      it.each(denials)("stays closed for %s", async (_, setup, want) => {
        await setup();
        await install();
        await check(user, want);
      });

      it("charges once, keeps saving unchanged and refuses unlisted scopes", async () => {
        await paid();
        await record(ordinary);
        await actor(user, true);
        const before = await saved(lessons.business);
        expect(before).toContain("LEARNING_ACCESS_REQUIRED");
        expect(await asked(user, lessons.business)).toContain("ASSISTANT_ACCESS_DENIED");
        await install();
        expect(await saved(lessons.business)).toBe(before);
        expect(await asked(user, "no-such-lesson")).toContain("ASSISTANT_ACCESS_DENIED");
        for (const [area, course, locale, child] of [
          ["ai", "other", "ar-EG", null],
          ["academic", "ai", "ar-EG", null],
          ["ai", "ai", "fr", null],
          ["ai", "ai", "ar-EG", randomUUID()],
        ])
          expect(
            await value("SELECT billing.assistant_question_allowed($1,$2,$3,$4,$5,$6) v", [
              user,
              area,
              course,
              lessons.business,
              locale,
              child,
            ]),
          ).toBe(false);
        const id = randomUUID();
        expect((await reserve(user, lessons.business, id)).status).toBe("reserved");
        expect((await settle(id, lessons.business)).charged_units).toBe(1);
        expect((await settle(id, lessons.business)).replay).toBe(true);
        expect(
          (
            await value("SELECT public.assistant_question_delivery($1,$2,$3) v", [
              user,
              id,
              fingerprint,
            ])
          ).status,
        ).toBe("settled");
        const refunded = randomUUID();
        expect((await reserve(user, lessons.business, refunded)).status).toBe("reserved");
        await db.exec("UPDATE billing.subscriptions SET access_state='refunded'");
        await expect(recover(() => settle(refunded, lessons.business))).rejects.toThrow(
          "ASSISTANT_ACCESS_DENIED",
        );
        expect(
          await value(
            "SELECT sum(used)::int v FROM billing.assistant_allowance_periods WHERE user_id=$1",
            [user],
          ),
        ).toBe(1);
      });

      it("keeps both helpers private and stops when a reader has changed", async () => {
        const reader = "public.settle_assistant_question(uuid,uuid,text,text,jsonb)";
        const definition = await value("SELECT pg_get_functiondef($1::regprocedure) v", [reader]);
        await db.exec(
          definition.replace("billing.assistant_content_allowed(", "billing.another_reader("),
        );
        await expect(recover(install)).rejects.toThrow("ASSISTANT_QUESTION_READER_CHANGED");
        await db.exec(definition);
        await install();
        for (const role of ["anon", "authenticated", "service_role"])
          for (const helper of [
            "billing.assistant_card_line_active(uuid)",
            "billing.assistant_question_allowed(uuid,text,text,text,text,uuid)",
          ])
            expect(
              await value("SELECT has_function_privilege($1,$2,'EXECUTE') v", [role, helper]),
            ).toBe(false);
      });
    });

    it("freezes a manual paid balance from opening and resumes the same allowance and usage", async () => {
      await offer();
      const { order } = await manualPurchase();
      const ent = await value("SELECT id v FROM billing.commerce_entitlements WHERE order_id=$1", [
        order.id,
      ]);
      await db.query(
        "UPDATE billing.commerce_orders SET confirmed_at=now()-interval '2 days' WHERE id=$1",
        [order.id],
      );
      await db.query(
        "UPDATE billing.commerce_entitlements SET starts_at=now()-interval '2 days',ends_at=now()+interval '10 days' WHERE id=$1",
        [ent],
      );
      const key = "commerce:" + ent;
      const sync = () =>
        db.query("SELECT billing.assistant_sync_periods($1,'ai','ai',NULL)", [user]);
      const allowance = () =>
        value(
          `SELECT (SELECT to_jsonb(p) FROM billing.assistant_allowance_periods p
         WHERE user_id=$1 AND source_key=$2 ORDER BY starts_at DESC LIMIT 1) v`,
          [user, key],
        );
      const sources = () =>
        value(
          "SELECT jsonb_agg(source_key ORDER BY source_key) v FROM billing.assistant_source_specs($1,'ai','ai',NULL,now())",
          [user],
        );
      await sync();
      const before = await allowance();
      await db.query("UPDATE billing.assistant_allowance_periods SET used=7 WHERE id=$1", [
        before.id,
      ]);
      const request = randomUUID();
      const fingerprint = "f".repeat(64);
      const lesson = "intro-m1-l1-what-is-ai";
      await actor(user, true);
      await value(
        "SELECT public.reserve_assistant_question($1,'ai','ai',$2,'ar-EG',NULL,$3,$4) v",
        [user, lesson, request, fingerprint],
      );
      expect(
        await value("SELECT allowance_id v FROM billing.assistant_requests WHERE request_id=$1", [
          request,
        ]),
      ).toBe(before.id);
      await actor(admin);
      const campaign = await free("create", { ...opening(), targets: ["ai"] });
      expect(await sources()).not.toContain(key);
      expect(await sources()).toContain("free-window:" + campaign.id);
      await actor(user, true);
      await expect(
        value("SELECT public.settle_assistant_question($1,$2,$3,'answered',$4) v", [
          user,
          request,
          fingerprint,
          JSON.stringify({ proof: [{ lessonId: lesson }] }),
        ]),
      ).rejects.toThrow("ASSISTANT_QUOTA_SOURCE_EXPIRED");
      expect(
        await value("SELECT public.settle_assistant_question($1,$2,$3,'system_failure','{}') v", [
          user,
          request,
          fingerprint,
        ]),
      ).toMatchObject({ charged_units: 0 });
      expect(await value("SELECT public.award_campaign_manual_time() v")).toEqual({ awarded: 1 });
      expect(await value("SELECT public.award_campaign_manual_time() v")).toEqual({ awarded: 0 });
      expect(
        await value(
          `SELECT a.freeze_from=w.starts_at AND a.freeze_until=w.ends_at AND
          a.new_end-a.old_end=w.ends_at-w.starts_at v
        FROM billing.campaign_manual_time_awards a JOIN billing.free_access_windows w ON w.id=a.window_id
        WHERE a.frozen_entitlement_id=$1`,
          [ent],
        ),
      ).toBe(true);
      await db.query(
        "UPDATE billing.free_access_windows SET ends_at=now()-interval '1 second' WHERE id=$1",
        [campaign.id],
      );
      expect(await sources()).toContain(key);
      expect(await sources()).not.toContain("free-window:" + campaign.id);
      await sync();
      const resumed = await allowance();
      expect(resumed).toMatchObject({
        id: before.id,
        starts_at: before.starts_at,
        unit_limit: before.unit_limit,
        used: 7,
      });
      expect(Date.parse(resumed.ends_at)).toBeGreaterThan(Date.parse(before.ends_at));
    });

    it("keeps the whole AI plan's paid questions available during a single-path campaign", async () => {
      await offer();
      const { order } = await manualPurchase();
      const ent = await value("SELECT id v FROM billing.commerce_entitlements WHERE order_id=$1", [
        order.id,
      ]);
      await actor(admin);
      const campaign = await free("create", opening());
      await actor(user, true);
      expect(await value("SELECT public.award_campaign_manual_time() v")).toEqual({ awarded: 1 });
      expect(
        await value(
          "SELECT jsonb_agg(source_key) v FROM billing.assistant_source_specs($1,'ai','ai',NULL,now())",
          [user],
        ),
      ).toEqual(expect.arrayContaining(["commerce:" + ent, "free-window:" + campaign.id]));
    });

    it("only pauses a manual purchase for the time after the paid term starts", async () => {
      await actor(admin);
      await free("create", { ...opening(), targets: ["ai"] });
      await offer();
      const { order } = await manualPurchase();
      await actor(user, true);
      expect(await value("SELECT public.award_campaign_manual_time() v")).toEqual({ awarded: 1 });
      expect(
        await value(
          `SELECT a.freeze_from>=o.confirmed_at AND a.freeze_from>w.starts_at
          AND a.new_end-a.old_end=w.ends_at-a.freeze_from v
        FROM billing.campaign_manual_time_awards a JOIN billing.free_access_windows w ON w.id=a.window_id
        JOIN billing.commerce_entitlements e ON e.id=a.frozen_entitlement_id JOIN billing.commerce_orders o ON o.id=e.order_id
        WHERE e.order_id=$1`,
          [order.id],
        ),
      ).toBe(true);
    });

    it("uses the same paid clock for an eligible Stripe term and keeps expiry separate from campaign questions", async () => {
      await actor(admin);
      const campaign = await free("create", {
        ...opening(),
        targets: ["ai"],
        starts_at: new Date(Date.now() - 2 * 3_600_000).toISOString(),
        ends_at: new Date(Date.now() + 2 * 3_600_000).toISOString(),
      });
      await actor(user, true);
      await db.exec(
        "INSERT INTO billing.stripe_live_control(singleton,live_enabled) VALUES(true,true) ON CONFLICT(singleton) DO UPDATE SET live_enabled=true",
      );
      const internal = randomUUID();
      await db.query(
        `INSERT INTO billing.subscriptions(id,user_id,plan_version_id,market_price_id,access_state,billing_state,
            current_period_start,current_period_end,market_code,currency_code,billing_interval,idempotency_key)
          SELECT $1,$2,v.id,m.id,'paid_active','active',date_trunc('second',now())-interval '1 hour',
            date_trunc('second',now())+interval '1 day','EG','EGP','month','freeze-stripe-core'
          FROM billing.market_prices m JOIN billing.plan_versions v ON v.id=m.plan_version_id
           JOIN billing.plan_catalog p ON p.id=v.plan_id
          WHERE p.plan_key='pro' AND v.billing_interval='month' AND m.market_code='EG' AND m.status='active' LIMIT 1`,
        [internal, user],
      );
      await db.query(
        `INSERT INTO billing.gateway_subscriptions(subscription_id,gateway_code,gateway_subscription_id,gateway_customer_id,status,stripe_environment)
          VALUES($1,'stripe_us_live','sub_freeze','cus_freeze','active','live')`,
        [internal],
      );
      await db.query(
        `INSERT INTO billing.payment_transactions(subscription_id,user_id,gateway_code,gateway_transaction_id,
          transaction_type,status,amount_minor,currency_code,idempotency_key,initiated_at,succeeded_at,stripe_environment)
         VALUES($1,$2,'stripe_us_live','in_freeze','checkout','succeeded',1000,'EGP','freeze-stripe-payment',now(),now(),'live')`,
        [internal, user],
      );
      const key = "ai:" + internal;
      const sources = (after: boolean) =>
        value(
          `SELECT jsonb_agg(source_key ORDER BY source_key) v FROM billing.assistant_source_specs(
          $1,'ai','ai',NULL,CASE WHEN $2::boolean THEN now()+interval '3 hours' ELSE now() END)`,
          [user, after],
        );
      expect(await sources(false)).not.toContain(key);
      const [job] = await value("SELECT public.claim_campaign_stripe_renewals() v");
      expect(job).toMatchObject({ internalId: internal, scope: "core", invoiceId: "in_freeze" });
      expect(
        await value(
          `SELECT a.freeze_from=s.current_period_start AND
          a.gift_end=date_trunc('second',a.paid_end+(w.ends_at-a.freeze_from)) v
         FROM billing.campaign_stripe_renewals a JOIN billing.free_access_windows w ON w.id=a.window_id
         JOIN billing.subscriptions s ON s.id=a.internal_id WHERE a.id=$1`,
          [job.id],
        ),
      ).toBe(true);
      const step = (name: string, start = job.paidStart) =>
        value(
          "SELECT public.step_campaign_stripe_renewal($1,$2,$3,'sub_sched_freeze','price_freeze',$4) v",
          [job.id, job.lease, name, start],
        );
      expect(await step("create")).toBe(true);
      expect(await step("bind", job.paidStart - 1)).toBe(false);
      expect(await step("bind")).toBe(true);
      expect(await step("authorize")).toBe(true);
      expect(await step("scheduled")).toBe(true);
      expect(await sources(false)).toContain("free-window:" + campaign.id);
      expect(await sources(false)).not.toContain(key);
      expect(await sources(true)).toContain(key);
      expect(await sources(true)).not.toContain("free-window:" + campaign.id);
    });
  });
});
async function offer(extra: Record<string, unknown> = {}) {
  await actor(admin);
  return command("simple_offer", {
    key: randomUUID(),
    audience: "individual",
    emails: ["member@example.test"],
    group_name: "",
    package: "pro",
    market: "EG",
    billing_interval: "month",
    percent: 20,
    delivery: "coupon",
    code: "TEST",
    locale: "en",
    limit_mode: "time",
    valid_until: null,
    max_redemptions: null,
    expected_price_minor: 16900,
    ...extra,
  });
}
async function mapping(f: { id: string }, duration = "once", months: number | null = null) {
  await actor(admin, true);
  const p = await value(
    "select m.id v from billing.market_prices m join billing.plan_versions v on v.id=m.plan_version_id join billing.plan_catalog p on p.id=v.plan_id where p.plan_key='pro' and v.billing_interval='month' and m.market_code='EG' and m.status='active' limit 1",
  );
  await value(
    "select public.register_stripe_gateway_catalog($1,'price_fixture','prod_fixture') v",
    [p],
  );
  const data = {
    key: randomUUID(),
    offer_id: f.id,
    market: "EG",
    interval: "month",
    duration,
    duration_in_months: months,
    price_id: "price_fixture",
    product_id: "prod_fixture",
    coupon_id: "coupon_fixture",
    promotion_code_id: "promo_fixture",
    reviewed: true,
    review_reference: "Local fixture",
  };
  const m = await value("select public.stripe_live_offer_admin($1,'provision',$2::jsonb) v", [
    admin,
    JSON.stringify(data),
  ]);
  await value("select public.stripe_live_offer_admin($1,'enable',$2::jsonb) v", [
    admin,
    JSON.stringify({
      id: m.id,
      key: randomUUID(),
      reviewed: true,
      review_reference: "Local fixture",
    }),
  ]);
  return m;
}
async function manualPurchase(afterExpiry = false) {
  await actor(user);
  const order = await command("create_order", {
    package: "pro",
    market: "EG",
    billing_interval: "month",
    code: "TEST",
    phone: "+201012345678",
    method: "bank",
    key: randomUUID(),
    renewal: true,
  });
  await actor(admin);
  if (afterExpiry)
    await db.query("update billing.commerce_orders set start_rule='after_expiry' where id=$1", [
      order.id,
    ]);
  const payment = await command("confirm", {
    key: randomUUID(),
    method: "bank",
    currency: "EGP",
    amount_minor: order.final_minor,
    transaction_reference: randomUUID(),
    received_at: new Date().toISOString(),
    funds_verified: true,
    allocations: [{ order_id: order.id, amount_minor: order.final_minor }],
  });
  return { order, payment };
}
describe("commercial coupon policy on the current payment schema", () => {
  it("keeps recurring 100% coupon grants in consecutive months and stops after revocation", async () => {
    const f = await offer({ percent: 100, discount_duration: "forever" });
    await actor(user);
    const redeem = () =>
      command("create_order", {
        package: "pro",
        market: "EG",
        billing_interval: "month",
        code: "TEST",
        phone: "+201012345678",
        method: "bank",
        key: randomUUID(),
        renewal: true,
      });
    const first = await redeem();
    const second = await redeem();
    expect(second.discount_term_renewal).toBe(true);
    expect(
      await value(
        "select e2.starts_at=e1.ends_at v from billing.commerce_entitlements e1 join billing.commerce_grants g1 on g1.id=e1.grant_id join billing.commerce_grants g2 on g2.offer_order_id=$2 join billing.commerce_entitlements e2 on e2.grant_id=g2.id where g1.offer_order_id=$1",
        [first.id, second.id],
      ),
    ).toBe(true);
    await actor(admin);
    const firstGrant = await value(
      "select e.id v from billing.commerce_entitlements e join billing.commerce_grants g on g.id=e.grant_id where g.offer_order_id=$1",
      [first.id],
    );
    await command("manage_access", {
      id: firstGrant,
      operation: "revoke",
      reason: "Fixture only",
      key: randomUUID(),
    });
    expect(
      await value("select billing.commercial_manual_term($1,$2,'member@example.test') v", [
        f.id,
        user,
      ]),
    ).toBe(false);
  });
  it.each(["refund", "revoke"])(
    "ends a forever coupon when its original purchase is invalidated by %s",
    async (action) => {
      const f = await offer({ discount_duration: "forever" });
      const { order, payment } = await manualPurchase();
      // The first month ending normally does not terminate an earned forever term.
      await db.query(
        "update billing.commerce_entitlements set starts_at=now()-interval '2 months',ends_at=now()-interval '1 month' where order_id=$1",
        [order.id],
      );
      const valid = () =>
        value("select billing.commercial_manual_term($1,$2,'member@example.test') v", [f.id, user]);
      expect(await valid()).toBe(true);
      if (action === "refund") {
        await command("refund", {
          payment_id: payment.id,
          order_id: order.id,
          amount_minor: order.final_minor,
          reference: "Fixture refund",
          reason: "Fixture only",
          funds_verified: true,
          revoke_access: false,
          key: randomUUID(),
        });
      } else {
        const entitlement = await value(
          "select id v from billing.commerce_entitlements where order_id=$1",
          [order.id],
        );
        await command("manage_access", {
          id: entitlement,
          operation: "revoke",
          reason: "Fixture only",
          key: randomUUID(),
        });
      }
      expect(await valid()).toBe(false);
      await actor(user);
      await expect(
        command("create_order", {
          package: "pro",
          market: "EG",
          billing_interval: "month",
          code: "TEST",
          phone: "+201012345678",
          method: "bank",
          key: randomUUID(),
          renewal: true,
        }),
      ).rejects.toThrow(/LIMIT|ALREADY_USED/);
      expect(
        await value("select consumed_count v from billing.commerce_offers where id=$1", [f.id]),
      ).toBe(1);
    },
  );
  it("starts a repeating coupon from actual activation after the already-paid period", async () => {
    const f = await offer({ discount_duration: "repeating", discount_duration_months: 3 });
    await db.exec(`INSERT INTO billing.subscriptions(user_id,plan_version_id,access_state,billing_state,market_code,currency_code,billing_interval,idempotency_key,current_period_start,current_period_end)
      SELECT '${user}',v.id,'paid_active','active','EG','EGP','month','pre-existing-period',now(),now()+interval '10 days' FROM billing.plan_versions v JOIN billing.plan_catalog c ON c.id=v.plan_id WHERE c.plan_key='pro' AND v.billing_interval='month' LIMIT 1`);
    const { order } = await manualPurchase(true);
    expect(
      await value(
        "select t.starts_at=e.starts_at and t.ends_at=e.starts_at+interval '3 months' and t.starts_at>o.confirmed_at v from billing.commerce_discount_terms t join billing.commerce_orders o on o.id=t.first_order_id join billing.commerce_entitlements e on e.order_id=o.id where t.offer_id=$1 and o.id=$2",
        [f.id, order.id],
      ),
    ).toBe(true);
  });
  it("stores explicit top-up scope and duration and rejects unauthorized or invalid configurations", async () => {
    const catalogue = await command("offer_catalogue");
    expect(catalogue).toContainEqual(
      expect.objectContaining({
        package: "question_topup",
        billing_interval: "one_time",
        original_minor: 5000,
      }),
    );
    const f = await offer({ discount_duration: "repeating", discount_duration_months: 3 });
    expect(f).toMatchObject({
      discount_duration: "repeating",
      discount_duration_months: 3,
      product_scope: "subscription",
    });
    await expect(
      offer({ code: "BAD", discount_duration: "repeating", discount_duration_months: null }),
    ).rejects.toThrow("DURATION");
    const topup = await offer({
      code: "TOPUP",
      package: "question_topup",
      billing_interval: "one_time",
      product_scope: "question_topup",
      expected_price_minor: 5000,
    });
    expect(topup.product_scope).toBe("question_topup");
    await expect(
      offer({
        code: "FREE",
        package: "question_topup",
        billing_interval: "one_time",
        product_scope: "question_topup",
        expected_price_minor: 5000,
        percent: 100,
      }),
    ).rejects.toThrow("INVALID_OFFER");
    await actor(user);
    await expect(command("simple_offer", { key: randomUUID() })).rejects.toThrow("ADMIN_REQUIRED");
  });
  it("requires the exact reviewed repeating duration and keeps replay and capacity guards", async () => {
    const f = await offer({ discount_duration: "repeating", discount_duration_months: 3 });
    await expect(mapping(f, "repeating", 2)).rejects.toThrow("DEFINITION_MISMATCH");
    await mapping(f, "repeating", 3);
    await actor(user, true);
    const key = randomUUID(),
      args = [user, "TEST", "pro", "EG", "month", "+201012345678", key, false];
    const r = await value(
      "select public.reserve_stripe_live_offer($1,$2,$3,$4,$5,$6,$7,$8) v",
      args,
    );
    expect(r).toMatchObject({
      final_minor: 13520,
      mapping: { duration: "repeating", duration_in_months: 3 },
    });
    expect(
      (await value("select public.reserve_stripe_live_offer($1,$2,$3,$4,$5,$6,$7,$8) v", args)).id,
    ).toBe(r.id);
  });
  it("applies the better Kids automatic discount without consuming an inferior coupon", async () => {
    await offer({ package: "kids", expected_price_minor: 19900, percent: 5 });
    await db.exec(`INSERT INTO billing.subscriptions(user_id,plan_version_id,access_state,billing_state,market_code,currency_code,billing_interval,idempotency_key,current_period_start,current_period_end)
   SELECT '${user}',v.id,'paid_active','active','EG','EGP','month','fixture',now(),now()+interval '1 month' FROM billing.plan_versions v JOIN billing.plan_catalog c ON c.id=v.plan_id WHERE c.plan_key='pro' AND v.billing_interval='month' LIMIT 1`);
    await actor(user, true);
    const choice = await value(
      "select public.select_commercial_discount($1,'kids','EG','month','TEST',false) v",
      [user],
    );
    expect(choice).toMatchObject({
      use_offer: false,
      quote: { final_minor: 17910, offer_id: null },
    });
    expect(await value("select count(*)::int v from public.stripe_live_offer_reservations")).toBe(
      0,
    );
  });
  it("keeps manual renewal inside one paid discount term without consuming more campaign slots", async () => {
    const f = await offer({ discount_duration: "repeating", discount_duration_months: 3 });
    const buy = async () => {
      await actor(user);
      const o = await command("create_order", {
        package: "pro",
        market: "EG",
        billing_interval: "month",
        code: "TEST",
        phone: "+201012345678",
        method: "bank",
        key: randomUUID(),
        renewal: true,
      });
      await actor(admin);
      await command("confirm", {
        key: randomUUID(),
        method: "bank",
        currency: "EGP",
        amount_minor: o.final_minor,
        transaction_reference: randomUUID(),
        received_at: new Date().toISOString(),
        funds_verified: true,
        allocations: [{ order_id: o.id, amount_minor: o.final_minor }],
      });
      return o;
    };
    const first = await buy();
    const second = await buy();
    expect(second.final_minor).toBe(13520);
    expect(second.discount_term_renewal).toBe(true);
    expect(
      await value("select consumed_count v from billing.commerce_offers where id=$1", [f.id]),
    ).toBe(1);
    const term = await value(
      "select to_jsonb(t) v from billing.commerce_discount_terms t where offer_id=$1",
      [f.id],
    );
    expect(term.first_order_id).toBe(first.id);
    await db.query(
      "update billing.commerce_discount_terms set starts_at=now()-interval '4 months',ends_at=now()-interval '1 month' where offer_id=$1",
      [f.id],
    );
    await actor(user);
    await expect(
      command("create_order", {
        package: "pro",
        market: "EG",
        billing_interval: "month",
        code: "TEST",
        phone: "+201012345678",
        method: "bank",
        key: randomUUID(),
        renewal: true,
      }),
    ).rejects.toThrow(/LIMIT|ALREADY_USED/);
  });
  it("binds discounted top-up credit to one payment and consumes its coupon atomically once", async () => {
    const f = await offer({
      package: "question_topup",
      billing_interval: "one_time",
      product_scope: "question_topup",
      expected_price_minor: 5000,
    });
    await actor(admin, true);
    const cat = await value(
      "select to_jsonb(c) v from billing.commercial_catalogue c where kind='question_topup'",
    );
    const config = {
      key: randomUUID(),
      offer_id: f.id,
      market: "EG",
      interval: "one_time",
      duration: "once",
      price_id: cat.price_id,
      product_id: cat.product_id,
      coupon_id: "coupon_topup",
      promotion_code_id: "promo_topup",
      reviewed: true,
      review_reference: "Local fixture",
    };
    const m = await value("select public.stripe_live_offer_admin($1,'provision',$2::jsonb) v", [
      admin,
      JSON.stringify(config),
    ]);
    await value("select public.stripe_live_offer_admin($1,'enable',$2::jsonb) v", [
      admin,
      JSON.stringify({
        id: m.id,
        key: randomUUID(),
        reviewed: true,
        review_reference: "Local fixture",
      }),
    ]);
    await actor(user, true);
    const offerIntent = JSON.stringify({ code: "TEST", phone: "+201012345678", key: randomUUID() });
    const request = randomUUID();
    const args = [user, "question_topup", null, null, null, request, "account", offerIntent];
    const p = await value(
      "select public.prepare_commercial_purchase($1,$2,$3,$4,$5,$6,$7,$8::jsonb) v",
      args,
    );
    expect(p.amount_minor).toBe(4000);
    expect(
      (
        await value(
          "select public.prepare_commercial_purchase($1,$2,$3,$4,$5,$6,$7,$8::jsonb) v",
          args,
        )
      ).id,
    ).toBe(p.id);
    await expect(
      value("select public.prepare_commercial_purchase($1,$2,$3,$4,$5,$6,$7,$8::jsonb) v", [
        user,
        "question_topup",
        null,
        null,
        null,
        randomUUID(),
        "account",
        offerIntent,
      ]),
    ).rejects.toThrow(/unique|duplicate/i);
    await value(
      "select public.bind_commercial_purchase_session($1,'cs_live_fixture','cus_fixture',$2,$3) v",
      [p.id, cat.price_id, cat.product_id],
    );
    const paid = [
      p.id,
      "evt_fixture",
      "pi_fixture",
      4000,
      "EGP",
      new Date().toISOString(),
      "cs_live_fixture",
      "cus_fixture",
      cat.price_id,
      cat.product_id,
    ];
    await value(
      "select public.fulfill_commercial_purchase($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) v",
      paid,
    );
    expect(
      (
        await value(
          "select public.fulfill_commercial_purchase($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) v",
          paid,
        )
      ).replay,
    ).toBe(true);
    expect(
      await value("select consumed_count v from billing.commerce_offers where id=$1", [f.id]),
    ).toBe(1);
    expect(
      await value(
        "select sum(credit_units)::int v from billing.ai_credit_ledger where user_id=$1 and source_type='commercial_purchase'",
        [user],
      ),
    ).toBe(100);
    expect(
      await value(
        "select subscription_id v from public.stripe_live_offer_reservations where id=$1",
        [p.parameters.quote.offer.id],
      ),
    ).toBeNull();
  });
});
