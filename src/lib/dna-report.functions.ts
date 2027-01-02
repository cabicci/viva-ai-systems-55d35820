import { assertVerifiedAdmin as assertAdmin } from "@/lib/admin-role.server";
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { PATHS, totalLessons, totalAvailableLessons } from "@/lib/curriculum-data";
import { enforceRateLimit } from "./rate-limit.server";
import { captureReportRead as safe, reportSampleLabel } from "@/lib/reporting/read-result";


const DNA_REPORTS_BUCKET = "dna-reports";

function storageConfig() {
  const url = process.env.SUPABASE_URL?.replace(/\/+$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Missing backend storage configuration");
  return { url, key };
}

function encodeStoragePath(path: string) {
  return path.split("/").filter(Boolean).map(encodeURIComponent).join("/");
}

type DnaStorageObject = {
  id?: string | null;
  name?: string;
  created_at?: string | null;
  metadata?: { size?: number } | null;
};

async function storageErrorMessage(response: Response) {
  const text = await response.text();
  try {
    const body = JSON.parse(text) as { message?: string; error?: string; msg?: string };
    return body.message ?? body.error ?? body.msg ?? text;
  } catch {
    return text || response.statusText;
  }
}

async function storageFetch(path: string, init: RequestInit = {}) {
  const { url, key } = storageConfig();
  return fetch(`${url}/storage/v1/${path}`, {
    ...init,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      ...(init.headers ?? {}),
    },
  });
}

function truncate(s: string | null | undefined, max = 2000): string {
  if (!s) return "";
  if (s.length <= max) return s;
  return s.slice(0, max) + "…[truncated]";
}

function fmtErr(v: unknown): string {
  if (v && typeof v === "object" && "__error" in (v as any)) {
    return `_(تعذّر جلب البيانات — ${(v as any).__error})_`;
  }
  return "";
}

function rows<T = any>(v: unknown): T[] {
  if (!v || typeof v !== "object") return [];
  if ("__error" in (v as any)) return [];
  const data = (v as any).data;
  return Array.isArray(data) ? (data as T[]) : [];
}

function countOf(v: unknown): number | null {
  if (!v || typeof v !== "object") return null;
  if ("__error" in (v as any)) return null;
  const c = (v as any).count;
  return typeof c === "number" && Number.isSafeInteger(c) && c >= 0 ? c : null;
}

export const generateDnaReport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context);
    // Heavy aggregate report — cap per-admin generation rate to protect DB.
    await enforceRateLimit({
      userId: context.userId,
      bucketKey: "dna-report:generate",
      maxCalls: 6,
      windowSeconds: 3600,
    });
    // Use service-role client to bypass RLS for cross-user aggregates.
    // (admin RLS tables like learner_events / mission_submissions return
    //  silently empty under the user client.)
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const supabase = supabaseAdmin;
    const now = new Date();
    const stamp = now.toISOString();

    // Bound response rows. Exact counts may still scan all matching rows.
    const ROW_CAP = 5000;

    // ---------- Parallel data collection ----------
    const [
      activeDevicesRes,
      subscriptionsRes,
      lessonProgressRes,
      userLessonStatusRes,
      activityTimeRes,
      streaksRes,
      missionsAggRes,
      learnerEventsRes,
      errorLogsRes,
      knowledgeChunksRes,
      roadmapRes,
      rolesRes,
    ] = await Promise.all([
      safe("user_active_device count", supabase.from("user_active_device").select("user_id", { count: "exact", head: true })),
      safe("user_subscriptions tiers", supabase.from("user_subscriptions").select("tier,status", { count: "exact" }).limit(ROW_CAP)),
      safe("lesson_progress all", supabase.from("lesson_progress").select("user_id,lesson_id,status", { count: "exact" }).limit(ROW_CAP)),
      safe("user_lesson_status all", supabase.from("user_lesson_status").select("user_id,lesson_id,status", { count: "exact" }).limit(ROW_CAP)),
      safe("user_activity_time top", supabase.from("user_activity_time").select("user_id,total_seconds").order("total_seconds", { ascending: false }).limit(10)),
      safe("user_streaks all", supabase.from("user_streaks").select("user_id,current_streak,longest_streak,last_activity_date", { count: "exact" }).limit(ROW_CAP)),
      safe("mission_submissions all", supabase.from("mission_submissions").select("status,score,mission_id,evaluated_at,created_at,skipped:submission_metadata->skipped", { count: "exact" }).limit(ROW_CAP)),
      safe("learner_events all", supabase.from("learner_events").select("event_type,created_at", { count: "exact" }).order("created_at", { ascending: false }).limit(ROW_CAP)),
      safe("client_error_logs recent", supabase.from("client_error_logs").select("scope,message,created_at").gte("created_at", new Date(Date.now() - 7 * 86400_000).toISOString()).order("created_at", { ascending: false }).limit(50)),
      safe("knowledge_chunks count", supabase.from("knowledge_chunks").select("id", { count: "exact", head: true })),
      safe("roadmap_items all", supabase.from("roadmap_items").select("*").order("phase").order("sort_order").limit(1000)),
      safe("user_roles all", supabase.from("user_roles").select("user_id,role").limit(1000)),
    ]);

    // ---------- Compute stats ----------
    const out: string[] = [];
    const push = (s: string) => out.push(s);
    const h1 = (t: string) => push(`\n# ${t}\n`);
    const h2 = (t: string) => push(`\n## ${t}\n`);
    const h3 = (t: string) => push(`\n### ${t}\n`);

    // ===== 1. Executive Summary =====
    h1("DNA Report — لقطة للمنصة مع توضيح حدود القراءات");
    push(`> **Generated:** ${stamp}`);
    push(`> **Purpose:** الملف ده هو DNA المنصة. أي حد يقراه يفهم كل اللي بنبنيه ويقدر يكمل من نفس النقطة من غير ما يرجعلنا.`);
    h2("1. نظرة عامة");
    push(`- **اسم المنصة:** مسارات · masaarat.ai`);
    push(`- **الجمهور:** مبتدئين عرب (لهجة مصرية) عايزين يتعلموا الـ AI من الصفر.`);
    push(`- **الـ Tech Stack:**`);
    push(`  - Frontend/SSR: **TanStack Start v1** + React 19 + Vite 7`);
    push(`  - Backend: **Supabase** (Postgres + Auth + Storage) via **Lovable Cloud**`);
    push(`  - Server logic: **TanStack \`createServerFn\`** (مش Edge Functions)`);
    push(`  - Runtime: **Cloudflare Workers** (workerd, nodejs_compat)`);
    push(`  - Styling: **Tailwind v4** + semantic tokens في \`src/styles.css\``);
    push(`  - AI: **Lovable AI Gateway** (Gemini + GPT models) + ElevenLabs + D-ID + Bunny Stream`);
    push(`- **URLs:**`);
    push(`  - Public: \`https://masaarat.ai\``);
    push(`  - Legacy/dev deploy (internal diagnostics only):`);
    push(`    - Preview: \`https://id-preview--db3e0659-63cc-4b7e-8985-61692a4adc4a.lovable.app\``);
    push(`    - Historical publish slug: \`https://ai-ecosystem-hub-72.lovable.app\``);

    // ===== 2. Architecture =====
    h2("2. Architecture Map");
    h3("Routes");
    push("الـ routes تتبع نظام TanStack file-based في `src/routes/`:");
    const ROUTES = [
      ["/", "Landing page"],
      ["/login, /signup, /forgot-password, /reset-password", "Auth"],
      ["/onboarding", "Legacy redirect (→ /login or /dashboard)"],
      ["/dashboard", "لوحة المتعلّم الرئيسية"],
      ["/curriculum", "عرض كل الـ paths والـ modules"],
      ["/learn/$pathId/$lessonId", "صفحة الدرس الواحد (الـ engine الأساسي)"],
      ["/ai-assistant", "محادثة AI"],
      ["/assistant-runtime", "Assistant runtime view"],
      ["/image-gallery, /image-gallery/$path", "معرض الصور"],
      ["/build-logs", "سجلّات الـ builds للمستخدم"],
      ["/system-state, /assistant-runtime, /build-logs", "Internal dashboards (admin/diagnostics)"],
      ["/account", "إعدادات الحساب + delete-my-account"],
      ["/admin", "لوحة الأدمن — users, stats, content"],
      ["/roadmap, /roadmap/$id", "خريطة الشغل المشتركة (admin only)"],
    ];
    for (const [r, d] of ROUTES) push(`- \`${r}\` — ${d}`);

    h3("Auth flow");
    push(`- Google OAuth عبر **Lovable broker** (\`lovable.auth.signInWithOAuth("google", ...)\`) — مش \`supabase.auth.signInWithOAuth\` مباشرة.`);
    push(`- Email/password متاح كـ fallback.`);
    push(`- الـ protected routes تحت layout \`_authenticated\` — لكن المشروع حاليًا بيستخدم \`AdminGate\` component للـ admin pages.`);
    push(`- **Session Enforcement:** كل user له device واحد نشط عبر function \`claim_active_device\` + جدول \`user_active_device\`. لو دخل من device تاني، القديم يطلع.`);
    push(`- **Roles:** نظام \`user_roles\` منفصل + function \`has_role(user_id, role)\` SECURITY DEFINER — مش بنخزن الـ role في profile علشان نتفادى privilege escalation.`);

    h3("Data flow");
    push("```");
    push("Component → useServerFn(fn) → createServerFn (server) → Supabase");
    push("                                    ↓");
    push("                  middleware: requireSupabaseAuth (bearer attached client-side)");
    push("                                    ↓");
    push("                  RLS policies enforce per-user access");
    push("```");
    push(`- الـ \`attachSupabaseAuth\` middleware في \`src/start.ts\` بيركّب الـ Bearer header تلقائيًا على كل server-fn call.`);
    push(`- للـ admin operations اللي محتاجة bypass RLS بنستخدم \`supabaseAdmin\` من \`@/integrations/supabase/client.server\` (server-only).`);

    // ===== 3. Content DNA =====
    h2("3. Content DNA — المحتوى التعليمي كامل");
    push(`**إجمالي الـ paths:** ${PATHS.length} | **إجمالي الـ lessons:** ${totalLessons()} | **منشور (available):** ${totalAvailableLessons()}`);
    push(`\n> **Lesson ID convention:** \`{pathId}-{moduleSlug}-{lessonSlug}\` (مثال: \`automator-m2-l1-systems-view\`). الـ id لوحده بيشفّر path + module + ترتيب — متخترعش رقم درس عام زي "الدرس 22".\n`);

    for (const path of PATHS) {
      h3(`Path: ${path.title} — \`${path.id}\``);
      push(`- **Tagline:** ${path.tagline}`);
      push(`- **Status:** ${path.status} | **Kind:** ${path.kind ?? "path"} | **Route:** ${path.route ?? "—"}`);
      push(`- **Modules:** ${path.modules.length} | **Lessons:** ${path.modules.reduce((s, m) => s + m.lessons.length, 0)}`);
      for (const mod of path.modules) {
        push(`\n**Module ${mod.order}: ${mod.title}** \`${mod.id}\``);
        if (mod.subtitle) push(`  - _${mod.subtitle}_`);
        for (const l of mod.lessons) {
          const state = l.state === "available" ? "✅" : "🔜";
          push(`  - ${state} \`${l.id}\` — ${l.title}${l.route ? `  →  \`${l.route}\`` : ""}`);
        }
      }
    }

    // ===== 4. Database Schema =====
    h2("4. Database Schema (Supabase / Postgres)");
    push(`الجداول الرئيسية (كل واحد عليه RLS مفعّل):`);
    const TABLES: Array<[string, string]> = [
      ["user_roles", "أدوار المستخدمين (app_role enum: admin|moderator|user). يُقرأ عبر `has_role()` SECURITY DEFINER."],
      ["user_subscriptions", "tier (free/paid), status, provider info. read-only للمستخدم."],
      ["user_active_device", "device واحد فقط لكل user. مدارة عبر `claim_active_device()`."],
      ["user_activity_time", "total_seconds مجمعة. تتحدّث عبر `increment_user_activity_time()`."],
      ["user_streaks", "current_streak, longest_streak, last_activity_date. تتحدّث عبر `record_user_activity()`."],
      ["lesson_progress", "حالة الدرس (lesson_status enum). **المصدر الوحيد** للكتابة من الـ client."],
      ["user_lesson_status", "نسخة mirror بـ enum lesson_status_v2. بتتزامن تلقائيًا عبر trigger `sync_lesson_status_mirror` — مفيش client writes."],
      ["lesson_notes", "ملاحظات المستخدم على الدروس."],
      ["lesson_quiz_attempts", "محاولات الـ quizzes (per question)."],
      ["mission_submissions", "draft/submitted/evaluated. score + feedback admin-only (محمي بـ trigger)."],
      ["user_mission_state", "حالة الـ mission للمستخدم (available, locked, completed, …)."],
      ["build_logs", "سجلّ ما ينتجه المستخدم في الـ missions/lessons."],
      ["learner_events", "تتبّع الأحداث: lesson_opened/completed/abandoned/reaction, path_selected, sim_started/ended, assistant_asked/evaluated, mission_submitted, quiz_attempted."],
      ["knowledge_chunks", "RAG vector store (pgvector). يُستعلم عبر `match_knowledge_chunks()`."],
      ["client_error_logs", "أخطاء المتصفح التي يسجلها الخادم بعد تنقيحها. يراجعها المسؤولون."],
      ["roadmap_items", "البنود في خريطة الشغل (phase A/B/C/D/inbox × status todo/in_progress/done/deferred)."],
    ];
    for (const [t, d] of TABLES) push(`- **\`${t}\`** — ${d}`);

    h3("Database functions (SECURITY DEFINER حيث يلزم)");
    push(`- \`has_role(uid, role)\` — فحص role بدون recursion.`);
    push(`- \`claim_active_device(device_id)\` — فرض جهاز واحد لكل مستخدم.`);
    push(`- \`record_user_activity()\` — تحديث الـ streak.`);
    push(`- \`increment_user_activity_time(seconds)\` — جمع وقت النشاط.`);
    push(`- \`mark_roadmap_done(item_id)\` — admin-only، يحدّث الـ status + completed_at.`);
    push(`- \`request_account_deletion()\` — يسجل طلبًا للمراجعة؛ لا يحذف هوية الدخول أو بيانات التعلم، ولا يلغي اشتراك Stripe. الدالة القديمة \`delete_my_account_data()\` محجوبة عن المستخدم.`);
    push(`- \`match_knowledge_chunks(...)\` — vector search للـ RAG.`);
    push(`- \`protect_mission_submission_insert/admin_columns()\` — triggers تمنع المستخدم من تعديل score/feedback.`);

    h3("Secrets (الأسماء فقط)");
    const SECRETS = [
      "SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_DB_URL", "SUPABASE_JWKS",
      "LOVABLE_API_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY", "GEMINI_API_KEY_2/3/4",
      "ELEVENLABS_API_KEY", "DID_API_KEY", "BUNNY_STREAM_API_KEY", "BUNNY_STREAM_LIBRARY_ID",
      "EMBEDDING_API_KEY", "GCP_SERVICE_ACCOUNT_JSON", "GH_PAT",
    ];
    push(SECRETS.map((s) => `\`${s}\``).join(", "));

    // ===== 5. Server Functions =====
    h2("5. Server Functions & API Surface");
    push(`كل الـ server-side logic في \`src/lib/*.functions.ts\` (TanStack \`createServerFn\`). أمثلة رئيسية:`);
    push(`- **\`admin.functions.ts\`** — listUsers, getAdminStats, … (محمي بـ has_role check)`);
    push(`- **\`roadmap.functions.ts\`** — list/get/create/update/delete + logCompletedWork + getRoadmapPhaseStats`);
    push(`- **\`mission-ai-evaluation.functions.ts\`** — تقييم الـ mission submissions عبر AI`);
    push(`- **\`error-log.functions.ts\`** — logging أخطاء الـ client`);
    push(`- **\`dna-report.functions.ts\`** — التقرير ده 😉`);
    push(`\n_(لكل serverFn جديد: حافظ على \`.inputValidator(z…).handler(…)\` chain متصل، استخدم \`requireSupabaseAuth\` للمحمي، وارجع DTOs بسيطة)._`);

    // ===== 6. Live Stats =====
    h2("6. Live Platform Stats");
    push("الأعداد والتوزيعات والمتوسطات المبنية على الصفوف التالية تخص العينة المسترجعة فقط. حد الطلب ليس ضمانًا لاكتمال النتائج. العدّ الدقيق موضّح منفصلًا.");
    const failedReads = [activeDevicesRes, subscriptionsRes, lessonProgressRes,
      userLessonStatusRes, activityTimeRes, streaksRes, missionsAggRes,
      learnerEventsRes, errorLogsRes, knowledgeChunksRes, roadmapRes, rolesRes].filter(fmtErr);
    if (failedReads.length) push(`> **التقرير غير مكتمل:** تعذّرت ${failedReads.length} قراءة. راجع الأقسام المعلّمة أدناه وأعد إنشاء التقرير للمحاولة مجددًا.`);

    const subsErr = fmtErr(subscriptionsRes);
    if (subsErr) push(`**Subscriptions:** ${subsErr}`);
    else {
      const subs = rows<{ tier: string; status: string | null }>(subscriptionsRes);
      const byTier: Record<string, number> = {};
      for (const s of subs) byTier[s.tier] = (byTier[s.tier] ?? 0) + 1;
      push(`- **user_subscriptions:** ${reportSampleLabel(subs.length, ROW_CAP, countOf(subscriptionsRes))}`);
      for (const [tier, n] of Object.entries(byTier)) push(`  - في العينة، \`${tier}\`: ${n}`);
    }

    const devCount = countOf(activeDevicesRes);
    if (fmtErr(activeDevicesRes)) push(`- **مستخدمون عندهم device نشط:** ${fmtErr(activeDevicesRes)}`);
    else push(`- **مستخدمون عندهم device نشط (عدّ دقيق):** ${devCount ?? "العدد غير متاح"}`);

    const rolesErr = fmtErr(rolesRes);
    if (rolesErr) push(`- **User roles:** ${rolesErr}`);
    else {
      const roles = rows<{ user_id: string; role: string }>(rolesRes);
      const byRole: Record<string, number> = {};
      for (const r of roles) byRole[r.role] = (byRole[r.role] ?? 0) + 1;
      push(`- **User roles:** ${reportSampleLabel(roles.length, 1000)} — ${Object.entries(byRole).map(([r, n]) => `${r}=${n}`).join(", ") || "—"}`);
    }

    const lpErr = fmtErr(lessonProgressRes);
    if (lpErr) push(`- **lesson_progress:** ${lpErr}`);
    else {
      const lp = rows<{ user_id: string; lesson_id: string; status: string }>(lessonProgressRes);
      const completed = lp.filter((r) => r.status === "completed").length;
      const usersWithProgress = new Set(lp.map((r) => r.user_id)).size;
      push(`- **lesson_progress:** ${reportSampleLabel(lp.length, ROW_CAP, countOf(lessonProgressRes))}، في العينة: ${completed} completed. مستخدمون عندهم progress: ${usersWithProgress}`);
    }

    const ulsErr = fmtErr(userLessonStatusRes);
    if (ulsErr) push(`- **user_lesson_status:** ${ulsErr}`);
    else {
      const uls = rows<{ status: string }>(userLessonStatusRes);
      const byStatus: Record<string, number> = {};
      for (const r of uls) byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;
      push(`- **user_lesson_status:** ${reportSampleLabel(uls.length, ROW_CAP, countOf(userLessonStatusRes))} — في العينة: ${Object.entries(byStatus).map(([s, n]) => `${s}=${n}`).join(", ")}`);
    }

    const stkErr = fmtErr(streaksRes);
    if (stkErr) push(`- **Streaks:** ${stkErr}`);
    else {
      const stk = rows<{ current_streak: number; longest_streak: number }>(streaksRes);
      const avgCur = stk.length ? (stk.reduce((s, r) => s + r.current_streak, 0) / stk.length).toFixed(2) : "0";
      const maxLong = stk.length ? Math.max(...stk.map((r) => r.longest_streak)) : 0;
      push(`- **Streaks:** ${reportSampleLabel(stk.length, ROW_CAP, countOf(streaksRes))}، في العينة: متوسط current_streak=${avgCur}، أعلى longest_streak=${maxLong}`);
    }

    const atErr = fmtErr(activityTimeRes);
    if (atErr) push(`- **Top 10 users by activity time:** ${atErr}`);
    else {
      const at = rows<{ user_id: string; total_seconds: number }>(activityTimeRes);
      push(`- **Top 10 users by activity time:** ${reportSampleLabel(at.length, 10)}`);
      for (const r of at) push(`  - \`${r.user_id.slice(0, 8)}…\` — ${(r.total_seconds / 60).toFixed(1)} دقيقة`);
    }

    const msErr = fmtErr(missionsAggRes);
    if (msErr) push(`- **Mission submissions:** ${msErr}`);
    else {
      const ms = rows<{ status: string; score: number | null; evaluated_at: string | null; skipped?: unknown }>(missionsAggRes);
      const byStatus: Record<string, number> = {};
      for (const r of ms) { const kind = r.skipped === true ? "skipped" : r.status; byStatus[kind] = (byStatus[kind] ?? 0) + 1; }
      const scored = ms.filter((r) => r.skipped !== true && typeof r.score === "number");
      const avg = scored.length ? (scored.reduce((s, r) => s + (r.score ?? 0), 0) / scored.length).toFixed(2) : "—";
      push(`- **Mission records (skipped is not a graded submission):** ${reportSampleLabel(ms.length, ROW_CAP, countOf(missionsAggRes))} — في العينة: ${Object.entries(byStatus).map(([s, n]) => `${s}=${n}`).join(", ")}`);
      push(`  - متوسط الدرجة (للمقيّم في العينة): ${avg}`);
      push(`  - submissions في العينة بحالة \`submitted\` ومستنية تقييم: ${byStatus.submitted ?? 0}`);
    }

    const leErr = fmtErr(learnerEventsRes);
    if (leErr) push(`- **learner_events:** ${leErr}`);
    else {
      const le = rows<{ event_type: string }>(learnerEventsRes);
      if (le.length === 0) push(`- **learner_events:** ${reportSampleLabel(0, ROW_CAP, countOf(learnerEventsRes))}؛ لم ترجع القراءة أحداثًا.`);
      else {
        const byType: Record<string, number> = {};
        for (const e of le) byType[e.event_type] = (byType[e.event_type] ?? 0) + 1;
        push(`- **learner_events:** ${reportSampleLabel(le.length, ROW_CAP, countOf(learnerEventsRes))} — في العينة: ${Object.entries(byType).map(([t, n]) => `${t}=${n}`).join(", ")}`);
      }
    }

    const kcCount = countOf(knowledgeChunksRes);
    if (fmtErr(knowledgeChunksRes)) push(`- **knowledge_chunks (RAG vectors):** ${fmtErr(knowledgeChunksRes)}`);
    else push(`- **knowledge_chunks (RAG vectors, عدّ دقيق):** ${kcCount ?? "العدد غير متاح"}`);

    const errErr = fmtErr(errorLogsRes);
    if (errErr) push(`- **client_error_logs آخر 7 أيام:** ${errErr}`);
    else {
      const errs = rows<{ scope: string; message: string; created_at: string }>(errorLogsRes);
      push(`- **client_error_logs آخر 7 أيام:** ${reportSampleLabel(errs.length, 50)}`);
      if (errs.length > 0) {
        const byScope: Record<string, number> = {};
        for (const e of errs) byScope[e.scope] = (byScope[e.scope] ?? 0) + 1;
        push(`  - بالـ scope: ${Object.entries(byScope).map(([s, n]) => `${s}=${n}`).join(", ")}`);
        push(`  - آخر 5 رسائل:`);
        for (const e of errs.slice(0, 5)) push(`    - [${e.scope}] ${truncate(e.message, 200)}`);
      }
    }

    // ===== 7. Roadmap State =====
    h2("7. Roadmap State (قراءة محدودة)");
    const rmErr = fmtErr(roadmapRes);
    if (rmErr) push(rmErr);
    else {
      const items = rows<{
        id: string;
        title: string;
        description: string | null;
        notes: string | null;
        phase: string;
        status: string;
        sort_order: number;
        completed_at: string | null;
        created_at: string;
      }>(roadmapRes);
      push(reportSampleLabel(items.length, 1000));
      const byPhase: Record<string, typeof items> = { A: [], B: [], C: [], D: [], inbox: [] };
      for (const it of items) (byPhase[it.phase] ??= []).push(it);
      const labels: Record<string, string> = {
        A: "Phase A — Mission System Core",
        B: "Phase B — ملء الـ Missions الباقية",
        C: "Phase C — Future / أفكار",
        D: "Phase D — مؤجل بعد الـ beta",
        inbox: "Inbox",
      };
      const statusIcon: Record<string, string> = {
        done: "✅", in_progress: "🔄", todo: "⏳", deferred: "⏸️",
      };
      for (const ph of ["A", "B", "C", "D", "inbox"]) {
        const list = byPhase[ph] ?? [];
        if (!list.length) continue;
        const done = list.filter((i) => i.status === "done").length;
        h3(`${labels[ph]} (${done}/${list.length})`);
        for (const it of list) {
          push(`#### ${statusIcon[it.status] ?? "•"} ${it.title}`);
          push(`- **id:** \`${it.id}\` | **status:** ${it.status}${it.completed_at ? ` | **completed:** ${it.completed_at.slice(0, 10)}` : ""}`);
          if (it.description) push(`- **Description:** ${it.description}`);
          if (it.notes) push(`- **Notes:**\n\n  > ${it.notes.replace(/\n/g, "\n  > ")}`);
        }
      }
    }

    // ===== 8. Conventions =====
    h2("8. Conventions & Rules");
    push(`- **Lesson ID:** \`{pathId}-{moduleSlug}-{lessonSlug}\``);
    push(`- **Design tokens:** ممنوع تكتب لون مباشر زي \`text-white\` أو \`bg-black\`. استخدم semantic tokens من \`src/styles.css\` (\`bg-background\`, \`text-foreground\`, \`bg-primary\`, …).`);
    push(`- **اللغة:** الواجهة تدعم ar-EG وar-MSA وar-Gulf وen وفق locale ومفاتيح الترجمة المعتمدة.`);
    push(`- **Paths lineup (dashboard order):** Business → Creator → Analyst → Automator → Builder. إتاحة كل مسار تُستمد من تعريفات المحتوى وصلاحيات المستخدم.`);
    push(`- **Path integration / visual journey map:** مؤجل لحد إشعار آخر.`);
    push(`- **Server functions:** \`createServerFn\` + \`requireSupabaseAuth\` للمحمي. عمرك ما تستخدم Supabase Edge Functions لـ app-internal logic.`);
    push(`- **Auth:** Google عبر Lovable broker، مش raw \`supabase.auth.signInWithOAuth("google")\`.`);

    // ===== 9. Next-up Investments =====
    h2("9. Next-up Investments");
    push(`الـ Phase A debts (Admin Stats RPC, Pagination, learner_events) كلهم اتقفلوا. الـ debts/investments الجاية اتسجّلت كبنود في الـ roadmap — راجع القسم 7 أعلاه للبنود المسترجعة وحالتها ضمن حدود القراءة الموضّحة.`);

    // ===== 10. How to Continue =====
    h2("10. How to Continue (دليل تشغيلي)");
    h3("تشغيل المشروع");
    push("- المشروع مدار من Lovable Cloud — الـ env vars بتتحقن تلقائيًا.");
    push("- محليًا: `bun install` ثم `bun run dev`.");
    h3("إضافة درس جديد");
    push("1. أضف الـ content في `src/components/intro/lessons/` (لو فيه blocks) أو في المكان المناسب للـ path.");
    push("2. أضف الـ lesson في `src/lib/curriculum-data.ts` تحت الـ module المناسب بالـ id والـ route.");
    push("3. لو محتاج صفحة dedicated، استخدم `/learn/{pathId}/{slug}` (الـ route موجود).");
    push("4. الـ `unified-lessons.ts` adapter بيلتقطه تلقائيًا.");
    h3("إضافة server function");
    push("```ts");
    push(`import { createServerFn } from "@tanstack/react-start";`);
    push(`import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";`);
    push(`import { z } from "zod";`);
    push(``);
    push(`export const myFn = createServerFn({ method: "POST" })`);
    push(`  .middleware([requireSupabaseAuth])`);
    push(`  .inputValidator((i) => z.object({ ... }).parse(i))`);
    push(`  .handler(async ({ data, context }) => { ... });`);
    push("```");
    h3("Migration");
    push("- استخدم Lovable migration tool (مش تحرير ملفات الـ migrations مباشرة).");
    push("- لأي جدول جديد: `CREATE TABLE` → `GRANT` → `ENABLE RLS` → `CREATE POLICY`.");

    push(`\n---\n_Generated by \`generateDnaReport\` at ${stamp}._\n`);

    const markdown = out.join("\n");

    // Archive a copy to private Storage bucket (admins only).
    const pad = (n: number) => String(n).padStart(2, "0");
    const fileName = `dna-report-${now.getUTCFullYear()}-${pad(now.getUTCMonth() + 1)}-${pad(now.getUTCDate())}-${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}-${crypto.randomUUID()}.md`;
    let storagePath: string | null = null;
    let storageError: string | null = null;
    try {
      const key = encodeStoragePath(`${context.userId}/${fileName}`);
      const upRes = await storageFetch(`object/${DNA_REPORTS_BUCKET}/${key}`, {
        method: "POST",
        headers: {
          "content-type": "text/markdown;charset=utf-8",
          "cache-control": "max-age=3600",
          "x-upsert": "false",
        },
        body: markdown,
      });
      if (!upRes.ok) throw new Error(await storageErrorMessage(upRes));
      storagePath = fileName;
    } catch (e: any) {
      storageError = e?.message ?? String(e);
    }

    return { markdown, generatedAt: stamp, storagePath, storageError };
  });

// The public handle remains a filename for both the dashboard and the MCP tools.
// Storage keys always include the verified caller's folder. The old flat archive
// has no recorded creator and must not be assigned to the current administrator.
const reportName = z.string().regex(/^dna-report-\d{4}-\d{2}-\d{2}-\d{4}-[a-f0-9-]{36}\.md$/);
const reportInput = z.object({ path: reportName });

async function listArchive(userId: string, name?: string) {
  const res = await storageFetch(`object/list/${DNA_REPORTS_BUCKET}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      prefix: userId,
      search: name,
      limit: 100,
      offset: 0,
      sortBy: { column: "created_at", order: "desc" },
    }),
  });
  if (!res.ok) throw new Error(await storageErrorMessage(res));
  const rows = (await res.json()) as DnaStorageObject[];
  return rows.filter(
    (file): file is DnaStorageObject & { name: string } =>
      !!file.id && reportName.safeParse(file.name).success,
  );
}

async function archivedPath(userId: string, name: string) {
  const reports = await listArchive(userId, name);
  if (!reports.some((report) => report.name === name)) throw new Error("التقرير غير متاح");
  return `${userId}/${name}`;
}

export const listDnaReports = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context);
    const files = await listArchive(context.userId);
    return {
      reports: files.map((file) => ({
        path: file.name,
        name: file.name,
        size: file.metadata?.size ?? null,
        createdAt: file.created_at ?? null,
      })),
    };
  });

export const downloadDnaReport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) => reportInput.parse(i))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const key = await archivedPath(context.userId, data.path);
    const res = await storageFetch(`object/${DNA_REPORTS_BUCKET}/${encodeStoragePath(key)}`);
    if (!res.ok) throw new Error(await storageErrorMessage(res));
    const markdown = await res.text();
    return { markdown, path: data.path };
  });

export const deleteDnaReport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) => reportInput.parse(i))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const key = await archivedPath(context.userId, data.path);
    const res = await storageFetch(`object/${DNA_REPORTS_BUCKET}`, {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prefixes: [key] }),
    });
    if (!res.ok) throw new Error(await storageErrorMessage(res));
    return { ok: true };
  });
