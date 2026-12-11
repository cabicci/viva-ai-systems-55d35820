// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { customOperation } from "./custom.server";
import { approvalPreview } from "./approval-preview";
import type { Principal } from "./contracts";
const state = vi.hoisted(() => ({ calls: [] as unknown[][], profile: true }));
vi.mock("./runtime.server", () => ({
  userClient: () => ({
    from: (table: string) => {
      state.calls.push(["from", table]);
      const query = {
        select: (...args: unknown[]) => {
          state.calls.push(["select", ...args]);
          return query;
        },
        eq: (...args: unknown[]) => {
          state.calls.push(["eq", ...args]);
          return query;
        },
        in: (...args: unknown[]) => {
          state.calls.push(["in", ...args]);
          return query;
        },
        limit: async () => ({ data: [], error: null }),
        maybeSingle: async () => ({ data: state.profile ? { id: "child" } : null, error: null }),
      };
      return query;
    },
  }),
}));
const p = { userId: crypto.randomUUID(), token: "native" } as Principal;
const dispatch = async () => {
  throw new Error("unexpected dispatch");
};
beforeEach(() => {
  state.calls = [];
  state.profile = true;
});
describe("MCP custom adapters use the actual native data model", () => {
  it("checks owned child first and uses the native progress columns", async () => {
    await customOperation("LRN-COURSE-PROGRESS").run(
      { area: "kids", course: "level-1", profileId: crypto.randomUUID(), locale: "en" },
      p,
      "https://masaarat.ai",
      dispatch,
    );
    expect(state.calls.slice(0, 4)).toEqual([
      ["from", "kids_profiles"],
      ["select", "id"],
      ["eq", "parent_id", p.userId],
      ["eq", "id", expect.any(String)],
    ]);
    expect(state.calls).toContainEqual([
      "select",
      "profile_id,level_id,lesson_number,locale,recorded_at",
    ]);
    expect(state.calls.filter((c) => c[1] === "parent_id")).toHaveLength(1);
  });
  it("does not read child progress after an ownership denial", async () => {
    state.profile = false;
    await expect(
      customOperation("LRN-COURSE-PROGRESS").run(
        { area: "kids", course: "level-1", profileId: crypto.randomUUID(), locale: "en" },
        p,
        "https://masaarat.ai",
        dispatch,
      ),
    ).rejects.toThrow("MCP_CHILD_REQUIRED");
    expect(state.calls).not.toContainEqual(["from", "kids_lesson_progress"]);
  });
  it("filters AI progress to the requested real curriculum", async () => {
    await customOperation("LRN-COURSE-PROGRESS").run(
      { area: "ai", course: "intro", locale: "en" },
      p,
      "https://masaarat.ai",
      dispatch,
    );
    const filter = state.calls.find((c) => c[0] === "in");
    expect(filter?.[1]).toBe("lesson_id");
    expect((filter?.[2] as unknown[]).length).toBeGreaterThan(0);
  });
  it("supports the canonical whole-AI course and rejects other technical curricula without a version", async () => {
    await customOperation("LRN-COURSE-PROGRESS").run(
      { area: "ai", course: "ai", locale: "en" },
      p,
      "https://masaarat.ai",
      dispatch,
    );
    expect(state.calls.find((c) => c[0] === "in")?.[1]).toBe("lesson_id");
    await expect(
      customOperation("LRN-COURSE-PROGRESS").run(
        { area: "technical", course: "another-course", locale: "en" },
        p,
        "https://masaarat.ai",
        dispatch,
      ),
    ).rejects.toThrow("MCP_CURRICULUM_VERSION_REQUIRED");
  });
  it("summarizes binary review content without changing the bound input", () => {
    const raw = { fileName: "lesson.pdf", base64: "YQ==", scope: { id: "course" } };
    expect(approvalPreview(raw)).toEqual({
      fileName: "lesson.pdf",
      base64: expect.objectContaining({ estimatedBytes: 1 }),
      scope: { id: "course" },
    });
    expect(raw.base64).toBe("YQ==");
  });
});
