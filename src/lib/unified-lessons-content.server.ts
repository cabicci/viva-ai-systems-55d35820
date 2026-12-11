import { PATHS } from "./curriculum-data";
import type { LessonContent } from "./lesson-catalog";
import { deriveDescription, deriveMission } from "./lesson-descriptions";
import type { IntroLessonContentKey } from "@/components/intro/lessons/lesson-registry";
import type { IntroLessonContent } from "@/components/intro/intro-lesson-types";
import { loadAllIntroLessonContent } from "@/components/intro/lessons";

function buildLessons(
  introContent: Record<IntroLessonContentKey, IntroLessonContent>,
): LessonContent[] {
  const out: LessonContent[] = [];
  const seen = new Set<string>();
  let globalOrder = 0;

  for (const path of PATHS) {
    for (const module of path.modules) {
      for (const lesson of module.lessons) {
        if (seen.has(lesson.id)) continue;
        const blocks = introContent[lesson.id as IntroLessonContentKey];
        if (!blocks) continue;
        seen.add(lesson.id);
        globalOrder += 1;
        out.push({
          id: lesson.id,
          order: globalOrder,
          title: lesson.title,
          stage: `${path.title.toUpperCase()} · ${module.title}`,
          difficulty: "مبتدئ",
          duration: "—",
          description: deriveDescription(blocks),
          mission: deriveMission(blocks),
          blocks,
        });
      }
    }
  }

  return out;
}

export async function loadUnifiedLessonsContent(): Promise<LessonContent[]> {
  return buildLessons(await loadAllIntroLessonContent());
}
