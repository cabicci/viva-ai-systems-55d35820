// @vitest-environment node
import { describe, it, expect, vi } from "vitest";
import {
  handleCommerceInvitations,
  invitationClients,
} from "../../../supabase/functions/commerce-invitations/handler";
import { purgeLiveFinancialAccount } from "../../../supabase/functions/_shared/account-lifecycle-live";
import { harness, user } from "../__tests__/account-lifecycle-fixture";
const actor = "00000000-0000-4000-8000-000000000001",
  group = "00000000-0000-4000-8000-000000000002";
const request = () =>
  new Request("https://synthetic.test", {
    method: "POST",
    headers: { Authorization: "Bearer synthetic" },
    body: JSON.stringify({ group_id: group }),
  });
type Service = ReturnType<ReturnType<typeof invitationClients>["service"]>;
function makeClients(
  rpc: Service["rpc"],
  {
    valid = true,
    sub = actor,
    aal = "aal2",
    role = true,
    error = null,
  }: { valid?: boolean; sub?: string; aal?: string; role?: boolean; error?: unknown } = {},
) {
  const auth = {
    getUser: vi.fn(async () =>
      valid
        ? { data: { user: { id: actor } }, error: null }
        : { data: { user: null }, error: new Error("Invalid") },
    ),
    getClaims: vi.fn(async () => ({ data: { claims: { sub, aal } }, error: null })),
  };
  const check = vi.fn(async () => ({ data: role, error }));
  const create = vi.fn<Parameters<typeof invitationClients>[1]>((_url, key) => ({
    auth,
    rpc: key === "public" ? check : rpc,
  }));
  const clients = invitationClients(
    { url: "https://synthetic.test", anonKey: "public", serviceKey: "service" },
    create,
  );
  return { clients, check, create, auth };
}
describe("explicit invitation dispatch and receipt custody", () => {
  it("authenticates before claiming and never accepts a client supplied actor", async () => {
    const rpc = vi.fn(),
      send = vi.fn();
    const response = await handleCommerceInvitations(
      request(),
      makeClients(rpc, { valid: false }).clients,
      send,
    );
    expect(response.status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
  it.each([
    [{ sub: group }, 401],
    [{ aal: "aal1" }, 403],
    [{ role: false }, 403],
    [{ error: new Error("unavailable") }, 503],
  ] as const)(
    "requires a matching verified administrator before any outbox work (%o)",
    async (options, status) => {
      const rpc = vi.fn(),
        send = vi.fn();
      const { clients, create } = makeClients(rpc, options);
      const response = await handleCommerceInvitations(request(), clients, send);
      expect(response.status).toBe(status);
      expect(create).toHaveBeenCalledTimes(1);
      expect(rpc).not.toHaveBeenCalled();
      expect(send).not.toHaveBeenCalled();
    },
  );
  it("uses a stable per-recipient key and tracks provider acceptance separately", async () => {
    const send = vi.fn(async (_message: { to: string; idempotencyKey: string }) => ({
      ok: true as const,
      emailId: "synthetic_provider",
    }));
    const rpc = vi.fn(async (_name: string, args: Record<string, unknown>) => ({
      error: null,
      data:
        args.p_action === "claim"
          ? [
              {
                id: "outbox1",
                invitation_id: actor,
                recipient: "member@example.test",
                payload: {
                  locale: "ar-EG",
                  package: "pro",
                  duration_days: 1,
                  deadline: "2026-12-01T00:00:00Z",
                  access_kind: "external",
                },
              },
            ]
          : args.p_action === "authorize_attempt"
            ? true
            : { ok: true },
    }));
    const { clients, create, auth, check } = makeClients(rpc);
    const response = await handleCommerceInvitations(request(), clients, send);
    expect(auth.getUser).toHaveBeenCalledWith("synthetic");
    expect(auth.getClaims).toHaveBeenCalledWith("synthetic");
    expect(check).toHaveBeenCalledWith("has_role", { _role: "admin", _user_id: actor });
    expect(create.mock.calls[0][1]).toBe("public");
    expect(create.mock.calls[0][2].global?.headers.Authorization).toBe("Bearer synthetic");
    expect(create.mock.calls[1][1]).toBe("service");
    expect(create.mock.calls[1][2].global).toBeUndefined();
    expect(await response.json()).toEqual({ accepted: 1, pending: 0, claimed: 1 });
    expect(send.mock.calls[0][0]).toMatchObject({
      to: "member@example.test",
      idempotencyKey: "commerce-invitation/outbox1",
    });
    expect(rpc.mock.calls[0][1]).toEqual({ p_action: "claim", p_data: { actor, group_id: group } });
  });
  it("rechecks pause/suppression immediately before each message", async () => {
    const send = vi.fn();
    const rpc = vi.fn(async (_name: string, args: Record<string, unknown>) => ({
      error: null,
      data: args.p_action === "claim" ? [{ id: "outbox1" }] : false,
    }));
    await handleCommerceInvitations(request(), makeClients(rpc).clients, send);
    expect(send).not.toHaveBeenCalled();
  });
  it("removes retained private receipt objects before marking financial erasure complete", async () => {
    const h = harness("financial");
    h.claim.customers = [];
    h.claim.storage_objects = [{ bucket: "commerce-receipts", name: user + "/" + group }];
    await purgeLiveFinancialAccount(user, h.deps);
    const storage = h.events.findIndex((e) => e.type === "storage" && e.financial);
    expect(storage).toBeGreaterThanOrEqual(0);
    expect(h.events.filter((e) => e.type === "storage")).toHaveLength(1);
    expect(
      h.events.findIndex(
        (e) =>
          e.type === "rpc" &&
          e.name === "lc09_complete_financial_purge" &&
          e.args.p_release === false,
      ),
    ).toBeGreaterThan(storage);

    h.events.length = 0;
    h.control.failStorage = true;
    await expect(purgeLiveFinancialAccount(user, h.deps)).rejects.toThrow("STORAGE_FAILED");
    const calls = h.events.filter((e) => e.name === "lc09_complete_financial_purge");
    expect(calls).toHaveLength(1);
    expect(calls[0].args).toEqual({
      p_user_id: user,
      p_lease_token: h.claim.lease_token,
      p_release: true,
    });
  });
});
