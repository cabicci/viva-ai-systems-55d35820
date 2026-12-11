import { beforeEach, expect, it, vi } from "vitest";
import { requireLessonDiagnosticsAdmin } from "./lesson-diagnostics.server";

const { readUser, role, setHeader } = vi.hoisted(() => ({
  readUser: vi.fn(), role: vi.fn(), setHeader: vi.fn(),
}));
vi.mock("./ssr-request-auth.server", () => ({ resolveVerifiedRequestUser: readUser }));
vi.mock("@tanstack/react-start/server", () => ({ setResponseHeader: setHeader }));

beforeEach(() => { vi.resetAllMocks(); });

it.each([null, { userId: "admin", verifiedSecondFactor: false }])(
  "denies missing or password-only sessions before looking up the role",
  async (user) => {
    readUser.mockResolvedValue(user);
    await expect(requireLessonDiagnosticsAdmin()).rejects.toThrow("FORBIDDEN");
    expect(role).not.toHaveBeenCalled();
    expect(setHeader).toHaveBeenCalledWith("Cache-Control", "private, no-store");
  },
);

it.each([false, true])("uses the verified account's admin role when MFA succeeded (%s)", async (isAdmin) => {
  readUser.mockResolvedValue({ userId: "verified-account", verifiedSecondFactor: true, supabase: { rpc: role } });
  role.mockResolvedValue({ data: isAdmin, error: null });
  const check = requireLessonDiagnosticsAdmin();
  if (isAdmin) await expect(check).resolves.toBeUndefined();
  else await expect(check).rejects.toThrow("Forbidden");
  expect(role).toHaveBeenCalledWith("has_role", { _user_id: "verified-account", _role: "admin" });
});
