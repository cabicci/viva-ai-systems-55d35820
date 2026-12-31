// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { loadPublishedPrices } from "./package-public-prices.server";

const reader = vi.hoisted(() => ({
  create: vi.fn(),
  rpc: vi.fn(),
  read: vi.fn(),
}));

vi.mock("@supabase/supabase-js", () => ({ createClient: reader.create }));

beforeEach(() => {
  vi.stubEnv("SUPABASE_URL", "https://catalogue.invalid");
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "synthetic-public");
  reader.create.mockReturnValue({ rpc: reader.rpc });
  reader.rpc.mockReturnValue({ abortSignal: reader.read });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

const plan = {
  name: "Sample",
  description: "For public display",
  lines: ["ai"],
  courses: [],
  rights: { reviews: false, videos: true, monthlyQuestions: 0 },
  prices: [{ term: "month", market: "EG", currency: "EGP", amountMinor: 4400 }],
};

it("reads only the public projection with no stored session, owner token or price cache", async () => {
  const noNetwork = vi.fn<typeof fetch>();
  const changed = { ...plan, prices: [{ ...plan.prices[0], amountMinor: 5900 }] };
  reader.read
    .mockResolvedValueOnce({ data: [plan] })
    .mockResolvedValueOnce({ data: [changed] })
    .mockResolvedValueOnce({ data: [] });
  expect(await loadPublishedPrices(noNetwork)).toEqual([
    { ...plan, rights: { monthlyQuestions: 0 } },
  ]);
  expect(await loadPublishedPrices(noNetwork)).toEqual([
    { ...changed, rights: { monthlyQuestions: 0 } },
  ]);
  expect(await loadPublishedPrices(noNetwork)).toEqual([]);
  expect(reader.create.mock.calls).toEqual(
    Array(3).fill([
      "https://catalogue.invalid",
      "synthetic-public",
      {
        global: { fetch: noNetwork },
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      },
    ]),
  );
  expect(reader.rpc.mock.calls).toEqual(Array(3).fill(["package_public_prices"]));
  expect(reader.read).toHaveBeenCalledWith(expect.any(AbortSignal));
  expect(noNetwork).not.toHaveBeenCalled();
});

it("fails closed for missing configuration, timeouts, errors, non-arrays and private fields", async () => {
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "");
  expect(await loadPublishedPrices()).toBeNull();
  expect(reader.create).not.toHaveBeenCalled();
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "synthetic-public");
  reader.read
    .mockRejectedValueOnce(new Error("timeout"))
    .mockResolvedValueOnce({ data: [plan], error: { message: "retry" } })
    .mockResolvedValueOnce({ data: plan })
    .mockResolvedValueOnce({ data: [plan, { ...plan, owner: "private" }] });
  for (let i = 0; i < 4; i++) expect(await loadPublishedPrices()).toBeNull();
});
