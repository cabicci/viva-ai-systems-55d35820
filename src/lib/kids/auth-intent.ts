import { defaultStringifySearch } from "@tanstack/react-router";
import { z } from "zod";
import { COURSE_AREAS } from "@/lib/course-system/contract";
import { isSupportedLocale } from "@/lib/locale/resolve-locale";
import { parseLocaleSearchParam } from "@/lib/locale/locale-search";

export const SAFE_LINE_RETURNS = [
  "/account",
  "/verify-phone",
  "/my-learning",
  "/ai",
  "/pricing",
  "/curriculum",
  "/kids",
  "/kids/pricing",
  "/kids/curriculum",
  "/academic",
  "/academic/curriculum",
  "/academic/pricing",
  "/technical",
  "/technical/pricing",
  "/technical/curriculum",
  "/build-logs",
] as const;
type LearnerReturn =
  `/learn/${"intro" | "business" | "creator" | "analyst" | "automator" | "builder"}/${string}`;
type AcademicReturn = `/academic/learn/${string}`;
type TechnicalReturn = `/technical/learn/${string}`;
type InvitationReturn = `/invitations/${string}`;
type SafeReturn =
  | (typeof SAFE_LINE_RETURNS)[number]
  | LearnerReturn
  | AcademicReturn
  | TechnicalReturn
  | InvitationReturn;
const invitationIdSchema = z.string().uuid();

export function isInvitationAuthReturn(value: unknown): value is InvitationReturn {
  const prefix = "/invitations/";
  return (
    typeof value === "string" &&
    value === value.trim() &&
    value.startsWith(prefix) &&
    invitationIdSchema.safeParse(value.slice(prefix.length)).success
  );
}

export function isLearnerAuthReturn(value: unknown): value is LearnerReturn {
  return (
    typeof value === "string" &&
    value === value.trim() &&
    /^\/learn\/(intro|business|creator|analyst|automator|builder)\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(
      value,
    )
  );
}

export function isAcademicAuthReturn(value: unknown): value is AcademicReturn {
  return (
    typeof value === "string" &&
    value === value.trim() &&
    /^\/academic\/learn\/[a-zA-Z0-9]+(?:-[a-zA-Z0-9]+)*-M[0-9]{2}-L[0-9]{2}$/.test(value)
  );
}

export function isTechnicalAuthReturn(value: unknown): value is TechnicalReturn {
  return (
    typeof value === "string" &&
    value === value.trim() &&
    /^\/technical\/learn\/[a-zA-Z0-9]+(?:-[a-zA-Z0-9]+)*$/.test(value)
  );
}

/** Only fixed local paths, plain lesson paths or UUID invitation paths.
 * Reject URLs, queries and encoded redirects.
 * /build-logs always re-enters its mandatory server admin guard; it grants no access.
 */
export function isSafeAuthReturn(value: unknown): value is SafeReturn {
  return (
    typeof value === "string" &&
    (SAFE_LINE_RETURNS.includes(value as (typeof SAFE_LINE_RETURNS)[number]) ||
      isLearnerAuthReturn(value) ||
      isAcademicAuthReturn(value) ||
      isTechnicalAuthReturn(value) ||
      isInvitationAuthReturn(value))
  );
}

// Match the course contract. No raw paths, profiles or account identifiers.
const intakeId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,79}$/);
const intakeIntent = z
  .object({
    intakeArea: z.enum(COURSE_AREAS),
    intakeCourse: intakeId,
    intakeLesson: intakeId.optional(),
    intakeView: z.literal("contents").optional(),
    returnTo: z.undefined().optional(),
    intent: z.undefined().optional(),
  })
  .refine((value) => !value.intakeLesson || !value.intakeView);

export type AuthIntentSearch = Partial<
  Omit<z.infer<typeof intakeIntent>, "returnTo" | "intent">
> & {
  locale?: string;
  email?: string;
  intent?: "kids";
  returnTo?: SafeReturn;
};

export function parseAuthIntentSearch(raw: Record<string, unknown>): AuthIntentSearch {
  if (
    raw.intakeArea !== undefined ||
    raw.intakeCourse !== undefined ||
    raw.intakeLesson !== undefined ||
    raw.intakeView !== undefined
  ) {
    const { locale } = parseLocaleSearchParam(raw);
    const parsed = intakeIntent.safeParse(raw);
    return {
      locale: isSupportedLocale(locale) ? locale : undefined,
      ...(parsed.success ? parsed.data : {}),
    };
  }
  const email = z.string().trim().email().max(254).safeParse(raw.email);
  return {
    ...parseLocaleSearchParam(raw),
    ...(email.success ? { email: email.data } : {}),
    intent: raw.intent === "kids" ? "kids" : undefined,
    ...(isSafeAuthReturn(raw.returnTo) ? { returnTo: raw.returnTo } : {}),
  };
}

export function kidsSignupRedirect(origin: string, raw: AuthIntentSearch): string {
  const search = parseAuthIntentSearch(raw);
  if (search.intakeArea && search.intakeCourse) {
    const destination = new URL(`/courses/${search.intakeArea}/${search.intakeCourse}`, origin);
    destination.search = defaultStringifySearch({
      locale: search.locale,
      lesson: search.intakeLesson,
      view: search.intakeView,
    });
    return destination.toString();
  }
  if (search.intent !== "kids") {
    const destination = new URL(
      isSafeAuthReturn(search.returnTo) ? search.returnTo : "/dashboard",
      origin,
    );
    if (search.locale) destination.searchParams.set("locale", search.locale);
    return destination.toString();
  }
  const destination = new URL("/kids/family", origin);
  if (search.locale) destination.searchParams.set("locale", search.locale);
  return destination.toString();
}
