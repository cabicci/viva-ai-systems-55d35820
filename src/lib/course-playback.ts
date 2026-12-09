/** The signing key belongs exclusively to the worker. */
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

const clipId = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export function curriculumVideoId(source: string) {
  let url: URL;
  try {
    url = new URL(source);
  } catch {
    return null;
  }
  if (url.username || url.password) return null;
  const parts = url.pathname.split("/");
  if (
    url.origin === "https://iframe.mediadelivery.net" &&
    parts.length === 4 &&
    parts[1] === "embed" &&
    parts[2] === "670679" &&
    clipId.test(parts[3])
  )
    return parts[3];
  if (
    url.origin === "https://vz-d1bea55a-846.b-cdn.net" &&
    parts.length === 3 &&
    parts[2] === "play_480p.mp4" &&
    clipId.test(parts[1])
  )
    return parts[1];
  return null;
}

export function curriculumPlaybackLesson<
  T extends { assets: { type: string; id: string; url?: string }[] },
>(
  lesson: T,
  scope: { area: string; course: string; lesson: string; profileId?: string },
  locale: string,
  version: string,
): T {
  if (import.meta.env.VITE_SIGNED_COURSE_PLAYBACK !== "true") return lesson;
  return {
    ...lesson,
    assets: lesson.assets.map((asset) => {
      if (asset.type !== "video" || !asset.url || !curriculumVideoId(asset.url)) return asset;
      const params = new URLSearchParams({
        area: "curriculum",
        line: scope.area,
        course: scope.course,
        lesson: scope.lesson,
        locale,
        asset: asset.id,
        version,
      });
      if (scope.profileId) params.set("profileId", scope.profileId);
      return { ...asset, url: "/api/course-playback?" + params };
    }),
  };
}
