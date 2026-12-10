import type { IntroLessonContent } from "@/components/intro/intro-lesson-types";
import type { MissionBlock } from "./lesson-catalog";

export function deriveMission(
  blocks: IntroLessonContent | undefined,
): MissionBlock | undefined {
  if (!blocks) return undefined;
  for (const section of blocks) {
    if (section.block.kind === "mission") {
      const m = section.block;
      return {
        title: section.title,
        intro: m.intro,
        prompt: m.prompt,
      };
    }
  }
  return undefined;
}

export function deriveDescription(
  blocks: IntroLessonContent | undefined,
): string {
  if (!blocks) return "";
  for (const section of blocks) {
    if (section.block.kind === "paragraphs") {
      return section.block.paragraphs[0] ?? "";
    }
  }
  return "";
}
