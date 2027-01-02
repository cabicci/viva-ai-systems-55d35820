import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { webcrypto } from "node:crypto";
import { handleCoursePlayback } from "../course-playback.server";
import { getBunnyEmbedUrl } from "../bunny-videos";
import { ACCESS_TOKEN_COOKIE_NAME } from "../auth-access-token-cookie";

const { getClaims, rpc } = vi.hoisted(() => ({ getClaims: vi.fn(), rpc: vi.fn() }));
vi.mock("@tanstack/react-start/server", () => ({ getRequest: vi.fn() }));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ auth: { getClaims }, rpc }),
}));

const lesson = "analyst-m2-l1-feeling-to-question";
const now = 1800000000;
const read = () =>
  handleCoursePlayback(
    new Request("https://fixture.invalid" + getBunnyEmbedUrl(lesson), {
      headers: { cookie: ACCESS_TOKEN_COOKIE_NAME + "=synthetic.session.only" },
    }),
  );

beforeEach(() => {
  vi.stubGlobal("crypto", webcrypto);
  vi.stubEnv("SUPABASE_URL", "https://fixture.invalid");
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "fixture");
  vi.stubEnv("VITE_SIGNED_COURSE_PLAYBACK", "true");
  vi.stubEnv("BUNNY_COURSE_TOKEN_KEY", "fixture");
  vi.spyOn(Date, "now").mockReturnValue(now * 1000);
  getClaims.mockResolvedValue({ data: { claims: { sub: "student", exp: now + 60 } }, error: null });
  rpc.mockImplementation(async (name: string) => ({
    error: null,
    data:
      name === "masaarat_account_access"
        ? new Date(now * 1000).toISOString()
        : name === "get_my_billing_access_tier"
          ? "free"
          : {
              server_time: new Date(now * 1000).toISOString(),
              valid_until: new Date((now + 10) * 1000).toISOString(),
              targets: ["ai"],
              lesson_ids: [lesson],
            },
  }));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

it.each([now - 1, now, undefined, NaN])(
  "refuses expired or missing expiry (%s) before lesson lookup",
  async (exp) => {
    getClaims.mockResolvedValue({ data: { claims: { sub: "student", exp } }, error: null });
    expect((await read()).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  },
);
it("requires both verified identity and current lesson access", async () => {
  getClaims.mockResolvedValueOnce({ data: null, error: { message: "invalid" } });
  expect((await read()).status).toBe(401);
  expect(rpc).not.toHaveBeenCalled();
  expect((await read()).status).toBe(302);
  expect(getClaims).toHaveBeenCalledWith("synthetic.session.only");
  vi.mocked(Date.now).mockReturnValue((now + 10) * 1000);
  expect((await read()).status).toBe(403);
});

it("stops a blocked account before lesson lookup", async () => {
  rpc.mockResolvedValueOnce({
    data: null,
    error: { code: "PT403", message: "ACCOUNT_ACCESS_CLOSED" },
  });
  expect((await read()).status).toBe(401);
  expect(rpc).toHaveBeenCalledExactlyOnceWith("masaarat_account_access");
});
