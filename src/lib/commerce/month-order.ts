// Personal month simulation only. Both deadlines belong to the isolated fixture.
import {
  acceptPersonalOrder,
  estimatePersonalOrder,
  type EstimateResult,
  type OrderStore,
  type Quote,
} from "./personal-order";
import { makeOrderStore } from "./personal-order-store";

type Session = Parameters<typeof acceptPersonalOrder>[1];
type Database = Parameters<typeof makeOrderStore>[0];
const offerMs = 180_000;
const retryMs = 60_000;

// Keep the original quote object: the locked store verifies its identity on insert.
function monthOnly(q: Quote | null): Quote | null {
  return q?.productId === "pro" && q.plan === "pro" && q.market === "EG" &&
    q.interval === "month" && q.currency === "EGP" ? q : null;
}

export function makeMonthOrder(db: Database, clock: () => number) {
  const base = makeOrderStore(db, clock, (accepted) => accepted + retryMs);
  // Restrict existing IDs inside the same owned snapshot used by each decision.
  const store: OrderStore = {
    ...base,
    withEstimate(owner, id, work) {
      return base.withEstimate(owner, id, (ctx) => work({ ...ctx, quote: monthOnly(ctx.quote) }));
    },
    withLockedQuote(owner, id, work) {
      return base.withLockedQuote(owner, id, (ctx) => work({ ...ctx, quote: monthOnly(ctx.quote) }));
    },
  };

  return {
    async issue(session: Session, code?: string): Promise<{ quoteId: string } | null> {
      const owner = session?.accountId;
      if (
        arguments.length > 2 ||
        (code !== undefined && (typeof code !== "string" || !code || code.length > 120 || /[\s\0]/u.test(code))) ||
        session?.adult !== true || typeof owner !== "string" || owner.length === 0 ||
        owner.length > 120 || /\s/u.test(owner) || owner.includes("\0")
      ) return null;

      const now = clock();
      if (!Number.isSafeInteger(now) || now < -8_640_000_000_000_000 ||
        now > 8_640_000_000_000_000 - offerMs - retryMs) return null;

      if (code !== undefined) {
        const [row] = await db<{ id: string | null }[]>`
          SELECT lab.issue_coupon_quote(${owner}, ${code}, ${now}::bigint, ${now + offerMs}::bigint) AS id
        `;
        return row?.id ? { quoteId: row.id } : null;
      }

      const rows = await db<{ quote_id: string }[]>`
        WITH candidate AS (
          SELECT t.*, count(*) OVER () AS matches
          FROM lab.terms t
          WHERE product_id = 'pro' AND plan = 'pro' AND market = 'EG' AND term = 'month'
        )
        INSERT INTO lab.quotes (
          product_id, plan, market, term, revision, currency, amount,
          quote_id, buyer, student, expires_at_ms, original_minor, issued_at_ms
        )
        SELECT product_id, plan, market, term, revision, currency, amount,
               gen_random_uuid()::text, ${owner}, ${owner}, ${now + offerMs}::bigint, amount, ${now}::bigint
        FROM candidate
        WHERE matches = 1 AND revision > 0 AND amount > 0 AND currency = 'EGP'
        RETURNING quote_id
      `;
      return rows.length === 1 ? { quoteId: rows[0].quote_id } : null;
    },

    async estimate(session: Session, quoteId: string): Promise<EstimateResult> {
      const result = await estimatePersonalOrder(store, session, quoteId);
      return "kind" in result
        ? { ...result, originalMinor: result.originalMinor ?? result.amountMinor }
        : result;
    },

    async accept(session: Session, quoteId: string): Promise<{ orderId: string } | null> {
      const result = await acceptPersonalOrder(store, session, quoteId);
      return result && "orderId" in result ? { orderId: result.orderId } : null;
    },
  };
}

