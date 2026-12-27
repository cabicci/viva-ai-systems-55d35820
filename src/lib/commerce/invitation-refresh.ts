type Deadline = {
  accept_before?: string | null;
  acceptance_expired?: boolean;
  accepted_at?: string | null;
  activated_at?: string | null;
  revoked_at?: string | null;
  checked_at_ms?: number;
};

// Read before the RPC. A pending response can ask the browser to check again,
// never to grant access based on its own clock.
export function markInvitationTime<T extends Deadline>(row: T, checkedAt: number) {
  return row.accept_before && row.acceptance_expired === false &&
    !row.accepted_at && !row.activated_at && !row.revoked_at
    ? { ...row, checked_at_ms: checkedAt }
    : row;
}

// Keep the monotonic request start with the cached response, not the component.
// Server time is authoritative. A new tab or a replaced clock must revalidate.
type ReadStamp = { started: number; origin: number };
export async function timeInvitationRead<T>(load: () => Promise<T>) {
  const started = performance.now();
  const origin = performance.timeOrigin;
  return { started, origin, value: await load() };
}

export function nextInvitationCheck(rows: Deadline[] | undefined, stamp?: ReadStamp) {
  const elapsed = stamp && stamp.origin === performance.timeOrigin
    ? performance.now() - stamp.started
    : NaN;
  let delay = Infinity;
  for (const row of rows ?? []) {
    if (row.acceptance_expired !== false || !row.accept_before || row.checked_at_ms == null ||
        row.accepted_at || row.activated_at || row.revoked_at) continue;
    const ms = Date.parse(row.accept_before) - row.checked_at_ms;
    if (!Number.isFinite(ms)) continue;
    if (!Number.isFinite(elapsed) || elapsed < 0) return 0;
    delay = Math.min(delay, Math.max(1000, ms - elapsed + 1));
  }
  return delay;
}
