// Test-only database adapter. Imported exclusively by isolated suites.
import type { openDatabase } from "../connected-month-database";
import type { MembershipReader } from "./package-memberships.server";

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
