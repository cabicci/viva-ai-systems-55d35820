// Server-only plan information. Neither a payment instruction nor a lesson authorization.
import type postgres from "postgres";

type Action = "none" | "pay" | "continue" | "price" | "wait" | "review";
type PlanReturn = {
  asOfMs: number;
  action: Action | "empty";
  covered: boolean;
  accessUntilMs: number | null;
  lastPaidId: string | null;
  open: { orderId: string; quoteId: string } | null;
};

type Purchase = {
  order_id: string;
  quote_id: string;
  previous_paid_id: string | null;
  replaced_by: string | null;
  paid: boolean;
  completed: boolean;
  anchor_order_id: string | null;
  valid_snapshot: boolean;
};

function validId(id: unknown): id is string {
  return typeof id === "string" && id.length > 0 && id.length <= 120 &&
    !/\s/u.test(id) && !id.includes("\0");
}

// Each purchase has one surviving version. Follow completed predecessors, never timestamps.
function chain(rows: readonly Purchase[]) {
  const next = new Map<string | null, Purchase>();
  const replaced = new Map<string, Purchase>();
  const ids = new Set<string>();
  for (const row of rows) {
    if (!row.valid_snapshot || !validId(row.order_id) || !validId(row.quote_id) ||
        ids.has(row.order_id) || typeof row.paid !== "boolean" ||
        typeof row.completed !== "boolean" || (row.paid && !row.completed)) return null;
    ids.add(row.order_id);
    if (row.replaced_by !== null) {
      if (row.completed || replaced.has(row.replaced_by)) return null;
      replaced.set(row.replaced_by, row);
    } else {
      if (next.has(row.previous_paid_id)) return null;
      next.set(row.previous_paid_id, row);
    }
  }

  let lastPaidId: string | null = null;
  let lastCompletedId: string | null = null;
  let open: Purchase | null = null;
  const paid = new Set<string>();
  while (next.has(lastCompletedId)) {
    const current: Purchase = next.get(lastCompletedId)!;
    next.delete(lastCompletedId);
    let version: Purchase = current;
    while (true) {
      if (version.anchor_order_id !== null && !paid.has(version.anchor_order_id)) return null;
      const old: Purchase | undefined = replaced.get(version.order_id);
      if (!old) break;
      if (old.previous_paid_id !== lastCompletedId) return null;
      replaced.delete(version.order_id);
      version = old;
    }
    if (!current.completed) {
      open = current;
      break;
    }
    lastCompletedId = current.order_id;
    if (current.paid) {
      lastPaidId = current.order_id;
      paid.add(lastPaidId);
    }
  }
  // Leftover entries imply a disconnected chain, a cycle or an orphan replacement.
  return next.size || replaced.size ? null : { open, lastPaidId, lastCompletedId };
}

export async function readPlanReturn(
  db: ReturnType<typeof postgres>,
  session: Readonly<{ accountId: string; adult: boolean }>,
  planId: string,
  clock: () => number,
): Promise<PlanReturn | null> {
  try {
    const owner = session?.accountId;
    if (arguments.length !== 4 || session?.adult !== true || !validId(owner) ||
        !validId(planId)) return null;

    return await db.begin("isolation level repeatable read, read only", async (tx): Promise<PlanReturn | null> => {
      const asOfMs = clock();
      if (!Number.isSafeInteger(asOfMs) || !Number.isFinite(new Date(asOfMs).getTime())) return null;
      // Prices are checked against the immutable quote, independent of today's catalog.
      const rows = await tx<Purchase[]>`
        SELECT o.order_id, o.quote_id, o.previous_paid_id, o.replaced_by,
               o.paid_at IS NOT NULL AS paid, o.completed_at IS NOT NULL AS completed, o.anchor_order_id,
               (q.quote_id IS NOT NULL AND o.product_id = o.plan AND o.revision > 0
                AND o.retry_until_ms > o.accepted_at_ms
                AND CASE WHEN o.amount = 0 THEN o.paid_at IS NULL AND o.completed_at IS NOT NULL
                          AND lab.has_exemption(o.order_id)
                         ELSE o.amount > 0 AND o.completed_at IS NOT DISTINCT FROM o.paid_at END
                AND (o.anchor_order_id IS NULL) = (o.consent_seq IS NULL)
                AND (o.buyer, o.student, o.plan, o.product_id, o.market, o.term, o.revision,
                     o.currency, o.amount, o.original_minor, o.issued_at_ms, o.expires_at_ms)
                  = (q.buyer, q.student, q.plan, q.product_id, q.market, q.term, q.revision,
                     q.currency, q.amount, q.original_minor, q.issued_at_ms, q.expires_at_ms)
               ) AS valid_snapshot
        FROM lab.orders o LEFT JOIN lab.quotes q ON q.quote_id = o.quote_id
        WHERE o.buyer = ${owner} AND o.student = ${owner} AND o.plan = ${planId}
      `;
      if (rows.length === 0) {
        // A plan may no longer be for sale. An empty catalog is not an access decision.
        const [known] = await tx<{ known: boolean }[]>`
          SELECT EXISTS (SELECT 1 FROM lab.plan_lessons WHERE plan = ${planId}) AS known
        `;
        if (!known?.known) return null;

        return { asOfMs, action: "empty", covered: false, accessUntilMs: null,
          lastPaidId: null, open: null };
      }

      const selected = chain(rows);
      if (!selected) return null;
      const { open, lastPaidId, lastCompletedId } = selected;
      const reference = open?.order_id ?? lastCompletedId;
      if (!reference) return null;

      const decisions = await tx<{
        current_id: string | null;
        action: Action;
        covered: boolean;
        access_until: Date | null;
        last_grant_id: string | null;
      }[]>`
        SELECT d.current_id, d.action, d.covered, d.access_until,
               (SELECT g.order_id FROM lab.last_grant(${owner}, ${planId}) g) AS last_grant_id
        FROM lab.order_action(${owner}, ${reference}, ${new Date(asOfMs)}::timestamptz) d
        WHERE d.access_until IS NULL OR (isfinite(d.access_until)
          AND date_trunc('milliseconds', d.access_until) = d.access_until)
      `;
      const d = decisions[0];
      if (decisions.length !== 1 || !d || d.current_id !== (open?.order_id ?? null) ||
          !["none", "pay", "continue", "price", "wait", "review"].includes(d.action) ||
          (open && d.action === "none") ||
          (!open && (d.action === "pay" || d.action === "continue" || d.action === "price"))) {
        return null;
      }
      const accessUntilMs = d.access_until === null ? null : d.access_until.getTime();
      if (d.covered !== (accessUntilMs !== null) ||
          (accessUntilMs !== null && (!Number.isSafeInteger(accessUntilMs) || accessUntilMs <= asOfMs))) {
        return null;
      }

      const automatic = open !== null && open.anchor_order_id !== null;
      const action = d.last_grant_id !== lastCompletedId ||
        (automatic && (d.action === "pay" || d.action === "continue")) ? "review" : d.action;
      return {
        asOfMs, action, covered: d.covered, accessUntilMs, lastPaidId,
        open: open && !automatic && action !== "review"
          ? { orderId: open.order_id, quoteId: open.quote_id } : null,
      };
    });
  } catch {
    return null;
  }
}
