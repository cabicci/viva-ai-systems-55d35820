import type { IntroLessonContent } from "@/components/intro/intro-lesson-types";
import { nativeLessonIcons } from "./native-lesson-icons";
import { readNativeLesson } from "./read-native-lesson.functions";

export async function loadIntroLessonContent(lessonId: string): Promise<IntroLessonContent | null> {
  const content = await readNativeLesson({ data: { lessonId } });
  return content?.map(({ icon, ...section }) => ({ ...section, icon: nativeLessonIcons[icon] })) ?? null;
}
