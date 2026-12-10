import { loadIntroLessonContent } from "@/components/intro/lessons/lesson-registry";
import { requireLearnerLessonAccess } from "./read-learner-package.server";
import { nativeLessonIconName } from "./native-lesson-icons";

export async function deliverNativeLesson(lessonId: string) {
  await requireLearnerLessonAccess(lessonId);
  const content = await loadIntroLessonContent(lessonId);
  return content?.map(({ icon, ...section }) => ({ ...section, icon: nativeLessonIconName(icon) })) ?? null;
}
