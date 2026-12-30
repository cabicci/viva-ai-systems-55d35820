import type { PGlite } from "@electric-sql/pglite";

// This query runs on an empty test installation before any simulated purchase.
// Report only identifiers and digests of repository SQL, never database rows,
// function text, access tokens or connection settings.
export async function reportTestSchema(db: PGlite) {
  if (process.env.GITHUB_ACTIONS !== "true") return;
  const { rows } = await db.query<{ f: string; sig: string; roles: string }>(`
    WITH RECURSIVE routines AS MATERIALIZED (
      SELECT n.nspname || '.' || p.proname AS f, p.oid, p.prosrc
      FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname IN ('billing','public','curriculum_private') AND p.prokind='f'
    ), needed(f) AS (
      SELECT f FROM routines WHERE f IN (
        'public.commerce_command','public.commerce_receipt','public.get_my_billing_access_tier',
        'public.get_my_commercial_access','public.get_my_free_access','public.has_role',
        'public.free_access_window_command','public.assistant_card_content_access',
        'public.assistant_question_balance','public.reserve_assistant_question',
        'public.assistant_question_provider_attempt','public.settle_assistant_question',
        'public.evaluate_access','public.get_entitlement_snapshot','curriculum_private.access',
        'billing.commerce_activate','billing.commerce_subscription_activate','billing.commerce_quote',
        'billing.campaign_paid_clock','billing.commerce_next_start','billing.commerce_is_admin'
      )
      UNION
      SELECT lower(dep[1]) FROM needed JOIN routines USING (f)
        CROSS JOIN LATERAL regexp_matches(prosrc,
          '((?:public|billing|curriculum_private)[.][[:alnum:]_]+)[[:space:]]*[(]', 'gi') AS d(dep)
    )
    SELECT f, encode(sha256(convert_to(replace(pg_get_functiondef(oid),chr(13)||chr(10),chr(10)),'UTF8')),'hex') AS sig,
      concat(has_function_privilege('anon',oid,'execute')::int,
        has_function_privilege('authenticated',oid,'execute')::int,
        has_function_privilege('service_role',oid,'execute')::int) AS roles
    FROM routines JOIN needed USING(f) ORDER BY f, sig`);
  const triggers = await db.query<{ t: string; sig: string; body: string }>(`
    SELECT c.relname || '.' || t.tgname AS t,
      encode(sha256(convert_to(pg_get_triggerdef(t.oid),'UTF8')),'hex') AS sig,
      encode(sha256(convert_to(replace(pg_get_functiondef(t.tgfoid),chr(13)||chr(10),chr(10)),'UTF8')),'hex') AS body
    FROM pg_trigger t JOIN pg_class c ON t.tgrelid=c.oid
    WHERE NOT t.tgisinternal AND c.relnamespace='billing'::regnamespace
      AND c.relname ~ '^(commerce_|assistant_|free_access_|commercial_|subscriptions$)' ORDER BY 1`);
  for (const row of rows) console.info("MONTH_SQL", row.f, row.sig, row.roles);
  for (const row of triggers.rows) console.info("MONTH_TRIGGER", row.t, row.sig, row.body);
}
