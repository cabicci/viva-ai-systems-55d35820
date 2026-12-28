import { readPersonalCoverage, type PersonalGrant, type PersonalScope } from "./personal-coverage";

export type RenewalState = Readonly<{
  scope: PersonalScope;
  anchorMs: number;
  enabled: boolean;
  lastSeq: number;
  attemptAtMs: number | null;
  attemptStatus: "none" | "pending" | "confirmed" | "failed";
}>;

export type RenewalEvent = { scope: PersonalScope } & (
  | { type: "stop" | "resume"; seq: number }
  | { type: "due"; dueAtMs: number }
);

type Outcome =
  | "stopped" | "resumed" | "stale" | "new_purchase" | "disabled"
  | "not_due" | "reserved" | "already_attempted" | "reconcile" | "review";

export type RenewalDecision = {
  state: RenewalState;
  outcome: Outcome;
  dueAtMs: number | null;
};

// Simulation only. Server-ordered events and already granted periods.
// Persist the returned state before allowing the fake gateway to run.
// Only "reserved" permits one attempt. Settlement belongs to the caller.
export function decideRenewal(
  state: RenewalState,
  grants: readonly PersonalGrant[],
  nowMs: number,
  event: RenewalEvent,
): RenewalDecision {
  const result = (
    outcome: Outcome,
    next: RenewalState = state,
    dueAtMs: number | null = null,
  ): RenewalDecision => ({ state: next, outcome, dueAtMs });
  const validTime = (t: number) => Number.isSafeInteger(t) && Math.abs(t) <= 8_640_000_000_000_000;
  const { scope } = state;
  if (
    event.scope.studentId !== scope.studentId ||
    event.scope.planId !== scope.planId ||
    event.scope.lessonScope !== scope.lessonScope ||
    ![scope.studentId, scope.planId, scope.lessonScope].every(id => typeof id === "string" && id.trim()) ||
    !validTime(nowMs) || !validTime(state.anchorMs) || state.anchorMs > nowMs ||
    !Number.isSafeInteger(state.lastSeq) || state.lastSeq < 0
  ) return result("review");

  let next = state;
  if (event.type !== "due") {
    if (!Number.isSafeInteger(event.seq) || event.seq <= 0) return result("review");
    if (event.seq <= state.lastSeq) return result("stale");
    next = { ...state, lastSeq: event.seq };
    if (event.type === "stop") {
      return result(state.attemptStatus === "pending" ? "reconcile" : "stopped",
        { ...next, enabled: false });
    }
  }
  // A deferred resume is not committed. It can be retried after settlement.
  if (state.attemptStatus === "pending") return result("reconcile");
  if (
    (state.attemptStatus === "none") !== (state.attemptAtMs === null) ||
    (state.attemptAtMs !== null && !validTime(state.attemptAtMs))
  ) return result("review", next);

  // A new grant after a gap cannot revive this renewal agreement.
  const coverage = readPersonalCoverage(scope, grants, state.anchorMs);
  const end = coverage.accessUntilMs;
  if (coverage.needsReview || !coverage.covered || end === null) return result("review", next);

  if (event.type === "resume") {
    if (nowMs >= end) return result("new_purchase", next);
    if (coverage.nextStartMs !== null) return result("review", next);
    return result("resumed", { ...next, enabled: true }, end);
  }
  if (event.type !== "due") return result("review", next);
  if (!state.enabled) return result("disabled");
  if (coverage.nextStartMs !== null) return result("review");
  if (event.dueAtMs !== end || nowMs < end) return result("not_due", state, end);
  if (state.attemptAtMs !== null && end <= state.attemptAtMs) return result("already_attempted");
  // Late collection requires reconciliation, not a retrospective debit.
  if (nowMs > end) return result("review");
  return result("reserved", { ...state, attemptAtMs: end, attemptStatus: "pending" }, end);
}
