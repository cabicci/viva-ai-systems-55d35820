import { KIDS_LEVELS, type KidsLevelId } from "./catalogue";
import type { SupportedLocale } from "@/lib/locale/types";

export function parseKidsCatalogueTitles(
  payload: unknown,
  levelId: KidsLevelId,
  locale: SupportedLocale,
): string[] | null {
  if (!payload || typeof payload !== "object") return null;
  const data = payload as { levelId?: unknown; locale?: unknown; titles?: unknown };
  const level = KIDS_LEVELS.find((entry) => entry.id === levelId)!;
  if (
    data.levelId !== levelId ||
    data.locale !== locale ||
    !Array.isArray(data.titles) ||
    data.titles.length !== level.lessonCount
  )
    return null;
  const titles = data.titles.map((entry: unknown, index) => {
    if (!entry || typeof entry !== "object") return null;
    const row = entry as { lessonNumber?: unknown; title?: unknown };
    return row.lessonNumber === index + 1 &&
      typeof row.title === "string" &&
      row.title.trim() &&
      row.title.length <= 160
      ? row.title.trim()
      : null;
  });
  return titles.every((title): title is string => typeof title === "string") ? titles : null;
}
