// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import type { VerifiedRequestUser } from "@/lib/ssr-request-auth.server";
const mock = vi.hoisted(() => ({
  access: vi.fn(),
  resolve: vi.fn(),
  canonical: vi.fn(),
  localized: vi.fn(),
  missions: vi.fn(),
  rpc: vi.fn(),
  role: vi.fn(),
}));
vi.mock("@/lib/curriculum-data", () => ({
  PATHS: [{ modules: [{ lessons: [{ id: "lesson", state: "available" }] }] }],
}));
vi.mock("@/lib/ai-lesson-access.server", () => ({
  aiLessonAccessExpiry: mock.access,
  seconds: () => 100,
}));
vi.mock("@/lib/locale-lessons/resolve-lesson-access", () => ({
  resolveLessonAccess: mock.resolve,
}));
vi.mock("@/components/intro/lessons/lesson-registry", () => ({
  loadIntroLessonContent: mock.canonical,
}));
vi.mock("@/lib/locale-lessons/load-locale-package-lesson.server", () => ({
  loadLocalePackageLesson: mock.localized,
}));
vi.mock("@/lib/locale-lessons/adapt-package-to-live-mission", () => ({
  adaptPackageMissionsFromSections: mock.missions,
}));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { rpc: mock.rpc } }));
import { completeNativeLessonForUser } from "./native-completion.server";

const user = {
  userId: "owner",
  verifiedSecondFactor: false,
  supabase: { rpc: mock.role },
} as unknown as VerifiedRequestUser;
const input = { lessonId: "lesson", locale: "ar-EG" as const };
beforeEach(() => {
  vi.resetAllMocks();
  mock.access.mockResolvedValue(200);
  mock.resolve.mockReturnValue({
    available: true,
    contentSource: "canonical",
    effectiveLocale: "ar-EG",
  });
  mock.canonical.mockResolvedValue([
    { block: { kind: "mission", missionId: "canonical-mission", rubric: [{}] } },
  ]);
  mock.rpc.mockResolvedValue({
    data: { userId: "owner", lessonId: "lesson", status: "completed" },
    error: null,
  });
  mock.role.mockResolvedValue({ data: false, error: null });
});
it("uses shipped mission and verified owner, not an arbitrary client gate", async () => {
  await completeNativeLessonForUser(input, user);
  expect(mock.rpc).toHaveBeenCalledWith("complete_native_lesson", {
    p_user: "owner",
    p_lesson: "lesson",
    p_mission: "canonical-mission",
  });
});
it.each(["en", "ar-MSA", "ar-Gulf"] as const)(
  "resolves the actual localized mission for %s",
  async (locale) => {
    mock.resolve.mockReturnValue({
      available: true,
      contentSource: "locale-package-json",
      effectiveLocale: locale,
    });
    mock.localized.mockResolvedValue({ lessonId: "lesson", sections: [] });
    mock.missions.mockReturnValue([{ missionId: "localized-mission", rubric: [{}] }]);
    await completeNativeLessonForUser({ ...input, locale }, user);
    expect(mock.localized).toHaveBeenCalledWith(locale, "lesson");
    expect(mock.rpc.mock.calls[0][1].p_mission).toBe("localized-mission");
    expect(mock.canonical).not.toHaveBeenCalled();
  },
);
it("permits an ungated lesson and the verified admin exception", async () => {
  mock.canonical.mockResolvedValue([{ block: { kind: "text" } }]);
  await completeNativeLessonForUser(input, user);
  expect(mock.rpc.mock.calls[0][1].p_mission).toBeNull();
  mock.canonical.mockResolvedValue([{ block: { kind: "mission", rubric: [{}] } }]);
  mock.role.mockResolvedValue({ data: true });
  await completeNativeLessonForUser(input, { ...user, verifiedSecondFactor: true });
  expect(mock.rpc.mock.calls[1][1].p_mission).toBeNull();
});
it("does not grant an admin bypass without verified second factor", async () => {
  mock.role.mockResolvedValue({ data: true });
  await completeNativeLessonForUser(input, user);
  expect(mock.role).not.toHaveBeenCalled();
  expect(mock.rpc.mock.calls[0][1].p_mission).toBe("canonical-mission");
});
it("fails closed before privileged writes on unavailable content, access or identity role", async () => {
  await expect(
    completeNativeLessonForUser({ ...input, lessonId: "unknown" }, user),
  ).rejects.toThrow("CONTENT_UNAVAILABLE");
  mock.access.mockResolvedValue(0);
  await expect(completeNativeLessonForUser(input, user)).rejects.toThrow("ACCESS_REQUIRED");
  mock.access.mockResolvedValue(200);
  mock.canonical.mockResolvedValue(null);
  await expect(completeNativeLessonForUser(input, user)).rejects.toThrow("CONTENT_UNAVAILABLE");
  mock.canonical.mockResolvedValue([]);
  mock.role.mockResolvedValue({ error: new Error("unavailable") });
  await expect(
    completeNativeLessonForUser(input, { ...user, verifiedSecondFactor: true }),
  ).rejects.toThrow("ACCESS_UNAVAILABLE");
  expect(mock.rpc).not.toHaveBeenCalled();
});
it("does not acknowledge a denied or mismatched completion", async () => {
  mock.rpc.mockResolvedValue({ error: { message: "LESSON_MISSION_REQUIRED" } });
  await expect(completeNativeLessonForUser(input, user)).rejects.toThrow("LESSON_MISSION_REQUIRED");
  mock.rpc.mockResolvedValue({
    data: { userId: "other", lessonId: "lesson", status: "completed" },
  });
  await expect(completeNativeLessonForUser(input, user)).rejects.toThrow("UNCONFIRMED");
});
