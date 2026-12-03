import { curriculumCatalogue } from "@/lib/course-system/intake/client";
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
import { readKidsLevelOutline } from "./kids-level-outline.server";
import { isProgramId } from "./ai-program";
import { summary, type Outline, type Group } from "./outline";
import type { SupportedLocale } from "@/lib/locale/types";

// At most eight public catalogue groups in four languages. Cache only completed anonymous
// results. In-flight fetches belong to the Worker request that initiated them.
const catalogueCache = new Map<string, { expires: number; courses: Outline[] }>();
export async function readOutlines(group: Group, locale: SupportedLocale): Promise<Outline[]> {
  // Each Kids level caches its own approved response for both detail and list reads.
  if (group === "levels") return loadCatalogue(group, locale);
  const key = group + ":" + locale;
  const cached = catalogueCache.get(key);
  if (cached && cached.expires > Date.now()) return cached.courses;
  const courses = await loadCatalogue(group, locale);
  catalogueCache.set(key, { expires: Date.now() + 60_000, courses });
  return courses;
}

async function loadCatalogue(group: Group, locale: SupportedLocale): Promise<Outline[]> {
  if (group === "paths")
    return PATHS.map((p) => ({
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
    })).filter((p) => p.stations.length);
  if (group === "workshop") {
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
      .filter((c) => c.released && !c.reviewOnly)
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
  if (group === "levels") {
    const levels: Outline[] = [];
    for (const level of KIDS_LEVELS) levels.push(await readKidsLevelOutline(level, locale));
    return levels;
  }
  const courses = await curriculumCatalogue(group, locale);
  return courses.flatMap((c) => {
    if (c.area !== group || !isProgramId(c.id)) return [];
    const entry = `/courses/${group}/${c.id}`;
    return [
      {
        group,
        id: c.id,
        title: c.title,
        entry,
        description:
          c.publicSummary ||
          courseOverview(c.id, locale)?.catalogue ||
          summary(c.title, c.stations, locale),
        stations: c.stations.map((s) => ({
          id: s.id,
          title: s.title,
          steps: s.steps.map((l) => ({
            id: l.id,
            title: l.title,
            ...(l.publicObjective && { publicObjective: l.publicObjective }),
            entry: entry + "?lesson=" + encodeURIComponent(l.id),
          })),
        })),
      },
    ];
  });
}

export async function readOutline(group: Group, locale: SupportedLocale, id: string) {
  if (group === "levels") {
    const level = KIDS_LEVELS.find((entry) => entry.id === id);
    return level ? readKidsLevelOutline(level, locale) : null;
  }
  return (await readOutlines(group, locale)).find((course) => course.id === id) ?? null;
}
