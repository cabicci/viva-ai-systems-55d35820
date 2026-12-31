import type { PackageChoice } from "./package-selection";
import type { PackageDraft } from "./package-editor";

// Only for a trusted reader. Match on private identifiers here, never by a
// display name or by database order. No client clock or calendar arithmetic.
export type CalendarRow = {
  source_line: string | null;
  recipient_id: string;
  selected_term: string | null;
  existing_agreement: boolean;
  package_id: string;
  revision: number;
  scope_key: string;
  cycle: number;
  starts_at: Date | null;
  ends_at: Date | null;
  as_of: Date;
  after_credit: boolean;
  free_delay: boolean;
  paused: boolean;
  permanent: boolean;
  questions: number;
};
export type RenewalRow = {
  source_line: string;
  state: string;
  offer: null | {
    dueAt: string;
    amountMinor: number;
    currency: string;
  };
};
type RenewalState =
  | "confirmed"
  | "needsConsent"
  | "stopped"
  | "covered"
  | "ended"
  | "separateDates"
  | "none"
  | "estimate";
type Renewal = {
  state: RenewalState;
  due: number | null;
  amountMinor: number | null;
  currency: "USD" | "EGP";
};
type Right = {
  component: number | null;
  status: "permanent" | "queued" | "active" | "ended" | "paused" | "estimate";
  starts: number | null;
  ends: number | null;
  afterCredit: boolean;
  freeDelay: boolean;
  questions: number;
  nextCycle: number | null;
};
export type PackageTiming = {
  estimate: boolean;
  rights: Right[];
  renewal: Renewal;
};

function requireTiming(value: unknown): asserts value {
  if (!value) throw new Error("INCOMPLETE_PACKAGE_DATES");
}
function instant(date: Date | null) {
  if (date === null) return null;
  const time = date.getTime();
  requireTiming(Number.isFinite(time));
  return time;
}
type Source =
  | { estimate: true; renewalMinor: number | null }
  | { estimate: false; line: string; renewal: RenewalRow | null };

export function packageTiming(
  choice: PackageChoice,
  draft: PackageDraft,
  rows: readonly CalendarRow[],
  source: Source,
  currency: Renewal["currency"],
): PackageTiming {
  const targets = [...draft.lines, ...draft.courses];
  const count = draft.rights.monthlyQuestions;
  if (count) targets.push("questions:" + (targets.length ? choice.packageId : "assistant"));
  const first = rows[0];
  requireTiming(first && targets.length > 0);
  const now = instant(first.as_of);
  requireTiming(now !== null);
  const annual = count > 0 && choice.term === "year";
  requireTiming(
    rows.length === targets.length + (annual ? 11 : 0) &&
      rows.every(
        (r) =>
          r.source_line === (source.estimate ? null : source.line) &&
          r.recipient_id === choice.beneficiaryId &&
          typeof r.existing_agreement === "boolean" &&
          (!source.estimate || r.selected_term === choice.term) &&
          r.package_id === choice.packageId &&
          r.revision === choice.revision &&
          instant(r.as_of) === now,
      ),
  );
  const rights = targets.map((scope, i): Right => {
    const parts = rows.filter((r) => r.scope_key === scope).sort((a, b) => a.cycle - b.cycle);
    const quota = scope.startsWith("questions:") ? count : 0;
    requireTiming(parts.length === (quota && annual ? 12 : 1));
    requireTiming(
      parts.every(
        (r, j) =>
          r.cycle === j + 1 &&
          r.questions === quota &&
          r.permanent === (choice.term === "permanent"),
      ),
    );
    const start = instant(parts[0].starts_at);
    const end = instant(parts[parts.length - 1].ends_at);
    const perpetual = parts[0].permanent;
    const finished = end !== null && end <= now;
    const current = parts.find(
      (r) =>
        r.starts_at !== null &&
        r.starts_at.getTime() <= now &&
        (r.ends_at === null || r.ends_at.getTime() > now),
    );
    const activePause = parts.some(
      (r) => r.paused && (r.ends_at === null || r.ends_at.getTime() > now),
    );
    const queued = start !== null && start > now;
    const status = perpetual
      ? "permanent"
      : source.estimate
        ? "estimate"
        : finished
          ? "ended"
          : current
            ? current.paused
              ? "paused"
              : "active"
            : activePause
              ? "paused"
              : queued
                ? "queued"
                : "paused";
    // No reset is promised for the last cycle, or while a pause has no end.
    const next =
      quota && parts.length > 1 && !finished
        ? parts.find(
            (part) => part.cycle > 1 && part.starts_at !== null && part.starts_at.getTime() > now,
          )
        : undefined;
    return {
      component: quota ? null : i,
      status,
      starts: start,
      ends: end,
      questions: quota,
      afterCredit: parts[0].after_credit && (source.estimate || queued || start === null),
      freeDelay: parts.some(
        (p) => p.free_delay && (p.ends_at === null || p.ends_at.getTime() > now),
      ),
      nextCycle: next ? instant(next.starts_at) : null,
    };
  });
  const unavailable = (state: RenewalState): Renewal => ({
    state,
    due: null,
    amountMinor: null,
    currency,
  });
  const result = (renewal: Renewal): PackageTiming => ({
    estimate: source.estimate,
    rights,
    renewal,
  });
  if (choice.term === "permanent") return result(unavailable("none"));
  if (source.estimate) {
    if (source.renewalMinor === null) return result(unavailable("none"));
    if (rows.some((r) => r.existing_agreement)) return result(unavailable("covered"));
    const due = rights[0].ends;
    if (due === null || !rights.every((r) => r.ends === due))
      return result(unavailable("separateDates"));
    return result({ state: "estimate", amountMinor: source.renewalMinor, currency, due });
  }
  const entry = source.renewal;
  if (!entry) return result(unavailable("none"));
  requireTiming(entry.source_line === source.line);
  const { state, offer } = entry;
  if (state === "stopped" || state === "ended" || state === "covered" || state === "separateDates")
    return result(unavailable(state));
  requireTiming(
    (state === "confirmed" || state === "needsConsent") &&
      offer &&
      offer.currency === currency &&
      Number.isSafeInteger(offer.amountMinor) &&
      offer.amountMinor >= 0,
  );
  const due = Date.parse(offer.dueAt);
  requireTiming(Number.isFinite(due));
  if (due <= now) return result(unavailable("ended"));
  return result({ state, due, amountMinor: offer.amountMinor, currency });
}
