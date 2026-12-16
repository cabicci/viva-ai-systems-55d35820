import { defaultStringifySearch } from "@tanstack/react-router";
import type { SupportedLocale } from "@/lib/locale/types";
import type { CourseArea } from "../contract";

export function intakeLoginUrl(
  area: CourseArea,
  course: string,
  locale: SupportedLocale,
  lesson?: string,
  view?: "contents",
) {
  return (
    "/login" +
    defaultStringifySearch({
      locale,
      intakeArea: area,
      intakeCourse: course,
      ...(lesson ? { intakeLesson: lesson } : view ? { intakeView: view } : {}),
    })
  );
}
export function resolveReturningChild(profiles: readonly { id: string }[], requested: string) {
  if (requested) return profiles.find((row) => row.id === requested)?.id;
  return profiles.length === 1 ? profiles[0].id : undefined;
}
export function resolveReturningStep<T extends { id: string }>(
  steps: readonly T[],
  requested: string,
) {
  return requested ? steps.find((row) => row.id === requested) : steps[0];
}
