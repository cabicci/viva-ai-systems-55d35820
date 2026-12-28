// Internal lab report. One snapshot, no learner-facing endpoint or remediation action.
import type postgres from "postgres";

type ChargeException = {
  attemptId: string;
  orderId: string;
  student: string;
  plan: string;
  amountMinor: number;
  currency: string;
  receivedAtMs: number;
  paidClaim: boolean;
  settled: boolean;
  kind: "conflict" | "ungranted" | "pending";
  reason: string;
};

export async function readChargeExceptions(
  db: ReturnType<typeof postgres>,
): Promise<ChargeException[]> {
  const rows = await db<ChargeException[]>`
    WITH receipts AS MATERIALIZED (
      SELECT e.attempt_id, e.event_id, e.received_at, e.outcome,
             e.body->>'status' AS claim,
             lab.verified_receipt_time(e, t, o) AS occurred_at,
             CASE WHEN e.body->>'status' = 'closed_unpaid'
                  THEN lab.has_closure_receipt(e, t) ELSE false END AS closure_receipt
      FROM lab.events e
      JOIN lab.attempts t ON t.attempt_id = e.attempt_id
      JOIN lab.orders o ON o.order_id = t.order_id
    ), observations AS (
      -- Retransmission can change receipt time, never the payment time of one capture.
      SELECT r.*, first_value(r.occurred_at) OVER (
        PARTITION BY r.attempt_id, r.claim ORDER BY r.received_at, r.event_id COLLATE "C"
      ) AS first_occurrence
      FROM receipts r
    ), messages AS (
      SELECT attempt_id,
             min(received_at) FILTER (WHERE claim = 'paid') AS paid_at,
             min(received_at) FILTER (WHERE claim = 'closed_unpaid') AS close_at,
             min(received_at) FILTER (WHERE outcome = 'review') AS review_at,
             min(received_at) FILTER (WHERE outcome = 'granted') AS grant_at,
             min(received_at) FILTER (
               WHERE occurred_at IS NULL OR (claim = 'closed_unpaid' AND NOT closure_receipt)
                 OR (claim = 'paid' AND occurred_at IS DISTINCT FROM first_occurrence)
             ) AS invalid_at,
             min(received_at) FILTER (
               WHERE outcome = 'review' AND claim IS DISTINCT FROM 'paid'
             ) AS other_review_at,
             min(received_at) FILTER (
               WHERE outcome = 'review' AND claim = 'paid' AND occurred_at IS NOT NULL
             ) AS paid_review_at,
             min(received_at) FILTER (
               WHERE outcome = 'pending' AND claim = 'paid'
             ) AS pending_at
      FROM observations GROUP BY attempt_id
    ), collisions AS (
      -- A reused event ID belongs to the incoming attempt recorded in conflicts.
      SELECT attempt_id, min(received_at) AS conflict_at,
             bool_or(body->>'status' = 'paid') AS claims_payment
      FROM lab.conflicts GROUP BY attempt_id
    ), evidence AS (
      SELECT t.attempt_id, t.order_id, o.student, o.plan, o.amount, o.currency,
             m.paid_at, m.close_at, m.review_at, m.grant_at, m.invalid_at,
             m.other_review_at, m.paid_review_at, m.pending_at, c.conflict_at,
             m.paid_at IS NOT NULL OR coalesce(c.claims_payment, false) AS paid_claim,
             x.event_id IS NOT NULL AS allocated, original.received_at AS allocated_at,
             coalesce(cl.outcome = 'closed' AND cl.closure_receipt
                      AND cl.occurred_at IS NOT NULL, false) AS closed,
             coalesce(
               x.order_id = o.order_id AND x.amount = o.amount AND x.currency = o.currency
               AND x.occurred_at = original.occurred_at AND x.occurred_at = o.paid_at
               AND original.outcome = 'granted' AND original.claim = 'paid'
               AND g.order_id = x.order_id AND g.processed_at >= original.received_at
               AND g.starts_at >= g.processed_at AND g.ends_at > g.starts_at,
               false
             ) AS settled
      FROM lab.attempts t JOIN lab.orders o ON o.order_id = t.order_id
      LEFT JOIN messages m ON m.attempt_id = t.attempt_id
      LEFT JOIN collisions c ON c.attempt_id = t.attempt_id
      LEFT JOIN receipts cl ON cl.event_id = t.closed_event_id AND cl.attempt_id = t.attempt_id
      -- Another attempt can own the grant for this very same order.
      LEFT JOIN lab.allocations x ON (x.provider, x.merchant, x.environment, x.capture)
                                  = (t.provider, t.merchant, t.environment, t.capture)
      LEFT JOIN receipts original
        ON original.event_id = x.event_id AND original.attempt_id = t.attempt_id
      LEFT JOIN lab.grants g ON g.order_id = x.order_id
    ), ranked AS (
      -- Keep the first receipt explaining the highest-priority exception per attempt.
      SELECT DISTINCT ON (a.attempt_id) a.*, cause.kind, cause.reason, cause.received_at
      FROM evidence a
      CROSS JOIN LATERAL (VALUES
        (1, 'conflict', 'event_conflict', a.conflict_at),
        (2, 'conflict', 'receipt_mismatch', a.invalid_at),
        (3, 'conflict', 'disputed_closure', CASE
          WHEN a.review_at IS NOT NULL AND a.paid_at IS NOT NULL
            AND a.close_at IS NOT NULL AND NOT a.closed
          THEN greatest(a.close_at, a.paid_at) END),
        (4, 'conflict', 'settlement_mismatch', CASE
          WHEN (a.allocated OR a.grant_at IS NOT NULL) AND NOT a.settled
            THEN coalesce(a.allocated_at, a.grant_at, a.paid_at, a.review_at)
          WHEN a.allocated THEN a.paid_review_at END),
        (5, 'conflict', 'other_review', a.other_review_at),
        (6, 'ungranted', CASE WHEN a.closed THEN 'after_closure' ELSE 'missing_grant' END,
          CASE WHEN NOT a.allocated THEN a.paid_review_at END),
        (7, 'pending', 'awaiting_application', a.pending_at)
      ) AS cause(priority, kind, reason, received_at)
      WHERE cause.received_at IS NOT NULL
      ORDER BY a.attempt_id, cause.priority
    )
    SELECT attempt_id AS "attemptId", order_id AS "orderId", student, plan,
           amount AS "amountMinor", currency,
           (extract(epoch FROM received_at) * 1000)::double precision AS "receivedAtMs",
           paid_claim AS "paidClaim", settled, kind, reason
    FROM ranked ORDER BY received_at, attempt_id COLLATE "C"
  `;
  return Array.from(rows);
}
