// Test-only database adapter. Imported exclusively by isolated suites.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { openDatabase } from "../connected-month-database";
import type { MembershipReader } from "./package-memberships.server";

// Exercise the same grants and session claims as a signed-in caller.
// Only the disposable database owner can set this simulated identity.
export async function sessionView(
  db: Awaited<ReturnType<typeof openDatabase>>,
  actor: string,
  role: "authenticated" | "anon" = "authenticated",
) {
  await db.exec("SAVEPOINT package_session_view");
  try {
    await db.query(
      "SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role',$2,true),set_config('request.jwt.claim.aal','aal1',true)",
      [actor, role],
    );
    await db.exec(
      role === "authenticated" ? "SET LOCAL ROLE authenticated" : "SET LOCAL ROLE anon",
    );
    const { rows } = await db.query<{ payload: unknown }>(
      "SELECT public.package_account_read() AS payload",
    );
    return rows[0].payload;
  } finally {
    await db.exec(
      "ROLLBACK TO SAVEPOINT package_session_view; RELEASE SAVEPOINT package_session_view",
    );
  }
}

export function isolatedMemberships(
  db: Awaited<ReturnType<typeof openDatabase>>,
): MembershipReader {
  return {
    async rows(actor, recipients) {
      const result = await db.query<{ snapshot: Awaited<ReturnType<MembershipReader["rows"]>> }>(
        `
     SELECT jsonb_build_object('at',statement_timestamp(),
      'previous',coalesce((SELECT jsonb_agg(row_data) FROM billing.package_previous_approvals($1) AS past(row_data)),'[]'::jsonb),
      'people',coalesce(jsonb_agg(
      jsonb_build_object('recipient',p.recipient,'items',coalesce((
       SELECT jsonb_agg(m) FROM billing.package_memberships($1,p.recipient) AS members(m)
      ),'[]'::jsonb)) ORDER BY p.n
     ),'[]'::jsonb)) AS snapshot
     FROM unnest($2::uuid[]) WITH ORDINALITY p(recipient,n)`,
        [actor, recipients],
      );
      return result.rows[0].snapshot;
    },
    async execute(actor, c) {
      return (
        await db.query<{ v: number }>(
          "SELECT billing.package_membership_change($1,$2,$3,$4,$5) AS v",
          [actor, c.ref, c.actionKey, c.decision, c.requestId],
        )
      ).rows[0].v;
    },
  };
}

// This is the single statement tested for the managed 0102 install.
// Keep the DDL literal. The test never accepts a statement from the caller.
export const accountLayers = [
  "selection",
  "pricing",
  "balances",
  "renewals",
  "memberships",
  "account",
];
export function accountInstallation() {
  const source = (part: string) =>
    readFileSync("drizzle/proposed/package_" + part + ".sql", "utf8").replace(/\r\n/g, "\n");
  const parts = source("editor").split("-- END PACKAGE ADMINISTRATION");
  if (parts.length !== 2) throw new Error("Invalid package editor boundary");
  const body = [parts[1], ...accountLayers.map(source)].map((sql) => sql.trim() + "\n").join("\n");
  if (
    createHash("sha256").update(body).digest("hex") !==
    "4389050627d1fb852d59377056a4756d165ffd5ebc48fefd5079650b9068ea69"
  )
    throw new Error("Unreviewed package SQL");
  const start = `DO $install_package_account_0102$
BEGIN
  IF NOT EXISTS (
    SELECT FROM pg_catalog.pg_namespace
    WHERE nspname='billing' AND pg_catalog.pg_get_userbyid(nspowner)=current_user
  ) OR 4<>(
    SELECT count(*) FROM pg_catalog.pg_proc
    WHERE oid IN (
      pg_catalog.to_regprocedure('billing.commerce_assert_identity(uuid)'),
      pg_catalog.to_regprocedure('billing.commercial_account_allowed(uuid)'),
      pg_catalog.to_regprocedure('curriculum_private.child_allowed(uuid,uuid)'),
      pg_catalog.to_regprocedure('billing.free_access_targets()')
    ) AND pg_catalog.pg_get_userbyid(proowner)=current_user
  ) THEN RAISE EXCEPTION 'PACKAGE_OWNER_REQUIRED'; END IF;
  PERFORM pg_catalog.set_config('lock_timeout','2s',true);
  LOCK TABLE billing.package_editor_events IN SHARE ROW EXCLUSIVE MODE;
`;
  const end = `END;
$install_package_account_0102$;
`;
  const install = start + body + end;
  if (
    createHash("sha256").update(install).digest("hex") !==
    "d2e25607102301e034c2af0e4abee83e538cb8ac86299e424e3ee4b48d76fb91"
  )
    throw new Error("Unreviewed account installation");
  return {
    install,
    failAfterGrant: start + body + "RAISE EXCEPTION 'SYNTHETIC_LATE_ERROR';\n" + end,
  };
}
