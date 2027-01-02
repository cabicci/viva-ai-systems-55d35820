// @vitest-environment node
import { describe, it, expect, vi } from "vitest";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createEndpoint, handleMcp } from "./endpoint.server";
import { MemoryStore } from "./test-store";
import { hash, encrypt, randomToken } from "./crypto.server";
import type { Config, NativeIdentity, Scope } from "./contracts";
import * as adapters from "./adapters.server";
import * as transport from "./native-transport.server";
import { nativeLoaders } from "./native-loaders.server";
async function setup(
  origin = "https://masaarat.ai",
  scopes: Scope[] = ["platform:read", "learning:read"],
) {
  const config: Config = {
    origin,
    resource: origin + "/api/mcp",
    encryptionKey: "a".repeat(64),
    clients: { codex: { name: "Codex", redirectUris: ["http://127.0.0.1:1455/callback"] } },
  };
  const store = new MemoryStore(),
    token = randomToken(),
    key = await hash(token),
    user: NativeIdentity = {
      userId: crypto.randomUUID(),
      sessionId: crypto.randomUUID(),
      token: randomToken(),
      admin: true,
      expires: Math.floor(Date.now() / 1000) + 600,
    };
  await store.create(
    "grant",
    key,
    user.userId,
    {
      userId: user.userId,
      clientId: "codex",
      resource: config.resource,
      scopes,
      encryptedSession: await encrypt(user.token, config.encryptionKey, key),
      expires: user.expires * 1000,
    },
    user.expires * 1000,
  );
  const verify = vi.fn(async () => user),
    dispatch = vi.fn(async () => {
      throw new Error("Unexpected network/native call");
    });
  const handler = createEndpoint({ config, store, verifyNative: verify, dispatch });
  return { config, store, token, key, user, verify, dispatch, handler };
}
describe("MCP HTTP protocol with the official client", () => {
  it("does not prepare operations for metadata, device polls or unauthenticated requests", async () => {
    const build = vi.spyOn(adapters, "buildOperations");
    try {
      const f = await setup();
      const meta = await f.handler(
        new Request(f.config.origin + "/.well-known/oauth-authorization-server"),
      );
      expect(meta.status).toBe(200);
      const poll = await f.handler(
        new Request(f.config.origin + "/api/mcp/device", {
          method: "POST",
          headers: {
            Origin: f.config.origin,
            Authorization: "Bearer " + f.user.token,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ action: "poll", requestId: randomToken() }),
        }),
      );
      expect(poll.status).toBe(410);
      expect((await f.handler(new Request(f.config.resource, { method: "POST" }))).status).toBe(
        401,
      );
      expect(build).not.toHaveBeenCalled();
    } finally {
      build.mockRestore();
    }
  });

  it("reuses only static schemas across requests with separate origins, scopes and dispatchers", async () => {
    const [a, b] = await Promise.all([setup(), setup("https://second.example", ["platform:read"])]);
    const first = adapters.buildOperations(a.config.origin, a.dispatch);
    const second = adapters.buildOperations(b.config.origin, b.dispatch);
    expect(first).toHaveLength(228);
    expect(
      first.every((op, i) => op.inputSchema === second[i].inputSchema && op.run !== second[i].run),
    ).toBe(true);
    const loader = vi
      .spyOn(nativeLoaders, "assertLearnerSession")
      .mockResolvedValue({ serverFnMeta: { id: "session" }, method: "GET" });
    const native = vi.spyOn(transport, "callNative").mockResolvedValue({ ok: true });
    const request = async (f: typeof a, method: string) => {
      const handler = createEndpoint({
        config: f.config,
        store: f.store,
        verifyNative: f.verify,
        dispatch: f.dispatch,
      });
      const res = await handler(
        new Request(f.config.resource, {
          method: "POST",
          headers: {
            Authorization: "Bearer " + f.token,
            "Content-Type": "application/json",
            Accept: "application/json, text/event-stream",
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method,
            params:
              method === "tools/list" ? {} : { name: "auth_session", arguments: { input: {} } },
          }),
        }),
      );
      expect(res.status).toBe(200);
      return res.text();
    };
    try {
      const [one, two] = await Promise.all([request(a, "tools/list"), request(b, "tools/list")]);
      expect(one).toContain("lrn_note_read");
      expect(two).not.toContain("lrn_note_read");
      await Promise.all([request(a, "tools/call"), request(b, "tools/call")]);
      await request(a, "tools/call");
      expect(native).toHaveBeenCalledTimes(3);
      for (const f of [a, b]) {
        expect(native).toHaveBeenCalledWith(
          expect.anything(),
          expect.anything(),
          f.user.token,
          f.config.origin,
          f.dispatch,
        );
      }
      expect(native.mock.calls[2][4]).toBe(a.dispatch);
    } finally {
      native.mockRestore();
      loader.mockRestore();
    }
  });
  it("negotiates, lists only authorized tools, and executes a pure native calculator without hosted access", async () => {
    const f = await setup();
    const client = new Client({ name: "test-codex", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(new URL(f.config.resource), {
      fetch: async (input, init) => {
        const request = new Request(input, init);
        request.headers.set("Authorization", `Bearer ${f.token}`);
        return f.handler(request);
      },
    });
    await client.connect(transport);
    try {
      const listed = await client.listTools();
      expect(listed.tools.some((t) => t.name === "ext_furniture")).toBe(true);
      expect(
        listed.tools.some(
          (t) =>
            t.name.startsWith("adm_") || t.name === "com_confirm" || t.name === "lrn_note_save",
        ),
      ).toBe(false);
      const value = await client.callTool({
        name: "ext_furniture",
        arguments: {
          input: { width: 600, height: 600, depth: 300, thickness: 18, backThickness: 6 },
        },
      });
      expect(value.isError).not.toBe(true);
      expect(JSON.stringify(value)).toContain("innerWidth");
      expect(f.dispatch).not.toHaveBeenCalled();
      await f.store.revoke("grant", f.key, f.user.userId);
      await expect(client.listTools()).rejects.toThrow();
    } finally {
      await client.close();
    }
  }, 30000);
  it("checks old and current connections without renewing them or exposing stored data", async () => {
    const f = await setup();
    const url = f.config.origin + "/api/mcp/consent";
    const headers = { Origin: f.config.origin, Authorization: "Bearer " + f.user.token };
    const oldKey = "b".repeat(64);
    const old = randomToken(),
      renewable = randomToken(),
      stale = randomToken();
    for (const [id, key] of [
      [old, oldKey],
      [renewable, f.config.encryptionKey],
      [stale, oldKey],
    ]) {
      const stored =
        id === old
          ? { encryptedSession: await encrypt("fixture", key, id) }
          : {
              generation: 0,
              secret: await encrypt(
                JSON.stringify({ access: "fixture", refresh: "fixture" }),
                key,
                "session:" + id,
              ),
            };
      await f.store.create(
        "grant",
        id,
        f.user.userId,
        { clientId: "codex", scopes: ["platform:read"], ...stored },
        f.user.expires * 1000,
      );
    }
    const list = async () => (await (await f.handler(new Request(url, { headers }))).json()).grants;
    const before = structuredClone(f.store.entries);
    const grants = await list();
    expect(grants.map((g: { id: string; status?: string }) => [g.id, g.status])).toEqual([
      [f.key, undefined],
      [old, "reconnect"],
      [renewable, undefined],
      [stale, "reconnect"],
    ]);
    for (const grant of grants) {
      expect(Object.keys(grant).sort()).toEqual([
        "client",
        "expiresAt",
        "id",
        "scopes",
        ...(grant.status ? ["status"] : []),
      ]);
    }
    expect(f.store.entries).toEqual(before);
    expect(f.verify).toHaveBeenCalledTimes(1);
    expect(f.dispatch).not.toHaveBeenCalled();
    const res = await f.handler(
      new Request(url, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "revoke", id: old, approve: false }),
      }),
    );
    expect(await res.json()).toEqual({ revoked: true });
    expect(await list()).toEqual(grants.filter((g: { id: string }) => g.id !== old));
  });

  it("does not tell the owner to reconnect for a temporary store error", async () => {
    const f = await setup();
    vi.spyOn(f.store, "read").mockRejectedValueOnce(new Error("temporary"));
    const response = await f.handler(
      new Request(f.config.origin + "/api/mcp/consent", {
        headers: { Authorization: "Bearer " + f.user.token },
      }),
    );
    expect(await response.json()).toMatchObject({ grants: [{ id: f.key, status: "unknown" }] });
  });
  it("retains owner revocation after loss of admin verification", async () => {
    const f = await setup();
    f.user.admin = false;
    const res = await f.handler(
      new Request(f.config.origin + "/api/mcp/consent", {
        method: "POST",
        headers: {
          Origin: f.config.origin,
          Authorization: "Bearer " + f.user.token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ kind: "revoke", id: f.key, approve: true }),
      }),
    );
    expect(await res.json()).toEqual({ revoked: true });
  });
  it("rejects origin attacks, tokens in query and missing bearer with metadata challenge", async () => {
    const f = await setup();
    expect(
      (
        await f.handler(
          new Request(f.config.resource, {
            method: "POST",
            headers: { Origin: "https://evil.test" },
          }),
        )
      ).status,
    ).toBe(403);
    expect(
      (await f.handler(new Request(f.config.resource + "?access_token=bad", { method: "POST" })))
        .status,
    ).toBe(400);
    const unauthorized = await f.handler(new Request(f.config.resource, { method: "POST" }));
    expect(unauthorized.status).toBe(401);
    expect(unauthorized.headers.get("www-authenticate")).toContain(
      "oauth-protected-resource/api/mcp",
    );
    const metadata = await f.handler(
      new Request(f.config.origin + "/.well-known/oauth-protected-resource/api/mcp"),
    );
    expect((await metadata.json()).resource).toBe(f.config.resource);
  });
  it("requires browser origin and the same owner to confirm an operation", async () => {
    const f = await setup();
    const r = await f.handler(
      new Request(f.config.origin + "/api/mcp/consent", {
        method: "POST",
        headers: {
          Authorization: "Bearer native-private-session",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ kind: "operation", id: randomToken(), approve: true }),
      }),
    );
    expect(r.status).toBe(403);
    expect(f.dispatch).not.toHaveBeenCalled();
  });
  it("leaves the production endpoint inert without explicit enablement", async () => {
    vi.stubEnv("MCP_ENABLED", "");
    try {
      const dispatch = vi.fn();
      expect((await handleMcp(new Request("https://masaarat.ai/api/mcp"), dispatch)).status).toBe(
        404,
      );
      expect(dispatch).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it("adds catalogue context to the display only and preserves the stored request", async () => {
    const f = await setup();
    const approval = randomToken(),
      key = await hash(approval);
    const payload = {
      operation: "COM-REVIEW-REJECT",
      grant: f.key,
      approved: false,
      input: { reason: "example" },
      digest: "original",
    };
    await f.store.create("approval", key, f.user.userId, payload, Date.now() + 60000);
    const res = await f.handler(
      new Request(f.config.origin + "/api/mcp/consent?approval=" + approval, {
        headers: { Authorization: "Bearer native-session" },
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      operation: payload.operation,
      input: payload.input,
      description: expect.stringContaining("رفض الطلب"),
      fixed: { status: "rejected" },
      fingerprint: payload.digest,
    });
    expect((await f.store.read("approval", key))?.payload).toEqual(payload);
    expect(f.dispatch).not.toHaveBeenCalled();
  });
  it("does not let another account approve or inspect a prepared operation", async () => {
    const f = await setup(),
      approval = randomToken(),
      key = await hash(approval);
    await f.store.create(
      "approval",
      key,
      f.user.userId,
      {
        operation: "LRN-NOTE-SAVE",
        grant: f.key,
        approved: false,
        input: { content: "private note" },
      },
      Date.now() + 60000,
    );
    f.verify.mockResolvedValue({ ...f.user, userId: crypto.randomUUID() });
    const read = await f.handler(
      new Request(`${f.config.origin}/api/mcp/consent?approval=${approval}`, {
        headers: { Authorization: "Bearer other-native-session" },
      }),
    );
    expect(read.status).toBe(404);
    expect(await read.text()).not.toContain("private note");
    const write = await f.handler(
      new Request(`${f.config.origin}/api/mcp/consent`, {
        method: "POST",
        headers: {
          Authorization: "Bearer other-native-session",
          Origin: f.config.origin,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ kind: "operation", id: approval, approve: true }),
      }),
    );
    expect(write.status).toBe(404);
    expect((await f.store.read("approval", key))?.payload.approved).toBe(false);
  });
  it.each(["account", "client"] as const)(
    "records one successful disconnection via %s",
    async (via) => {
      const f = await setup();
      const revoke = () =>
        f.handler(
          via === "account"
            ? new Request(f.config.origin + "/api/mcp/consent", {
                method: "POST",
                headers: {
                  Authorization: "Bearer " + f.user.token,
                  Origin: f.config.origin,
                  "Content-Type": "application/json",
                },
                body: JSON.stringify({ kind: "revoke", id: f.key, approve: true }),
              })
            : new Request(f.config.origin + "/api/mcp/oauth/revoke", {
                method: "POST",
                body: new URLSearchParams({ token: f.token, client_id: "codex" }),
              }),
        );
      const events = () => [...f.store.entries].filter(([k]) => k.startsWith("audit:"));
      vi.spyOn(f.store, "revoke").mockResolvedValueOnce(false);
      await revoke();
      expect(events()).toHaveLength(0);
      const responses = await Promise.all([revoke(), revoke()]);
      expect(responses.map((r) => r.status)).toEqual([200, 200]);
      await revoke();
      expect((await f.store.read("grant", f.key))?.consumed).toBe(true);
      expect(events()).toHaveLength(1);
      const [key, record] = events()[0];
      expect(key).not.toContain(f.key);
      expect(record.owner).toBe(f.user.userId);
      expect(record.payload).toEqual({
        event: "connection.revoked",
        client: "codex",
        scopes: ["platform:read", "learning:read"],
        via,
        occurredAt: expect.any(String),
      });
    },
  );
  it("keeps revocation effective when audit storage fails", async () => {
    const f = await setup();
    const log = vi.spyOn(f.store, "create").mockRejectedValue(new Error("audit unavailable"));
    const response = await f.handler(
      new Request(f.config.origin + "/api/mcp/oauth/revoke", {
        method: "POST",
        body: new URLSearchParams({ token: f.token, client_id: "codex" }),
      }),
    );
    expect(response.status).toBe(200);
    expect(log.mock.calls.some(([ns]) => ns === "audit")).toBe(true);
    expect((await f.store.read("grant", f.key))?.consumed).toBe(true);
  });
  it("refuses approval after connection revocation", async () => {
    const f = await setup(),
      approval = randomToken(),
      key = await hash(approval);
    await f.store.create(
      "approval",
      key,
      f.user.userId,
      { operation: "LRN-NOTE-SAVE", grant: f.key, approved: false, input: {} },
      Date.now() + 60000,
    );
    await f.store.revoke("grant", f.key, f.user.userId);
    const r = await f.handler(
      new Request(`${f.config.origin}/api/mcp/consent`, {
        method: "POST",
        headers: {
          Authorization: "Bearer native-session",
          Origin: f.config.origin,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ kind: "operation", id: approval, approve: true }),
      }),
    );
    expect(r.status).toBe(401);
    expect((await f.store.read("approval", key))?.payload.approved).toBe(false);
  });
});
