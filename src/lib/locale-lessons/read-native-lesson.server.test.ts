import { describe, expect, it, vi } from "vitest";
import { requireLearnerLessonAccess } from "./read-learner-package.server";
import { deliverNativeLesson } from "./read-native-lesson.server";
import { nativeLessonIcons } from "./native-lesson-icons";
import { INTRO_LESSON_CONTENT_KEYS, RUBRIC_LESSON_IDS, loadIntroLessonContent } from "@/components/intro/lessons/lesson-registry";

vi.mock("./read-learner-package.server", () => ({ requireLearnerLessonAccess: vi.fn() }));

describe("native lesson delivery", () => {
  it("requires the same lesson-specific authority as localized delivery", async () => {
    vi.mocked(requireLearnerLessonAccess).mockRejectedValueOnce(new Error("LESSON_ACCESS_REQUIRED"));
    const id = "builder-m6-l1-idea-to-page";
    await expect(deliverNativeLesson(id)).rejects.toThrow("LESSON_ACCESS_REQUIRED");
    expect(requireLearnerLessonAccess).toHaveBeenCalledWith(id);
  });

  it("round-trips every shipped lesson, including its section icons, activities and quizzes", async () => {
    for (const id of INTRO_LESSON_CONTENT_KEYS) {
      const delivered = await deliverNativeLesson(id);
      const original = await loadIntroLessonContent(id);
      const mission = original?.find(({ block }) => block.kind === "mission")?.block;
      expect(RUBRIC_LESSON_IDS.has(id), id).toBe(mission?.kind === "mission" && !!mission.rubric?.length || false);
      expect(delivered, id).not.toBeNull();
      expect(delivered!.map(({ icon, ...section }) => ({ ...section, icon: nativeLessonIcons[icon] }))).toEqual(original);
    }
  }, 60000);
});
