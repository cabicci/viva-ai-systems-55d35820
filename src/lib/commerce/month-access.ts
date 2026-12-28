// Isolated month fixture. Only the trusted server supplies the session and clock.
import type postgres from "postgres";
import { readStatusSnapshot } from "./renewal-snapshot";
import { readSubscriptionStatus, type SubscriptionStatus } from "./renewal-status";

type DB = ReturnType<typeof postgres>;
type Clock = () => number;
type Session = Readonly<{ accountId: string; adult: boolean }>;

function validId(id: unknown): id is string {
  return typeof id === "string" && id.length > 0 && id.length <= 120 &&
    !/\s/u.test(id) && !id.includes("\0");
}

function validSession(session: Session): boolean {
  return session?.adult === true && validId(session.accountId);
}

// The receipt format accepts whole UTC seconds only. Never round back before the start.
function paymentTime(clock: Clock): string | null {
  const ms = clock();
  if (!Number.isSafeInteger(ms) || ms % 1000 !== 0 || Math.abs(ms) > 8_640_000_000_000_000) {
    return null;
  }
  const iso = new Date(ms).toISOString();
  return iso.length === 24 && !iso.startsWith("0000-") ? iso.replace(".000Z", "Z") : null;
}

function personalMonth(db: DB) {
  return db`o.product_id = 'pro' AND o.plan = 'pro' AND o.market = 'EG' AND o.term = 'month'
    AND o.buyer = o.student AND o.amount > 0 AND o.anchor_order_id IS NULL AND o.replaced_by IS NULL`;
}

export function makeMonthAccess(db: DB, clock: Clock) {
  return {
    async start(session: Session, orderId: string): Promise<boolean> {
      if (!validSession(session) || !validId(orderId)) return false;
      const at = paymentTime(clock);
      if (!at) return false;
      const rows = await db<{ started: boolean }[]>`
        WITH owned AS MATERIALIZED (
          SELECT o.order_id, o.student FROM lab.orders o
          WHERE o.order_id = ${orderId} AND o.student = ${session.accountId}
            AND ${personalMonth(db)}
        )
        SELECT a.attempt_id IS NOT NULL AS started
        FROM owned o CROSS JOIN LATERAL lab.start_attempt(
          o.student, o.order_id, ${at}::timestamptz, true
        ) a
      `;
      return rows.length === 1 && rows[0]?.started === true;
    },

    async status(session: Session): Promise<SubscriptionStatus | null> {
      if (!validSession(session)) return null;
      const snapshot = await readStatusSnapshot(db, session.accountId, "pro", "intro", clock);
      return snapshot === null ? null : readSubscriptionStatus(snapshot);
    },
  };
}

// Lab channel only. Its interface is separate from the learner's session.
// The settled order stays readable for an identical replay of the receipt.
export function makeSimulatedReceipt(db: DB, clock: Clock) {
  const source = () => db`
    FROM lab.orders o JOIN lab.attempts t ON t.order_id = o.order_id
    WHERE ${personalMonth(db)} AND t.started_by = o.student AND t.authorized
      AND t.closed_event_id IS NULL AND t.anchor_order_id IS NULL
      AND (t.provider, t.merchant, t.environment) = ('fake', 'merchant1', 'isolated')
  `;

  return {
    async save(orderId: string, eventId: string): Promise<string | null> {
      if (!validId(orderId) || !validId(eventId)) return null;
      const at = paymentTime(clock);
      if (!at) return null;
      const [row] = await db<{ result: string }[]>`
        SELECT lab.save_event(
          ${eventId}, jsonb_build_object(
            'attemptId', t.attempt_id, 'capture', t.capture,
            'amount', o.amount, 'currency', o.currency,
            'occurredAt', ${at}::text, 'status', 'paid'
          ), ${at}::timestamptz, true, t.provider, t.merchant, t.environment
        ) AS result
        ${source()} AND o.order_id = ${orderId} AND t.started_at <= ${at}::timestamptz
      `;
      return row?.result ?? null;
    },

    async apply(eventId: string): Promise<string | null> {
      if (!validId(eventId)) return null;
      const at = paymentTime(clock);
      if (!at) return null;
      const [row] = await db<{ result: string }[]>`
        SELECT lab.apply_event(e.event_id, ${at}::timestamptz) AS result
        FROM lab.events e
        WHERE e.event_id = ${eventId} AND e.body->>'status' = 'paid'
          AND EXISTS (SELECT 1 ${source()} AND t.attempt_id = e.attempt_id)
      `;
      return row?.result ?? null;
    },
  };
}
