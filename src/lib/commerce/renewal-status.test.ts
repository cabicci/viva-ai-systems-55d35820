// Synthetic server snapshots only. These display values do not authorize payment or access.
import { expect, it } from "vitest";
import {
  readSubscriptionStatus,
  type SubscriptionSnapshot,
  type SubscriptionStatus,
} from "./renewal-status";

type Grant = SubscriptionSnapshot["grants"][number];
type Agreement = NonNullable<SubscriptionSnapshot["agreement"]>;
type Lesson = SubscriptionStatus["lesson"];
type Renewal = SubscriptionStatus["renewal"];

const start = Date.parse("2027-01-31T00:30:00+02:00");
const mid = Date.parse("2027-02-15T12:00:00+02:00");
const end = Date.parse("2027-02-28T00:30:00+02:00");
const later = Date.parse("2027-03-05T12:00:00+02:00");
const prepaidEnd = Date.parse("2027-03-31T00:30:00+02:00");
const laterEnd = Date.parse("2027-04-05T12:00:00+02:00");
const scope = { studentId: "learner-a", planId: "plan-a", lessonScope: "intro" };

function period(grantId: string, startsAtMs: number, endsAtMs: number | null): Grant {
  return { ...scope, grantId, startsAtMs, endsAtMs, status: "valid" };
}

const first = period("initial", start, end);
const prepaid = period("prepaid", end, prepaidEnd);
const separate = period("later", later, laterEnd);
const active: Agreement = {
  scope: { ...scope },
  anchorOrderId: first.grantId,
  anchorMs: start,
  enabled: true,
  attemptAtMs: null,
  sent: "maybe",
  consent: "valid",
};
const stopped: Agreement = { ...active, enabled: false };

function snapshot(asOfMs: number, changes: Partial<SubscriptionSnapshot> = {}): SubscriptionSnapshot {
  return {
    ownerStudentId: scope.studentId,
    scope: { ...scope },
    grants: [first],
    asOfMs,
    complete: true,
    paymentOpen: false,
    underReview: false,
    agreement: active,
    ...changes,
  };
}

const openTo = (untilMs: number, nextStartMs: number | null = null): Lesson =>
  ({ open: true, untilMs, nextStartMs, review: false });
const closed: Lesson = { open: false, untilMs: null, nextStartMs: null, review: false };
const uncertain = (open: boolean): Lesson => ({ ...closed, open, review: true });

function check(
  input: SubscriptionSnapshot,
  lesson: Lesson,
  state: Renewal["state"],
  expected: Partial<Omit<Renewal, "state">> = {},
) {
  const before = JSON.stringify(input);
  const result: SubscriptionStatus = {
    asOfMs: input.asOfMs,
    lesson,
    renewal: {
      state,
      dueAtMs: null,
      stopSaved: false,
      mayHaveCharged: false,
      ...expected,
    },
  };
  expect(readSubscriptionStatus(input)).toStrictEqual(result);
  expect(JSON.stringify(input)).toBe(before);
}

it("01 keeps the paid lesson open after a mid-period stop", () => {
  check(snapshot(mid, { agreement: stopped }), openTo(end), "stopped", { stopSaved: true });
});

it("02 preserves a saved stop after the paid period ends", () => {
  check(snapshot(end + 1, { agreement: stopped }), closed, "stopped", { stopSaved: true });
});

it("03 reports the due date one millisecond before the exclusive end", () => {
  check(snapshot(end - 1), openTo(end), "on", { dueAtMs: end });
});

it("04 ends the agreement at the exact boundary without a renewal attempt", () => {
  check(snapshot(end), closed, "ended");
});

it("05 never revives the original agreement across a gap in paid coverage", () => {
  const grants = [separate, first];
  check(snapshot(mid, { grants }), openTo(end, later), "review");
  check(snapshot(end, { grants }), { ...closed, nextStartMs: later }, "ended");
  check(snapshot(later, { grants }), openTo(laterEnd), "ended");
});

it("06 reports the end of both adjacent paid months from the original anchor", () => {
  const grants = [prepaid, first];
  for (const t of [mid, end, prepaidEnd - 1]) {
    check(snapshot(t, { grants }), openTo(prepaidEnd), "on", { dueAtMs: prepaidEnd });
  }
  check(snapshot(prepaidEnd, { grants }), closed, "ended");
});

it("07 hides only the renewal date during an unconfirmed early payment", () => {
  check(snapshot(end - 1, { paymentOpen: true }), openTo(end), "on", { mayHaveCharged: true });
});

it("08 keeps an unconfirmed payment pending at the boundary without granting access", () => {
  check(snapshot(end, { paymentOpen: true }), closed, "pending", { mayHaveCharged: true });
});

it("09 keeps a proven unsent reservation pending while enabled", () => {
  const agreement: Agreement = { ...active, attemptAtMs: end, sent: "no" };
  check(snapshot(end, { agreement }), closed, "pending");
});

it("10 reports stopped after stopping a proven unsent reservation", () => {
  const agreement: Agreement = { ...stopped, attemptAtMs: end, sent: "no" };
  check(snapshot(end, { agreement }), closed, "stopped", { stopSaved: true });
});

it("11 preserves a possible charge and the saved stop on an uncertain dispatch", () => {
  const agreement: Agreement = { ...stopped, attemptAtMs: end, sent: "maybe" };
  const flags = { stopSaved: true, mayHaveCharged: true };
  check(snapshot(end, { agreement }), closed, "pending", flags);
  check(snapshot(end, { agreement, underReview: true }), closed, "review", flags);
});

it("12 retains covered access but hides both dates when paid periods overlap", () => {
  const overlap = period("overlap", mid, end);
  check(snapshot(mid + 1, { grants: [first, overlap, separate] }), uncertain(true), "review");
});

it("13 keeps the lesson date during a financial review and preserves charge uncertainty", () => {
  check(snapshot(mid, { underReview: true }), openTo(end), "review");
  check(snapshot(mid, { underReview: true, agreement: stopped, paymentOpen: true }),
    openTo(end), "review", { stopSaved: true, mayHaveCharged: true });
});

it("14 hides dates on incomplete or fractional periods but keeps independently valid access", () => {
  check(snapshot(mid, { complete: false, grants: [first, separate] }), uncertain(true), "review");
  check(snapshot(mid, { complete: false, grants: [] }), uncertain(false), "review");
  const missingEnd = period("missing", end, null);
  const fractional = period("fractional", end + 0.5, prepaidEnd);
  for (const broken of [missingEnd, fractional]) {
    check(snapshot(mid, { grants: [first, broken] }), uncertain(true), "review");
    check(snapshot(end, { grants: [first, broken] }), uncertain(false), "review");
  }
});

it("15 reveals nothing for another owner or an agreement outside any scope dimension", () => {
  expect(readSubscriptionStatus(snapshot(mid, { ownerStudentId: "learner-b" }))).toBeNull();
  expect(readSubscriptionStatus(snapshot(mid, {
    ownerStudentId: "learner-b", agreement: null,
  }))).toBeNull();
  for (const other of [{ studentId: "learner-b" }, { planId: "plan-b" }, { lessonScope: "lab" }]) {
    const agreement = { ...active, scope: { ...scope, ...other } };
    expect(readSubscriptionStatus(snapshot(mid, { agreement }))).toBeNull();
  }
});

it("reviews a future attempt while preserving the stop and the possible charge", () => {
  const agreement: Agreement = { ...stopped, attemptAtMs: end, sent: "maybe" };
  check(snapshot(end - 1, { agreement }), openTo(end), "review",
    { stopSaved: true, mayHaveCharged: true });
});

it("preserves an open payment without inventing an agreement or using foreign grants", () => {
  const grants: Grant[] = [
    first,
    { ...first, studentId: "learner-b", endsAtMs: laterEnd },
    { ...prepaid, planId: "plan-b" },
    { ...separate, lessonScope: "lab" },
  ];
  check(snapshot(mid, { grants, agreement: null }), openTo(end), "none");
  check(snapshot(end, { grants, agreement: null, paymentOpen: true }), closed, "none",
    { mayHaveCharged: true });
  check(snapshot(mid, { grants }), openTo(end), "on", { dueAtMs: end });
});

it("requires a valid matching anchor period and its exact start", () => {
  check(snapshot(start - 1), { ...closed, nextStartMs: start }, "review");
  check(snapshot(mid, { agreement: { ...active, anchorMs: start + 1 } }), openTo(end), "review");
  check(snapshot(mid, { agreement: { ...active, anchorOrderId: "unrelated" } }),
    openTo(end), "review");
  const grants: Grant[] = [
    { ...first, status: "revoked" },
    period("independent", start, end),
  ];
  check(snapshot(mid, { grants }), openTo(end), "review");
});

it("only reports on while the lesson is open inside the uninterrupted agreement period", () => {
  // These reference boundaries are fixed by the fixtures, independent of the status reader.
  const profiles = [
    { grants: [first], activeUntil: end, spans: [[start, end]] },
    { grants: [prepaid, first], activeUntil: prepaidEnd, spans: [[start, prepaidEnd]] },
    { grants: [first, separate], activeUntil: null, spans: [[start, end], [later, laterEnd]] },
  ];
  for (const { grants, activeUntil, spans } of profiles) {
    for (const boundary of [start, end, later, prepaidEnd, laterEnd]) {
      for (const t of [boundary - 1, boundary, boundary + 1]) {
        const result = readSubscriptionStatus(snapshot(t, { grants }));
        const open = spans.some(([from, to]) => from <= t && t < to);
        expect(result?.lesson.open).toBe(open);
        expect(result?.renewal.state === "on").toBe(
          activeUntil !== null && start <= t && t < activeUntil,
        );
        if (result?.renewal.state === "on") {
          expect(result.lesson.open).toBe(true);
          expect(result.renewal.dueAtMs).toBe(result.lesson.untilMs);
        }
      }
    }
  }
});

it("keeps the old renewal ended during an open payment after a gap", () => {
  check(snapshot(later, { grants: [first, separate], paymentOpen: true }),
    openTo(laterEnd), "ended", { mayHaveCharged: true });
});

it("requests a fresh decision for missing or changed terms while keeping all paid days", () => {
  for (const consent of ["missing", "changed"] as const) {
    const agreement = { ...active, consent };
    check(snapshot(mid, { agreement, grants: [first, prepaid] }), openTo(prepaidEnd),
      "needs_consent", { consentIssue: consent });
    check(snapshot(end - 1, { agreement }), openTo(end), "needs_consent", { consentIssue: consent });
    check(snapshot(end, { agreement }), closed, "ended");
    check(snapshot(later, { agreement, grants: [first, separate] }), openTo(laterEnd), "ended");
  }
});

it("never promises renewal when the current price cannot be verified", () => {
  for (const consent of ["unavailable", "unknown", null, undefined]) {
    const agreement = { ...active, consent } as Agreement;
    check(snapshot(mid, { agreement }), openTo(end), "review", { consentIssue: "unavailable" });
  }
});

it("does not ask for consent on a saved stop, during review, or before payment resolves", () => {
  for (const consent of ["missing", "changed", "unavailable"] as const) {
    const agreement = { ...active, consent };
    check(snapshot(mid, { agreement, paymentOpen: true }), openTo(end), "pending", { mayHaveCharged: true });
    check(snapshot(mid, { agreement, underReview: true }), openTo(end), "review");
    check(snapshot(mid, { agreement: { ...stopped, consent } }), openTo(end), "stopped", { stopSaved: true });
    check(snapshot(end, { agreement: { ...stopped, consent, attemptAtMs: end } }), closed,
      "pending", { stopSaved: true, mayHaveCharged: true });
  }
});

it("offers a way to stop an unsent blocked reservation only with no unsettled payment", () => {
  for (const consent of ["missing", "changed", "unavailable"] as const) {
    const agreement: Agreement = { ...active, consent, attemptAtMs: end, sent: "no" };
    check(snapshot(end, { agreement }), closed, "pending", { consentIssue: consent, canStopReservation: true });
    check(snapshot(end, { agreement, paymentOpen: true }), closed, "pending", { mayHaveCharged: true });
    check(snapshot(end, { agreement: { ...agreement, sent: "maybe" } }), closed, "pending", { mayHaveCharged: true });
    check(snapshot(end, { agreement: { ...agreement, enabled: false } }), closed, "stopped", { stopSaved: true });
  }
});

it("retains both a saved stop and adjacent paid access while the prior reservation needs review", () => {
  const agreement: Agreement = { ...stopped, consent: "changed", attemptAtMs: end, sent: "no" };
  check(snapshot(end, { agreement, grants: [first, prepaid] }), openTo(prepaidEnd), "review", { stopSaved: true });
});
