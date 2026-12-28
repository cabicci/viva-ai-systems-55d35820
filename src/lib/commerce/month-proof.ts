// Server-only month lab. No caller supplies an order, quote, amount or grant.
import type postgres from "postgres";
import { readPersonalCoverage } from "./personal-coverage";
import { readPlanReturn } from "./plan-return";
import { readStatusSnapshot } from "./renewal-snapshot";
import { readSubscriptionStatus } from "./renewal-status";

type Database = ReturnType<typeof postgres>;
type Session = Readonly<{ accountId: string; adult: boolean }>;
type Phase = "pending_estimate" | "continue" | "wait" | "paid" | "waived" | "price";
type Origin = "paid" | "waived" | "renewal";
type Purchase = "first" | "again" | "replace" | "pending" | "stop_required" | "review";

type Amounts = {
  originalMinor: number;
  discountMinor: number;
  amountMinor: number;
  currency: "EGP";
  invitation: boolean;
};

export type MonthProof = {
  asOfMs: number;
  covered: boolean;
  accessUntilMs: number | null;
  lastCompletedId: string | null;
  purchase: Purchase;
  orderUnderReview: boolean;
  needsConsent: null | {
    issue: "changed" | "missing"; anchorOrderId: string; lastSeq: number; consentSeq: number | null;
  };
  stopAnchor: null | {
    anchorOrderId: string; lastSeq: number; consentSeq: number | null; reservationAtMs: number | null;
  };
  stoppedReservationAtMs: number | null;
  access: null | (Amounts & {
    orderId: string;
    origin: Origin;
    startsAtMs: number;
    endsAtMs: number;
  });
  order: null | (Amounts & {
    orderId: string;
    quoteId: string;
    phase: Phase;
    origin: Origin | null;
    couponCode: string | null;
    closedRenewal: boolean;
    simulationAttemptId: string | null;
    startsAtMs: number | null;
    endsAtMs: number | null;
  });
  renewalBlocked: boolean;
  renewal: null | {
    enabled: boolean;
    amountMinor: number;
    currency: "EGP";
    dueAtMs: number;
    canStop: boolean;
    anchorOrderId: string;
    lastSeq: number;
    consentSeq: number;
  };
};

type Evidence = {
  order_id: string;
  quote_id: string;
  previous_paid_id: string | null;
  original_minor: number;
  amount: number;
  coupon_code: string | null;
  invitation: boolean;
  valid: boolean | null;
  origin: Origin | null;
  phase: "pending_estimate" | "continue" | "wait" | "price" | "retired" | null;
  within_deadline: boolean;
  unresolved: boolean;
  anchor_order_id: string | null;
  replaced_by: string | null;
  attempt_id: string | null;
  started_at: Date | null;
  problem_at: Date | null;
  needs_review: boolean | null;
  safe_closure: boolean;
  starts_at: Date | null;
  ends_at: Date | null;
  last_grant_id: string | null;
};

type Snapshot = NonNullable<Awaited<ReturnType<typeof readStatusSnapshot>>>;
type Decision = NonNullable<Awaited<ReturnType<typeof readPlanReturn>>>;

// Both existing readers use only begin(mode, callback). Give their callbacks
// the caller's transaction. No new connection, isolation change or second clock.
function boundReaders(tx: postgres.TransactionSql, failure: () => void): Database {
  return {
    async begin<T>(mode: string, read: (sql: postgres.TransactionSql) => Promise<T>) {
      if (mode !== "isolation level repeatable read, read only") throw Error("UNEXPECTED_READ_MODE");
      try {
        return await read(tx);
      } catch (error) {
        // readPlanReturn also returns null for bad chains. A failed read is different.
        failure();
        throw error;
      }
    },
  } as unknown as Database;
}

// The allocated receipt proves the paid period. Join exactly that receipt,
// never all the signals for the attempt. Other signals can still block checkout.
async function evidence(tx: postgres.TransactionSql, owner: string, now: number) {
  const at = new Date(now);
  return tx<Evidence[]>`
    SELECT o.order_id, o.quote_id, o.previous_paid_id, o.original_minor, o.amount,
           b.code AS coupon_code, i.reference IS NOT NULL AS invitation,
           o.anchor_order_id, o.replaced_by, t.attempt_id, t.started_at, disputed.problem_at,
           (disputed.problem_at IS NOT NULL OR
             (o.completed_at IS NULL AND o.replaced_by IS NULL AND t.attempt_id IS NOT NULL
              AND t.authorized AND t.started_by = o.student AND t.started_at <= ${at}::timestamptz
              AND (o.anchor_order_id IS NOT NULL OR EXISTS (
                SELECT 1 FROM lab.events declined WHERE declined.attempt_id = t.attempt_id
                  AND declined.outcome = 'failed' AND declined.received_at <= ${at}::timestamptz
              ) OR (${now}::bigint >= o.retry_until_ms AND e.event_id IS NULL))))
             AS needs_review,
           lab.can_release_coupon(o, ${at}::timestamptz) AS safe_closure,
           (SELECT order_id FROM lab.last_grant(${owner}, 'pro')) AS last_grant_id,
           ${now}::bigint < o.retry_until_ms AS within_deadline,
           (o.buyer = ${owner} AND o.student = o.buyer
            AND (o.product_id, o.plan, o.market, o.term, o.currency)
              = ('pro', 'pro', 'EG', 'month', 'EGP')
            AND EXISTS (SELECT 1 FROM lab.plan_lessons WHERE plan = o.plan AND lesson = 'intro')
            AND o.revision > 0 AND o.issued_at_ms BETWEEN -8640000000000000 AND o.accepted_at_ms
            AND o.accepted_at_ms < o.expires_at_ms AND o.accepted_at_ms <= ${now}::bigint
            AND (o.previous_paid_id IS NULL OR
                 extract(epoch FROM prior.processed_at) * 1000 <= o.accepted_at_ms)
            AND to_jsonb(q) = to_jsonb(o) - ARRAY['order_id','accepted_at_ms','retry_until_ms',
              'replaced_by','previous_paid_id','paid_at','completed_at','anchor_order_id','consent_seq']
            AND CASE WHEN o.anchor_order_id IS NOT NULL THEN
              b.quote_id IS NULL AND r.order_id IS NULL AND lab.renewal_link_matches(o.order_id)
            ELSE
              o.consent_seq IS NULL AND o.retry_until_ms = o.accepted_at_ms + 60000
              AND o.quote_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
              AND CASE WHEN o.amount = o.original_minor THEN
                b.quote_id IS NULL AND r.order_id IS NULL
                AND o.expires_at_ms = o.issued_at_ms + 180000
              ELSE
                b.revision > 0 AND b.student = o.student
                AND b.discount_minor = o.original_minor - o.amount
                AND b.starts_at_ms <= o.issued_at_ms
                AND o.expires_at_ms = least(o.issued_at_ms + 180000, b.ends_at_ms)
                AND (r.quote_id, r.code, r.student) = (o.quote_id, b.code, o.student)
                AND (i.reference IS NULL OR (i.student = o.student AND o.amount = 0))
                AND CASE WHEN o.completed_at IS NOT NULL THEN
                     x.state = 'redeemed' AND x.recorded_at = o.completed_at
                   WHEN o.replaced_by IS NOT NULL THEN x.state = 'released'
                   ELSE x.order_id IS NULL OR (x.state = 'released'
                        AND x.recorded_at <= ${at}::timestamptz AND t.attempt_id IS NULL) END
              END
            END
           ) AS valid,
           EXISTS (
             SELECT 1 FROM lab.attempts hit JOIN lab.events extra USING (attempt_id)
             WHERE hit.order_id = o.order_id AND extra.outcome IN ('pending','review')
               AND extra.event_id IS DISTINCT FROM e.event_id
           ) AS unresolved,
           CASE WHEN o.completed_at IS NOT NULL AND o.replaced_by IS NULL
                  AND g.processed_at <= ${at}::timestamptz
                  AND date_trunc('milliseconds', g.starts_at) = g.starts_at
                  AND date_trunc('milliseconds', g.ends_at) = g.ends_at
                  AND (g.starts_at, g.ends_at, g.chain_anchor, g.chain_months)
                    = (p.starts_at, p.ends_at, p.chain_anchor, p.chain_months)
                  AND NOT EXISTS (
                    SELECT 1 FROM lab.conflicts c WHERE c.event_id = a.event_id
                      AND c.attempt_id = t.attempt_id AND c.body IS DISTINCT FROM e.body
                      -- A later transient decline is a payment dispute. It cannot
                      -- erase this independently proved manual or renewal grant.
                      AND (c.received_at >= e.received_at
                        AND c.body->>'status' = 'failed'
                        AND lab.verified_receipt_time(
                          ROW(c.event_id,c.attempt_id,c.body,c.received_at,'failed')::lab.events,
                          t, o
                        ) IS NOT NULL) IS NOT TRUE
                  )
             THEN CASE
               WHEN o.anchor_order_id IS NOT NULL AND lab.renewal_grant_proven(o.order_id)
                 THEN 'renewal'
               WHEN o.anchor_order_id IS NULL AND o.amount = 0 AND o.paid_at IS NULL
                 AND g.processed_at = o.completed_at AND lab.has_exemption(o.order_id)
                 THEN 'waived'
               WHEN o.anchor_order_id IS NULL AND o.amount > 0 AND o.paid_at = o.completed_at
                 AND sig.authorized AND sig.paid AND e.outcome = 'granted'
                 AND g.processed_at >= e.received_at AND a.event_id = e.event_id
                 AND (a.provider, a.merchant, a.environment, a.capture)
                   = (t.provider, t.merchant, t.environment, t.capture)
                 AND (a.amount, a.currency, a.occurred_at) = (o.amount, o.currency, o.paid_at)
                 AND a.occurred_at = lab.verified_receipt_time(e, t, o)
                 THEN 'paid'
             END
           END AS origin,
           CASE WHEN o.completed_at IS NULL AND o.paid_at IS NULL AND o.amount > 0
                AND g.order_id IS NULL AND a.order_id IS NULL AND history.closed
             THEN CASE
               WHEN o.replaced_by IS NOT NULL AND t.attempt_id IS NULL
                 AND (o.anchor_order_id IS NULL OR lab.renewal_closure_proven(o.order_id))
                 THEN 'retired'
               WHEN o.replaced_by IS NULL AND o.anchor_order_id IS NOT NULL AND t.attempt_id IS NULL
                 AND lab.renewal_closure_proven(o.order_id)
                 AND EXISTS (
                   SELECT 1 FROM lab.renewal_dispatches d
                   JOIN lab.renewal_agreements ag ON ag.anchor_order_id = d.anchor_order_id
                   CROSS JOIN LATERAL lab.order_action(o.student, o.order_id, ${at}::timestamptz) act
                   WHERE d.order_id = o.order_id AND d.anchor_order_id = o.anchor_order_id
                     AND ag.student = o.student AND ag.plan = o.plan AND ag.lesson = 'intro'
                     AND ag.superseded_by IS NULL AND ag.attempt_at_ms IS NULL
                     AND lab.renewal_cycle_state(d.anchor_order_id, d.due_at_ms) = 'closed'
                     AND act.current_id = o.order_id AND act.action = 'price'
                     AND NOT act.under_review AND NOT act.covered
                 ) THEN 'price'
               WHEN o.replaced_by IS NULL AND o.anchor_order_id IS NULL THEN CASE
                 WHEN t.attempt_id IS NULL AND lab.can_release_coupon(o, ${at}::timestamptz)
                   THEN 'price'
                 WHEN t.attempt_id IS NULL AND x.order_id IS NULL AND ${now}::bigint < o.retry_until_ms
                   THEN 'pending_estimate'
                 WHEN sig.authorized AND NOT EXISTS (
                   SELECT 1 FROM lab.events extra WHERE extra.attempt_id = t.attempt_id
                     AND extra.event_id IS DISTINCT FROM e.event_id
                 ) THEN CASE
                   WHEN e.event_id IS NULL THEN 'continue'
                   WHEN sig.paid AND e.outcome = 'pending' THEN 'wait' END
               END
             END
           END AS phase,
           CASE WHEN t.attempt_id IS NULL AND o.completed_at IS NULL
                THEN p.starts_at ELSE g.starts_at END AS starts_at,
           CASE WHEN t.attempt_id IS NULL AND o.completed_at IS NULL
                THEN p.ends_at ELSE g.ends_at END AS ends_at
    FROM lab.orders o
    LEFT JOIN lab.quotes q ON q.quote_id = o.quote_id
    LEFT JOIN lab.coupon_quotes b ON b.quote_id = o.quote_id
    LEFT JOIN lab.invitations i ON i.code = b.code
    LEFT JOIN lab.coupon_reservations r ON r.order_id = o.order_id
    LEFT JOIN lab.coupon_outcomes x ON x.order_id = o.order_id
    LEFT JOIN lab.allocations a ON a.order_id = o.order_id
    LEFT JOIN lab.attempts t ON t.order_id = o.order_id AND t.closed_event_id IS NULL
    LEFT JOIN lab.events e ON e.attempt_id = t.attempt_id
      AND e.event_id = coalesce(a.event_id, 'receipt-' || o.order_id)
    LEFT JOIN lab.grants g ON g.order_id = o.order_id
    LEFT JOIN lab.grants prior ON prior.order_id = o.previous_paid_id
    LEFT JOIN LATERAL lab.grant_period(
      prior.ends_at, prior.chain_anchor, prior.chain_months, o.term,
      coalesce(o.completed_at, ${at}::timestamptz), coalesce(g.processed_at, ${at}::timestamptz)
    ) p ON true
    CROSS JOIN LATERAL (
      SELECT t.started_by = o.student AND t.authorized
        AND t.anchor_order_id IS NULL AND t.consent_seq IS NULL
        AND (t.provider, t.merchant, t.environment) = ('fake','merchant1','isolated')
        AND t.started_at <= ${at}::timestamptz
        AND date_trunc('milliseconds', t.started_at) = t.started_at
        AND extract(epoch FROM t.started_at) * 1000 >= o.accepted_at_ms
        AND extract(epoch FROM t.started_at) * 1000 < o.retry_until_ms AS authorized,
        e.event_id = 'receipt-' || o.order_id AND e.body->>'status' = 'paid'
        AND e.received_at <= ${at}::timestamptz
        AND lab.verified_receipt_time(e, t, o) IS NOT NULL AS paid
    ) sig
    CROSS JOIN LATERAL (
      SELECT NOT EXISTS (
        SELECT 1 FROM lab.attempts c
        LEFT JOIN lab.events h ON h.attempt_id = c.attempt_id AND h.event_id = c.closed_event_id
        WHERE c.order_id = o.order_id AND c.closed_event_id IS NOT NULL AND (
          h.event_id IS NULL OR h.outcome <> 'closed' OR h.received_at > ${at}::timestamptz
          OR h.body->>'status' IS DISTINCT FROM 'closed_unpaid'
          OR lab.has_closure_receipt(h, c) IS NOT TRUE OR lab.verified_receipt_time(h, c, o) IS NULL
        )
      ) AS closed
    ) history
    CROSS JOIN LATERAL (
      SELECT min(issues.received_at) AS problem_at FROM (
        SELECT ev.received_at FROM lab.attempts hit JOIN lab.events ev USING (attempt_id)
        WHERE hit.order_id = o.order_id AND (ev.outcome = 'review'
          OR (ev.outcome = 'pending' AND (ev.event_id IS DISTINCT FROM e.event_id
              OR sig.paid IS NOT TRUE OR o.anchor_order_id IS NOT NULL)))
        UNION ALL
        SELECT c.received_at FROM lab.attempts hit JOIN lab.conflicts c USING (attempt_id)
        WHERE hit.order_id = o.order_id
      ) issues WHERE issues.received_at <= ${at}::timestamptz
    ) disputed
    WHERE o.plan = 'pro' AND (o.student = ${owner} OR o.buyer = ${owner})
  `;
}

function amounts(row: Evidence): Amounts {
  return {
    originalMinor: row.original_minor, amountMinor: row.amount,
    discountMinor: row.original_minor - row.amount, currency: "EGP", invitation: row.invitation,
  };
}

function valid(row: Evidence) {
  return row.valid === true && Number.isSafeInteger(row.amount) &&
    Number.isSafeInteger(row.original_minor) && row.original_minor > 0 &&
    row.amount >= 0 && row.amount <= row.original_minor;
}

// This projection does not depend on the retry clock, the latest purchase,
// consent or a pending payment. One unsupported period cannot extend a lesson.
function accessEvidence(rows: Evidence[], owner: string, now: number) {
  const scope = { studentId: owner, planId: "pro", lessonScope: "intro" };
  const periods: NonNullable<MonthProof["access"]>[] = [];
  for (const row of rows) {
    if (!valid(row) || !row.origin || !row.starts_at || !row.ends_at) continue;
    const startsAtMs = row.starts_at.getTime();
    const endsAtMs = row.ends_at.getTime();
    if (!Number.isSafeInteger(startsAtMs) || !Number.isSafeInteger(endsAtMs) ||
        startsAtMs >= endsAtMs) continue;
    periods.push({
      ...amounts(row), orderId: row.order_id, origin: row.origin, startsAtMs, endsAtMs,
    });
  }
  const balance = readPersonalCoverage(scope, periods.map((p) => ({
    ...scope, grantId: p.orderId, startsAtMs: p.startsAtMs, endsAtMs: p.endsAtMs,
    status: "valid" as const,
  })), now);
  const active = periods.find((p) => p.startsAtMs <= now && now < p.endsAtMs);
  const access = balance.covered && !balance.needsReview && active ? active : null;
  return {
    access, covered: access !== null, accessUntilMs: access ? balance.accessUntilMs : null,
  };
}

function selectOrder(rows: Evidence[], decision: Decision, reservation = false) {
  const first = rows[0];
  if (!first) return null;
  const lastCompletedId = first.last_grant_id;
  // The plan reader intentionally hides an automatic order from the manual
  // open-order field. Recover only the single proved closure, never a live charge.
  const closed = rows.filter((r) => r.anchor_order_id !== null && r.phase === "price");
  let open = decision.open;
  if (closed.length) {
    const row = closed[0];
    if (closed.length !== 1 || !row || open || decision.action !== "price" ||
        decision.covered || !lastCompletedId || row.previous_paid_id !== lastCompletedId ||
        row.coupon_code !== null || (!row.within_deadline && !row.safe_closure)) return null;
    open = { orderId: row.order_id, quoteId: row.quote_id };
  }
  const current = open?.orderId ?? lastCompletedId;
  const seen = new Set<string>();
  for (const row of rows) {
    if (!valid(row) || row.unresolved || seen.has(row.order_id) ||
        row.last_grant_id !== lastCompletedId) return null;
    seen.add(row.order_id);
    if (row.origin || row.phase === "retired") {
      if (row.order_id === open?.orderId) return null;
    } else if (!open || row.order_id !== open.orderId ||
               row.quote_id !== open.quoteId || row.previous_paid_id !== lastCompletedId ||
               (row.phase === "pending_estimate" ? "pay" : row.phase) !== decision.action) return null;
  }
  const row = rows.find((r) => r.order_id === current);
  if (!row || (!open && decision.action !== (reservation ? "wait" : "none")) ||
      (lastCompletedId !== null && !rows.some((r) => r.order_id === lastCompletedId && r.origin))) {
    return null;
  }
  return selectedRow(row, lastCompletedId);
}

function selectedRow(row: Evidence, lastCompletedId: string | null) {
  if (row.phase === "retired") return null;
  const phase = row.origin === "renewal" ? "paid" : row.origin ?? row.phase;
  if (!phase) return null;
  const dated = !!row.origin || phase === "pending_estimate";
  const startsAtMs = dated && row.starts_at ? row.starts_at.getTime() : null;
  const endsAtMs = dated && row.ends_at ? row.ends_at.getTime() : null;
  if (dated && (startsAtMs === null || endsAtMs === null || !Number.isSafeInteger(startsAtMs) ||
      !Number.isSafeInteger(endsAtMs) || endsAtMs <= startsAtMs)) return null;
  const order: NonNullable<MonthProof["order"]> = {
    ...amounts(row), orderId: row.order_id, quoteId: row.quote_id, origin: row.origin,
    couponCode: row.coupon_code, phase, startsAtMs, endsAtMs,
    closedRenewal: row.anchor_order_id !== null && phase === "price",
    simulationAttemptId: row.anchor_order_id === null &&
      (phase === "continue" || phase === "wait" || phase === "paid") ? row.attempt_id : null,
  };
  return { order, lastCompletedId, withinDeadline: row.within_deadline };
}

// Keep only the already-started manual successor of a disputed retired
// checkout. A saved earlier dispute would have blocked guard_start under the
// same plan lock, even for equal clock readings. This never authorizes a start.
async function existingAttempt(
  tx: postgres.TransactionSql,
  owner: string,
  rows: Evidence[],
  review: MonthProof,
): Promise<MonthProof> {
  const disputed = rows.filter((r) => r.problem_at !== null);
  const old = disputed[0];
  if (disputed.length !== 1 || !old?.problem_at || old.phase !== "retired" ||
      !old.anchor_order_id || !old.replaced_by || !valid(old)) return review;
  const next = rows.find((r) => r.order_id === old.replaced_by);
  if (!next || !valid(next) || next.replaced_by !== null || next.anchor_order_id !== null ||
      !next.attempt_id || !next.started_at || next.started_at.getTime() > old.problem_at.getTime() ||
      next.previous_paid_id !== old.previous_paid_id || next.unresolved ||
      (next.origin === "paid" ? next.last_grant_id !== next.order_id :
       (next.previous_paid_id !== next.last_grant_id ||
        (next.phase !== "continue" && next.phase !== "wait")))) return review;
  if (rows.some((r) => r !== old && r !== next &&
      (!valid(r) || r.unresolved || (!r.origin && r.phase !== "retired")))) return review;
  // A minimum arrival time cannot prove that every signal is safe. Check the
  // entire slot, skipping only the dispatch of this proved unpaid closure.
  const [proof] = await tx<{ ok: boolean }[]>`
    WITH signals AS (
      SELECT event_id, attempt_id, body, received_at, outcome FROM lab.events
      WHERE outcome IN ('pending', 'review')
      UNION ALL
      SELECT event_id, attempt_id, body, received_at, 'conflict' FROM lab.conflicts
    )
    SELECT true AS ok
    FROM lab.renewal_dispatches d
    JOIN lab.attempts live ON live.order_id = ${next.order_id}
      AND live.attempt_id = ${next.attempt_id} AND live.closed_event_id IS NULL
    JOIN lab.orders item ON item.student = d.student AND item.plan = d.plan
    JOIN lab.attempts hit ON hit.order_id = item.order_id
    JOIN signals s ON s.attempt_id = hit.attempt_id
    WHERE d.order_id = ${old.order_id} AND d.anchor_order_id = ${old.anchor_order_id}
      AND d.student = ${owner} AND d.plan = 'pro'
      AND lab.renewal_history_clear(d.student, d.plan, d.due_at_ms)
    GROUP BY d.order_id
    HAVING bool_or(hit.attempt_id = d.attempt_id)
      AND bool_and((
        s.received_at BETWEEN live.started_at AND ${new Date(review.asOfMs)}::timestamptz
        AND s.body->>'status' = 'paid'
        AND lab.verified_receipt_time(
          ROW(s.event_id,s.attempt_id,s.body,s.received_at,s.outcome)::lab.events, hit, item
        ) IS NOT NULL
        AND (hit.attempt_id = d.attempt_id OR (
          ${next.phase === "wait"}::boolean AND hit.attempt_id = live.attempt_id
          AND s.outcome = 'pending' AND s.event_id = 'receipt-' || live.order_id
        ))
      ) IS TRUE)
  `;
  if (proof?.ok !== true) return review;
  const selected = selectedRow(next, next.last_grant_id);
  if (!selected?.order.simulationAttemptId) return review;
  return { ...review, order: selected.order, lastCompletedId: selected.lastCompletedId };
}

type Renewal = Pick<MonthProof, "renewal" | "renewalBlocked" | "stopAnchor" |
  "needsConsent" | "stoppedReservationAtMs">;

async function renewalEvidence(
  tx: postgres.TransactionSql,
  snapshot: Snapshot,
  status: NonNullable<ReturnType<typeof readSubscriptionStatus>>,
  pending: boolean,
): Promise<Renewal> {
  const none: Renewal = {
    renewal: null, renewalBlocked: false, stopAnchor: null,
    needsConsent: null, stoppedReservationAtMs: null,
  };
  const blocked = { ...none, renewalBlocked: true };
  const a = snapshot.agreement;
  if (!a) return none;
  if (status.renewal.mayHaveCharged || a.sent !== "no") return blocked;
  const due = status.lesson.untilMs;
  const rows = await tx<{
    amount: number | null; last_seq: number; consent_seq: number | null; matches: boolean | null;
    issue: string; continuous: boolean;
  }[]>`
    SELECT ag.last_seq, c.consent_seq, f.amount, lab.renewal_consent_status(ag) AS issue,
           lab.renewal_period_matches(
             ag, coalesce(c.consented_at_ms, ag.anchor_ms), ${due}::bigint, false
           ) AS continuous,
           c.consented_at_ms <= ${snapshot.asOfMs}::bigint
           AND f.buyer = ag.student AND f.student = ag.student
           AND (f.product_id, f.plan, f.market, f.term, f.currency) = ('pro','pro','EG','month','EGP')
           AND lab.renewal_consent_status(ag) = 'valid'
           AND lab.renewal_period_matches(ag, c.consented_at_ms, ${due}::bigint, false) AS matches
    FROM lab.renewal_agreements ag
    LEFT JOIN LATERAL lab.latest_renewal_consent(ag.anchor_order_id) c ON true
    LEFT JOIN lab.renewal_offers f ON f.quote_id = c.consent_quote_id
    WHERE ag.anchor_order_id = ${a.anchorOrderId} AND ag.student = ${snapshot.ownerStudentId}
      AND ag.plan = 'pro' AND ag.lesson = 'intro' AND ag.superseded_by IS NULL
      AND ag.enabled = ${a.enabled}
      AND ag.attempt_at_ms IS NOT DISTINCT FROM ${a.attemptAtMs}::bigint
      AND lab.renewal_history_clear(ag.student, ag.plan, ag.attempt_at_ms)
      AND (ag.attempt_at_ms IS NULL OR (
        ag.attempt_at_ms <= ${snapshot.asOfMs}::bigint
        AND EXISTS (
          SELECT 1 FROM lab.renewal_reservations r
          WHERE (r.anchor_order_id, r.student, r.plan, r.due_at_ms)
              = (ag.anchor_order_id, ag.student, ag.plan, ag.attempt_at_ms)
        )
        AND NOT EXISTS (
          SELECT 1 FROM lab.renewal_dispatches d
          WHERE (d.student,d.plan,d.due_at_ms) = (ag.student,ag.plan,ag.attempt_at_ms)
        )
        AND lab.renewal_cycle_state(ag.anchor_order_id,ag.attempt_at_ms)
            = CASE WHEN ag.enabled THEN 'reserved' ELSE 'stopped' END
        AND (ag.enabled OR EXISTS (
          SELECT 1 FROM lab.renewal_commands cmd WHERE cmd.anchor_order_id = ag.anchor_order_id
            AND cmd.seq = ag.last_seq AND cmd.kind = 'stop'
        ))
      ))
  `;
  const row = rows[0];
  if (rows.length !== 1 || !row || !Number.isSafeInteger(row.last_seq) || row.last_seq < 0 ||
      (row.consent_seq !== null && (!Number.isSafeInteger(row.consent_seq) || row.consent_seq < 1))) {
    return blocked;
  }
  const identity = {
    anchorOrderId: a.anchorOrderId, lastSeq: row.last_seq, consentSeq: row.consent_seq,
  };
  if (a.attemptAtMs !== null) {
    if (!a.enabled) return { ...none, stoppedReservationAtMs: a.attemptAtMs };
    if (due !== null || pending || !status.renewal.canStopReservation) return blocked;
    return { ...blocked, stopAnchor: { ...identity, reservationAtMs: a.attemptAtMs } };
  }
  // A stopped agreement after a gap cannot be projected onto the new purchase.
  // For an enabled one, offer a stop without inventing a price or a due date.
  if (due === null) {
    if (!a.enabled) return none;
    if (pending || status.renewal.state !== "ended") return blocked;
    return { ...blocked, stopAnchor: { ...identity, reservationAtMs: null } };
  }
  // An unconsented renewal does not price or block a separate current-month
  // extension. Mirror the exact reason and command/consent revisions at acceptance.
  const issue = status.renewal.consentIssue;
  if (!pending && a.enabled && status.renewal.state === "needs_consent" && row.continuous &&
      (issue === "changed" || issue === "missing") && issue === a.consent && issue === row.issue &&
      (issue === "missing") === (row.consent_seq === null)) {
    return { ...none, needsConsent: { ...identity, issue } };
  }
  if (!row.matches || a.consent !== "valid" ||
      row.consent_seq === null || row.amount === null || !Number.isSafeInteger(row.amount) ||
      row.amount <= 0 || (a.enabled
        ? status.renewal.state !== "on" || status.renewal.dueAtMs !== due
        : status.renewal.state !== "stopped")) return a.enabled ? blocked : none;
  return {
    ...none,
    renewal: {
      enabled: a.enabled, amountMinor: row.amount, currency: "EGP", dueAtMs: due,
      canStop: a.enabled && !pending, anchorOrderId: a.anchorOrderId,
      lastSeq: row.last_seq, consentSeq: row.consent_seq,
    },
  };
}

// Same transaction for the lesson and the independent checkout decision.
// During confirmation the caller already owns the student's plan lock.
export async function readMonthProofIn(
  tx: postgres.TransactionSql,
  session: Session,
  asOfMs: number,
): Promise<MonthProof | null> {
  const owner = session?.accountId;
  if (arguments.length !== 3 || session?.adult !== true || typeof owner !== "string" ||
      !owner || owner.length > 120 || /[\s\0]/u.test(owner) ||
      !Number.isSafeInteger(asOfMs) || !Number.isFinite(new Date(asOfMs).getTime())) return null;

  const rows = await evidence(tx, owner, asOfMs);
  const review: MonthProof = {
    asOfMs, ...accessEvidence(rows, owner, asOfMs), purchase: "review",
    order: null, lastCompletedId: null, renewal: null, stopAnchor: null, renewalBlocked: true,
    orderUnderReview: rows.some((r) => valid(r) && r.needs_review === true),
    needsConsent: null, stoppedReservationAtMs: null,
  };
  let failed = false;
  const readers = boundReaders(tx, () => { failed = true; });
  const decision = await readPlanReturn(
    readers, { accountId: owner, adult: true }, "pro", () => asOfMs,
  );
  if (failed) return null;
  if (!decision) return review;
  if (review.orderUnderReview && (decision.action === "review" || decision.action === "wait")) {
    return existingAttempt(tx, owner, rows, review);
  }
  if (decision.action === "review") return review;
  const snapshot = await readStatusSnapshot(readers, owner, "pro", "intro", () => asOfMs);
  if (!snapshot?.complete || snapshot.underReview) return review;
  const status = readSubscriptionStatus(snapshot);
  if (!status || status.lesson.review || status.lesson.open !== review.covered ||
      status.lesson.untilMs !== review.accessUntilMs || decision.covered !== review.covered ||
      decision.accessUntilMs !== review.accessUntilMs) return review;
  if (!rows.length) {
    if (decision.action !== "empty" || snapshot.agreement || snapshot.paymentOpen) return review;
    return { ...review, purchase: "first", renewalBlocked: false };
  }

  // A reserved, unsent renewal has no checkout. It is the only wait
  // without an open order for which the agreement can supply a stop here.
  const reservation = status.renewal.canStopReservation === true &&
    !snapshot.paymentOpen && decision.action === "wait" && !decision.open && !review.covered;
  const selected = selectOrder(rows, decision, reservation);
  if (!selected) return review;
  const { order, lastCompletedId } = selected;
  const charging = order.phase === "continue" || order.phase === "wait";
  if (snapshot.paymentOpen !== charging ||
      (order.origin && review.covered && order.endsAtMs !== review.accessUntilMs)) return review;
  const pending = order.origin === null && order.phase !== "price";
  const renewal = await renewalEvidence(tx, snapshot, status, pending);
  const result = { ...review, ...renewal, order, lastCompletedId };
  if (reservation && !renewal.stopAnchor) return review;
  if (pending) {
    // An unconfirmed start past the deadline allows only the existing
    // simulator to deliver its receipt. Never start or replace it here.
    if (order.phase === "continue" && !selected.withinDeadline) {
      return { ...review, order, lastCompletedId };
    }
    return { ...result, purchase: "pending" };
  }
  if (renewal.stopAnchor) return { ...result, purchase: "stop_required" };
  if (order.closedRenewal && selected.withinDeadline) return review;
  // A renewal that cannot be priced must not erase a confirmed purchase.
  if (renewal.renewalBlocked) return order.origin ? result : review;
  return { ...result, purchase: order.phase === "price" ? "replace" : "again" };
}

export async function readMonthProof(
  db: Database,
  session: Session,
  clock: () => number,
): Promise<MonthProof | null> {
  if (arguments.length !== 3 || session?.adult !== true) return null;
  try {
    return await db.begin("isolation level repeatable read, read only", async (tx) =>
      readMonthProofIn(tx, session, clock()));
  } catch {
    return null;
  }
}
