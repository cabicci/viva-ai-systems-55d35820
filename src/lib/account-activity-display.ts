/** Shown when activity time is unknown (loading, disabled or failed read). Same dash the page already uses. */
export const ACTIVITY_PLACEHOLDER = "\u2014";

/** Shape of a Supabase read; only data and error are inspected. */
export type ActivityRead = { data: unknown; error: unknown };

/** A successful empty read keeps the existing zero. A malformed row is unavailable. */
export function activitySecondsFromRead(read: ActivityRead): number | null {
  if (read.error !== null) return null;
  if (read.data === null) return 0;
  if (typeof read.data !== "object" || Array.isArray(read.data)) return null;
  const row = read.data as Record<string, unknown>;
  if (!Object.prototype.hasOwnProperty.call(row, "total_seconds")) return null;
  const value = row.total_seconds;
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

/** Text for the activity tile: a formatted duration, or the placeholder when unknown. */
export function activityDisplayValue(
  seconds: number | null | undefined,
  format: (totalSeconds: number) => string,
  failed = false,
): string {
  return !failed && typeof seconds === "number" && Number.isFinite(seconds) && seconds >= 0
    ? format(seconds)
    : ACTIVITY_PLACEHOLDER;
}
