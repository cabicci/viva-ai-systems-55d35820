import { aiLessonAccessExpiry, lease, seconds } from "./ai-lesson-access.server";
import { z } from "zod";
import { BUNNY_LIBRARY_ID, BUNNY_VIDEO_GUIDS } from "./bunny-videos";
import { freeAccessSnapshot } from "./commerce/free-access";
import { curriculumVideoId } from "./course-playback";
import { resolveVerifiedRequestUser, type VerifiedRequestUser } from "./ssr-request-auth.server";

const nativeInput = z
  .object({
    area: z.enum(["ai", "academic", "technical"]),
    lesson: z.string().regex(/^[a-zA-Z0-9-]{1,160}$/),
    locale: z.enum(["en", "ar-EG", "ar-MSA", "ar-Gulf"]),
    course: z
      .string()
      .regex(/^[a-zA-Z0-9-]{1,120}$/)
      .optional(),
  })
  .strict();
const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,79}$/);
const curriculumInput = z
  .object({
    area: z.literal("curriculum"),
    line: z.enum(["ai", "academic", "technical", "kids"]),
    course: id,
    lesson: id,
    asset: id,
    locale: z.enum(["en", "ar-EG", "ar-MSA", "ar-Gulf"]),
    profileId: z.string().uuid().optional(),
    version: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
const input = z.union([nativeInput, curriculumInput]);
const timestamp = z.string().datetime({ offset: true });
const delivery = z.object({
  allowed: z.literal(true),
  video: z.string(),
  free_access_server_time: timestamp.optional(),
  free_access_check_at: timestamp.optional(),
});
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
type Input = z.infer<typeof input>;
async function curriculumGrant(user: VerifiedRequestUser, q: z.infer<typeof curriculumInput>) {
  if ((q.line === "kids") !== Boolean(q.profileId)) return null;
  // Read the next offer boundary before rechecking the lesson. An expiring
  // campaign must not turn into an unrestricted grant during the second call.
  const snapshot = await user.supabase.rpc("get_my_free_access" as never);
  if (snapshot.error) throw new Error("window unavailable");
  const window = freeAccessSnapshot.parse(snapshot.data);
  const result = await user.supabase.rpc(
    "curriculum_command" as never,
    {
      p_action: "lesson",
      p_data: {
        readOnly: true,
        area: q.line,
        course: q.course,
        lesson: q.lesson,
        locale: q.locale,
        ...(q.profileId ? { profileId: q.profileId } : {}),
      },
    } as never,
  );
  if (result.error) {
    if (
      result.error.code === "42501" ||
      result.error.message.includes("CURRICULUM_ACCESS_REQUIRED")
    )
      return null;
    throw new Error("delivery unavailable");
  }
  const response = z
    .object({
      version: z.literal(q.version),
      lesson: z.object({
        id: z.literal(q.lesson),
        assets: z.array(z.object({ id: z.string(), type: z.string(), url: z.string().nullish() })),
      }),
    })
    .safeParse(result.data);
  if (!response.success) return null;
  const match = response.data.lesson.assets.filter((x) => x.id === q.asset && x.type === "video");
  if (match.length !== 1 || !match[0].url) return null;
  const guid = curriculumVideoId(match[0].url);
  if (!guid) return null;
  const campaign =
    window.targets.includes("curriculum:" + q.line + ":" + q.course) ||
    (q.line === "ai" && window.targets.includes("ai"));
  return {
    guid,
    expires: campaign ? lease(window.server_time, window.valid_until, 30) : seconds() + 300,
  };
}

async function authorize(user: VerifiedRequestUser, query: Input) {
  if (query.area === "curriculum") return curriculumGrant(user, query);
  const { area, lesson, locale, course } = query;
  if (area === "ai") {
    const guid = BUNNY_VIDEO_GUIDS[locale === "ar-EG" ? lesson : lesson + "__" + locale];
    if (typeof guid !== "string" || !uuid.test(guid)) return null;
    return { guid, expires: await aiLessonAccessExpiry(user, lesson) };
  }
  const result = await user.supabase.rpc(
    (area === "academic" ? "academic_command" : "technical_command") as never,
    {
      p_action: "lesson",
      p_lesson: lesson,
      p_locale: locale,
      p_data: {},
      ...(course ? { p_course: course } : {}),
    } as never,
  );
  if (result.error) throw new Error("delivery unavailable");
  const parsed = delivery.safeParse(result.data);
  if (!parsed.success) return null;
  const { video, free_access_server_time: server, free_access_check_at: until } = parsed.data;
  const url = new URL(video);
  const guid = url.pathname.split("/").pop();
  if (
    !guid ||
    !uuid.test(guid) ||
    url.origin !== "https://iframe.mediadelivery.net" ||
    url.pathname !== "/embed/" + BUNNY_LIBRARY_ID + "/" + guid ||
    url.username ||
    url.password
  )
    return null;
  if (Boolean(server) !== Boolean(until)) return null;
  return { guid, expires: server && until ? lease(server, until, 30) : seconds() + 300 };
}

export async function handleCoursePlayback(request: Request): Promise<Response> {
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "strict-origin",
    "X-Content-Type-Options": "nosniff",
  });
  const deny = (status: number) => new Response(null, { status, headers });
  if (import.meta.env.VITE_SIGNED_COURSE_PLAYBACK !== "true") return deny(404);
  if (request.method !== "GET") return deny(405);
  if (request.headers.get("sec-fetch-site") === "cross-site") return deny(403);
  const params = new URL(request.url).searchParams;
  const parsed = input.safeParse(Object.fromEntries(params));
  if (
    !parsed.success ||
    params.size !== new Set(params.keys()).size ||
    (parsed.data.area !== "curriculum" &&
      (parsed.data.area === "academic") !== Boolean(parsed.data.course))
  )
    return deny(400);
  try {
    const key = process.env.BUNNY_COURSE_TOKEN_KEY;
    if (!key?.trim()) return deny(503);
    const user = await resolveVerifiedRequestUser(request);
    if (!user) return deny(401);
    const grant = await authorize(user, parsed.data);
    if (!grant || !(grant.expires > seconds())) return deny(403);
    const { guid, expires } = grant;
    const hash = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(key + guid + expires),
    );
    const token = Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
    const target = new URL(
      "https://iframe.mediadelivery.net/embed/" + BUNNY_LIBRARY_ID + "/" + guid,
    );
    target.search = new URLSearchParams({
      autoplay: "false",
      preload: "false",
      token,
      expires: String(expires),
    }).toString();
    headers.set("Location", target.href);
    return new Response(null, { status: 302, headers });
  } catch {
    return deny(503);
  }
}
