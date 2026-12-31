import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import {
  McpFailure,
  emptyInput,
  locale,
  area,
  id,
  type JsonObject,
  type Principal,
} from "./contracts";
import { userClient } from "./runtime.server";
import { callNative, type NativeFunction, type AppFetch } from "./native-transport.server";

type Custom = {
  input: z.ZodType;
  run: (input: JsonObject, p: Principal, origin: string, dispatch: AppFetch) => Promise<unknown>;
};
async function result<T>(promise: PromiseLike<{ data: T; error: unknown }>): Promise<T> {
  const r = await promise;
  if (r.error) throw new McpFailure("MCP_NATIVE_REJECTED", 409);
  return r.data;
}
function context(p: Principal) {
  return {
    userId: p.userId,
    verifiedSecondFactor: p.admin,
    supabase: userClient(p.token) as SupabaseClient<Database>,
  };
}
const lessonInput = z.object({ lessonId: id, locale }).strict();

const custom: Record<string, Custom> = {
  "PUB-PRICE": {
    input: z.object({ locale }).strict(),
    async run(input, _p, origin) {
      const { loadPublishedPrices } =
        await import("@/lib/commerce/catalog/package-public-prices.server");
      const { publicPriceCards } = await import("@/lib/commerce/catalog/package-public-prices");
      const { purchasePolicies } = await import("@/lib/purchase-policies");
      const language = locale.parse(input.locale);
      const offers = await loadPublishedPrices();
      const cards = publicPriceCards(offers ?? [], language);
      const { getUiString } = await import("@/lib/locale/ui-strings");
      const { PACKAGE_PURCHASES_PAUSED } = await import("@/lib/commerce/purchase-policy");
      return {
        status:
          !offers || offers.length !== cards.length
            ? "unavailable"
            : cards.length
              ? "published"
              : "empty",
        plans: cards.map(({ name, lines, terms }) => ({ name, lines, terms })),
        displayNotice:
          PACKAGE_PURCHASES_PAUSED && cards.length
            ? getUiString(language, "plans.catalogue.displayOnly")
            : null,
        taxExclusive: true,
        policies: purchasePolicies(language),
        otherPackagesAndCurrentOffers: origin + "/pricing",
        note: "Displayed prices by market and term. A listing alone does not authorize a purchase.",
      };
    },
  },
  "ADM-CUR-UPLOAD": {
    input: z
      .object({
        area,
        course: id,
        lesson: id,
        locale,
        asset: id,
        version: z.string().regex(/^[a-f0-9]{64}$/),
        fileName: z
          .string()
          .min(1)
          .max(150)
          // eslint-disable-next-line no-control-regex -- A filename must reject NUL as well as path separators.
          .regex(/^[^/\\\u0000]+$/),
        mime: z.string().min(1).max(100),
        base64: z
          .string()
          .min(4)
          .max(8_000_000)
          .regex(/^[A-Za-z0-9+/]*={0,2}$/),
      })
      .strict(),
    async run(input, p, origin, dispatch) {
      const bytes = Uint8Array.from(atob(String(input.base64)), (c) => c.charCodeAt(0));
      if (!bytes.length || bytes.length > 6_000_000) throw new McpFailure("MCP_FILE_TOO_LARGE");
      const form = new FormData();
      form.set("account", p.userId);
      for (const key of ["area", "course", "lesson", "locale", "asset", "version"])
        form.set(key, String(input[key]));
      form.set("file", new Blob([bytes], { type: String(input.mime) }), String(input.fileName));
      const { uploadCurriculumAsset } = await import("@/lib/course-system/intake/functions");
      return callNative(
        uploadCurriculumAsset as unknown as NativeFunction,
        form,
        p.token,
        origin,
        dispatch,
      );
    },
  },
  "FAM-DONE": {
    input: z
      .object({
        profileId: z.string().uuid(),
        levelId: id,
        lesson: z.number().int().min(1).max(12),
        locale,
      })
      .strict(),
    async run(input, p) {
      return result(
        userClient(p.token).rpc("complete_kids_step", {
          p_profile: input.profileId,
          p_level: input.levelId,
          p_lesson: input.lesson,
          p_locale: input.locale,
        }),
      );
    },
  },
  "LRN-NATIVE": {
    input: lessonInput,
    async run(input, p) {
      const data = lessonInput.parse(input);
      const { aiLessonAccessExpiry, seconds } = await import("@/lib/ai-lesson-access.server");
      const { resolveLessonAccess } = await import("@/lib/locale-lessons/resolve-lesson-access");
      const resolved = resolveLessonAccess(data.lessonId, data.locale);
      if (
        !resolved.available ||
        (await aiLessonAccessExpiry(context(p), data.lessonId)) <= seconds()
      )
        throw new McpFailure("MCP_LESSON_ACCESS_REQUIRED", 403);
      if (
        resolved.contentSource === "locale-package-json" &&
        resolved.effectiveLocale !== "ar-EG"
      ) {
        const { loadLocalePackageLesson } =
          await import("@/lib/locale-lessons/load-locale-package-lesson.server");
        return loadLocalePackageLesson(resolved.effectiveLocale, data.lessonId);
      }
      return (await import("@/components/intro/lessons/lesson-registry")).loadIntroLessonContent(
        data.lessonId,
      );
    },
  },
  "LRN-RIGHT": {
    input: z.object({ lessonId: id }).strict(),
    async run(input, p) {
      const { aiLessonAccessExpiry, seconds } = await import("@/lib/ai-lesson-access.server");
      const expiresAt = await aiLessonAccessExpiry(context(p), String(input.lessonId));
      return { allowed: expiresAt > seconds(), expiresAt };
    },
  },
  "LRN-HOME": {
    input: emptyInput,
    async run(_input, p) {
      const db = userClient(p.token);
      const visits = await result(
        db
          .from("journey_visits")
          .select("line,course_id,subject_id,profile_id,lesson_id,locale,visited_at")
          .eq("user_id", p.userId)
          .order("visited_at", { ascending: false })
          .limit(50),
      );
      const records = await result(
        db.rpc("learning_command", { p_action: "records", p_data: { readOnly: true } }),
      );
      return {
        records,
        visits,
        resume: visits?.[0]
          ? {
              lesson: visits[0],
              reason: "آخر درس زاره هذا الحساب؛ حق الدخول يُراجع عند فتح الدرس.",
            }
          : null,
      };
    },
  },
  "LRN-VISIT": {
    input: z
      .object({
        line: area,
        course: id,
        lesson: id,
        locale,
        profileId: z.string().uuid().optional(),
      })
      .strict(),
    async run(input, p) {
      const row = {
        user_id: p.userId,
        line: input.line,
        course_id: input.course,
        subject_id: input.profileId ?? p.userId,
        profile_id: input.profileId ?? null,
        lesson_id: input.lesson,
        locale: input.locale,
      };
      await result(
        userClient(p.token)
          .from("journey_visits")
          .upsert(row, { onConflict: "user_id,line,course_id,subject_id" }),
      );
      return { recorded: true };
    },
  },
  "LRN-MISSION-SUBMIT": {
    input: z.object({ submissionId: z.string().uuid() }).strict(),
    async run(input, p) {
      return result(
        userClient(p.token).rpc("submit_mission_for_evaluation", {
          p_submission_id: input.submissionId,
        }),
      );
    },
  },
  "LRN-ANALYTICS": {
    input: z.object({ since: z.string().datetime() }).strict(),
    async run(input, p) {
      return (await import("@/lib/analytics/personal")).loadPersonalAnalytics(
        context(p).supabase,
        p.userId,
        String(input.since),
      );
    },
  },
  "LRN-COURSE-PROGRESS": {
    input: z
      .object({
        area,
        course: id,
        locale,
        profileId: z.string().uuid().optional(),
        version: z
          .string()
          .regex(/^[a-f0-9]{64}$/)
          .optional(),
      })
      .strict(),
    async run(input, p) {
      const db = userClient(p.token);
      if (input.version)
        return result(db.rpc("curriculum_command", { p_action: "journey", p_data: input }));
      if (input.area === "ai") {
        const { getPath, pathLessonIds, PATHS } = await import("@/lib/curriculum-data");
        const path = getPath(input.course as import("@/lib/curriculum-data").PathId);
        if (!path && input.course !== "ai") throw new McpFailure("MCP_COURSE_REQUIRED");
        const lessons = path ? pathLessonIds(path) : PATHS.flatMap(pathLessonIds);
        return result(
          db
            .from("lesson_progress")
            .select("lesson_id,status")
            .eq("user_id", p.userId)
            .in("lesson_id", lessons)
            .limit(1000),
        );
      }
      if (input.area === "academic")
        return result(
          db.rpc("academic_command", {
            p_action: "status",
            p_course: input.course,
            p_lesson: null,
            p_locale: input.locale,
            p_data: {},
          }),
        );
      if (input.area === "technical" && input.course !== "furniture")
        throw new McpFailure("MCP_CURRICULUM_VERSION_REQUIRED");
      if (input.area === "technical")
        return result(
          db.rpc("technical_command", {
            p_action: "status",
            p_lesson: null,
            p_locale: input.locale,
            p_data: {},
          }),
        );
      if (!input.profileId) throw new McpFailure("MCP_CHILD_REQUIRED");
      const profile = await result(
        db
          .from("kids_profiles")
          .select("id")
          .eq("parent_id", p.userId)
          .eq("id", input.profileId)
          .maybeSingle(),
      );
      if (!profile) throw new McpFailure("MCP_CHILD_REQUIRED", 403);
      return result(
        db
          .from("kids_lesson_progress")
          .select("profile_id,level_id,lesson_number,locale,recorded_at")
          .eq("profile_id", input.profileId)
          .eq("level_id", input.course)
          .eq("locale", input.locale)
          .limit(1000),
      );
    },
  },
  "FAM-LIST": {
    input: emptyInput,
    async run(_input, p) {
      const db = userClient(p.token);
      if ((await result(db.rpc("kids_parent_can_manage_profiles"))) !== true)
        throw new McpFailure("MCP_PARENT_REQUIRED", 403);
      return result(
        db
          .from("kids_profiles")
          .select("id,level_id,display_name")
          .eq("parent_id", p.userId)
          .limit(50),
      );
    },
  },
  "FAM-CONSENT-RECEIPTS": {
    input: emptyInput,
    async run(_input, p) {
      return result(
        userClient(p.token)
          .from("kids_profile_consents")
          .select(
            "profile_id,accepted_at,withdrawn_at,kids_profiles(display_name),kids_consent_policies(version)",
          )
          .eq("parent_id", p.userId)
          .limit(100),
      );
    },
  },
  "ADM-PARENTS": {
    input: z.object({ page: z.number().int().min(0).max(10000).default(0) }).strict(),
    async run(input, p) {
      const db = userClient(p.token),
        page = Number(input.page);
      return {
        requests: await result(
          db
            .from("kids_parent_access_requests")
            .select("parent_id,parent_email,status,requested_at,reviewed_at,country_code")
            .order("requested_at", { ascending: false })
            .range(page * 50, page * 50 + 49),
        ),
        ready: await result(db.rpc("kids_admin_parent_review_ready")),
      };
    },
  },
  "EXT-FURNITURE": {
    input: z
      .object({
        width: z.number().positive(),
        height: z.number().positive(),
        depth: z.number().positive(),
        thickness: z.number().positive(),
        backThickness: z.number().positive(),
      })
      .strict(),
    async run(input) {
      return (await import("@/lib/furniture-pilot/model")).calculateCabinet(
        input as unknown as import("@/lib/furniture-pilot/model").CabinetInput,
      );
    },
  },
};
for (const operation of ["ADM-PARENT-APPROVE", "ADM-PARENT-REJECT"])
  custom[operation] = {
    input: z
      .object({ parentId: z.string().uuid(), reference: z.string().trim().min(8).max(120) })
      .strict(),
    async run(input, p) {
      return result(
        userClient(p.token).rpc("kids_admin_review_parent", {
          p_parent_id: input.parentId,
          p_approve: operation.endsWith("APPROVE"),
          p_reference: input.reference,
        }),
      );
    },
  };
for (const operation of ["PAY-OPTIONS", "PAY-MODE", "PAY-RENEW-STATE", "PAY-RENEW-CANCEL"])
  custom[operation] = {
    input:
      operation === "PAY-OPTIONS"
        ? z.object({ locale }).strict()
        : operation === "PAY-MODE"
          ? z
              .object({
                intent: z.enum(["checkout", "portal"]),
                scope: z.enum(["core", "kids", "academic", "technical"]).optional(),
              })
              .strict()
          : z.object({ sourceKey: id }).strict(),
    async run(input, p, origin, dispatch) {
      let path: string,
        init: RequestInit = { headers: { Authorization: `Bearer ${p.token}`, Origin: origin } };
      if (operation === "PAY-OPTIONS")
        path = `/api/stripe-live/checkout?options=1&locale=${encodeURIComponent(String(input.locale))}`;
      else if (operation === "PAY-MODE")
        path = `/api/billing/mode?intent=${input.intent}${input.scope ? `&scope=${input.scope}` : ""}`;
      else {
        path = "/api/stripe-live/portal";
        init = {
          ...init,
          method: "POST",
          headers: { ...init.headers, "Content-Type": "application/json" },
          body: JSON.stringify({
            action: operation === "PAY-RENEW-CANCEL" ? "campaign_cancel" : "campaign_status",
            sourceKey: input.sourceKey,
          }),
        };
      }
      const r = await dispatch(new Request(new URL(path, origin), init));
      if (!r.ok) throw new McpFailure("MCP_NATIVE_REJECTED", 409);
      return r.json();
    },
  };
export function customOperation(id: string): Custom {
  const operation = Object.hasOwn(custom, id) ? custom[id] : undefined;
  if (!operation) throw new McpFailure("MCP_UNBOUND_OPERATION", 503);
  return operation;
}
