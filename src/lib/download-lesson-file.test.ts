import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { downloadLessonFile } from "./download-lesson-file";

const storage = vi.hoisted(() => ({ from: vi.fn(), download: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { storage } }));

const create = vi.fn(() => "blob:workbook");
const revoke = vi.fn();
const click = vi.fn(function (this: HTMLAnchorElement) {
  expect(this.isConnected).toBe(true);
  expect(this.download).toBe("كراسة الدرس.pdf");
  expect(this.href).toBe("blob:workbook");
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  storage.from.mockReturnValue({ download: storage.download });
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = create;
    static revokeObjectURL = revoke;
  });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(click);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it.each(["academic-downloads", "technical-downloads"] as const)(
  "saves the authorized bytes from %s with the supplied filename", async (bucket) => {
    storage.download.mockResolvedValue({ data: new Blob(["%PDF-fixture"], { type: "application/pdf" }), error: null });
    await downloadLessonFile(bucket, "lesson/workbook.pdf", "كراسة الدرس.pdf", () => true);
    expect(storage.from).toHaveBeenCalledWith(bucket);
    expect(storage.download).toHaveBeenCalledWith("lesson/workbook.pdf", { cacheNonce: expect.any(String) }, { cache: "no-store" });
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ type: "application/octet-stream", size: 12 }));
    expect(click).toHaveBeenCalledOnce();
    expect(document.querySelector('a[href="blob:workbook"]')).toBeNull();
    vi.runAllTimers();
    expect(revoke).toHaveBeenCalledWith("blob:workbook");
  },
);

it("does not offer a file after an entitlement denial", async () => {
  storage.download.mockResolvedValue({ error: new Error("permission denied"), data: null });
  await expect(downloadLessonFile("academic-downloads", "file", "file.pdf", () => true)).rejects.toThrow("LESSON_DOWNLOAD_UNAVAILABLE");
  expect(create).not.toHaveBeenCalled();
});

it("discards a download after changing lesson or account", async () => {
  let current = true;
  storage.download.mockImplementationOnce(async () => {
    current = false;
    return { data: new Blob(["bytes"]), error: null };
  });
  await downloadLessonFile("technical-downloads", "file", "file.pdf", () => current);
  await downloadLessonFile("technical-downloads", "file", "file.pdf", () => current);
  expect(storage.download).toHaveBeenCalledTimes(1);
  expect(create).not.toHaveBeenCalled();
});
