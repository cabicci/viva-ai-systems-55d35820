import { expect, it, vi } from "vitest";
import { emailAccessCommand } from "./email-access.functions";

const mail = vi.hoisted(() => vi.fn());
vi.mock("@/lib/mail-dispatch.server", () => ({ dispatchImmediateMail: mail }));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let parse = (v: unknown) => v;
    const api = {
      middleware: () => api,
      validator: (fn: typeof parse) => {
        parse = fn;
        return api;
      },
      handler: (fn: (x: unknown) => unknown) => (x: { data: unknown; context: unknown }) =>
        fn({ data: parse(x.data), context: x.context }),
    };
    return api;
  },
}));

const owner = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const source = "00000000-0000-4000-8000-000000000003";
const issued = "00000000-0000-4000-8000-000000000004";
const input = { action: "reissue", expectedAccountId: owner, data: { id: source } };
const run = emailAccessCommand as unknown as (args: {
  data: typeof input;
  context: { userId: string; supabase: { rpc: ReturnType<typeof vi.fn> } };
}) => Promise<unknown>;

it("losing the first response cannot dispatch another immediate email", async () => {
  mail.mockReset();
  const rpc = vi.fn()
    .mockResolvedValueOnce({ data: { id: issued }, error: null })
    .mockResolvedValueOnce({ data: { id: issued, replayed: true }, error: null });
  const context = { userId: owner, supabase: { rpc } };
  await run({ data: input, context });
  await expect(run({ data: input, context })).resolves.toEqual({ id: issued, replayed: true });
  expect(mail).toHaveBeenCalledTimes(1);
  expect(mail).toHaveBeenCalledWith({ stream: "email_access", id: issued });
  expect(rpc).toHaveBeenCalledWith("email_access_command", {
    p_action: "reissue",
    p_data: { id: source },
  });
});

it("refuses an account switch before or during the command", async () => {
  mail.mockReset();
  const rpc = vi.fn();
  const context = { userId: other, supabase: { rpc } };
  await expect(run({ data: input, context })).rejects.toThrow("EMAIL_ACCESS_ACCOUNT_CHANGED");
  expect(rpc).not.toHaveBeenCalled();
  context.userId = owner;
  rpc.mockImplementationOnce(async () => {
    context.userId = other;
    return { data: { id: issued }, error: null };
  });
  await expect(run({ data: input, context })).rejects.toThrow("EMAIL_ACCESS_ACCOUNT_CHANGED");
  expect(mail).not.toHaveBeenCalled();
});
