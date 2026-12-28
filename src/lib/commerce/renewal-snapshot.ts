// Isolated display adapter. Only the trusted session supplies actorId.
import type postgres from "postgres";
import type { PersonalGrant, PersonalScope } from "./personal-coverage";
import type { SubscriptionSnapshot } from "./renewal-status";

const validTime = (ms: number) => Number.isSafeInteger(ms) && Math.abs(ms) <= 8_640_000_000_000_000;

export type AgreementHistoryRow = {
  anchor_order_id: string;
  student: string;
  plan: string;
  lesson: string;
  enabled: boolean;
  anchor_ms: string | number;
  superseded_by: string | null;
  attempt_ms: string | number | null;
  reservation_anchor: string | null;
  reserved_ms: string | number | null;
  dispatched_ms: string | number | null;
  cycle_conflict?: boolean;
};

type PeriodRow = {
  order_id: string;
  student: string;
  plan: string;
  lesson: string;
  start_ms: string | null;
  end_ms: string | null;
};

function conflictingTimes(attempt: number | null, reserved: number | null, sent: number | null) {
  return (attempt !== null && !validTime(attempt)) ||
    reserved !== attempt || (sent !== null && sent !== reserved);
}

// A null result means the subscription cannot be verified, even if a dispatch exists.
// Only an empty history establishes that no agreement exists.
export function resolveAgreementHistory(
  rows: readonly AgreementHistoryRow[],
  scope: PersonalScope,
  paid: ReadonlySet<string>,
): { current: AgreementHistoryRow | null; ambiguous: boolean } | null {
  if (rows.length === 0) return { current: null, ambiguous: false };

  const byId = new Map<string, AgreementHistoryRow>();
  const targets = new Set<string>();
  let current: AgreementHistoryRow | null = null;
  let ambiguous = false;
  for (const row of rows) {
    const id = row.anchor_order_id;
    if (
      row.student !== scope.studentId || row.plan !== scope.planId ||
      row.lesson !== scope.lessonScope || !paid.has(id) || byId.has(id) ||
      !validTime(Number(row.anchor_ms))
    ) return null;
    byId.set(id, row);
    if (row.superseded_by === null) {
      if (current) return null;
      current = row;
    } else {
      if (targets.has(row.superseded_by)) return null;
      targets.add(row.superseded_by);
    }

    const attempt = row.attempt_ms === null ? null : Number(row.attempt_ms);
    const reserved = row.reserved_ms === null ? null : Number(row.reserved_ms);
    const sent = row.dispatched_ms === null ? null : Number(row.dispatched_ms);
    if (
      row.cycle_conflict === true ||
      conflictingTimes(attempt, reserved, sent) ||
      row.reservation_anchor !== (attempt === null ? null : id) ||
      (row.superseded_by !== null && attempt !== null && (row.enabled || sent !== null))
    ) ambiguous = true;
  }

  // Strictly increasing starts prevent cycles on this path. Count all rows to
  // reject a detached cycle even when exactly one current agreement exists.
  const roots = rows.filter((row) => !targets.has(row.anchor_order_id));
  const [root] = roots;
  if (!current || !root || roots.length !== 1) return null;
  let cursor: AgreementHistoryRow = root;
  let visited = 1;
  while (cursor.superseded_by !== null) {
    const next = byId.get(cursor.superseded_by);
    if (!next || Number(next.anchor_ms) <= Number(cursor.anchor_ms)) return null;
    cursor = next;
    visited++;
  }
  if (cursor !== current || visited !== rows.length) return null;
  return { current, ambiguous };
}

export function resolveRenewalEvidence(input: {
  attemptAtMs: number | null;
  reservationAtMs: number | null;
  dispatchAtMs: number | null;
  reviews: readonly boolean[];
  paymentOpen: boolean;
  ambiguous?: boolean;
}): { underReview: boolean; paymentOpen: boolean; sent: "no" | "maybe" } {
  const { attemptAtMs, reservationAtMs, dispatchAtMs, reviews } = input;
  const [review] = reviews;
  if (
    input.ambiguous || reviews.length !== 1 || typeof review !== "boolean" ||
    conflictingTimes(attemptAtMs, reservationAtMs, dispatchAtMs)
  ) return { underReview: true, paymentOpen: true, sent: "maybe" };

  return {
    underReview: review,
    paymentOpen: input.paymentOpen,
    sent: dispatchAtMs === null ? "no" : "maybe",
  };
}

export async function readStatusSnapshot(
  db: ReturnType<typeof postgres>,
  actorId: string,
  planId: string,
  lessonScope: string,
  clock: () => number,
): Promise<SubscriptionSnapshot | null> {
  if (![actorId, planId, lessonScope].every(
    (id) => typeof id === "string" && id.trim().length > 0 && !id.includes("\0"),
  )) return null;

  return db.begin("isolation level repeatable read, read only", async (tx): Promise<SubscriptionSnapshot | null> => {
    // PostgreSQL takes the snapshot at the first query. Sample server time just before it.
    const asOfMs = clock();
    if (!validTime(asOfMs)) return null;
    const scope = { studentId: actorId, planId, lessonScope };
    const orders = await tx<{ order_id: string; completed: boolean; paid: boolean; mapped: boolean }[]>`
      SELECT o.order_id, o.completed_at IS NOT NULL AS completed, o.paid_at IS NOT NULL AS paid,
        EXISTS (SELECT 1 FROM lab.plan_lessons l
                WHERE l.plan = o.plan AND l.lesson = ${lessonScope}) AS mapped
      FROM lab.orders o
      WHERE o.student = ${actorId} AND o.buyer = ${actorId} AND o.plan = ${planId}
      ORDER BY o.order_id
    `;
    const paid = new Set(orders.filter((o) => o.paid).map((o) => o.order_id));
    const completed = new Set(orders.filter(o => o.completed).map(o => o.order_id));

    // Only the current cycle may expand this row. Previous ones must each
    // have a settled grant, a proven stop before transmission or a verified unpaid closure.
    const agreements = await tx<AgreementHistoryRow[]>`
      SELECT a.anchor_order_id, a.student, a.plan, a.lesson, a.enabled, a.superseded_by,
             a.anchor_ms::text AS anchor_ms, a.attempt_at_ms::text AS attempt_ms,
             r.anchor_order_id AS reservation_anchor, r.due_at_ms::text AS reserved_ms,
             d.due_at_ms::text AS dispatched_ms,
             EXISTS (
               SELECT 1 FROM lab.renewal_reservations h
               WHERE h.anchor_order_id = a.anchor_order_id AND (
                 h.student IS DISTINCT FROM a.student OR h.plan IS DISTINCT FROM a.plan OR
                 CASE WHEN h.due_at_ms IS DISTINCT FROM a.attempt_at_ms THEN
                   COALESCE(lab.renewal_cycle_state(h.anchor_order_id, h.due_at_ms), 'review')
                     NOT IN ('granted', 'stopped', 'closed')
                 ELSE lab.renewal_cycle_state(h.anchor_order_id, h.due_at_ms)
                   IS DISTINCT FROM CASE
                     WHEN d.due_at_ms IS NOT NULL THEN 'pending'
                     WHEN a.enabled THEN 'reserved'
                     ELSE 'stopped'
                   END
                 END
               )
             ) AS cycle_conflict
      FROM lab.renewal_agreements a
      LEFT JOIN lab.renewal_reservations r
        ON r.anchor_order_id = a.anchor_order_id AND r.student = a.student AND r.plan = a.plan
       AND r.due_at_ms = a.attempt_at_ms
      LEFT JOIN lab.renewal_dispatches d
        ON d.student = r.student AND d.plan = r.plan AND d.due_at_ms = r.due_at_ms
      WHERE (a.student = ${actorId} AND a.plan = ${planId}) OR EXISTS (
        SELECT 1 FROM lab.orders o WHERE o.order_id = a.anchor_order_id
          AND o.student = ${actorId} AND o.buyer = ${actorId} AND o.plan = ${planId}
      )
    `;
    const history = resolveAgreementHistory(agreements, scope, paid);
    if (!history) return null;
    const a = history.current;

    const [first] = orders;
    const base = { ownerStudentId: actorId, scope, asOfMs };
    if (!first) {
      return {
        ...base, grants: [], complete: true, agreement: null, underReview: false, paymentOpen: false,
      };
    }
    if (!first.mapped) return null;
    const anchor = a?.anchor_order_id ?? first.order_id;

    const periods = await tx<PeriodRow[]>`
      SELECT g.order_id, g.student, g.plan, g.lesson,
        CASE WHEN isfinite(g.starts_at) AND date_trunc('milliseconds', g.starts_at) = g.starts_at
             THEN (extract(epoch FROM g.starts_at) * 1000)::text END AS start_ms,
        CASE WHEN isfinite(g.ends_at) AND date_trunc('milliseconds', g.ends_at) = g.ends_at
             THEN (extract(epoch FROM g.ends_at) * 1000)::text END AS end_ms
      FROM lab.read_grants(${actorId}, ${anchor}, ${lessonScope}) g
    `;
    const grants: PersonalGrant[] = [];
    const counts = new Map<string, number>();
    for (const g of periods) counts.set(g.order_id, (counts.get(g.order_id) ?? 0) + 1);
    for (const g of periods) {
      if (g.student !== actorId || g.plan !== planId || g.lesson !== lessonScope) return null;
      if (!completed.has(g.order_id) || counts.get(g.order_id) !== 1 ||
          g.start_ms === null || g.end_ms === null) continue;
      const startsAtMs = Number(g.start_ms);
      const endsAtMs = Number(g.end_ms);
      if (!validTime(startsAtMs) || !validTime(endsAtMs) || startsAtMs >= endsAtMs) continue;
      grants.push({ ...scope, grantId: g.order_id, startsAtMs, endsAtMs, status: "valid" });
    }
    const complete = grants.length === completed.size && grants.length === periods.length;

    // Use the very same read-only snapshot. No lock, join fan-out, or search for an older price.
    const decisions = await tx<{ under_review: boolean; consent: string | null }[]>`
      SELECT under_review, (
        SELECT CASE WHEN EXISTS (
          SELECT 1 FROM lab.renewal_consents receipt
          WHERE receipt.anchor_order_id = agreement.anchor_order_id
            AND receipt.consented_at_ms > ${asOfMs}::bigint
        ) THEN 'unavailable' ELSE lab.renewal_consent_status(agreement) END
        FROM lab.renewal_agreements agreement
        WHERE agreement.anchor_order_id = ${anchor}
          AND agreement.student = ${actorId} AND agreement.plan = ${planId}
          AND agreement.lesson = ${lessonScope} AND agreement.superseded_by IS NULL
      ) AS consent FROM lab.order_action(
        ${actorId}, ${anchor}, ${new Date(asOfMs).toISOString()}::timestamptz
      )
    `;
    // A renewal reservation can cause wait on its own. Read payment evidence separately.
    const [payment] = await tx<{ active: boolean }[]>`
      SELECT EXISTS (
        SELECT 1 FROM lab.orders o
        LEFT JOIN lab.attempts t ON t.order_id = o.order_id
        LEFT JOIN lab.events e ON e.attempt_id = t.attempt_id
        WHERE o.student = ${actorId} AND o.buyer = ${actorId} AND o.plan = ${planId} AND (
          e.outcome = 'pending'
          OR (o.completed_at IS NULL AND t.attempt_id IS NOT NULL AND t.closed_event_id IS NULL)
          OR (o.completed_at IS NULL AND EXISTS (
            SELECT 1 FROM lab.allocations x WHERE x.order_id = o.order_id
          ))
        )
      ) AS active
    `;
    if (!payment) throw new Error("MISSING_PAYMENT_EVIDENCE");
    const proof = decisions.length === 1 ? decisions[0].consent : null;
    const attemptAtMs = a?.attempt_ms == null ? null : Number(a.attempt_ms);
    const { underReview, paymentOpen, sent } = resolveRenewalEvidence({
      attemptAtMs,
      reservationAtMs: a?.reserved_ms == null ? null : Number(a.reserved_ms),
      dispatchAtMs: a?.dispatched_ms == null ? null : Number(a.dispatched_ms),
      ambiguous: history.ambiguous,
      reviews: decisions.map((d) => d.under_review),
      paymentOpen: payment.active,
    });
    return {
      ...base, grants, complete, underReview, paymentOpen,
      agreement: a ? {
        scope, anchorOrderId: anchor, anchorMs: Number(a.anchor_ms), enabled: a.enabled,
        attemptAtMs, sent,
        consent: proof === "valid" || proof === "changed" || proof === "missing" ? proof : "unavailable",
      } : null,
    };
  });
}
