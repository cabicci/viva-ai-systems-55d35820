import { assertVerifiedAdmin as assertAdmin } from "@/lib/admin-role.server";
import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import {
  adminSubscriptionSchema,
  type AdminSubscriptionSnapshot,
} from "@/lib/billing/subscription-display";
import { assertReportRead } from "@/lib/reporting/read-result";

// IMPORTANT: do NOT import `@/integrations/supabase/client.server` at the top
// level — server-fn modules only strip handler bodies from the client bundle.
// Load the admin client inside each `.handler()` via dynamic import.
async function loadSupabaseAdmin() {
  const mod = await import("@/integrations/supabase/client.server");
  return mod.supabaseAdmin;
}

/**
 * Admin-only stats. Each handler:
 *  1. Authenticates via requireSupabaseAuth
 *  2. Verifies the user has role = 'admin' via has_role() RPC
 *  3. Uses supabaseAdmin to bypass RLS for aggregate reads
 */

/* -------------------------------------------------------------- */
/* Server-side gate for /admin route (beforeLoad)                 */
/* -------------------------------------------------------------- */

/**
 * Returns { isAdmin: true } only for authenticated admins.
 * Throws Unauthorized if no verified identity → caller treats as "go to /login".
 * Returns { isAdmin: false } if authenticated but not admin → caller redirects to /dashboard.
 *
 * Identity sources (both verified via getClaims, never client role claims):
 * - Authorization Bearer (client server-fn RPC via attachSupabaseAuth)
 * - masaarat_access_token cookie (SSR document requests after client sync)
 */
export const assertAdminAccess = createServerFn({ method: "GET" }).handler(
  async (): Promise<{ isAdmin: boolean; userId: string; needsVerification?: boolean }> => {
    const { resolveVerifiedRequestUser } = await import("@/lib/ssr-request-auth.server");
    const auth = await resolveVerifiedRequestUser();
    if (!auth) {
      throw new Error("Unauthorized: No valid session");
    }

    if (!auth.verifiedSecondFactor) {
      // RLS exposes only this caller's own role. This read can direct them to
      // the challenge but can never authorize access to administrative data.
      const { data, error } = await auth.supabase
        .from("user_roles")
        .select("role")
        .eq("user_id", auth.userId)
        .eq("role", "admin")
        .maybeSingle();
      if (error) throw new Error("Authorization check failed");
      return { userId: auth.userId, isAdmin: false, needsVerification: !!data };
    }
    const { data, error } = await auth.supabase.rpc("has_role", {
      _user_id: auth.userId,
      _role: "admin",
    });
    if (error) throw new Error("Authorization check failed");
    return { isAdmin: data === true, userId: auth.userId };
  },
);

/* -------------------------------------------------------------- */
/* Overview stats                                                  */
/* -------------------------------------------------------------- */

export type AdminOverview = {
  totalUsers: number;
  newUsers7d: number;
  activeToday: number;
  lessonsCompleted: number;
  missionsSubmitted: number;
  subscriptionSnapshot: AdminSubscriptionSnapshot | null;
};

async function readSubscriptionSummary(context: {
  supabase: SupabaseClient<Database>;
  userId: string;
}): Promise<AdminSubscriptionSnapshot | null> {
  try {
    const { data, error } = await context.supabase.rpc(
      "commerce_command" as never,
      {
        p_action: "admin_subscription_display",
        p_data: {},
      } as never,
    );
    if (error) return null;
    const parsed = adminSubscriptionSchema.safeParse(data);
    return parsed.success && parsed.data.actorUserId === context.userId ? parsed.data : null;
  } catch {
    return null;
  }
}

export const getAdminOverview = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AdminOverview> => {
    await assertAdmin(context);
    const supabaseAdmin = await loadSupabaseAdmin();
    const [overview, subscriptionSnapshot, missionRead] = await Promise.all([
      context.supabase.rpc("get_admin_overview"),
      readSubscriptionSummary(context),
      supabaseAdmin
        .from("mission_submissions")
        .select("id", { count: "exact", head: true })
        .in("status", ["submitted", "evaluating", "passed", "failed", "needs_revision"])
        .not("submission_metadata", "cs", '{"skipped":true}'),
    ]);
    const { data } = assertReportRead("admin overview", overview);
    const { count: missionsSubmitted } = assertReportRead("submitted missions", missionRead);
    if (missionsSubmitted == null) throw new Error("Submitted mission count unavailable");
    const row = (data ?? {}) as Record<string, number | string | null>;
    const n = (v: unknown) => Number(v ?? 0) || 0;
    return {
      totalUsers: n(row.total_users),
      newUsers7d: n(row.new_users_7d),
      activeToday: n(row.active_today),
      lessonsCompleted: n(row.lessons_completed),
      missionsSubmitted,
      subscriptionSnapshot,
    };
  });

/* -------------------------------------------------------------- */
/* Recent activity                                                 */
/* -------------------------------------------------------------- */

export type RecentSignup = {
  id: string;
  email: string | null;
  createdAt: string;
};

export type RecentLesson = {
  userId: string;
  lessonId: string;
  status: string;
  updatedAt: string;
};

export type RecentMission = {
  userId: string;
  missionId: string;
  lessonId: string | null;
  status: string;
  score: number | null;
  submittedAt: string | null;
};

export type AdminActivity = {
  signups: RecentSignup[];
  lessons: RecentLesson[];
  missions: RecentMission[];
};

export const getAdminActivity = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AdminActivity> => {
    await assertAdmin(context);
    const supabaseAdmin = await loadSupabaseAdmin();

    // Fetch up to 5 pages (500 users) to keep "Recent signups" accurate
    // beyond the first 20. listUsers returns by created_at desc by default,
    // but we re-sort defensively before slicing.
    const collected: Array<{ id: string; email?: string | null; created_at: string }> = [];
    for (let page = 1; page <= 5; page++) {
      const { data: usersPage } = assertReportRead(
        "recent signups",
        await supabaseAdmin.auth.admin.listUsers({
          page,
          perPage: 100,
        }),
      );
      const batch = usersPage?.users ?? [];
      if (batch.length === 0) break;
      collected.push(...batch);
      if (batch.length < 100) break;
    }
    const signups: RecentSignup[] = collected
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      .slice(0, 20)
      .map((u) => ({
        id: u.id,
        email: u.email ?? null,
        createdAt: u.created_at,
      }));

    const { data: lessonRows } = assertReportRead(
      "recent lessons",
      await supabaseAdmin
        .from("user_lesson_status")
        .select("user_id, lesson_id, status, updated_at")
        .order("updated_at", { ascending: false })
        .limit(20),
    );
    const lessons: RecentLesson[] = (lessonRows ?? []).map((r) => ({
      userId: r.user_id,
      lessonId: r.lesson_id,
      status: r.status,
      updatedAt: r.updated_at,
    }));

    const { data: missionRows } = assertReportRead(
      "recent missions",
      await supabaseAdmin
        .from("mission_submissions")
        .select(
          "user_id, mission_id, lesson_id, status, score, submitted_at, updated_at, skipped:submission_metadata->skipped",
        )
        .order("updated_at", { ascending: false })
        .limit(10),
    );
    const missions: RecentMission[] = (missionRows ?? []).map((r) => ({
      userId: r.user_id,
      missionId: r.mission_id,
      lessonId: r.lesson_id,
      status: r.skipped === true ? "skipped" : r.status,
      score: r.skipped === true || r.score == null ? null : Number(r.score),
      submittedAt: r.submitted_at ?? r.updated_at,
    }));

    return { signups, lessons, missions };
  });

/* -------------------------------------------------------------- */
/* Paginated users list                                            */
/* -------------------------------------------------------------- */

export type AdminUserRow = {
  id: string;
  email: string | null;
  createdAt: string;
  lastSignInAt: string | null;
  bannedUntil?: string | null;
};

export type AdminUsersPage = {
  users: AdminUserRow[];
  page: number;
  pageSize: number;
  total: number | null;
  hasMore: boolean;
};

export const listUsersInput = z.object({
  page: z.number().int().min(1).max(10_000).default(1),
  pageSize: z.number().int().min(5).max(100).default(25),
});

export const listUsers = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => listUsersInput.parse(input ?? {}))
  .handler(async ({ data, context }): Promise<AdminUsersPage> => {
    await assertAdmin(context);
    const supabaseAdmin = await loadSupabaseAdmin();

    const { page, pageSize } = data;
    const { data: res } = assertReportRead(
      "users",
      await supabaseAdmin.auth.admin.listUsers({ page, perPage: pageSize }),
    );

    const rawUsers = res?.users ?? [];
    const users: AdminUserRow[] = rawUsers.map((u) => ({
      id: u.id,
      email: u.email ?? null,
      createdAt: u.created_at,
      lastSignInAt: u.last_sign_in_at ?? null,
      bannedUntil: u.banned_until ?? null,
    }));

    const totalRaw = (res as unknown as { total?: number })?.total;
    const total = typeof totalRaw === "number" ? totalRaw : null;
    const hasMore = total != null ? page * pageSize < total : users.length === pageSize;

    return { users, page, pageSize, total, hasMore };
  });

/* -------------------------------------------------------------- */
/* Path distribution & drop-off                                    */
/* -------------------------------------------------------------- */

export type PathDistribution = {
  pathId: string;
  completedLessons: number;
  activeUsers: number;
};

export type DropOffLesson = {
  lessonId: string;
  startedCount: number;
};

export type AdminInsights = {
  pathDistribution: PathDistribution[];
  dropOffLessons: DropOffLesson[];
};

export const getAdminInsights = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AdminInsights> => {
    await assertAdmin(context);

    // SQL-side aggregation — no row scan in JS.
    const { data } = assertReportRead(
      "admin insights",
      await context.supabase.rpc("get_admin_insights"),
    );
    const payload = (data ?? {}) as {
      path_distribution?: Array<{
        path_id: string;
        completed_lessons: number | string;
        active_users: number | string;
      }>;
      drop_off_lessons?: Array<{ lesson_id: string; started_count: number | string }>;
    };
    const n = (v: unknown) => Number(v ?? 0) || 0;
    return {
      pathDistribution: (payload.path_distribution ?? []).map((r) => ({
        pathId: r.path_id,
        completedLessons: n(r.completed_lessons),
        activeUsers: n(r.active_users),
      })),
      dropOffLessons: (payload.drop_off_lessons ?? []).map((r) => ({
        lessonId: r.lesson_id,
        startedCount: n(r.started_count),
      })),
    };
  });
