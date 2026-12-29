/**
 * Reads the decision on one course order for the buyer of a trusted server session. Read only: it
 * writes, stores and fetches nothing itself, concludes nothing from the time or from a list, and
 * gives no right to pay or to open anything. Whatever is not exactly one of the known answers
 * comes back as `{ status: "failed" }`, and no other field of the reader's answer is passed on.
 */

export type CourseDecisionLocale = "ar-EG" | "ar-MSA" | "ar-Gulf" | "en";

/** Set by the server from its own session, never from what the learner sends. */
export type CourseDecisionSession = {
  authenticatedBuyer: string;
  locale: CourseDecisionLocale;
};

const PLAIN_STATUSES = [
  "unconfirmed",
  "hidden",
  "none",
  "active",
  "pending",
  "accepted",
  "expired",
  "cancelled",
] as const;
export type CourseDecisionStatus = (typeof PLAIN_STATUSES)[number];

export type CourseDecision =
  | { status: CourseDecisionStatus }
  /** `expiresText` is the reader's UTC time as a ready text in the session's language. */
  | { status: "waiting"; expiresText: string }
  | { status: "failed" };

/** Reads one order's decision for one buyer; supplied by the caller. */
export type CourseDecisionReader = (buyer: string, reference: string) => Promise<unknown>;

const FAILED: CourseDecision = Object.freeze({ status: "failed" });
const LOCALES: readonly string[] = ["ar-EG", "ar-MSA", "ar-Gulf", "en"];
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const UTC_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** The own plain values of an answer, or nothing when it is not a bare record of them. */
function plainFields(answer: unknown): Map<string, unknown> | null {
  if (typeof answer !== "object" || answer === null || Array.isArray(answer)) return null;
  const prototype: unknown = Object.getPrototypeOf(answer);
  if (prototype !== Object.prototype && prototype !== null) return null;
  const fields = new Map<string, unknown>();
  for (const key of Reflect.ownKeys(answer)) {
    const part = Object.getOwnPropertyDescriptor(answer, key);
    // No hidden, computed or symbol-named part: each could say something else when read again.
    if (typeof key !== "string" || !part || !("value" in part) || !part.enumerable) return null;
    fields.set(key, part.value);
  }
  return fields;
}

/** A real moment written exactly as `YYYY-MM-DDTHH:mm:ss.SSSZ`, or nothing. */
function utcMoment(value: unknown): Date | null {
  if (typeof value !== "string" || !UTC_ISO.test(value)) return null;
  const moment = new Date(value);
  // A day or an hour that does not exist is moved or refused by the parser; neither is taken.
  if (Number.isNaN(moment.getTime()) || moment.toISOString() !== value) return null;
  return moment;
}

export async function readCourseDecision(
  session: CourseDecisionSession,
  read: CourseDecisionReader,
  reference: string,
): Promise<CourseDecision> {
  try {
    const buyer: unknown = session?.authenticatedBuyer;
    const locale: unknown = session?.locale;
    if (typeof buyer !== "string" || buyer === "" || /\s/.test(buyer)) return FAILED;
    if (typeof locale !== "string" || !LOCALES.includes(locale)) return FAILED;
    if (typeof reference !== "string" || !UUID_V4.test(reference)) return FAILED;
    if (typeof read !== "function") return FAILED;

    const fields = plainFields(await read(buyer, reference));
    const status = fields?.get("status");
    if (!fields || typeof status !== "string") return FAILED;

    if (status === "waiting") {
      if (fields.size !== 2 || !fields.has("expiresAt")) return FAILED;
      const moment = utcMoment(fields.get("expiresAt"));
      if (!moment) return FAILED;
      const expiresText = new Intl.DateTimeFormat(locale === "en" ? "en-US" : "ar-EG", {
        dateStyle: "medium",
        timeStyle: "medium",
        timeZone: "UTC",
      }).format(moment);
      return { status: "waiting", expiresText: `${expiresText} UTC` };
    }
    if (fields.size !== 1) return FAILED;
    const known = PLAIN_STATUSES.find((plain) => plain === status);
    return known ? { status: known } : FAILED;
  } catch {
    // A reader that throws or rejects, or a text that cannot be made: nothing is known.
    return FAILED;
  }
}
