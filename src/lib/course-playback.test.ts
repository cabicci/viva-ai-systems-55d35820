import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createHash, webcrypto } from "node:crypto";
import { handleCoursePlayback } from "./course-playback.server";
import { coursePlaybackUrl, curriculumPlaybackLesson } from "./course-playback";
import { getBunnyEmbedUrl, getLocalizedBunnyEmbedUrl, BUNNY_VIDEO_GUIDS } from "./bunny-videos";
import { resolveVerifiedRequestUser, type VerifiedRequestUser } from "./ssr-request-auth.server";
vi.mock("./ssr-request-auth.server", () => ({ resolveVerifiedRequestUser: vi.fn() }));
const lesson = "analyst-m2-l1-feeling-to-question";
const now = 1800000000;
const time = (offset: number) => new Date((now + offset) * 1000).toISOString();
const guid = BUNNY_VIDEO_GUIDS[lesson];
const raw =
  "https://iframe.mediadelivery.net/embed/670679/" + guid + "?autoplay=false&preload=false";
const call = (path = getBunnyEmbedUrl(lesson)!, opts?: RequestInit) =>
  handleCoursePlayback(new Request("https://test.invalid" + path, opts));
const locationOf = (response: Response) => new URL(response.headers.get("location")!);
let answers: Record<string, unknown>;
const rpc = vi.fn(async (name: string) => ({ data: answers[name], error: null }));
beforeEach(() => {
  vi.stubGlobal("crypto", webcrypto);
  vi.stubEnv("VITE_SIGNED_COURSE_PLAYBACK", "true");
  vi.stubEnv("BUNNY_COURSE_TOKEN_KEY", "test-only");
  vi.spyOn(Date, "now").mockReturnValue(now * 1000);
  answers = {
    get_my_billing_access_tier: "free",
    get_my_free_access: {
      server_time: time(0),
      valid_until: time(12),
      targets: ["ai"],
      lesson_ids: [lesson],
    },
  };
  vi.mocked(resolveVerifiedRequestUser).mockResolvedValue({
    userId: "student",
    verifiedSecondFactor: false,
    supabase: { rpc },
  } as unknown as VerifiedRequestUser);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});
it("signs the server-selected video only until the offer ends", async () => {
  const result = await call();
  expect(result.status).toBe(302);
  expect(result.headers.get("cache-control")).toContain("no-store");
  const url = locationOf(result);
  expect(url.pathname).toBe("/embed/670679/" + guid);
  expect(url.searchParams.get("expires")).toBe(String(now + 12));
  expect(url.searchParams.get("token")).toBe(
    createHash("sha256")
      .update("test-only" + guid + (now + 12))
      .digest("hex"),
  );
  expect(url.href).not.toContain("test-only");
  vi.mocked(Date.now).mockReturnValue((now + 12) * 1000);
  expect((await call()).status).toBe(403);
});
it("rechecks a saved URL after early cancellation and caps campaign grants", async () => {
  const window = answers.get_my_free_access as { lesson_ids: string[]; valid_until: string };
  window.valid_until = time(600);
  expect(locationOf(await call()).searchParams.get("expires")).toBe(String(now + 30));
  window.lesson_ids = [];
  expect((await call()).status).toBe(403);
});
it("keeps paid access after expiry", async () => {
  answers.get_my_free_access = null;
  answers.get_my_billing_access_tier = "pro_plus";
  expect(locationOf(await call()).searchParams.get("expires")).toBe(String(now + 300));
});
it("respects separately purchased lessons", async () => {
  answers.get_my_free_access = null;
  answers.get_my_commercial_access = {
    ai_lifetime_access: true,
    ai_lesson_ids: [lesson],
    server_time: time(0),
    check_at: time(55),
  };
  expect(locationOf(await call()).searchParams.get("expires")).toBe(String(now + 55));
});
it("allows free introductory videos for registered students only", async () => {
  const path = getBunnyEmbedUrl("intro-m1-l1-what-is-ai")!;
  expect((await call(path)).status).toBe(302);
  vi.mocked(resolveVerifiedRequestUser).mockResolvedValue(null);
  expect((await call(path)).status).toBe(401);
});
it("keeps localized media separate", async () => {
  const path = getLocalizedBunnyEmbedUrl(lesson, "en")!;
  expect(path).not.toContain(guid);
  expect(locationOf(await call(path)).pathname).toBe(
    "/embed/670679/" + BUNNY_VIDEO_GUIDS[lesson + "__en"],
  );
});
it.each(["academic", "technical"] as const)(
  "rechecks %s delivery, deadlines and allowed library",
  async (area) => {
    const path = coursePlaybackUrl(
      raw,
      area,
      "M01-L02",
      "ar-EG",
      area === "academic" ? "AC-BUS" : undefined,
    );
    const key = area + "_command";
    answers[key] = {
      allowed: true,
      video: raw,
      free_access_server_time: time(0),
      free_access_check_at: time(8),
    };
    expect(locationOf(await call(path)).searchParams.get("expires")).toBe(String(now + 8));
    for (const data of [
      { allowed: false, video: raw },
      { allowed: true, video: raw.replace("670679", "761387") },
      { allowed: true, video: raw, free_access_server_time: time(0) },
      { allowed: true, video: raw.replace("iframe.", "fake.") },
    ]) {
      answers[key] = data;
      expect((await call(path)).status).toBe(403);
    }
    answers[key] = { allowed: true, video: raw };
    expect(locationOf(await call(path)).searchParams.get("expires")).toBe(String(now + 300));
  },
);
it("refuses injected resources, duplicate parameters, cross-site use and invalid methods", async () => {
  const path = getBunnyEmbedUrl(lesson)!;
  for (const extra of ["&guid=" + guid, "&lesson=other", "&course=AC", "&expires=9999999999"])
    expect((await call(path + extra)).status).toBe(400);
  expect((await call(path, { headers: { "Sec-Fetch-Site": "cross-site" } })).status).toBe(403);
  expect((await call(path, { method: "POST" })).status).toBe(405);
  expect(rpc).not.toHaveBeenCalled();
});
it("fails closed without a secret or a valid decision", async () => {
  answers.get_my_free_access = {};
  expect((await call()).status).toBe(503);
  vi.stubEnv("BUNNY_COURSE_TOKEN_KEY", "");
  const response = await call();
  expect(response.status).toBe(503);
  expect(response.headers.has("location")).toBe(false);
});
it("keeps the unsigned local compatibility build isolated", async () => {
  vi.stubEnv("VITE_SIGNED_COURSE_PLAYBACK", "false");
  expect(getBunnyEmbedUrl(lesson)).toContain(guid);
  expect((await call("/api/course-playback")).status).toBe(404);
});

const version = "a".repeat(64);
const intake = (url = raw) => ({
  id: "L2",
  assets: [
    { id: "v1", type: "video", url },
    { id: "notes", type: "pdf" },
  ],
});
function intakePath(url = raw, line = "ai", profileId?: string) {
  return curriculumPlaybackLesson(
    intake(url),
    { area: line, course: "course-1", lesson: "L2", profileId },
    "en",
    version,
  ).assets[0].url!;
}
it.each([raw, "https://vz-d1bea55a-846.b-cdn.net/" + guid + "/play_480p.mp4"])(
  "re-authorizes imported media without trusting a client URL: %s",
  async (url) => {
    const path = intakePath(url);
    expect(path).toMatch(/^\/api\/course-playback\?/);
    expect(path).not.toContain(guid);
    answers.curriculum_command = { version, lesson: intake(url) };
    const r = await call(path);
    expect(r.status).toBe(302);
    expect(locationOf(r).pathname).toBe("/embed/670679/" + guid);
    expect(locationOf(r).searchParams.get("expires")).toBe(String(now + 12));
    expect((await call(path + "&url=other")).status).toBe(400);
    expect((await call(path.replace("asset=v1", "asset=notes"))).status).toBe(403);
    answers.curriculum_command = { version: "b".repeat(64), lesson: intake(url) };
    expect((await call(path)).status).toBe(403);
  },
);
it("rejects a denied lesson, incorrect library, expired lease and unknown asset", async () => {
  const path = intakePath();
  for (const response of [
    null,
    { allowed: false },
    { version, lesson: intake(raw.replace("670679", "761387")) },
    { version, lesson: intake(raw.replace("iframe.", "spoof.")) },
  ]) {
    answers.curriculum_command = response;
    expect((await call(path)).status).toBe(403);
  }
  answers.curriculum_command = { version, lesson: intake() };
  vi.mocked(Date.now).mockReturnValue((now + 12) * 1000);
  expect((await call(path)).status).toBe(403);
});
it("uses the original child profile and rechecks a curriculum-specific campaign", async () => {
  const profileId = "3a269ba1-4ae5-4273-87a7-708dc5e6375a";
  answers.curriculum_command = { version, lesson: intake() };
  answers.get_my_free_access = {
    server_time: time(0),
    valid_until: time(9),
    targets: ["curriculum:kids:course-1"],
    lesson_ids: [],
  };
  expect((await call(intakePath(raw, "kids"))).status).toBe(403);
  const r = await call(intakePath(raw, "kids", profileId));
  expect(locationOf(r).searchParams.get("expires")).toBe(String(now + 9));
  expect(rpc).toHaveBeenCalledWith("curriculum_command", {
    p_action: "lesson",
    p_data: { readOnly: true, area: "kids", course: "course-1", lesson: "L2", locale: "en", profileId },
  });
});
it("allows an independently authorized imported lesson after an offer ends", async () => {
  answers.get_my_free_access = {
    server_time: time(0),
    valid_until: time(30),
    targets: [],
    lesson_ids: [],
  };
  answers.curriculum_command = { version, lesson: intake() };
  expect(locationOf(await call(intakePath(raw, "technical"))).searchParams.get("expires")).toBe(
    String(now + 300),
  );
});
