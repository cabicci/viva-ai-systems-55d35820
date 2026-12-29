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
const request = (token = "synthetic", extra: Record<string, unknown> = {}) =>
  new Request("https://synthetic.test", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ group_id: group, ...extra }),
  });

const config = {
  url: "https://synthetic.test",
  anonKey: "public-test",
  serviceKey: "service-test",
};
type Create = Parameters<typeof invitationClients>[1];
type Rpc = ReturnType<Create>["rpc"];
function fixture(mail: Rpc = vi.fn(), anonKey = config.anonKey) {
  const getUser = vi.fn().mockResolvedValue({ data: { user: { id: actor } }, error: null });
  const role = vi.fn().mockResolvedValue({ data: true, error: null });
  const create = vi.fn<Create>((_url, key) => {
    if (key === config.anonKey) return { auth: { getUser }, rpc: role };
    if (key === config.serviceKey) return { auth: { getUser: vi.fn() }, rpc: mail };
    throw new Error("Unexpected client");
  });
  const clients = invitationClients({ ...config, anonKey }, create);
  return { clients, create, getUser, role };
}

// Only the getUser mock authenticates these synthetic request fixtures.
const tokenFor = (aal?: string) => {
  const payload = btoa(JSON.stringify({ aal }))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
  return `fixture.${payload}.fixture`;
};

describe("explicit invitation dispatch and receipt custody", () => {
  it("authenticates before claiming and never accepts a client supplied actor", async () => {
    const rpc = vi.fn(),
      send = vi.fn();
    const { clients, getUser, role } = fixture(rpc);
    getUser.mockResolvedValue({ data: { user: null }, error: { status: 401 } });
    const response = await handleCommerceInvitations(request(), clients, send);
    expect(getUser).toHaveBeenCalledTimes(1);
    expect(role).not.toHaveBeenCalled();
    expect(response.status).toBe(401);
    expect(await response.text()).toBe("");
    expect(rpc).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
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
    const response = await handleCommerceInvitations(request(), fixture(rpc).clients, send);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      accepted: 1,
      pending: 0,
      claimed: 1,
      revision: "iv-f8c27b",
    });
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
    await handleCommerceInvitations(request(), fixture(rpc).clients, send);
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

it.each([true, false])(
  "uses only verified identity and stored content with a denied claim of %s",
  async (denied) => {
    const rpc = vi.fn(async (_fn: string, args: Record<string, unknown>) => {
      if (denied) return { data: null, error: new Error("not allowed") };
      const row = {
        id: "invitation-row",
        invitation_id: actor,
        recipient: "original@example.invalid",
        payload: {
          locale: "en",
          package: "pro",
          duration_days: 14,
          deadline: "2030-01-06T00:00:00Z",
          access_kind: "external",
        },
      };
      return { data: args.p_action === "claim" ? [row] : true, error: null };
    });
    const send = vi.fn(async () => ({ ok: true as const, emailId: "example" }));
    const input = new Request("https://synthetic.test", {
      method: "POST",
      headers: { Authorization: "Bearer synthetic" },
      body: JSON.stringify({
        group_id: group,
        actor: "00000000-0000-4000-8000-000000000003",
        aal: "aal2",
        recipient: "ignored@example.invalid",
        payload: { title: "untrusted", deadline: "2040-04-08" },
      }),
    });
    const { clients, getUser, role } = fixture(rpc);
    const response = await handleCommerceInvitations(input, clients, send);
    expect(getUser.mock.calls).toEqual([["synthetic"]]);
    expect(role.mock.calls).toEqual([["has_role", { _user_id: actor, _role: "admin" }]]);
    expect(role.mock.invocationCallOrder[0]).toBeLessThan(rpc.mock.invocationCallOrder[0]);
    expect(rpc.mock.calls[0]).toEqual([
      "commerce_mail",
      { p_action: "claim", p_data: { actor, group_id: group } },
    ]);
    if (denied) {
      // A role revoked between authorization and claim must still stop delivery.
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ error: "commerce_mail_unavailable" });
      expect(rpc).toHaveBeenCalledTimes(1);
      expect(send).not.toHaveBeenCalled();
    } else {
      expect(response.status).toBe(200);
      expect(send).toHaveBeenCalledTimes(1);
      expect(send).toHaveBeenCalledWith(
        expect.objectContaining({
          to: "original@example.invalid",
          text: expect.stringContaining("2030-01-06"),
          idempotencyKey: "commerce-invitation/invitation-row",
        }),
      );
    }
  },
);

describe("request-bound invitation authorization", () => {
  it("verifies once in the anonymous-key session and reserves only in the service client", async () => {
    const mail = vi.fn().mockResolvedValue({ data: [], error: null });
    const send = vi.fn();
    const { clients, create, getUser, role } = fixture(mail);
    const token = tokenFor("aal2");
    const input = request(token, { actor: group, aal: "aal1", role: "admin" });
    const response = await handleCommerceInvitations(input, clients, send);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      accepted: 0,
      pending: 0,
      claimed: 0,
      revision: "iv-f8c27b",
    });
    const auth = { persistSession: false, autoRefreshToken: false };
    expect(create.mock.calls).toEqual([
      [
        config.url,
        config.anonKey,
        { auth, global: { headers: { Authorization: `Bearer ${token}` } } },
      ],
      [config.url, config.serviceKey, { auth }],
    ]);
    expect(getUser.mock.calls).toEqual([[token]]);
    expect(role.mock.calls).toEqual([["has_role", { _user_id: actor, _role: "admin" }]]);
    expect(mail.mock.calls).toEqual([
      ["commerce_mail", { p_action: "claim", p_data: { actor, group_id: group } }],
    ]);
    expect(getUser.mock.invocationCallOrder[0]).toBeLessThan(role.mock.invocationCallOrder[0]);
    expect(role.mock.invocationCallOrder[0]).toBeLessThan(create.mock.invocationCallOrder[1]);
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    ["aal1", "aal2", "INVITATION_MFA_REQUIRED"],
    ["aal2", "aal1", "INVITATION_FORBIDDEN"],
  ])("classifies a denied %s session only by its verified token", async (aal, forged, error) => {
    const mail = vi.fn(),
      send = vi.fn();
    const { clients, create, getUser, role } = fixture(mail);
    role.mockResolvedValue({ data: false, error: null });
    const token = tokenFor(aal);
    const input = request(token, { actor: group, aal: forged, role: "admin" });
    const response = await handleCommerceInvitations(input, clients, send);
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error });
    expect(getUser.mock.calls).toEqual([[token]]);
    expect(role.mock.calls).toEqual([["has_role", { _user_id: actor, _role: "admin" }]]);
    expect(create).toHaveBeenCalledTimes(1);
    expect(mail).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it.each(["missing", "empty", "wrong scheme", "duplicate"])(
    "rejects %s authorization before creating a client",
    async (kind) => {
      const mail = vi.fn(),
        send = vi.fn();
      const { clients, create, getUser, role } = fixture(mail);
      const input = request(tokenFor("aal2"), { actor, aal: "aal2" });
      if (kind === "missing") input.headers.delete("Authorization");
      if (kind === "empty") input.headers.set("Authorization", "Bearer ");
      if (kind === "wrong scheme") input.headers.set("Authorization", "Basic synthetic");
      if (kind === "duplicate") input.headers.append("Authorization", "Bearer another");
      const response = await handleCommerceInvitations(input, clients, send);
      expect(response.status).toBe(401);
      expect(await response.text()).toBe("");
      expect(create).not.toHaveBeenCalled();
      expect(getUser).not.toHaveBeenCalled();
      expect(role).not.toHaveBeenCalled();
      expect(mail).not.toHaveBeenCalled();
      expect(send).not.toHaveBeenCalled();
    },
  );

  it.each([405, 413])("returns no revision on HTTP %i", async (status) => {
    const mail = vi.fn(),
      send = vi.fn();
    const { clients, role } = fixture(mail);
    const input = status === 405 ? new Request("https://synthetic.test") : request();
    if (status === 413) input.headers.set("content-length", "2001");
    const response = await handleCommerceInvitations(input, clients, send);
    expect(response.status).toBe(status);
    expect(await response.text()).toBe("");
    expect(role).not.toHaveBeenCalled();
    expect(mail).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("rejects malformed group input without consulting the role or the service", async () => {
    const mail = vi.fn(),
      send = vi.fn();
    const { clients, create, getUser, role } = fixture(mail);
    const input = request(tokenFor("aal2"), { group_id: null, actor, aal: "aal2" });
    const response = await handleCommerceInvitations(input, clients, send);
    expect(response.status).toBe(400);
    expect(await response.text()).toBe("");
    expect(getUser).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledTimes(1);
    expect(role).not.toHaveBeenCalled();
    expect(mail).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it.each(["", config.serviceKey])(
    "never substitutes the service key for a public key (case %#)",
    async (key) => {
      const mail = vi.fn(),
        send = vi.fn();
      const { clients, create } = fixture(mail, key);
      const response = await handleCommerceInvitations(request(), clients, send);
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ error: "commerce_mail_unavailable" });
      expect(create).not.toHaveBeenCalled();
      expect(mail).not.toHaveBeenCalled();
      expect(send).not.toHaveBeenCalled();
    },
  );

  it.each([
    {
      label: "expired",
      code: 401,
      result: { data: { user: null }, error: { status: 403, code: "bad_jwt" } },
    },
    { label: "outage", code: 503, result: { data: { user: null }, error: { status: 500 } } },
    {
      label: "indeterminate",
      code: 503,
      result: { data: { user: null }, error: new Error("internal") },
    },
    { label: "missing identity", code: 503, result: { data: { user: null }, error: null } },
    { label: "invalid id", code: 503, result: { data: { user: { id: "" } }, error: null } },
    {
      label: "conflicting result",
      code: 503,
      result: { data: { user: { id: actor } }, error: { status: 401 } },
    },
    { label: "exception", code: 503, result: undefined },
  ])("stops on $label verification", async ({ code, result }) => {
    const mail = vi.fn(),
      send = vi.fn();
    const { clients, create, getUser, role } = fixture(mail);
    if (result) getUser.mockResolvedValue(result);
    else getUser.mockRejectedValue(new Error("internal"));
    const response = await handleCommerceInvitations(request(tokenFor("aal2")), clients, send);
    expect(response.status).toBe(code);
    if (code === 503) expect(await response.json()).toEqual({ error: "commerce_mail_unavailable" });
    else expect(await response.text()).toBe("");
    expect(create).toHaveBeenCalledTimes(1);
    expect(getUser).toHaveBeenCalledTimes(1);
    expect(role).not.toHaveBeenCalled();
    expect(mail).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    { label: "role lookup failed", result: { data: false, error: new Error("internal") } },
    { label: "conflicting allow", result: { data: true, error: new Error("internal") } },
    { label: "missing error slot", result: { data: true } },
    { label: "null role", result: { data: null, error: null } },
    { label: "non-boolean role", result: { data: "true", error: null } },
    { label: "exception", result: undefined },
  ])("stops on $label without reserving mail", async ({ result }) => {
    const mail = vi.fn(),
      send = vi.fn();
    const { clients, create, getUser, role } = fixture(mail);
    if (result) role.mockResolvedValue(result);
    else role.mockRejectedValue(new Error("internal"));
    const response = await handleCommerceInvitations(request(tokenFor("aal1")), clients, send);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "commerce_mail_unavailable" });
    expect(create).toHaveBeenCalledTimes(1);
    expect(getUser).toHaveBeenCalledTimes(1);
    expect(role).toHaveBeenCalledTimes(1);
    expect(mail).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it.each([tokenFor(), tokenFor("other"), "malformed", "fixture.eA.fixture"])(
    "does not infer a denied session level from the request body (case %#)",
    async (token) => {
      const mail = vi.fn(),
        send = vi.fn();
      const { clients, create, role } = fixture(mail);
      role.mockResolvedValue({ data: false, error: null });
      const response = await handleCommerceInvitations(
        request(token, { aal: "aal2" }),
        clients,
        send,
      );
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ error: "commerce_mail_unavailable" });
      expect(create).toHaveBeenCalledTimes(1);
      expect(role).toHaveBeenCalledTimes(1);
      expect(mail).not.toHaveBeenCalled();
      expect(send).not.toHaveBeenCalled();
    },
  );
});
