// Test-only database adapter. Imported exclusively by isolated suites.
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
