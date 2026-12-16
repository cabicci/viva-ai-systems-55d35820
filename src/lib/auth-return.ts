import { defaultStringifySearch } from "@tanstack/react-router";
import {
  isAcademicAuthReturn,
  isInvitationAuthReturn,
  isLearnerAuthReturn,
  isTechnicalAuthReturn,
  parseAuthIntentSearch,
} from "@/lib/kids/auth-intent";
import { isSupportedLocale } from "@/lib/locale/resolve-locale";

/** Recovery carries only validated navigation context, never a requested email or payment data. */
export function parseRecoveryIntentSearch(raw: Record<string, unknown>) {
  const { locale, returnTo, intent, intakeArea, intakeCourse, intakeLesson, intakeView } =
    parseAuthIntentSearch(raw);
  return {
    locale: isSupportedLocale(locale) ? locale : undefined,
    returnTo,
    intent,
    ...(intakeArea && intakeCourse ? { intakeArea, intakeCourse, intakeLesson, intakeView } : {}),
  };
}

export function recoveryRedirectUrl(origin: string, raw: Record<string, unknown>): string {
  const destination = new URL("/reset-password", origin);
  const search = parseRecoveryIntentSearch(raw);
  if (search.intakeCourse) {
    // Preserve IDs such as "123" as strings through the router’s JSON parser.
    destination.search = defaultStringifySearch(search);
    return destination.toString();
  }
  for (const [key, value] of Object.entries(search)) {
    if (value) destination.searchParams.set(key, value);
  }
  return destination.toString();
}

/** Shared login/recovery return; every destination is revalidated at the boundary. */
export function authReturnNavigation(raw: Record<string, unknown>) {
  const search = parseRecoveryIntentSearch(raw);
  if (search.intakeArea && search.intakeCourse) {
    return {
      to: "/courses/$area/$courseId" as const,
      params: { area: search.intakeArea, courseId: search.intakeCourse },
      search: {
        locale: search.locale,
        ...(search.intakeLesson ? { lesson: search.intakeLesson } : {}),
        ...(search.intakeView ? { view: search.intakeView } : {}),
      },
      replace: true as const,
    };
  }
  if (search.intent === "kids") {
    return {
      to: "/kids/family" as const,
      search: { locale: search.locale },
      replace: true as const,
    };
  }
  if (isInvitationAuthReturn(search.returnTo)) {
    return {
      to: "/invitations/$invitationId" as const,
      params: { invitationId: search.returnTo.slice("/invitations/".length) },
      search: { locale: search.locale },
      replace: true as const,
    };
  }
  if (isAcademicAuthReturn(search.returnTo)) {
    const lessonId = search.returnTo.slice("/academic/learn/".length);
    return {
      to: "/academic/learn/$lessonId" as const,
      params: { lessonId },
      search: { locale: search.locale },
      replace: true as const,
    };
  }
  if (isTechnicalAuthReturn(search.returnTo)) {
    const lessonId = search.returnTo.slice("/technical/learn/".length);
    return {
      to: "/technical/learn/$lessonId" as const,
      params: { lessonId },
      search: { locale: search.locale },
      replace: true as const,
    };
  }
  if (isLearnerAuthReturn(search.returnTo)) {
    const [, , pathId, lessonId] = search.returnTo.split("/");
    return {
      to: "/learn/$pathId/$lessonId" as const,
      params: { pathId, lessonId },
      search: { locale: search.locale },
      replace: true as const,
    };
  }
  return {
    to: search.returnTo ?? ("/dashboard" as const),
    search: () => ({ locale: search.locale }),
    replace: true as const,
  };
}
