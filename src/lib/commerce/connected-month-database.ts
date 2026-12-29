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

// No database URL or external storage. Use the repository's real role checks
// with signed-in, admin-with-MFA, and service claims supplied by the test.
export async function openDatabase(user: string, admin: string, other: string) {
  const db = new PGlite();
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
      SELECT jsonb_build_object('role',auth.role(),'sub',auth.uid(),'aal',current_setting('request.jwt.claim.aal',true))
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
    // index workers and downstream deletion routines from this in-memory DB.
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
    await db.exec("UPDATE billing.commerce_control SET enabled=true, access_enabled=true");
    await reportTestSchema(db);
    return db;
  } catch (error) {
    await db.close();
    throw error;
  }
}
