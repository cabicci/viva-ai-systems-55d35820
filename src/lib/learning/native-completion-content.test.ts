// @vitest-environment node
import { expect, it } from "vitest";
import { PATHS } from "@/lib/curriculum-data";
import { resolveLessonAccess } from "@/lib/locale-lessons/resolve-lesson-access";
import { nativeCompletionMission } from "./native-completion.server";

it("can resolve the completion prerequisite of every shipped available lesson in all four locales", async () => {
  const lessons = PATHS.flatMap((path) => path.modules.flatMap((module) => module.lessons)).filter(
    (lesson) => lesson.state === "available",
  );
  expect(lessons.length).toBeGreaterThan(0);
  const failures: string[] = [];
  for (const lesson of lessons) {
    for (const locale of ["ar-EG", "ar-MSA", "ar-Gulf", "en"] as const) {
      if (!resolveLessonAccess(lesson.id, locale).available) continue;
      try {
        const mission = await nativeCompletionMission(lesson.id, locale);
        expect(mission === null || (typeof mission === "string" && mission.length > 0)).toBe(true);
      } catch (error) {
        failures.push(`${lesson.id}/${locale}: ${String(error)}`);
      }
    }
  }
  expect(failures).toEqual([]);
}, 60000);
