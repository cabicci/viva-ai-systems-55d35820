import { aiLessonAccessExpiry, seconds } from "../ai-lesson-access.server";
import { resolveVerifiedRequestUser } from "../ssr-request-auth.server";
import { loadLocalePackageLesson } from "./load-locale-package-lesson.server";
import { isLessonInLocalePackage } from "./registry";
import type { LessonPackageLocale } from "./types";

export async function requireLearnerLessonAccess(lessonId: string) {
  const user = await resolveVerifiedRequestUser();
  if (!user) throw new Error("LESSON_ACCESS_REQUIRED");
  const expiresAt = await aiLessonAccessExpiry(user, lessonId);
  if (!Number.isFinite(expiresAt) || expiresAt <= seconds()) {
    throw new Error("LESSON_ACCESS_REQUIRED");
  }
}

export async function deliverLearnerPackage(input: {
  lessonId: string;
  locale: LessonPackageLocale;
}) {
  await requireLearnerLessonAccess(input.lessonId);
  if (!isLessonInLocalePackage(input.lessonId, input.locale)) return null;
  return loadLocalePackageLesson(input.locale, input.lessonId);
}
