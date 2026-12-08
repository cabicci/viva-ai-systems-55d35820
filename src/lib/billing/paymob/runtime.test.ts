// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { paymobRuntime } from "./runtime.server";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("rejects database redirects without forwarding service credentials", async () => {
  vi.stubEnv("SUPABASE_URL", "https://database.example.test");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "sb_secret_fixture");
  const fetchMock = vi
    .fn()
    .mockResolvedValue(
      new Response(null, { status: 307, headers: { Location: "https://elsewhere.example.test" } }),
    );
  vi.stubGlobal("fetch", fetchMock);
  await expect(paymobRuntime().command("available", null)).rejects.toThrow(
    "PAYMOB_DATABASE_REJECTED",
  );
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock).toHaveBeenCalledWith(
    "https://database.example.test/rest/v1/rpc/paymob_command",
    expect.objectContaining({ redirect: "manual" }),
  );
});
