/** Opt-in at build time. The signing key belongs exclusively to the worker. */
export function coursePlaybackUrl(
  original: string,
  area: "ai" | "academic" | "technical",
  lesson: string,
  locale: string,
  course?: string,
): string {
  if (!original || import.meta.env.VITE_SIGNED_COURSE_PLAYBACK !== "true") return original;
  const query = new URLSearchParams({ area, lesson, locale });
  if (course) query.set("course", course);
  return "/api/course-playback?" + query;
}
