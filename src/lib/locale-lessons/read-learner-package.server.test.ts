import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { resolveVerifiedRequestUser, type VerifiedRequestUser } from "../ssr-request-auth.server";
import { loadLocalePackageLesson } from "./load-locale-package-lesson.server";
import { deliverLearnerPackage } from "./read-learner-package.server";

vi.mock("../ssr-request-auth.server", () => ({ resolveVerifiedRequestUser: vi.fn() }));
vi.mock("./load-locale-package-lesson.server", () => ({ loadLocalePackageLesson: vi.fn() }));

const lessonId = "builder-m7-l1-tables-columns";
const request = { lessonId, locale: "en" } as const;
const now = Date.UTC(2026, 0, 1);
const time = (offset: number) => new Date(now + offset).toISOString();
let tier: string;
let window: { server_time: string; valid_until: string; targets: string[]; lesson_ids: string[] };
beforeEach(() => {
  vi.spyOn(Date, "now").mockReturnValue(now);
  tier = "free";
  window = { server_time: time(0), valid_until: time(30000), targets: [], lesson_ids: [] };
  const rpc = async (name: string) => ({
    data:
      name === "get_my_billing_access_tier" ? tier : name === "get_my_free_access" ? window : null,
    error: null,
  });
  vi.mocked(resolveVerifiedRequestUser).mockResolvedValue({
    userId: "student",
    verifiedSecondFactor: false,
    supabase: { rpc },
  } as unknown as VerifiedRequestUser);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it("requires a verified session before reading a lesson", async () => {
  vi.mocked(resolveVerifiedRequestUser).mockResolvedValue(null);
  await expect(deliverLearnerPackage(request)).rejects.toThrow("LESSON_ACCESS_REQUIRED");
  expect(loadLocalePackageLesson).not.toHaveBeenCalled();
});
it("withholds the paid lesson from a free account", async () => {
  await expect(deliverLearnerPackage(request)).rejects.toThrow("LESSON_ACCESS_REQUIRED");
  expect(loadLocalePackageLesson).not.toHaveBeenCalled();
});
it.each(["en", "ar-Gulf", "ar-MSA"] as const)(
  "serves the selected %s lesson to a paid account",
  async (locale) => {
    tier = "pro_plus";
    await deliverLearnerPackage({ lessonId, locale });
    expect(loadLocalePackageLesson).toHaveBeenCalledExactlyOnceWith(locale, lessonId);
  },
);
it("rechecks a free offer at expiry", async () => {
  window.targets = ["ai"];
  window.lesson_ids = [lessonId];
  await deliverLearnerPackage(request);
  vi.mocked(Date.now).mockReturnValue(Date.parse(window.valid_until));
  await expect(deliverLearnerPackage(request)).rejects.toThrow("LESSON_ACCESS_REQUIRED");
  expect(loadLocalePackageLesson).toHaveBeenCalledTimes(1);
});
