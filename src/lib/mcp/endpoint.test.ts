// @vitest-environment node
import { describe, it, expect, vi } from "vitest";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createEndpoint, handleMcp } from "./endpoint.server";
import { MemoryStore } from "./test-store";
import { hash, encrypt, randomToken } from "./crypto.server";
import type { Config, NativeIdentity } from "./contracts";
async function setup() {
  const config: Config = {
    origin: "https://masaarat.ai",
    resource: "https://masaarat.ai/api/mcp",
    encryptionKey: "a".repeat(64),
    clients: { codex: { name: "Codex", redirectUris: ["http://127.0.0.1:1455/callback"] } },
  };
  const store = new MemoryStore(),
    token = randomToken(),
    key = await hash(token),
    user: NativeIdentity = {
      userId: crypto.randomUUID(),
      sessionId: crypto.randomUUID(),
      token: "native-private-session",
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
      scopes: ["platform:read", "learning:read"],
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
