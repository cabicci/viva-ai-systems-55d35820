import { readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";

const sql = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");

export async function installCommerce(db: PGlite, admin: string, user: string, other: string) {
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
}

export async function installCampaign(db: PGlite) {
  const intake = sql("drizzle/migrations/0034_course_intake.sql");
  const sourceStart = intake.indexOf("CREATE OR REPLACE FUNCTION billing.assistant_source_specs(");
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
}

export async function installLineAccess(db: PGlite, admittedAi = false) {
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
  const accessFrom = journey.indexOf("original:=pg_get_functiondef('curriculum_private.access(");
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
  if (admittedAi) await db.exec(sql("drizzle/migrations/0068_admitted_ai_free_campaign.sql"));
  await db.exec(sql("drizzle/migrations/0075_platform_and_learning_line_access.sql"));
}
