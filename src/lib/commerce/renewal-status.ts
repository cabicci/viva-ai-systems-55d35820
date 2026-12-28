// Display only. Supply one trusted server snapshot, never a client clock or payment instruction.
import { readPersonalCoverage, type PersonalGrant, type PersonalScope } from "./personal-coverage";

type Consent = "valid" | "missing" | "changed" | "unavailable";

export type SubscriptionSnapshot = {
  ownerStudentId: string;
  scope: PersonalScope;
  grants: readonly PersonalGrant[];
  asOfMs: number;
  complete: boolean;
  underReview: boolean;
  paymentOpen: boolean;
  agreement: null | {
    scope: PersonalScope;
    anchorOrderId: string;
    anchorMs: number;
    enabled: boolean;
    attemptAtMs: number | null;
    sent: "no" | "maybe";
    consent: Consent;
  };
};

export type SubscriptionStatus = {
  asOfMs: number;
  lesson: {
    open: boolean;
    untilMs: number | null;
    nextStartMs: number | null;
    review: boolean;
  };
  renewal: {
    state: "none" | "on" | "stopped" | "ended" | "pending" | "needs_consent" | "review";
    consentIssue?: Exclude<Consent, "valid">;
    canStopReservation?: true;
    dueAtMs: number | null;
    stopSaved: boolean;
    mayHaveCharged: boolean;
  };
};

export function readSubscriptionStatus(input: SubscriptionSnapshot): SubscriptionStatus | null {
  const { ownerStudentId, scope, grants, asOfMs, agreement, paymentOpen } = input;
  const validTime = (ms: number) => Number.isSafeInteger(ms) && Math.abs(ms) <= 8_640_000_000_000_000;
  const matches = (other: PersonalScope) =>
    other.studentId === scope.studentId &&
    other.planId === scope.planId &&
    other.lessonScope === scope.lessonScope;

  if (
    ownerStudentId !== scope.studentId ||
    ![scope.studentId, scope.planId, scope.lessonScope].every(
      (id) => typeof id === "string" && id.trim().length > 0,
    ) ||
    (agreement !== null && !matches(agreement.scope)) ||
    !validTime(asOfMs)
  ) return null;

  const current = readPersonalCoverage(scope, grants, asOfMs);
  const review = !input.complete || current.needsReview;
  const lesson = {
    open: current.covered,
    untilMs: review ? null : current.accessUntilMs,
    nextStartMs: review ? null : current.nextStartMs,
    review,
  };
  const possibleDispatch =
    agreement !== null && agreement.attemptAtMs !== null && agreement.sent !== "no";
  const result = (
    state: SubscriptionStatus["renewal"]["state"],
    dueAtMs: number | null = null,
    issue?: Exclude<Consent, "valid">,
    canStopReservation = false,
  ): SubscriptionStatus => ({
    asOfMs,
    lesson,
    renewal: {
      state,
      dueAtMs,
      stopSaved: agreement?.enabled === false,
      mayHaveCharged: paymentOpen || possibleDispatch,
      ...(issue ? { consentIssue: issue } : {}),
      ...(canStopReservation ? { canStopReservation: true as const } : {}),
    },
  });

  if (!agreement) return result("none");
  const { anchorMs, anchorOrderId, attemptAtMs, enabled } = agreement;
  if (
    review || input.underReview || !validTime(anchorMs) || anchorMs > asOfMs ||
    !grants.some((g) =>
      matches(g) && g.status === "valid" && g.grantId === anchorOrderId && g.startsAtMs === anchorMs
    )
  ) return result("review");

  // A later purchase after a gap can open the lesson without reviving this agreement.
  const original = readPersonalCoverage(scope, grants, anchorMs);
  const end = original.accessUntilMs;
  if (
    original.needsReview || !original.covered || end === null ||
    (asOfMs < end && (!current.covered || original.nextStartMs !== null)) ||
    (attemptAtMs !== null && (attemptAtMs !== end || attemptAtMs > asOfMs))
  ) return result("review");

  if (possibleDispatch) return result("pending");
  // Only a proven unsent reservation can offer a stop as a way out.
  const proof = agreement.consent;
  const issue = proof === "valid" ? undefined :
    proof === "changed" || proof === "missing" ? proof : "unavailable";
  if (attemptAtMs !== null && enabled) {
    if (paymentOpen) return result("pending");
    return result("pending", null, issue, !!issue && agreement.sent === "no");
  }
  if (!enabled) return result("stopped");
  if (asOfMs >= end) {
    return result(paymentOpen && original.nextStartMs === null ? "pending" : "ended");
  }
  if (issue) {
    if (paymentOpen) return result("pending");
    return result(issue === "unavailable" ? "review" : "needs_consent", null, issue);
  }
  return result("on", paymentOpen ? null : end);
}
