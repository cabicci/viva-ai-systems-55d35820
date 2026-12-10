import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

export const searchAdminLessons = createServerFn({ method: "POST" })
  .validator(z.object({
    query: z.string().max(2048),
    limit: z.number().int().min(1).max(100).optional(),
    minScore: z.number().finite().optional(),
    perLessonCap: z.number().int().min(1).max(100).optional(),
    preferLessonId: z.string().max(160).nullable().optional(),
    preferPathId: z.string().max(160).nullable().optional(),
  }).strict())
  .handler(async ({ data }) => {
    const { requireLessonDiagnosticsAdmin } = await import("./lesson-diagnostics.server");
    await requireLessonDiagnosticsAdmin();
    const { inspectPlatformSearch } = await import("./platform-search.server");
    const { query, ...options } = data;
    return inspectPlatformSearch(query, options);
  });

export const readAdminLessonMissions = createServerFn({ method: "POST" })
  .handler(async () => {
    const { requireLessonDiagnosticsAdmin } = await import("./lesson-diagnostics.server");
    await requireLessonDiagnosticsAdmin();
    const { getMissionsFromLessons } = await import("./mission-projection");
    const { loadUnifiedLessonsContent } = await import("./unified-lessons-content.server");
    return getMissionsFromLessons(await loadUnifiedLessonsContent());
  });
