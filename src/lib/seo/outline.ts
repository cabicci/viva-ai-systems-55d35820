import { localizedUrl, origin } from "./language-urls";
import type { CourseArea } from "@/lib/course-system/contract";
import type { SupportedLocale } from "@/lib/locale/types";
import { aiProgramPath } from "./ai-program";
import { isManagementCourse, managementProgramPath } from "./management-program";

export const groups = [
  "ai",
  "academic",
  "technical",
  "kids",
  "paths",
  "studies",
  "workshop",
  "levels",
] as const;
export type Group = (typeof groups)[number];
export const nativeGroup = {
  ai: "paths",
  academic: "studies",
  technical: "workshop",
  kids: "levels",
} as const;
export const areaForGroup: Record<Group, CourseArea> = {
  ai: "ai",
  academic: "academic",
  technical: "technical",
  kids: "kids",
  paths: "ai",
  studies: "academic",
  workshop: "technical",
  levels: "kids",
};
export type OutlineStep = { id: string; title: string; entry: string; publicObjective?: string };
export type Outline = {
  id: string;
  group: Group;
  title: string;
  description: string;
  entry: string;
  stations: { id: string; title: string; steps: OutlineStep[] }[];
};

export function outlinePath(group: Group, id: string) {
  if (group === "ai") return aiProgramPath(id);
  if (group === "academic" && isManagementCourse({ area: group, id }))
    return managementProgramPath(id);
  return `/outlines/${group}/${encodeURIComponent(id)}`;
}
export function lessonPath(group: Group, id: string, step: string) {
  return `/lessons/${group}/${encodeURIComponent(id)}/${encodeURIComponent(step)}`;
}
export function withLocale(path: string, locale: SupportedLocale) {
  return path + (path.includes("?") ? "&" : "?") + "locale=" + locale;
}
export const site = origin;
export function pageHead(
  path: string,
  name: string,
  description: string,
  locale: SupportedLocale,
  structured?: Record<string, unknown>,
) {
  const title = name + (locale === "en" ? " | Masaarat" : " | مسارات");
  const url = localizedUrl(path, locale);
  return {
    meta: [
      { title },
      { name: "description", content: description },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:url", content: url },
      { name: "twitter:title", content: title },
      { name: "twitter:description", content: description },
    ],
    links: [{ rel: "canonical", href: url }],
    scripts: structured
      ? [
          {
            type: "application/ld+json",
            children: JSON.stringify({
              "@context": "https://schema.org",
              ...structured,
              url,
              inLanguage: locale === "en" ? "en" : "ar",
            }).replace(/</g, "\\u003c"),
          },
        ]
      : [],
  };
}
export function summary(title: string, stations: { title: string }[], locale: SupportedLocale) {
  const topics = stations
    .slice(0, 3)
    .map((s) => s.title)
    .join(locale === "en" ? ", " : "، ");
  return locale === "en"
    ? `Explore the ${title} course${topics ? ", including " + topics : ""}.`
    : `تعرّف على منهج «${title}»${topics ? "، ومن موضوعاته " + topics : ""}.`;
}
export const provider = { "@type": "EducationalOrganization", name: "Masaarat", url: site };
