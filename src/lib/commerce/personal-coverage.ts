export type PersonalScope = {
  studentId: string;
  planId: string;
  lessonScope: string;
};

export type PersonalGrant = PersonalScope & {
  grantId: string;
  startsAtMs: number;
  endsAtMs: number | null;
  status: "valid" | "revoked";
};

export type PersonalCoverage = {
  covered: boolean;
  accessUntilMs: number | null;
  nextStartMs: number | null;
  needsReview: boolean;
  issues: ("INVALID_GRANT" | "MISSING_END" | "CONFLICTING_GRANT" | "OVERLAP")[];
};

/**
 * Read the current server snapshot, not payment events or grant history.
 * IDs are stable within a student, plan and lesson scope. Pass server time.
 * Only personal, time-limited coverage is considered here. The caller still
 * checks publication, family permissions and any other sources of access.
 */
export function readPersonalCoverage(
  scope: PersonalScope,
  grants: readonly PersonalGrant[],
  nowMs: number,
): PersonalCoverage {
  const validId = (id: string) => typeof id === "string" && id.trim().length > 0;
  const validTime = (time: number) =>
    Number.isSafeInteger(time) && Math.abs(time) <= 8_640_000_000_000_000;

  if (![scope.studentId, scope.planId, scope.lessonScope].every(validId)) {
    throw new Error("INVALID_PERSONAL_SCOPE");
  }
  if (!validTime(nowMs)) throw new Error("INVALID_SERVER_TIME");

  const issues = new Set<PersonalCoverage["issues"][number]>();
  const unique = new Map<string, PersonalGrant>();
  const excluded = new Set<string>();

  for (const grant of grants) {
    if (
      grant.studentId !== scope.studentId ||
      grant.planId !== scope.planId ||
      grant.lessonScope !== scope.lessonScope
    ) {
      continue;
    }

    const id = grant.grantId;
    if (!validId(id)) {
      issues.add("INVALID_GRANT");
      continue;
    }

    const previous = unique.get(id);
    if (
      previous &&
      (previous.startsAtMs !== grant.startsAtMs ||
        previous.endsAtMs !== grant.endsAtMs ||
        previous.status !== grant.status)
    ) {
      excluded.add(id);
      issues.add("CONFLICTING_GRANT");
    }
    if (!previous) unique.set(id, grant);

    if (grant.endsAtMs == null) {
      excluded.add(id);
      issues.add("MISSING_END");
    } else if (
      !validTime(grant.startsAtMs) ||
      !validTime(grant.endsAtMs) ||
      grant.endsAtMs <= grant.startsAtMs ||
      (grant.status !== "valid" && grant.status !== "revoked")
    ) {
      excluded.add(id);
      issues.add("INVALID_GRANT");
    }
  }

  const periods: { start: number; end: number }[] = [];
  for (const grant of unique.values()) {
    if (
      !excluded.has(grant.grantId) &&
      grant.status === "valid" &&
      grant.endsAtMs !== null
    ) {
      periods.push({ start: grant.startsAtMs, end: grant.endsAtMs });
    }
  }
  periods.sort((a, b) => a.start - b.start || a.end - b.end);

  // Touching periods are continuous. Overlap needs reconciliation, not extra time.
  const merged: { start: number; end: number }[] = [];
  for (const period of periods) {
    const last = merged[merged.length - 1];
    if (!last || period.start > last.end) {
      merged.push({ ...period });
    } else {
      if (period.start < last.end) issues.add("OVERLAP");
      last.end = Math.max(last.end, period.end);
    }
  }

  const current = merged.find((p) => p.start <= nowMs && nowMs < p.end);
  const next = merged.find((p) => p.start > nowMs);
  return {
    covered: current !== undefined,
    accessUntilMs: current?.end ?? null,
    nextStartMs: next?.start ?? null,
    needsReview: issues.size > 0,
    issues: [...issues].sort(),
  };
}
