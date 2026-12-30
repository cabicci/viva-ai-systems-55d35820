/** The RPC has committed. Signal incomplete processing without exposing its payload. */
export function manualTimeResult(value: unknown): { awarded: number } {
  if (
    value !== null &&
    typeof value === "object" &&
    Object.getPrototypeOf(value) === Object.prototype &&
    "awarded" in value &&
    Object.hasOwn(value, "awarded") &&
    typeof value.awarded === "number" &&
    Number.isSafeInteger(value.awarded) &&
    value.awarded >= 0 &&
    (!("failed" in value) || value.failed === 0)
  ) {
    return { awarded: value.awarded };
  }
  throw new Error("campaign_manual_time_failed");
}

/** A failed stream must not prevent another stream's durable retries. */
export async function runMailStreams(streams: Record<string, (() => Promise<unknown>) | null>) {
  const entries = Object.entries(streams);
  const results = await Promise.allSettled(
    entries.map(([, run]) => Promise.resolve().then(() => (run ? run() : null))),
  );
  const body = Object.fromEntries(
    results.map((result, index) => [
      entries[index][0],
      result.status === "fulfilled" ? result.value : { error: "mail_stream_failed" },
    ]),
  );
  return { body, status: results.some((result) => result.status === "rejected") ? 503 : 200 };
}
