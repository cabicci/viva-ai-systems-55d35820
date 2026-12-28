// Isolated lab. Only the trusted server sees the recovered identifiers.
import type postgres from "postgres";
import { readMonthProof } from "./month-proof";

type Recovery =
  | { kind: "missing" }
  | { kind: "blocked" }
  | { kind: "review" }
  | { kind: "ended" }
  | {
      kind: "found";
      orderId: string;
      quoteId: string;
      amountMinor: number;
      currency: "EGP";
      plan: "pro";
      market: "EG";
      interval: "month";
      startsAtMs: number | null;
      endsAtMs: number | null;
      phase: "pending_estimate" | "continue" | "wait" | "paid" | "waived" | "price";
    };

export async function recoverMonth(
  db: ReturnType<typeof postgres>,
  session: Readonly<{ accountId: string; adult: boolean }>,
  clock: () => number,
): Promise<Recovery> {
  const blocked = { kind: "blocked" } as const;
  try {
    const owner = session?.accountId;
    if (
      arguments.length !== 3 || session?.adult !== true || typeof owner !== "string" ||
      !owner || owner.length > 120 || /\s/u.test(owner) || owner.includes("\0")
    ) return blocked;

    // Verify the chain, original offers, attempts and entitlement in one read-only snapshot.
    // No second lookup of current catalog terms or the owner's most recent payment.
    const proof = await readMonthProof(db, session, clock);
    if (!proof) return blocked;
    if (proof.purchase === "review") return { kind: "review" };
    const item = proof.order;
    if (!item) return proof.purchase === "first" && proof.lastCompletedId === null && !proof.covered
      ? { kind: "missing" } : blocked;
    if (proof.purchase === "stop_required" || (item.origin && !proof.covered)) {
      return { kind: "ended" };
    }
    const pending = item.phase === "pending_estimate";
    if (pending && (item.startsAtMs === null || item.endsAtMs === null)) return blocked;
    return {
      kind: "found",
      orderId: item.orderId,
      quoteId: item.quoteId,
      phase: item.phase,
      amountMinor: item.amountMinor,
      currency: item.currency,
      plan: "pro",
      market: "EG",
      interval: "month",
      startsAtMs: pending ? item.startsAtMs : null,
      endsAtMs: pending ? item.endsAtMs : null,
    };
  } catch {
    return blocked;
  }
}
