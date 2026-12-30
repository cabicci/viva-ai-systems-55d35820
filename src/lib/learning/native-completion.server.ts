import type { Database } from "@/integrations/supabase/types";
import { PATHS } from "@/lib/curriculum-data";
import { aiLessonAccessExpiry, seconds } from "@/lib/ai-lesson-access.server";
import type { VerifiedRequestUser } from "@/lib/ssr-request-auth.server";
import type { SupportedLocale } from "@/lib/locale/types";
import { resolveLessonAccess } from "@/lib/locale-lessons/resolve-lesson-access";
import { loadLocalePackageLesson } from "@/lib/locale-lessons/load-locale-package-lesson.server";
import { loadIntroLessonContent } from "@/components/intro/lessons/lesson-registry";
import { adaptPackageMissionsFromSections } from "@/lib/locale-lessons/adapt-package-to-live-mission";

/** Resolve the mission from shipped content, never from a client's gate verdict. */
export async function nativeCompletionMission(lessonId: string, locale: SupportedLocale) {
  const content = resolveLessonAccess(lessonId, locale);
  if (!content.available) throw new Error("LESSON_CONTENT_UNAVAILABLE");
  if (content.contentSource === "locale-package-json" && content.effectiveLocale !== "ar-EG") {
    const pkg = await loadLocalePackageLesson(content.effectiveLocale, lessonId);
    if (!pkg) throw new Error("LESSON_CONTENT_UNAVAILABLE");
    // Same first-mission rule as the lesson page. Malformed content fails closed.
    const mission = adaptPackageMissionsFromSections(pkg.lessonId, pkg.sections)[0];
    return mission?.rubric.length ? mission.missionId : null;
  }
  const sections = await loadIntroLessonContent(lessonId);
  if (!sections) throw new Error("LESSON_CONTENT_UNAVAILABLE");
  const block = sections.find((section) => section.block.kind === "mission")?.block;
  return block?.kind === "mission" && Array.isArray(block.rubric) && block.rubric.length
    ? (block.missionId ?? `${block.lessonId ?? lessonId}::mission`)
    : null;
}

export async function completeNativeLessonForUser(
  input: { lessonId: string; locale: SupportedLocale },
  user: VerifiedRequestUser,
) {
  const lesson = PATHS.flatMap((path) => path.modules.flatMap((module) => module.lessons)).find(
    (candidate) => candidate.id === input.lessonId && candidate.state === "available",
  );
  if (!lesson) throw new Error("LESSON_CONTENT_UNAVAILABLE");
  const expiry = await aiLessonAccessExpiry(user, input.lessonId);
  if (!Number.isFinite(expiry) || expiry <= seconds()) throw new Error("LESSON_ACCESS_REQUIRED");
  let missionId = await nativeCompletionMission(input.lessonId, input.locale);
  // Preserve the existing admin exception, with the protected server-side identity.
  if (user.verifiedSecondFactor) {
    const role = await user.supabase.rpc("has_role", { _user_id: user.userId, _role: "admin" });
    if (role.error) throw new Error("LESSON_ACCESS_UNAVAILABLE");
    if (role.data === true) missionId = null;
  }
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  if (expiry <= seconds()) throw new Error("LESSON_ACCESS_REQUIRED");
  // SQL 0084 and 0094 accept null for lessons without a mission. The generated
  // RPC signature can drop that nullability when the schema is refreshed.
  type Args = Database["public"]["Functions"]["complete_native_lesson"]["Args"];
  const args = {
    p_user: user.userId,
    p_lesson: input.lessonId,
    p_mission: missionId,
  } satisfies Omit<Args, "p_mission"> & { p_mission: Args["p_mission"] | null };
  const result = await supabaseAdmin.rpc("complete_native_lesson", args as Args);
  if (result.error) throw new Error(result.error.message);
  const receipt = result.data as { userId?: string; lessonId?: string; status?: string } | null;
  if (
    receipt?.userId !== user.userId ||
    receipt.lessonId !== input.lessonId ||
    receipt.status !== "completed"
  )
    throw new Error("LESSON_COMPLETION_UNCONFIRMED");
  return { userId: user.userId, lessonId: input.lessonId, status: "completed" as const };
}
