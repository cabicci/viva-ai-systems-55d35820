import { z } from "zod";
import { getPath } from "./curriculum-data";
import { selectIntroPrerequisiteLessons } from "./intro-prerequisite";
import { isLessonIncludedInTier } from "./plan-entitlements";
import { freeAccessSnapshot } from "./commerce/free-access";
import type { VerifiedRequestUser } from "./ssr-request-auth.server";

const timestamp = z.string().datetime({ offset: true });
const commercial = z.object({
  ai_lifetime_access: z.boolean(),
  ai_paid_line_access: z.boolean().optional(),
  ai_lesson_ids: z.array(z.string()),
  server_time: timestamp,
  check_at: timestamp,
});
const intro = selectIntroPrerequisiteLessons(getPath("intro")?.modules ?? []).map((l) => l.id);
export const seconds = () => Math.floor(Date.now() / 1000);

export function lease(server: string, until: string, maxSeconds: number) {
  const deadline = Math.floor(Date.parse(until) / 1000);
  const start = Math.floor(Date.parse(server) / 1000);
  return deadline > start ? Math.min(deadline, start + maxSeconds, seconds() + maxSeconds) : 0;
}

export async function aiLessonAccessExpiry(user: VerifiedRequestUser, lesson: string) {
  const db = user.supabase;
  if (intro.includes(lesson)) return seconds() + 300;
  const tier = await db.rpc("get_my_billing_access_tier");
  if (tier.error) throw new Error("access unavailable");
  if (
    (tier.data === "pro" || tier.data === "pro_plus") &&
    isLessonIncludedInTier(lesson, tier.data)
  )
    return seconds() + 300;
  if (user.verifiedSecondFactor) {
    const role = await db.rpc("has_role", { _user_id: user.userId, _role: "admin" });
    if (!role.error && role.data === true) return seconds() + 300;
  }
  if (tier.data === "free" && intro.length && isLessonIncludedInTier(lesson, "free")) {
    const progress = await db
      .from("lesson_progress")
      .select("lesson_id")
      .eq("user_id", user.userId)
      .eq("status", "completed")
      .in("lesson_id", intro);
    if (!progress.error && intro.every((id) => progress.data.some((row) => row.lesson_id === id)))
      return seconds() + 300;
  }
  const purchase = await db.rpc("get_my_commercial_access" as never);
  const rights = commercial.safeParse(purchase.data);
  if (!purchase.error && rights.success) {
    const r = rights.data;
    if ((r.ai_lifetime_access || r.ai_paid_line_access) && r.ai_lesson_ids.includes(lesson)) {
      const expires = lease(r.server_time, r.check_at, 300);
      if (expires > seconds()) return expires;
    }
  }
  const result = await db.rpc("get_my_free_access" as never);
  if (result.error) throw new Error("access unavailable");
  const window = freeAccessSnapshot.parse(result.data);
  return window.lesson_ids.includes(lesson) ? lease(window.server_time, window.valid_until, 30) : 0;
}
