import { afterEach, beforeEach, expect, it, vi } from "vitest";

const response = (locale: string) =>
  Response.json({
    levelId: "level-3",
    locale,
    titles: Array.from({ length: 12 }, (_, i) => ({
      lessonNumber: i + 1,
      title: "Lesson " + (i + 1),
    })),
  });

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
  vi.stubEnv("VITE_SUPABASE_URL", "https://example.test");
  vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "public-test-key");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

it("loads only the requested level, retries an upstream outage and reuses approved titles", async () => {
  const get = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ revision: "test" }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(response("ar-Gulf"));
  vi.stubGlobal("fetch", get);
  const { readOutline } = await import("./outlines.server");
  const a = await readOutline("levels", "ar-Gulf", "level-3");
  expect(a?.stations[0].steps[11]).toMatchObject({ id: "12", title: "Lesson 12" });
  expect(await readOutline("levels", "ar-Gulf", "level-3")).toBe(a);
  expect(await readOutline("levels", "ar-Gulf", "unknown")).toBeNull();
  expect(get).toHaveBeenCalledTimes(3);
  for (const [, options] of get.mock.calls.slice(1)) {
    expect(JSON.parse(options.body)).toEqual({ levelId: "level-3", locale: "ar-Gulf" });
    expect(options.headers).not.toHaveProperty("Authorization");
  }
});

it("never serves an expired approval, wrong edition or failed response from cache", async () => {
  vi.useFakeTimers();
  const get = vi
    .fn()
    .mockResolvedValueOnce(response("en"))
    .mockResolvedValueOnce(Response.json({ revision: "test" }))
    .mockResolvedValueOnce(response("ar-MSA"))
    .mockResolvedValueOnce(response("en"));
  vi.stubGlobal("fetch", get);
  const { readOutline } = await import("./outlines.server");
  await readOutline("levels", "en", "level-3");
  vi.advanceTimersByTime(61_000);
  await expect(readOutline("levels", "en", "level-3")).rejects.toThrow(
    "Kids catalogue unavailable",
  );
  expect((await readOutline("levels", "en", "level-3"))?.stations[0].steps).toHaveLength(12);
});

it("keeps a closed or withdrawn catalogue unavailable without fetching lesson files", async () => {
  const get = vi.fn().mockResolvedValueOnce(Response.json(null));
  vi.stubGlobal("fetch", get);
  const { readOutline } = await import("./outlines.server");
  await expect(readOutline("levels", "en", "level-3")).rejects.toThrow(
    "Kids catalogue unavailable",
  );
  expect(get).toHaveBeenCalledTimes(1);
});
