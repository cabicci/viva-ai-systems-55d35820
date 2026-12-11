import {
  AlertCircle, BookOpen, CheckCircle2, Image as ImageIcon, Lightbulb,
  PlayCircle, Rocket, Scale, Sparkles, type LucideIcon,
} from "lucide-react";

// Keep the existing lesson glyphs identical across the server/client boundary.
export const nativeLessonIcons = {
  AlertCircle, BookOpen, CheckCircle2, ImageIcon, Lightbulb, PlayCircle, Rocket, Scale, Sparkles,
};
export type NativeLessonIconName = keyof typeof nativeLessonIcons;

const namesByIcon = new Map<LucideIcon, NativeLessonIconName>(
  (Object.keys(nativeLessonIcons) as NativeLessonIconName[]).map((name) => [nativeLessonIcons[name], name]),
);

export function nativeLessonIconName(icon: LucideIcon): NativeLessonIconName {
  const name = namesByIcon.get(icon);
  if (!name) throw new Error("LESSON_ICON_UNAVAILABLE");
  return name;
}
