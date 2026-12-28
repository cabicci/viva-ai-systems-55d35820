// Server-only replacement for an isolated, conclusively unpaid renewal.
import type postgres from "postgres";
import {
  estimatePersonalOrder, replacePersonalOrder, type EstimateResult, type OrderStore,
} from "./personal-order";
import { quoteDecision } from "./quote-decision";
import { makeOrderStore } from "./personal-order-store";

type Session = Readonly<{ accountId: string; adult: boolean }>;
type Offer = {
  code: string;
  renewalEnabled: boolean;
  estimate: Extract<EstimateResult, { kind: "estimate" }>;
};
type Binding = {
  quote_id: string;
  closed_order_id: string;
  previous_paid_id: string;
};

function validId(id: unknown): id is string {
  return typeof id === "string" && id.length > 0 && id.length <= 120 &&
    !/\s/u.test(id) && !id.includes("\0");
}

export function makeClosedOffer(db: ReturnType<typeof postgres>, clock: () => number) {
  const store = makeOrderStore(db, clock, (accepted) => accepted + 60_000);

  async function request(session: Session, planId: string): Promise<Offer | null> {
    const owner = session?.accountId;
    if (arguments.length !== 2 || session?.adult !== true || !validId(owner) || !validId(planId)) {
      return null;
    }

    const issued = await db.begin("isolation level read committed", async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtext(${owner}), hashtext(${planId}))`;
      const candidates = await tx<{
        order_id: string; previous_paid_id: string; enabled: boolean;
        amount: number; currency: string; market: string;
      }[]>`
        SELECT o.order_id, o.previous_paid_id, a.enabled, t.amount, t.currency, t.market
        FROM lab.orders o
        JOIN lab.renewal_dispatches d ON d.order_id = o.order_id
        JOIN lab.renewal_agreements a ON a.anchor_order_id = d.anchor_order_id
        JOIN lab.terms t ON (t.product_id, t.market, t.term) = (o.product_id, o.market, o.term)
        WHERE o.buyer = ${owner} AND o.student = ${owner} AND o.plan = ${planId}
          AND o.replaced_by IS NULL AND o.paid_at IS NULL AND o.anchor_order_id = d.anchor_order_id
          AND a.superseded_by IS NULL AND t.plan = o.plan AND t.revision > 0 AND t.amount > 0
        FOR UPDATE OF o FOR SHARE OF t`;
      const target = candidates[0];
      if (candidates.length !== 1 || !target ||
          (target.market !== "EG" && target.market !== "INTL") ||
          quoteDecision({
            original_minor: target.amount, final_minor: target.amount, currency: target.currency,
          }, "subscription", target.market) !== "collect") return null;
      const now = clock();
      if (!Number.isSafeInteger(now) || Math.abs(now) > 8_640_000_000_000_000 - 180_000) return null;

      // Check the committed closure, not merely an elapsed deadline or an absent attempt.
      const [quote] = await tx<{ quote_id: string }[]>`
        INSERT INTO lab.quotes (
          product_id, plan, market, term, revision, currency, amount, quote_id,
          buyer, student, expires_at_ms, original_minor, issued_at_ms
        )
        SELECT t.product_id, t.plan, t.market, t.term, t.revision, t.currency, t.amount,
               gen_random_uuid()::text, o.buyer, o.student, ${now + 180_000}, t.amount, ${now}
        FROM lab.orders o
        JOIN lab.terms t ON (t.product_id, t.market, t.term) = (o.product_id, o.market, o.term)
        JOIN lab.renewal_dispatches d ON d.order_id = o.order_id
        JOIN lab.attempts p ON p.attempt_id = d.attempt_id
        JOIN lab.events e ON e.event_id = p.closed_event_id
        CROSS JOIN LATERAL lab.order_action(o.student, o.order_id, ${new Date(now)}::timestamptz) x
        WHERE o.order_id = ${target.order_id} AND o.student = ${owner} AND o.plan = ${planId}
          AND o.replaced_by IS NULL AND o.paid_at IS NULL AND e.received_at <= ${new Date(now)}
          AND lab.renewal_cycle_state(d.anchor_order_id, d.due_at_ms) = 'closed'
          AND x.current_id = o.order_id AND x.action = 'price' AND NOT x.under_review
          AND o.previous_paid_id = (SELECT g.order_id FROM lab.last_grant(o.student, o.plan) g)
        RETURNING quote_id`;
      if (!quote) return null;
      const [binding] = await tx<{ code: string }[]>`
        INSERT INTO lab.closed_offers (
          quote_id, student, plan, closed_order_id, previous_paid_id, renewal_enabled
        ) VALUES (
          ${quote.quote_id}, ${owner}, ${planId}, ${target.order_id},
          ${target.previous_paid_id}, ${target.enabled}
        ) RETURNING code`;
      if (!binding) throw new Error("OFFER_NOT_SAVED");
      return { order_id: target.order_id, enabled: target.enabled, code: binding.code, quote_id: quote.quote_id };
    });
    if (!issued) return null;

    const estimate = await estimatePersonalOrder(store, session, issued.quote_id, {
      kind: "replace", expectedOrderId: issued.order_id,
    });
    if (!("kind" in estimate)) return null;
    return { code: issued.code, renewalEnabled: issued.enabled, estimate };
  }

  async function accept(session: Session, planId: string, code: string): Promise<boolean> {
    const owner = session?.accountId;
    if (arguments.length !== 3 || session?.adult !== true || !validId(owner) ||
        !validId(planId) || !validId(code)) return false;
    const [b] = await db<Binding[]>`
      SELECT quote_id, closed_order_id, previous_paid_id FROM lab.closed_offers b
      WHERE code = ${code} AND student = ${owner} AND plan = ${planId}
        AND NOT EXISTS (
          SELECT 1 FROM lab.closed_offers newer
          WHERE newer.closed_order_id = b.closed_order_id AND newer.issue_no > b.issue_no
        )`;
    if (!b) return false;

    // This invocation alone records whether the locked store observed an earlier commit.
    // The INSERT guard checks the latest binding again inside the same slot lock.
    let replay = false;
    const guarded: OrderStore = {
      ...store,
      withLockedQuote(actor, id, work) {
        return store.withLockedQuote(actor, id, async (ctx) => {
          if (ctx.saved) {
            replay = ctx.previousId === b.closed_order_id &&
              ctx.saved.previousPaidId === b.previous_paid_id &&
              ctx.saved.quoteId === b.quote_id && ctx.saved.plan === planId;
          }
          const eligible = ctx.action === "price" && ctx.open?.orderId === b.closed_order_id &&
            ctx.open.previousPaidId === b.previous_paid_id && ctx.lastPaid?.orderId === b.previous_paid_id;
          return work(replay || eligible ? ctx : { ...ctx, quote: null });
        });
      },
    };
    try {
      const result = await replacePersonalOrder(guarded, session, b.quote_id, b.closed_order_id);
      return replay || !!(result && "orderId" in result && result.quoteId === b.quote_id);
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "P1302") return false;
      throw error;
    }
  }

  return { request, accept };
}
