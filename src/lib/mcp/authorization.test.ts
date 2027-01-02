// @vitest-environment node
import { describe, it, expect, vi } from "vitest";
import { Authorization, pairingDevice } from "./oauth.server";
import { MemoryStore } from "./test-store";
import { hash, encrypt, decrypt, randomToken } from "./crypto.server";
import { McpFailure, emptyInput, readConfig, type Config, type NativeIdentity } from "./contracts";
import { authorizeOperation } from "./operations.server";

export const config: Config = {
  origin: "https://masaarat.ai",
  resource: "https://masaarat.ai/api/mcp",
  encryptionKey: "a".repeat(64),
  clients: { codex: { name: "Khalil's Codex", redirectUris: ["http://127.0.0.1:1455/callback"] } },
};
export const user: NativeIdentity = {
  userId: "00000000-0000-4000-8000-000000000001",
  sessionId: "00000000-0000-4000-8000-000000000002",
  token: "native-private-token",
  admin: true,
  expires: Math.floor(Date.now() / 1000) + 3600,
};
export async function fixture() {
  const store = new MemoryStore(),
    verify = vi.fn(async () => user),
    auth = new Authorization(config, store, verify),
    verifier = randomToken();
  const query = {
    response_type: "code",
    client_id: "codex",
    redirect_uri: config.clients.codex.redirectUris[0],
    resource: config.resource,
    code_challenge: await hash(verifier),
    code_challenge_method: "S256",
    state: randomToken(),
    scope: "platform:read learning:read learning:write admin:read admin:write",
  };
  const url = await auth.begin(query),
    request = new URL(url).searchParams.get("request")!;
  await auth.ownedRequest(request, user, true);
  const redirect = await auth.approve(request, user, true),
    code = new URL(redirect).searchParams.get("code")!;
  const exchange = {
    grant_type: "authorization_code",
    client_id: "codex",
    redirect_uri: query.redirect_uri,
    resource: config.resource,
    code_verifier: verifier,
    code,
  };
  return { store, verify, auth, query, request, code, exchange };
}
describe("MCP authorization boundaries", () => {
  it.each([
    ["Windows NT 10.0 Chrome/124 Edg/124", "computer", "Windows", "Edge"],
    ["Macintosh Version/17.0 Safari/605.1", "computer", "macOS", "Safari"],
    ["X11 Linux Firefox/123", "computer", "Linux", "Firefox"],
    ["iPhone Mobile CriOS/123", "phone", "iOS", "Chrome"],
    ["iPad Version/17 Mobile Safari/605", "tablet", "iOS", "Safari"],
    ["Android Mobile Chrome/123", "phone", "Android", "Chrome"],
    ["unrecognized-private-string", null, null, null],
    [null, null, null, null],
  ])("uses only coarse browser hints for %s", (ua, kind, system, browser) => {
    expect(pairingDevice(ua)).toEqual({ kind, system, browser });
  });

  it("keeps only the first verified browser description and supports an earlier empty binding", async () => {
    const f = await fixture();
    const raw = new URL(await f.auth.begin(f.query)).searchParams.get("request")!;
    const hint = "Windows NT 10.0 Chrome/123 private-header";
    const first = await f.auth.ownedRequest(raw, user, true, hint);
    expect(first.device).toEqual({ kind: "computer", system: "Windows", browser: "Chrome" });
    const key = "request:owner:" + (await hash(raw));
    const row = f.store.entries.get(key)!;
    expect(row.payload).toEqual({ device: first.device });
    expect(JSON.stringify(row)).not.toContain("private-header");
    expect((await f.auth.ownedRequest(raw, user, true, "Android Mobile")).device).toEqual(
      first.device,
    );
    row.payload = {};
    expect((await f.auth.ownedRequest(raw, user, true, hint)).device).toBeNull();
  });
  it("exchanges PKCE once, encrypts the native session and returns no downstream credentials", async () => {
    const f = await fixture(),
      value = await f.auth.exchange(f.exchange);
    expect(JSON.stringify(value)).not.toContain(user.token);
    expect(JSON.stringify([...f.store.entries])).not.toContain(user.token);
    const p = await f.auth.authenticate(
      new Request(config.resource, { headers: { Authorization: `Bearer ${value.access_token}` } }),
    );
    expect(p.userId).toBe(user.userId);
    expect(p.token).toBe(user.token);
    await expect(f.auth.exchange(f.exchange)).rejects.toThrow("invalid_grant");
    const events = [...f.store.entries].filter(([key]) => key.startsWith("audit:"));
    expect(events).toHaveLength(1);
    const [key, record] = events[0];
    expect(key).not.toContain(p.grantId);
    expect(record.owner).toBe(user.userId);
    expect(record.payload).toEqual({
      event: "connection.linked",
      client: "codex",
      scopes: p.scopes,
      via: "authorization",
      occurredAt: expect.any(String),
    });
    expect(Date.parse(record.expiresAt) - Date.parse(String(record.payload.occurredAt))).toBe(
      30 * 86400_000,
    );
    await f.store.revoke("grant", p.grantId, user.userId);
    await expect(
      f.auth.authenticate(
        new Request(config.resource, {
          headers: { Authorization: `Bearer ${value.access_token}` },
        }),
      ),
    ).rejects.toThrow("invalid_token");
  });
  it.each(["resource", "redirect_uri", "client_id", "code_verifier"])(
    "rejects changed %s without consuming the valid code",
    async (key) => {
      const f = await fixture();
      await expect(
        f.auth.exchange({
          ...f.exchange,
          [key]: key === "code_verifier" ? randomToken() : "https://evil.test",
        }),
      ).rejects.toThrow();
      expect((await f.auth.exchange(f.exchange)).token_type).toBe("Bearer");
    },
  );
  it("allows one winner under simultaneous code exchange", async () => {
    const f = await fixture(),
      r = await Promise.allSettled([f.auth.exchange(f.exchange), f.auth.exchange(f.exchange)]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  });
  it("rejects session tokens presented as MCP access tokens and checks session revocation", async () => {
    const f = await fixture();
    await expect(
      f.auth.authenticate(
        new Request(config.resource, { headers: { Authorization: `Bearer ${user.token}` } }),
      ),
    ).rejects.toThrow();
    const t = await f.auth.exchange(f.exchange);
    f.verify.mockRejectedValueOnce(new Error("session revoked"));
    await expect(
      f.auth.authenticate(
        new Request(config.resource, { headers: { Authorization: `Bearer ${t.access_token}` } }),
      ),
    ).rejects.toThrow();
  });
  it("requires verified admin MFA to approve admin scopes; denial does not mint a code", async () => {
    const f = await fixture(),
      url = await f.auth.begin(f.query),
      r = new URL(url).searchParams.get("request")!;
    await expect(f.auth.approve(r, { ...user, admin: false }, true)).rejects.toThrow(
      "MCP_ADMIN_MFA_REQUIRED",
    );
    await f.auth.ownedRequest(r, user, true);
    const denied = new URL(await f.auth.approve(r, user, false));
    expect(denied.searchParams.get("error")).toBe("access_denied");
    expect(denied.searchParams.has("code")).toBe(false);
  });
  it("rejects unknown clients, scopes and redirect suffix attacks", async () => {
    const f = await fixture();
    for (const delta of [
      { client_id: "__proto__" },
      { redirect_uri: f.query.redirect_uri + "/evil" },
      { scope: "service:all" },
      { code_challenge_method: "plain" },
    ])
      await expect(f.auth.begin({ ...f.query, ...delta })).rejects.toThrow();
  });
  it("binds encrypted sessions to a grant and fails on tampering", async () => {
    const value = await encrypt(user.token, config.encryptionKey, "grant-A");
    expect(await decrypt(value, config.encryptionKey, "grant-A")).toBe(user.token);
    await expect(decrypt(value, config.encryptionKey, "grant-B")).rejects.toThrow();
  });
  it("expires requests, codes and grants without accepting the original native session as a substitute", async () => {
    const f = await fixture();
    const codeEntry = f.store.entries.get(`code:${await hash(f.code)}`)!;
    codeEntry.expiresAt = new Date(Date.now() - 1).toISOString();
    await expect(f.auth.exchange(f.exchange)).rejects.toThrow("invalid_grant");
    const g = await fixture(),
      token = await g.auth.exchange(g.exchange),
      key = await hash(token.access_token);
    g.store.entries.get(`grant:${key}`)!.payload.expires = Date.now() - 1;
    await expect(
      g.auth.authenticate(
        new Request(config.resource, {
          headers: { Authorization: `Bearer ${token.access_token}` },
        }),
      ),
    ).rejects.toThrow("invalid_token");
    const url = await g.auth.begin(g.query),
      request = new URL(url).searchParams.get("request")!;
    g.store.entries.get(`request:${await hash(request)}`)!.expiresAt = new Date(
      Date.now() - 1,
    ).toISOString();
    await expect(g.auth.approve(request, user, true)).rejects.toThrow(
      "MCP_AUTHORIZATION_UNAVAILABLE",
    );
  });
  it("keeps the request usable when the dashboard session must refresh before approval", async () => {
    const f = await fixture();
    const request = new URL(await f.auth.begin(f.query)).searchParams.get("request")!;
    await f.auth.ownedRequest(request, user, true);
    await expect(
      f.auth.approve(request, { ...user, expires: Math.floor(Date.now() / 1000) + 10 }, true),
    ).rejects.toThrow("MCP_SIGN_IN_AGAIN");
    expect(new URL(await f.auth.approve(request, user, true)).searchParams.has("code")).toBe(true);
  });
  it("is disabled without an explicit switch and rejects unsafe configuration", () => {
    expect(readConfig({})).toBeNull();
    expect(() => readConfig({ MCP_ENABLED: "true", MCP_ORIGIN: "http://evil.test" })).toThrow();
  });
});

it("expires pending pairings and relays a refusal without issuing a redeemable code", async () => {
  let now = Date.now();
  const clientId = "masaarat-codex";
  const cfg = { ...config, clients: { [clientId]: config.clients.codex } };
  const auth = new Authorization(
    cfg,
    new MemoryStore(() => now),
    async () => user,
    () => now,
  );
  const verifier = randomToken();
  const query = {
    client_id: clientId,
    resource: cfg.resource,
    redirect_uri: cfg.clients[clientId].redirectUris[0],
    response_type: "code",
    code_challenge: await hash(verifier),
    code_challenge_method: "S256",
    state: randomToken(),
    scope: "platform:read",
  };
  const raw = new URL(await auth.begin(query)).searchParams.get("request")!;
  const expired = new URL(await auth.begin(query)).searchParams.get("request")!;
  const pair = await auth.startPairing(raw, user);
  const phone = await auth.openPairing(new URL(pair.url).searchParams.get("mobile")!, pair.match);
  await auth.approve(phone, user, false, undefined, true);
  const denied = new URL((await auth.pollPairing(raw, user)).redirect!);
  expect(denied.searchParams.get("error")).toBe("access_denied");
  expect(denied.searchParams.get("state")).toBe(query.state);
  expect(denied.searchParams.has("code")).toBe(false);
  now += 300_001;
  await expect(auth.startPairing(expired, user)).rejects.toThrow("MCP_AUTHORIZATION_UNAVAILABLE");
  await expect(auth.pollPairing(expired, user)).rejects.toThrow("MCP_AUTHORIZATION_UNAVAILABLE");
});

it("pins a read-only request to one verified admin, including concurrent desktop claims", async () => {
  const f = await fixture();
  const url = await f.auth.begin({ ...f.query, scope: "platform:read" });
  const raw = new URL(url).searchParams.get("request")!;
  const unverified = { ...user, admin: false };
  const second = { ...user, userId: crypto.randomUUID(), sessionId: crypto.randomUUID() };
  await expect(f.auth.ownedRequest(raw, unverified, true)).rejects.toThrow(
    "MCP_ADMIN_MFA_REQUIRED",
  );
  await expect(f.auth.approve(raw, unverified, true)).rejects.toThrow("MCP_ADMIN_MFA_REQUIRED");
  await expect(f.auth.approve(raw, user, true)).rejects.toThrow("MCP_ACCOUNT_MISMATCH");
  const results = await Promise.allSettled(
    [user, second].map((u) => f.auth.ownedRequest(raw, u, true)),
  );
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  const [winner, loser] = results[0].status === "fulfilled" ? [user, second] : [second, user];
  await expect(f.auth.approve(raw, loser, true)).rejects.toThrow("MCP_ACCOUNT_MISMATCH");
  await expect(f.auth.approve(raw, loser, false)).rejects.toThrow("MCP_ACCOUNT_MISMATCH");
  const approved = await f.auth.approve(raw, { ...winner, sessionId: crypto.randomUUID() }, true);
  f.verify.mockResolvedValueOnce({ ...winner, admin: false });
  await expect(
    f.auth.exchange({ ...f.exchange, code: new URL(approved).searchParams.get("code") }),
  ).rejects.toThrow("invalid_grant");
});

it("requires fresh consent after a temporary connection expires", async () => {
  let now = Date.now();
  const verifiedAdmin: NativeIdentity = {
    ...user,
    admin: true,
    expires: Math.floor(now / 1000) + 10_800,
  };
  const store = new MemoryStore(() => now);
  const auth = new Authorization(
    config,
    store,
    async () => verifiedAdmin,
    () => now,
  );
  const client_id = "codex";
  const redirect_uri = config.clients.codex.redirectUris[0];
  const resource = config.resource;

  async function begin() {
    const verifier = randomToken();
    const state = randomToken();
    const url = await auth.begin({
      response_type: "code",
      client_id,
      redirect_uri,
      resource,
      code_challenge: await hash(verifier),
      code_challenge_method: "S256",
      state,
      scope: "platform:read",
    });
    const request = new URL(url).searchParams.get("request");
    if (!request) throw new Error("Missing request");
    await auth.ownedRequest(request, verifiedAdmin, true);
    return { request, verifier, state };
  }

  async function complete({ request, verifier, state }: Awaited<ReturnType<typeof begin>>) {
    const callback = new URL(await auth.approve(request, verifiedAdmin, true));
    expect(callback.searchParams.get("state")).toBe(state);
    const code = callback.searchParams.get("code");
    if (!code) throw new Error("Missing code");
    const token = await auth.exchange({
      grant_type: "authorization_code",
      client_id,
      redirect_uri,
      resource,
      code_verifier: verifier,
      code,
    });
    expect(token).not.toHaveProperty("refresh_token");
    return token.access_token;
  }

  const authenticate = (token: string) =>
    auth.authenticate(new Request(resource, { headers: { Authorization: `Bearer ${token}` } }));

  const first = await begin();
  const oldToken = await complete(first);
  const original = await authenticate(oldToken);
  expect(original.userId).toBe(verifiedAdmin.userId);
  expect(original.scopes).toEqual(["platform:read"]);
  const verify = vi.spyOn(auth, "verifyNative");
  verify.mockRejectedValueOnce(new McpFailure("MCP_ROLE_UNAVAILABLE", 503));
  await expect(authenticate(oldToken)).rejects.toMatchObject({ status: 503 });
  expect((await authenticate(oldToken)).grantId).toBe(original.grantId);
  verify.mockRestore();
  verifiedAdmin.admin = false;
  await expect(authenticate(oldToken)).rejects.toThrow("invalid_token");
  verifiedAdmin.admin = true;
  expect((await authenticate(oldToken)).grantId).toBe(original.grantId);

  expect(await store.grants(verifiedAdmin.userId)).toHaveLength(1);
  now += 3_599_999;
  expect((await authenticate(oldToken)).grantId).toBe(original.grantId);
  now += 1;
  expect(verifiedAdmin.expires).toBeGreaterThan(Math.floor(now / 1000));
  await expect(authenticate(oldToken)).rejects.toThrow("invalid_token");

  const declined = await begin();
  const refusal = new URL(await auth.approve(declined.request, verifiedAdmin, false));
  expect(refusal.searchParams.get("state")).toBe(declined.state);
  expect(refusal.searchParams.get("error")).toBe("access_denied");
  expect(refusal.searchParams.has("code")).toBe(false);
  expect(await store.grants(verifiedAdmin.userId)).toEqual([]);

  const next = await begin();
  expect(next.request).not.toBe(declined.request);
  expect(next.request).not.toBe(first.request);
  expect(next.state).not.toBe(first.state);
  expect(next.verifier).not.toBe(first.verifier);
  expect((await auth.request(next.request)).scopes).toEqual(["platform:read"]);
  expect(await store.grants(verifiedAdmin.userId)).toEqual([]);

  const current = await authenticate(await complete(next));
  expect(current.userId).toBe(verifiedAdmin.userId);
  expect(current.scopes).toEqual(["platform:read"]);
  expect(current.grantId).not.toBe(original.grantId);
  await expect(authenticate(oldToken)).rejects.toThrow("invalid_token");

  const run = vi.fn(async () => ({}));
  expect(() =>
    authorizeOperation(
      {
        id: "synthetic_learning_read",
        title: "Synthetic learning read",
        description: "Synthetic scope check",
        scope: "learning:read",
        write: false,
        input: emptyInput,
        run,
      },
      current,
    ),
  ).toThrow("insufficient_scope");
  expect(run).not.toHaveBeenCalled();
});
