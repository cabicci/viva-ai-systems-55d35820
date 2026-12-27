// @vitest-environment node
import { describe, expect, it, vi, beforeEach } from "vitest";
const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  getUser: vi.fn(),
  load: vi.fn(),
  begin: vi.fn(),
  confirm: vi.fn(),
}));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const b = {
      middleware: () => b,
      inputValidator: () => b,
      handler: (handler: unknown) => handler,
    };
    return b;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { rpc: mocks.rpc } }));
vi.mock("./phone.server", () => ({
  loadAccountPhone: mocks.load,
  beginAccountPhone: mocks.begin,
  confirmAccountPhone: mocks.confirm,
}));
import { getAccountPhone, sendAccountPhoneCode, verifyAccountPhoneCode } from "./phone.functions";
type Handler = (arg: { context: unknown; data?: unknown }) => Promise<unknown>;
const context = { userId: "trusted-actor", supabase: { auth: { getUser: mocks.getUser } } };
beforeEach(() => {
  vi.clearAllMocks();
  mocks.getUser.mockResolvedValue({
    data: { user: { id: "trusted-actor", email_confirmed_at: "confirmed" } },
    error: null,
  });
  mocks.rpc.mockResolvedValue({
    data: { enabled: false, phone: null, verifiedAt: null },
    error: null,
  });
});
describe("phone server endpoint authority", () => {
  it.each(["ar-EG", "ar-MSA", "ar-Gulf", "en"] as const)(
    "uses the saved registration language %s for both channels, even on a different page locale",
    async (locale) => {
      mocks.getUser.mockResolvedValue({
        data: {
          user: {
            id: "trusted-actor",
            email_confirmed_at: "confirmed",
            user_metadata: { preferred_locale: locale },
          },
        },
        error: null,
      });
      for (const channel of ["whatsapp", "sms"]) {
        const input = { phone: "+201012345678", channel, locale: locale === "en" ? "ar-EG" : "en" };
        await (sendAccountPhoneCode as unknown as Handler)({ context, data: input });
        expect(mocks.begin).toHaveBeenLastCalledWith(
          { ...input, locale },
          expect.any(Function),
          process.env,
        );
      }
    },
  );
  it.each([undefined, "fr", null])(
    "uses the explicit page language for a legacy account without a valid saved language %s",
    async (locale) => {
      mocks.getUser.mockResolvedValue({
        data: {
          user: {
            id: "trusted-actor",
            email_confirmed_at: "confirmed",
            user_metadata: { preferred_locale: locale },
          },
        },
        error: null,
      });
      const input = { phone: "+201012345678", channel: "whatsapp", locale: "ar-Gulf" };
      await (sendAccountPhoneCode as unknown as Handler)({ context, data: input });
      expect(mocks.begin).toHaveBeenLastCalledWith(input, expect.any(Function), process.env);
    },
  );
  it.each([null, { id: "different-actor", email_confirmed_at: "confirmed" }])(
    "rejects missing/current-account mismatch %j",
    async (user) => {
      mocks.getUser.mockResolvedValue({ data: { user }, error: null });
      await expect((getAccountPhone as unknown as Handler)({ context })).rejects.toThrow(
        "PHONE_ACCOUNT_UNAVAILABLE",
      );
      expect(mocks.rpc).not.toHaveBeenCalled();
      expect(mocks.load).not.toHaveBeenCalled();
    },
  );
  it.each([
    ["load", getAccountPhone],
    ["send", sendAccountPhoneCode],
    ["check", verifyAccountPhoneCode],
  ] as const)("requires confirmed email before %s even with stale claims", async (_, run) => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: "trusted-actor" } }, error: null });
    await expect(
      (run as unknown as Handler)({
        context: { ...context, claims: { email_verified: true } },
      }),
    ).resolves.toEqual({ ok: false, error: "email" });
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.load).not.toHaveBeenCalled();
    expect(mocks.begin).not.toHaveBeenCalled();
    expect(mocks.confirm).not.toHaveBeenCalled();
  });
  it("rejects an account lookup error before classifying email", async () => {
    mocks.getUser.mockResolvedValue({
      data: { user: { id: "trusted-actor" } },
      error: new Error("private"),
    });
    await expect((getAccountPhone as unknown as Handler)({ context })).rejects.toThrow(
      "PHONE_ACCOUNT_UNAVAILABLE",
    );
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.load).not.toHaveBeenCalled();
  });
  it("derives every storage actor from the verified session", async () => {
    mocks.load.mockImplementation((db) => db("status"));
    await (getAccountPhone as unknown as Handler)({ context });
    expect(mocks.rpc).toHaveBeenCalledWith("account_phone_command", {
      p_actor: "trusted-actor",
      p_action: "status",
      p_data: {},
    });
  });
  it.each(["PHONE_LIMIT", "COMMUNICATIONS_STARTS_PAUSED"])(
    "preserves safe error %s and derives the actor from the session",
    async (code) => {
      mocks.rpc.mockResolvedValue({
        data: null,
        error: { message: `${code}: confidential-phone/provider-text` },
      });
      mocks.begin.mockImplementation(async (_data, db) => {
        try {
          await db("reserve", { phone: "synthetic" });
        } catch (e) {
          return (e as Error).message;
        }
      });
      expect(
        await (sendAccountPhoneCode as unknown as Handler)({
          context,
          data: { phone: "synthetic", locale: "en" },
        }),
      ).toBe(code);
      expect(mocks.rpc.mock.calls[0][1].p_actor).toBe("trusted-actor");
    },
  );
});
