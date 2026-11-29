import { curriculumCatalogue, curriculumCourseSummary } from "@/lib/course-system/intake/client";
import { courseOverview } from "@/lib/course-system/intake/course-overviews";
import { academicCatalogue } from "@/lib/academic-education/client";
import { getAcademicStationTitle } from "@/lib/academic-education/station-titles";
import { PATHS } from "@/lib/curriculum-data";
import {
  getCurriculumLessonLabel,
  getCurriculumModuleLabel,
  getCurriculumPathLabel,
} from "@/lib/locale-curriculum/resolve-curriculum-label";
import { getPathDefinition } from "@/lib/path-story";
import { KIDS_LEVELS } from "@/lib/kids/catalogue";
import { getTechnicalCurriculumPreview } from "@/lib/technical-track-preview";
import { supabase } from "@/integrations/supabase/client";
import { isProgramId } from "./ai-program";
import { summary, type Outline, type Group } from "./outline";
import type { SupportedLocale } from "@/lib/locale/types";

const summaries = new Map<string, { expires: number; outline: Outline }>();
const approvedLevels = new Map<string, { expires: number; outline: Outline }>();

export async function readOutlines(
  group: Group,
  locale: SupportedLocale,
  id?: string,
): Promise<Outline[]> {
  if (group === "paths")
    return PATHS.filter((p) => !id || p.id === id)
      .map((p) => ({
        id: p.id,
        group,
        title: getCurriculumPathLabel(locale, p.id, "title"),
        description: getCurriculumPathLabel(locale, p.id, "tagline"),
        entry: "/curriculum",
        stations: p.modules
          .map((m) => ({
            id: m.id,
            title: getCurriculumModuleLabel(locale, m.id, "title"),
            steps: m.lessons.flatMap((l) =>
              l.state === "available" && l.route
                ? [{ id: l.id, title: getCurriculumLessonLabel(locale, l.id), entry: l.route }]
                : [],
            ),
          }))
          .filter((m) => m.steps.length),
      }))
      .filter((p) => p.stations.length);
  if (group === "workshop") {
    if (id && id !== "furniture") return [];
    const copy = getPathDefinition("technical", locale);
    return [
      {
        group,
        id: "furniture",
        title: copy.title,
        description: copy.intro,
        entry: "/technical/courses/furniture",
        stations: getTechnicalCurriculumPreview(locale).flatMap((s) =>
          s.modules.map((m) => ({
            id: m.id,
            title: m.title,
            steps: m.lessons.map((l) => ({ ...l, entry: "/technical/learn/" + l.id })),
          })),
        ),
      },
    ];
  }
  if (group === "studies") {
    const courses = await academicCatalogue(locale);
    return courses
      .filter((c) => c.released && !c.reviewOnly && (!id || c.id === id))
      .map((c) => {
        const stations = [...new Set(c.lessons.map((l) => l.moduleId))].map((mid) => ({
          id: mid,
          title: getAcademicStationTitle(mid, locale) ?? mid,
          steps: c.lessons
            .filter((l) => l.moduleId === mid)
            .map((l) => ({ id: l.id, title: l.title, entry: "/academic/learn/" + l.id })),
        }));
        return {
          id: c.id,
          group,
          title: c.title,
          description: summary(c.title, stations, locale),
          entry: "/academic/courses/" + c.id,
          stations,
        };
      });
  }
  if (group === "levels")
    return Promise.all(
      KIDS_LEVELS.filter((l) => !id || l.id === id).map(async (level) => {
        const key = level.id + ":" + locale;
        const cached = approvedLevels.get(key);
        if (cached && cached.expires > Date.now()) return cached.outline;
        const { data, error } = await supabase.functions.invoke("kids-catalogue", {
          body: { levelId: level.id, locale },
        });
        if (
          error ||
          data?.levelId !== level.id ||
          data.locale !== locale ||
          !Array.isArray(data.titles) ||
          data.titles.length !== level.lessonCount
        )
          throw new Error("Kids catalogue unavailable");
        const copy = getPathDefinition("kids", locale, level.ages);
        const entry = "/kids/" + level.id;
        const steps = data.titles.map((row: { lessonNumber: number; title: string }, i: number) => {
          if (row.lessonNumber !== i + 1 || !row.title?.trim())
            throw new Error("Invalid kids outline");
          return { id: String(i + 1), title: row.title, entry: entry + "/" + (i + 1) };
        });
        const outline = {
          group,
          id: level.id,
          title: copy.title,
          description: copy.intro,
          entry,
          stations: [{ id: level.id, title: copy.title, steps }],
        };
        approvedLevels.set(key, { expires: Date.now() + 60_000, outline });
        return outline;
      }),
    );
  const cacheKey = group + ":" + locale + ":" + id;
  const cached = id && summaries.get(cacheKey);
  if (cached && cached.expires > Date.now()) return [cached.outline];
  const courses = id
    ? [await curriculumCourseSummary(group, locale, id)]
    : await curriculumCatalogue(group, locale);
  const outlines = courses.flatMap((c) => {
    if (!c || c.area !== group || !isProgramId(c.id) || (id && c.id !== id)) return [];
    const entry = `/courses/${group}/${c.id}`;
    return [
      {
        group,
        id: c.id,
        title: c.title,
        entry,
        description:
          courseOverview(c.id, locale)?.catalogue || summary(c.title, c.stations, locale),
        stations: c.stations.map((s) => ({
          id: s.id,
          title: s.title,
          steps: s.steps.map((l) => ({
            id: l.id,
            title: l.title,
            entry: entry + "?lesson=" + encodeURIComponent(l.id),
          })),
        })),
      },
    ];
  });
  // Retain only successful public projections, never request-bound promises or missing IDs.
  for (const outline of outlines) {
    const key = group + ":" + locale + ":" + outline.id;
    summaries.delete(key);
    summaries.set(key, { expires: Date.now() + 60_000, outline });
    if (summaries.size > 256) summaries.delete(summaries.keys().next().value!);
  }
  return outlines;
}
