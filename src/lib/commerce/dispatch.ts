// Isolated scheduler only. A request ID is usable only after the outer commit.
import type postgres from "postgres";
import { readPersonalCoverage, type PersonalGrant } from "./personal-coverage";

type Agreement = {
  student: string;
  plan: string;
  lesson: string;
  anchor_ms: string | number;
  enabled: boolean;
  attempt_at_ms: string | number | null;
};
type Period = { order_id: string; start_ms: string | null; end_ms: string | null };

const validId = (id: string) => typeof id === "string" && !!id.trim() && !id.includes("\0");
const validTime = (ms: number) => Number.isSafeInteger(ms) && Math.abs(ms) <= 8_640_000_000_000_000;

export async function claimRenewalDispatch(
  db: ReturnType<typeof postgres>,
  actorId: string,
  anchorOrderId: string,
  clock: () => number,
  dueAtMs: number,
): Promise<string | null> {
  if (!validId(actorId) || !validId(anchorOrderId) || !validTime(dueAtMs)) return null;

  const requestId = await db.begin("isolation level read committed", async (tx): Promise<string | null> => {
    const [row] = await tx<Agreement[]>`
      SELECT student, plan, lesson, anchor_ms, enabled, attempt_at_ms
      FROM lab.lock_dispatch(${actorId}, ${anchorOrderId})
    `;
    if (!row) return null;
    // Take the shared terms lock after the slot and before reading time.
    // An owned agreement still samples the clock once when no claim is possible.
    const [proof] = await tx<{ matches: boolean }[]>`
      SELECT lab.valid_renewal_consent(a, ${dueAtMs}::bigint) AS matches
      FROM lab.renewal_agreements a
      WHERE a.anchor_order_id = ${anchorOrderId} AND a.student = ${actorId} AND a.plan = ${row.plan}
        AND a.superseded_by IS NULL AND a.enabled AND a.attempt_at_ms = ${dueAtMs}
    `;
    const now = clock();
    if (now !== dueAtMs || !row.enabled || row.attempt_at_ms === null ||
        Number(row.attempt_at_ms) !== dueAtMs || proof?.matches !== true) return null;

    const { student, plan, lesson } = row;
    const [available] = await tx`
      SELECT 1 FROM lab.renewal_reservations r
      WHERE r.anchor_order_id = ${anchorOrderId} AND r.due_at_ms = ${dueAtMs}
        AND NOT EXISTS (
          SELECT 1 FROM lab.renewal_dispatches d
          WHERE d.student = r.student AND d.plan = r.plan AND d.due_at_ms = r.due_at_ms
        )
    `;
    if (!available) return null;

    // Keep missing grants visible. Check precision before JS can truncate microseconds.
    const periods = await tx<Period[]>`
      SELECT o.order_id,
        CASE WHEN isfinite(g.starts_at) AND date_trunc('milliseconds', g.starts_at) = g.starts_at
             THEN (extract(epoch FROM g.starts_at) * 1000)::text END AS start_ms,
        CASE WHEN isfinite(g.ends_at) AND date_trunc('milliseconds', g.ends_at) = g.ends_at
             THEN (extract(epoch FROM g.ends_at) * 1000)::text END AS end_ms
      FROM lab.orders o
      LEFT JOIN lab.read_grants(${actorId}, ${anchorOrderId}, ${lesson}) g ON g.order_id = o.order_id
      WHERE o.student = ${student} AND o.plan = ${plan} AND o.completed_at IS NOT NULL
    `;
    const scope = { studentId: student, planId: plan, lessonScope: lesson };
    const grants: PersonalGrant[] = [];
    for (const period of periods) {
      if (period.start_ms === null || period.end_ms === null) return null;
      grants.push({
        ...scope,
        grantId: period.order_id,
        startsAtMs: Number(period.start_ms),
        endsAtMs: Number(period.end_ms),
        status: "valid",
      });
    }
    const anchorMs = Number(row.anchor_ms);
    if (!validTime(anchorMs) || !grants.some(
      (g) => g.grantId === anchorOrderId && g.startsAtMs === anchorMs,
    )) return null;
    const coverage = readPersonalCoverage(scope, grants, anchorMs);
    if (!coverage.covered || coverage.needsReview || coverage.nextStartMs !== null ||
        coverage.accessUntilMs !== dueAtMs) return null;

    // The insert guard checks payment evidence while all slot locks are still held.
    const [saved] = await tx<{ request_id: string }[]>`
      INSERT INTO lab.renewal_dispatches (student, plan, due_at_ms, claimed_at_ms)
      VALUES (${student}, ${plan}, ${dueAtMs}, ${now})
      ON CONFLICT (student, plan, due_at_ms) DO NOTHING
      RETURNING request_id
    `;
    return saved?.request_id ?? null;
  });
  return requestId;
}
