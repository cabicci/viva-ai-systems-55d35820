// Isolated server-side store for the personal purchase lab.
import type postgres from "postgres";
import type {
  EstimateContext,
  EstimatePeriod,
  LockedContext,
  Order,
  OrderAction,
  OrderStore,
  Quote,
  Terms,
} from "./personal-order";

type TermsRow = {
  product_id: string;
  plan: string;
  market: string;
  term: string;
  revision: number;
  currency: string;
  amount: number;
};

type QuoteRow = TermsRow & {
  quote_id: string;
  buyer: string;
  student: string;
  expires_at_ms: string | number;
  original_minor: number;
  coupon_revision: number | null;
  discount_minor: number | null;
  issued_at_ms: string | number;
};

type OrderRow = QuoteRow & {
  order_id: string;
  accepted_at_ms: string | number;
  retry_until_ms: string | number;
  replaced_by: string | null;
  previous_paid_id: string | null;
  paid_at: Date | null;
  completed_at: Date | null;
};

function terms(row: TermsRow): Terms {
  return Object.freeze({
    productId: row.product_id,
    plan: row.plan,
    market: row.market,
    interval: row.term,
    revision: row.revision,
    currency: row.currency,
    amountMinor: row.amount,
  });
}

function quote(row: QuoteRow): Quote {
  return Object.freeze({
    ...terms(row),
    quoteId: row.quote_id,
    buyer: row.buyer,
    student: row.student,
    expiresAtMs: Number(row.expires_at_ms),
    originalMinor: row.original_minor,
    couponRevision: row.coupon_revision,
    discountMinor: row.discount_minor,
    issuedAtMs: Number(row.issued_at_ms),
  });
}

function order(row: OrderRow): Order {
  return Object.freeze({
    ...quote(row),
    orderId: row.order_id,
    acceptedAtMs: Number(row.accepted_at_ms),
    retryUntilMs: Number(row.retry_until_ms),
    replacedBy: row.replaced_by,
    previousPaidId: row.previous_paid_id,
    paidAtMs: row.paid_at === null ? null : row.paid_at.getTime(),
    completedAtMs: row.completed_at === null ? null : row.completed_at.getTime(),
    collection: "not_authorized" as const,
  });
}

type Operation<T> =
  | { mode: "estimate"; work: (context: EstimateContext) => Promise<T> }
  | { mode: "accept"; work: (context: LockedContext) => Promise<T> };

export function makeOrderStore(
  db: ReturnType<typeof postgres>,
  clock: () => number,
  retryUntil: (acceptedMs: number) => number,
  // Optional restriction for a displayed offer. It can veto a new order, never authorize it.
  beforeAccept?: (
    tx: postgres.TransactionSql,
    quote: Quote,
    nowMs: number,
    range: EstimatePeriod,
  ) => Promise<boolean>,
): OrderStore {
  const reader = {
    async withQuote<T>(accountId: string, quoteId: string, op: Operation<T>): Promise<T> {
      const mode = op.mode === "estimate"
        ? "isolation level repeatable read, read only"
        : "isolation level read committed";
      const response = await db.begin(mode, async (tx) => {
        // Quotes cannot be changed or deleted. Only the owned slot is needed before locking.
        const [source] = await tx<QuoteRow[]>`
          SELECT q.*, c.revision AS coupon_revision, c.discount_minor
          FROM lab.quotes q LEFT JOIN lab.coupon_quotes c ON c.quote_id = q.quote_id
          WHERE q.quote_id = ${quoteId} AND q.buyer = ${accountId} AND q.student = ${accountId}
        `;
        if (!source) {
          const value = await op.work({
            saved: null,
            open: null,
            previousId: null,
            lastPaid: null,
            canPurchaseAgain: false,
            action: null,
            quote: null,
            current: null,
            nowMs: 0,
            async period() { return null; },
            async insert() {
              throw new Error("ORDER_QUOTE_NOT_LOCKED");
            },
          });
          return { value };
        }

        const reviewed = quote(source);
        const plan = reviewed.plan;
        let replay = false;
        if (op.mode === "accept") {
          await tx`SELECT pg_advisory_xact_lock(hashtext(${accountId}), hashtext(${plan}))`;
          const locked = await tx<{ quote_id: string }[]>`
            SELECT quote_id FROM lab.orders
            WHERE student = ${accountId} AND buyer = ${accountId} AND plan = ${plan}
            ORDER BY order_id FOR UPDATE
          `;
          replay = locked.some((row) => row.quote_id === quoteId);
        }
        const [price] = replay
          ? []
          : await tx<TermsRow[]>`
              SELECT * FROM lab.terms
              WHERE product_id = ${reviewed.productId} AND market = ${reviewed.market}
                AND term = ${reviewed.interval}
              ${op.mode === "accept" ? tx`FOR UPDATE` : tx``}
            `;
        const current = price ? terms(price) : null;
        if (op.mode === "accept" && !replay) {
          await tx`SELECT lab.lock_coupon_checkout(${accountId}, ${plan}, ${quoteId})`;
        }
        const nowMs = clock();
        if (!Number.isSafeInteger(nowMs)) throw new Error("INVALID_SERVER_CLOCK");
        const at = new Date(nowMs).toISOString();

        // Acceptance sees the latest committed evidence after locking. Estimates keep one snapshot.
        const rows = await tx<OrderRow[]>`
          SELECT o.*, c.revision AS coupon_revision, c.discount_minor
          FROM lab.orders o LEFT JOIN lab.coupon_quotes c ON c.quote_id = o.quote_id
          WHERE o.student = ${accountId} AND o.buyer = ${accountId} AND o.plan = ${plan}
        `;
        const prior = rows.find((row) => row.quote_id === quoteId);
        const active = rows.find((r) => r.replaced_by === null && r.completed_at === null);
        const open = active ? order(active) : null;
        const saved = prior ? order(prior) : null;
        // Already accepted snapshots survive coupon retirement and exhaustion.
        let available = true;
        if (!saved && reviewed.couponRevision !== null) {
          const [check] = await tx<{ ok: boolean }[]>`
            SELECT lab.valid_coupon_quote(${quoteId}, ${nowMs}::bigint, ${open?.orderId ?? null}::text) AS ok
          `;
          available = check?.ok === true;
        }
        const previousId = prior
          ? (rows.find((row) => row.replaced_by === prior.order_id)?.order_id ?? null)
          : null;

        // The chain defines the last settled purchase even if payment times are equal.
        const paid = rows.filter((r) => r.completed_at !== null);
        const predecessors = new Set(paid.map((r) => r.previous_paid_id));
        const tips = paid.filter((r) => !predecessors.has(r.order_id));
        if (paid.length && tips.length !== 1) throw new Error("ORDER_CHAIN_MISMATCH");
        const lastPaid = tips[0] ? order(tips[0]) : null;
        const reference = open ?? lastPaid;

        type Decision = {
          current_id: string | null;
          action: OrderAction;
          can_purchase_again: boolean;
        };
        const decisions = reference
          ? await tx<Decision[]>`
              SELECT current_id, action, can_purchase_again
              FROM lab.order_action(${accountId}, ${reference.orderId}, ${at}::timestamptz)
            `
          : [];
        const decision = decisions[0];
        if (reference && (decisions.length !== 1 || decision?.current_id !== (open?.orderId ?? null))) {
          throw new Error("ORDER_ACTION_MISMATCH");
        }
        const action = decision?.action ?? null;
        const canPurchaseAgain = decision?.can_purchase_again === true;

        async function period(): Promise<EstimatePeriod | null> {
          type Range = { starts_at: Date; ends_at: Date; start_mode: EstimatePeriod["basis"] };
          const ranges = await tx<Range[]>`
            SELECT p.starts_at, p.ends_at, p.start_mode
            FROM (VALUES (1)) AS seed(n)
            LEFT JOIN LATERAL lab.last_grant(${accountId}, ${plan}) g ON true
            CROSS JOIN LATERAL lab.grant_period(
              g.ends_at, g.chain_anchor, g.chain_months, ${reviewed.interval},
              ${at}::timestamptz, ${at}::timestamptz
            ) p
            WHERE g.order_id IS NOT DISTINCT FROM ${lastPaid?.orderId ?? null}::text
          `;
          const range = ranges[0];
          if (!range || ranges.length !== 1) return null;
          const startsAtMs = range.starts_at.getTime();
          const endsAtMs = range.ends_at.getTime();
          if (
            (range.start_mode !== "after_balance" && range.start_mode !== "from_availability") ||
            !Number.isSafeInteger(startsAtMs) ||
            !Number.isSafeInteger(endsAtMs) ||
            startsAtMs < nowMs ||
            endsAtMs <= startsAtMs
          ) {
            throw new Error("INVALID_ESTIMATE_PERIOD");
          }
          return { basis: range.start_mode, startsAtMs, endsAtMs };
        }

        async function insert(
          accepted: Quote,
          replaces: string | null,
          previousPaidId: string | null,
        ): Promise<Order> {
          if (
            op.mode !== "accept" ||
            accepted !== reviewed ||
            !current ||
            saved ||
            previousPaidId !== (lastPaid?.orderId ?? null) ||
            (open && (open.previousPaidId !== previousPaidId || (action !== "pay" && action !== "price"))) ||
            (!open && lastPaid && (action !== "none" || !canPurchaseAgain)) ||
            replaces !== (open?.orderId ?? null)
          ) {
            throw new Error("ORDER_SLOT_NOT_READY");
          }
          const until = retryUntil(nowMs);
          if (!Number.isSafeInteger(until) || until <= nowMs) throw new Error("INVALID_RETRY_LIMIT");
          const [next] = await tx<{ id: string }[]>`SELECT gen_random_uuid()::text AS id`;
          if (!next) throw new Error("ORDER_ID_MISSING");

          if (replaces !== null) {
            const [closed] = await tx`
              UPDATE lab.orders SET replaced_by = ${next.id}
              WHERE order_id = ${replaces} AND student = ${accountId} AND buyer = ${accountId}
                AND plan = ${plan} AND replaced_by IS NULL AND completed_at IS NULL
              RETURNING order_id
            `;
            if (!closed) throw new Error("ORDER_SLOT_CHANGED");
          }

          // The successor FK is deferred. An insert failure must abort the whole transaction.
          const [created] = await tx<OrderRow[]>`
            INSERT INTO lab.orders (
              order_id, product_id, plan, market, term, revision, currency, amount,
              quote_id, buyer, student, expires_at_ms, original_minor, issued_at_ms,
              accepted_at_ms, retry_until_ms, previous_paid_id
            )
            SELECT ${next.id}, product_id, plan, market, term, revision, currency, amount,
                   quote_id, buyer, student, expires_at_ms, original_minor, issued_at_ms,
                   ${nowMs}, ${until}, ${previousPaidId}
            FROM lab.quotes
            WHERE quote_id = ${quoteId} AND buyer = ${accountId} AND student = ${accountId}
            RETURNING *
          `;
          if (!created) throw new Error("ORDER_INSERT_FAILED");
          // INSERT RETURNING precedes the waiver trigger. Read its committed-in-transaction state.
          const [actual] = await tx<OrderRow[]>`
            SELECT o.*, c.revision AS coupon_revision, c.discount_minor
            FROM lab.orders o LEFT JOIN lab.coupon_quotes c ON c.quote_id = o.quote_id
            WHERE o.order_id = ${next.id} AND o.student = ${accountId} AND o.buyer = ${accountId}
          `;
          if (!actual) throw new Error("ORDER_NOT_SAVED");
          return order(actual);
        }

        if (op.mode === "accept" && !saved && available && beforeAccept) {
          const range = await period();
          available = range !== null && await beforeAccept(tx, reviewed, nowMs, range);
        }
        const context = {
          saved,
          open,
          previousId,
          lastPaid,
          canPurchaseAgain,
          action,
          quote: available ? reviewed : null,
          current,
          nowMs,
        };
        const value = op.mode === "estimate"
          ? await op.work({ ...context, period })
          : await op.work({ ...context, insert });
        return { value };
      });
      return response.value;
    },
  };

  return {
    async readOwned(accountId, orderId) {
      // The stored replacement belongs to this purchase, not to a later renewal.
      const [row] = await db<OrderRow[]>`
        SELECT o.*, c.revision AS coupon_revision, c.discount_minor
        FROM lab.orders o LEFT JOIN lab.coupon_quotes c ON c.quote_id = o.quote_id
        WHERE o.order_id = ${orderId} AND o.buyer = ${accountId} AND o.student = ${accountId}
      `;
      return row ? order(row) : null;
    },

    withEstimate<T>(accountId: string, quoteId: string, work: (ctx: EstimateContext) => Promise<T>) {
      return reader.withQuote<T>(accountId, quoteId, { mode: "estimate", work });
    },

    withLockedQuote<T>(accountId: string, quoteId: string, work: (ctx: LockedContext) => Promise<T>) {
      return reader.withQuote<T>(accountId, quoteId, { mode: "accept", work });
    },
  };
}

