// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { customOperation } from "./custom.server";
import { approvalPreview } from "./approval-preview";
import type { Principal } from "./contracts";
const readOffers = vi.hoisted(() => vi.fn());
const sale = vi.hoisted(() => ({ paused: false }));
vi.mock("@/lib/commerce/purchase-policy", async (original) => ({
  ...(await original<typeof import("@/lib/commerce/purchase-policy")>()),
  get PACKAGE_PURCHASES_PAUSED() {
    return sale.paused;
  },
}));
vi.mock("@/lib/commerce/catalog/package-public-prices.server", () => ({
  loadPublishedPrices: readOffers,
}));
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

it("reports only public plans for the requested locale without a user session or price fallback", async () => {
  const query = () =>
    customOperation("PUB-PRICE").run({ locale: "en" }, p, "https://masaarat.ai", dispatch);
  const plan = {
    name: "Current",
    description: "Public",
    lines: ["technical"],
    courses: [],
    rights: { videos: true, reviews: false, monthlyQuestions: 0 },
    prices: [
      { market: "EG", currency: "EGP", term: "month", amountMinor: 4400 },
      { market: "INTL", currency: "USD", term: "year", amountMinor: 7700 },
    ],
  };
  readOffers.mockResolvedValueOnce([plan]).mockResolvedValueOnce([]).mockResolvedValueOnce(null);
  readOffers.mockResolvedValueOnce([plan]);
  const response = await query();
  expect(response).toMatchObject({
    status: "published",
    displayNotice: null,
    plans: [
      {
        name: "Current",
        lines: ["technical"],
        terms: [
          { market: "EG", term: "month", amount: expect.stringMatching(/EGP.*44/) },
          { market: "INTL", term: "year", amount: expect.stringMatching(/USD.*77/) },
        ],
      },
    ],
  });
  expect(response).not.toHaveProperty("coreSubscriptionPricesMinor");
  expect(await query()).toMatchObject({ status: "empty", plans: [] });
  expect(await query()).toMatchObject({ status: "unavailable", plans: [] });
  try {
    sale.paused = true;
    expect(await query()).toMatchObject({ displayNotice: expect.stringContaining("paused") });
  } finally {
    sale.paused = false;
  }
  expect(readOffers.mock.calls).toEqual([[], [], [], []]);
  expect(state.calls).toEqual([]);
});
