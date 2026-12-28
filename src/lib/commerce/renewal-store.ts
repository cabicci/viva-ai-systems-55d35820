// Isolated server fixture. Reservations never grant access or contact a provider.
import type postgres from "postgres";
import { readPersonalCoverage, type PersonalGrant } from "./personal-coverage";
import { decideRenewal, type RenewalState } from "./renewal-simulation";

type DB = ReturnType<typeof postgres>;
export type Reply = {
  outcome: string;
  enabled: boolean | null;
  lastSeq: number | null;
  consentIssue?: "missing" | "changed";
};
type Choice = { type: "stop" | "resume"; commandId: string; seenSeq: number };
type Operation =
  | { type: "seed"; clock: () => number; quoteId: string }
  | { type: "consent"; clock: () => number; quoteId: string }
  | { type: "replace"; previousAnchorId: string; clock: () => number; quoteId: string }
  | (Choice & { clock: () => number })
  | { type: "due"; clock: () => number; dueAtMs: number };

type Agreement = {
  anchor_order_id: string;
  student: string;
  plan: string;
  lesson: string;
  anchor_ms: string | number;
  last_seq: number;
  enabled: boolean;
  attempt_at_ms: string | number | null;
};

const validId = (id: string) => typeof id === "string" && !!id.trim() && !id.includes("\0");
const validTime = (ms: number) => Number.isSafeInteger(ms) && Math.abs(ms) <= 8640000000000000;
const denied = (): Reply => ({ outcome: "denied", enabled: null, lastSeq: null });

export async function seedAgreement(
  db: DB,
  actorId: string,
  anchorOrderId: string,
  clock: () => number,
  quoteId: string,
): Promise<boolean> {
  if (!validId(quoteId)) return false;
  const result = await transact(db, actorId, anchorOrderId, { type: "seed", clock, quoteId });
  return result.outcome === "seeded";
}

// Accept a new offer explicitly. Stop/resume and their device revision are independent.
export async function renewConsent(
  db: DB,
  actor: string,
  anchor: string,
  now: () => number,
  quoteId: string,
): Promise<boolean> {
  if (!validId(quoteId)) return false;
  const result = await transact(db, actor, anchor, { type: "consent", clock: now, quoteId });
  return result.outcome === "consented";
}

// Only an explicit new consent can replace the expected agreement after a gap.
export async function replaceAgreementAfterGap(
  db: DB,
  actorId: string,
  previousAnchorId: string,
  newAnchorId: string,
  clock: () => number,
  quoteId: string,
): Promise<boolean> {
  if (!validId(quoteId) || !validId(previousAnchorId) || previousAnchorId === newAnchorId) {
    return false;
  }
  const result = await transact(db, actorId, newAnchorId, {
    type: "replace", previousAnchorId, clock, quoteId,
  });
  return result.outcome === "seeded";
}

export async function chooseRenewal(
  db: DB,
  actorId: string,
  anchorOrderId: string,
  clock: () => number,
  event: Choice,
): Promise<Reply> {
  if (!event || (event.type !== "stop" && event.type !== "resume") || !validId(event.commandId)) {
    return denied();
  }
  return transact(db, actorId, anchorOrderId, {
    type: event.type,
    commandId: event.commandId,
    seenSeq: event.seenSeq,
    clock,
  });
}

// Internal scheduler entry only. The learner's command cannot supply a due event.
export async function reserveRenewal(
  db: DB,
  actorId: string,
  anchorOrderId: string,
  clock: () => number,
  dueAtMs: number,
): Promise<Reply> {
  return transact(db, actorId, anchorOrderId, { type: "due", clock, dueAtMs });
}

async function transact(db: DB, actor: string, anchor: string, op: Operation): Promise<Reply> {
  if (!validId(actor) || !validId(anchor)) return denied();
  return db.begin("isolation level read committed", async (tx): Promise<Reply> => {
    const expected = op.type === "replace" ? op.previousAnchorId : anchor;
    // Route using immutable ownership only. Foreign and missing IDs never lock a slot.
    const [route] = await tx<{ student: string; plan: string }[]>`
      SELECT o.student, o.plan FROM lab.orders o
      WHERE o.order_id = ${anchor} AND o.buyer = ${actor} AND o.student = ${actor}
        AND (${op.type === "seed"}::boolean OR EXISTS (
          SELECT 1 FROM lab.renewal_agreements a
          WHERE a.anchor_order_id = ${expected} AND a.student = o.student AND a.plan = o.plan
        ))
    `;
    if (!route) return denied();
    const { student, plan } = route;
    await tx`SELECT pg_advisory_xact_lock(hashtext(${student}), hashtext(${plan}))`;
    await tx`
      SELECT order_id FROM lab.orders WHERE student = ${student} AND plan = ${plan}
      ORDER BY order_id FOR UPDATE
    `;
    await tx`
      SELECT anchor_order_id FROM lab.renewal_agreements
      WHERE student = ${student} AND plan = ${plan} ORDER BY anchor_order_id FOR UPDATE
    `;

    // Re-read in a fresh statement after every wait, on this same connection.
    const [row] = await tx<Agreement[]>`
      SELECT * FROM lab.renewal_agreements
      WHERE student = ${student} AND plan = ${plan} AND superseded_by IS NULL
    `;
    if (op.type === "seed" ? !!row : row?.anchor_order_id !== expected) return denied();
    const [owned] = await tx`
      SELECT order_id FROM lab.orders
      WHERE order_id = ${anchor} AND buyer = ${actor} AND student = ${student}
        AND plan = ${plan} AND paid_at IS NOT NULL AND replaced_by IS NULL
        AND (${op.type !== "seed" && op.type !== "replace"}::boolean OR amount = original_minor)
    `;
    if (!owned) return denied();

    const scope = {
      studentId: row?.student ?? student,
      planId: row?.plan ?? plan,
      lessonScope: row?.lesson ?? "intro",
    };
    async function periods(): Promise<PersonalGrant[] | null> {
      // Check precision in PostgreSQL before a JS Date could truncate microseconds.
      type Period = { order_id: string; start_ms: string | null; end_ms: string | null };
      const ranges = await tx<Period[]>`
        SELECT g.order_id,
          CASE WHEN isfinite(g.starts_at) AND date_trunc('milliseconds', g.starts_at) = g.starts_at
               THEN (extract(epoch FROM g.starts_at) * 1000)::text END AS start_ms,
          CASE WHEN isfinite(g.ends_at) AND date_trunc('milliseconds', g.ends_at) = g.ends_at
               THEN (extract(epoch FROM g.ends_at) * 1000)::text END AS end_ms
        FROM lab.read_grants(${actor}, ${anchor}, ${scope.lessonScope}) g
      `;
      const [completed] = await tx<{ count: number }[]>`
        SELECT count(*)::integer AS count FROM lab.orders
        WHERE student = ${student} AND buyer = ${actor} AND plan = ${plan} AND completed_at IS NOT NULL
      `;
      if (!completed || completed.count !== ranges.length) return null;
      const grants: PersonalGrant[] = [];
      for (const r of ranges) {
        if (r.start_ms === null || r.end_ms === null) return null;
        const startsAtMs = Number(r.start_ms);
        const endsAtMs = Number(r.end_ms);
        if (!validTime(startsAtMs) || !validTime(endsAtMs)) return null;
        grants.push({ ...scope, grantId: r.order_id, startsAtMs, endsAtMs, status: "valid" });
      }
      return grants;
    }

    if (op.type === "seed" || op.type === "replace" || op.type === "consent") {
      const grants = await periods();
      const first = grants?.find((g) => g.grantId === anchor);
      if (!grants || !first) return denied();

      // A separate offer supplies the exact renewal terms. Lock its catalog row
      // before sampling the single server instant used for both checks and storage.
      type Offer = {
        terms_match: boolean;
        valid_from_ms: number | string;
        valid_until_ms: number | string;
        used: boolean;
      };
      const [offer] = await tx<Offer[]>`
        SELECT q.*, EXISTS (
          SELECT 1 FROM lab.renewal_consents WHERE consent_quote_id = ${op.quoteId}
        ) AS used
        FROM lab.lock_renewal_offer(${student}, ${plan}, ${op.quoteId}) q
      `;
      const now = op.clock();
      if (
        !validTime(now) || !offer || offer.used || offer.terms_match !== true ||
        now < Number(offer.valid_from_ms) || now >= Number(offer.valid_until_ms)
      ) return denied();
      const coverage = readPersonalCoverage(scope, grants, first.startsAtMs);
      const end = coverage.accessUntilMs;
      if (
        !coverage.covered || coverage.needsReview || end === null ||
        coverage.nextStartMs !== null || now < first.startsAtMs || now >= end
      ) return denied();
      // Approval and replacement use the same read-only cycle decision as
      // the SQL guards. A cleared pointer alone does not prove safe history.
      const [history] = await tx`
        SELECT lab.renewal_history_clear(${student}, ${plan}) AS clear
      `;
      if (history?.clear !== true) return denied();
      if (op.type === "consent") {
        if (!row || row.attempt_at_ms !== null || Number(row.anchor_ms) !== first.startsAtMs) {
          return denied();
        }
        // The slot remains locked. Old dispatches retain their own consent number.
        const [accepted] = await tx`
          INSERT INTO lab.renewal_consents (
            anchor_order_id, consent_seq, consent_quote_id, consented_at_ms
          )
          SELECT ${anchor}, coalesce(max(c.consent_seq), 0) + 1, ${op.quoteId}, ${now}::bigint
          FROM lab.renewal_consents c WHERE c.anchor_order_id = ${anchor}
          HAVING (max(c.consented_at_ms) IS NULL OR max(c.consented_at_ms) <= ${now}::bigint)
          RETURNING consent_seq
        `;
        if (!accepted) return denied();
        return { outcome: "consented", enabled: row.enabled, lastSeq: row.last_seq };
      }
      if (op.type === "replace") {
        if (!row || first.endsAtMs === null || now >= first.endsAtMs) return denied();
        const previousStart = Number(row.anchor_ms);
        if (!grants.some((g) => g.grantId === expected && g.startsAtMs === previousStart)) {
          return denied();
        }
        const previous = readPersonalCoverage(scope, grants, previousStart);
        if (
          !previous.covered || previous.needsReview || previous.accessUntilMs === null ||
          previous.accessUntilMs >= first.startsAtMs
        ) return denied();

        if (row.attempt_at_ms !== null) {
          if (row.enabled) return denied();
          const [unsent] = await tx`
            SELECT 1 WHERE lab.renewal_cycle_state(
              ${expected}, ${row.attempt_at_ms}::bigint
            ) = 'stopped'
          `;
          if (!unsent) return denied();
        }

        // The deferred successor key and the new agreement commit together.
        const [frozen] = await tx`
          UPDATE lab.renewal_agreements SET superseded_by = ${anchor}
          WHERE anchor_order_id = ${expected} AND student = ${student} AND plan = ${plan}
            AND superseded_by IS NULL
          RETURNING anchor_order_id
        `;
        if (!frozen) return denied();
      }
      const [created] = await tx`
        INSERT INTO lab.renewal_agreements (
          anchor_order_id, student, plan, lesson, anchor_ms, consent_quote_id, consented_at_ms
        ) VALUES (
          ${anchor}, ${student}, ${plan}, ${scope.lessonScope}, ${first.startsAtMs},
          ${op.quoteId}, ${now}
        )
        RETURNING anchor_order_id
      `;
      if (!created) throw new Error("AGREEMENT_NOT_SAVED");
      return { outcome: "seeded", enabled: true, lastSeq: 0 };
    }

    if (!row) return denied();
    type Proof = { matches: boolean; accepted_ms: number | string | null; clear: boolean };
    let proof: Proof | undefined;
    if (
      row.attempt_at_ms === null &&
      (op.type === "resume" || (op.type === "due" && validTime(op.dueAtMs)))
    ) {
      // Lock the latest acceptance's catalog row before sampling the clock.
      // A stop and reconciliation of an existing attempt never depend on a price.
      [proof] = await tx<Proof[]>`
        SELECT lab.valid_renewal_consent(
          a, ${op.type === "due" ? op.dueAtMs : null}::bigint
        ) AS matches, c.consented_at_ms AS accepted_ms,
          lab.renewal_history_clear(a.student, a.plan) AS clear
        FROM lab.renewal_agreements a
        LEFT JOIN LATERAL lab.latest_renewal_consent(a.anchor_order_id) c ON true
        WHERE a.anchor_order_id = ${anchor} AND a.student = ${student} AND a.plan = ${plan}
          AND a.superseded_by IS NULL
      `;
    }
    const now = op.clock();
    const consentMatches = proof?.clear === true && proof.matches && proof.accepted_ms !== null &&
      Number(proof.accepted_ms) <= now;
    const state: RenewalState = {
      scope,
      anchorMs: Number(row.anchor_ms),
      enabled: row.enabled,
      lastSeq: row.last_seq,
      attemptAtMs: row.attempt_at_ms === null ? null : Number(row.attempt_at_ms),
      attemptStatus: row.attempt_at_ms === null ? "none" : "pending",
    };
    const current = (outcome: string): Reply => ({
      outcome, enabled: row.enabled, lastSeq: row.last_seq,
    });
    let slotAvailable = false;
    if (op.type !== "due") {
      if (op.seenSeq !== row.last_seq) return current("stale");
      const [used] = await tx`
        SELECT 1 FROM lab.renewal_commands
        WHERE anchor_order_id = ${anchor} AND command_id = ${op.commandId}
      `;
      if (used) return current("stale");
      // Check the entire slot before allowing a stale cycle to look like a new purchase.
      if (op.type === "resume" && row.attempt_at_ms === null && proof?.clear !== true) {
        return current("review");
      }
    } else {
      if (!validTime(now) || !validTime(op.dueAtMs)) return current("review");
      if (state.attemptStatus !== "pending") {
        const at = new Date(now).toISOString();
        type Decision = { current_id: string | null; action: string; under_review: boolean };
        const decisions = await tx<Decision[]>`
          SELECT current_id, action, under_review
          FROM lab.order_action(${actor}, ${anchor}, ${at}::timestamptz)
        `;
        const [decision] = decisions;
        if (
          decisions.length !== 1 || !decision || decision.under_review !== false ||
          !["none", "pay", "price"].includes(decision.action)
        ) return current("review");
        // Clearing a closed pointer never permits another reservation at that boundary.
        // Check after financial evidence so a later payment still takes precedence.
        if (row.enabled) {
          const [closed] = await tx`
            SELECT 1 WHERE lab.renewal_cycle_state(${anchor}, ${op.dueAtMs}::bigint) = 'closed'
          `;
          if (closed) return current("already_attempted");
        }
        // Keep disabled and not_due observable. An expired price still occupies this slot.
        slotAvailable = decision.current_id === null && decision.action === "none";
      }
    }

    // A stop never needs a fresh period calculation. Pending attempts stay for reconciliation.
    let grants: PersonalGrant[] = [];
    if (op.type !== "stop" && state.attemptStatus !== "pending") {
      const all = await periods();
      if (!all || !all.some((g) => g.grantId === anchor && g.startsAtMs === state.anchorMs)) {
        return current("review");
      }
      grants = all;
    }
    const result = decideRenewal(state, grants, now, op.type === "due"
      ? { scope, type: "due", dueAtMs: op.dueAtMs }
      : { scope, type: op.type, seq: state.lastSeq + 1 });
    // A stale command, an unresolved attempt or uncertain coverage takes precedence.
    // Read the reason in a fresh statement after waiting on the catalog lock.
    if (op.type === "resume" && !consentMatches && result.outcome === "review") {
      return current("review");
    }
    if (op.type === "resume" && !consentMatches && result.outcome === "resumed") {
      if (!validTime(now) || (proof?.accepted_ms != null && Number(proof.accepted_ms) > now)) {
        return current("review");
      }
      const [status] = await tx`
        SELECT lab.renewal_consent_status(a) AS issue
        FROM lab.renewal_agreements a
        WHERE a.anchor_order_id = ${anchor} AND a.student = ${student} AND a.plan = ${plan}
          AND a.superseded_by IS NULL AND a.attempt_at_ms IS NULL
      `;
      if (status?.issue === "missing" || status?.issue === "changed") {
        return { ...current("needs_consent"), consentIssue: status.issue };
      }
      return current("review");
    }
    const next = result.state;
    if (op.type !== "due" && next.lastSeq !== state.lastSeq) {
      const [command] = await tx`
        INSERT INTO lab.renewal_commands(anchor_order_id, command_id, seq, kind)
        VALUES (${anchor}, ${op.commandId}, ${next.lastSeq}, ${op.type})
        RETURNING seq
      `;
      const [updated] = await tx`
        UPDATE lab.renewal_agreements SET enabled = ${next.enabled}, last_seq = ${next.lastSeq}
        WHERE anchor_order_id = ${anchor} AND superseded_by IS NULL
        RETURNING last_seq
      `;
      if (!command || !updated) throw new Error("RENEWAL_CHOICE_NOT_SAVED");
    } else if (op.type === "due" && result.outcome === "reserved") {
      if (!slotAvailable || !consentMatches) return current("review");
      if (next.attemptAtMs === null) throw new Error("MISSING_RESERVATION_TIME");
      const [marked] = await tx`
        UPDATE lab.renewal_agreements SET attempt_at_ms = ${next.attemptAtMs}
        WHERE anchor_order_id = ${anchor} AND superseded_by IS NULL
        RETURNING attempt_at_ms
      `;
      const [reserved] = await tx`
        INSERT INTO lab.renewal_reservations (anchor_order_id, student, plan, due_at_ms)
        VALUES (${anchor}, ${student}, ${plan}, ${next.attemptAtMs})
        RETURNING due_at_ms
      `;
      if (!marked || !reserved) throw new Error("RENEWAL_RESERVATION_NOT_SAVED");
    }
    return { outcome: result.outcome, enabled: next.enabled, lastSeq: next.lastSeq };
  });
}
