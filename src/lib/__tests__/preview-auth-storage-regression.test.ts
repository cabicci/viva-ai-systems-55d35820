import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { brokeredPreviewStorage } from "@/integrations/supabase/previewAuthStorage";
import { writeAccessTokenCookie } from "@/lib/auth-access-token-cookie";
import { createClient } from "@supabase/supabase-js";

// Synthetic strings only. No browser sessions, credentials, external sends or
// real accounts. Exercise the reused storage implementation and failure recovery.
const project = "11111111-1111-4111-8111-111111111111";
type RequestMessage = { type: string; requestId: string; key: string; value?: string };
let reply: ((message: RequestMessage) => string | null) | undefined;
let events: Map<string, Set<(event: MessageEvent) => void>>;
let messages: Array<{ message: RequestMessage; origin: string }>;
const storage = () => {
  const values = new Map<string, string>();
  return {
    getItem: vi.fn((key: string) => values.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => {
      values.set(key, value);
    }),
    removeItem: vi.fn((key: string) => {
      values.delete(key);
    }),
  };
};
function surface(host: string, framed = false, ancestor = "https://lovable.dev") {
  const parent = {
    postMessage: vi.fn((message: RequestMessage, origin: string) => {
      messages.push({ message, origin });
      if (reply) {
        const value = reply(message);
        queueMicrotask(() =>
          events.get("message")?.forEach((listener) =>
            listener({
              origin,
              source: parent,
              data: {
                type: "lovable-preview-auth:result",
                requestId: message.requestId,
                ok: true,
                value,
              },
            } as unknown as MessageEvent),
          ),
        );
      }
    }),
  };
  const windowFixture = {
    parent: {} as unknown,
    addEventListener: (name: string, listener: (event: MessageEvent) => void) => {
      const set = events.get(name) ?? new Set();
      set.add(listener);
      events.set(name, set);
    },
    removeEventListener: (name: string, listener: (event: MessageEvent) => void) =>
      events.get(name)?.delete(listener),
  };
  windowFixture.parent = framed ? parent : windowFixture;
  vi.stubGlobal("window", windowFixture);
  vi.stubGlobal("location", { protocol: "https:", hostname: host, ancestorOrigins: [ancestor] });
  vi.stubGlobal("document", { referrer: "" });
}

beforeEach(() => {
  events = new Map();
  messages = [];
  reply = undefined;
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("editor and document cookies share the same trust boundary", () => {
  const host = `id-preview--${project}.lovable.app`;
  it.each([
    [host, true, "https://lovable.dev", true],
    [host, true, "https://gptengineer.app", true],
    [host, true, "https://other.lovable.dev", false],
    [host, true, "https://other.gptengineer.app", false],
    [host, true, "http://localhost:3000", false],
    [host, true, "", false],
    [host, false, "https://lovable.dev", false],
    ["masaarat.ai", true, "https://lovable.dev", false],
  ] as const)(
    "applies the editor policy on %s, framed %s, parent %s",
    async (domain, framed, origin, allowed) => {
      surface(domain, framed, origin);
      vi.stubGlobal("localStorage", storage());
      reply = () => null;
      await brokeredPreviewStorage()?.setItem("key", "fixture");
      expect(messages.map((m) => m.origin)).toEqual(allowed ? [origin] : []);
      writeAccessTokenCookie("test.data.only", Math.floor(Date.now() / 1000) + 300);
      expect(document.cookie).toContain(
        allowed ? "SameSite=None; Secure; Partitioned" : "SameSite=Lax; Secure",
      );
      expect(document.cookie.includes("Partitioned")).toBe(allowed);
    },
  );
  it("uses the exact referrer origin when ancestorOrigins is unavailable", async () => {
    surface(host, true, "");
    vi.stubGlobal("document", { referrer: "https://lovable.dev/projects/fixture" });
    reply = () => null;
    await brokeredPreviewStorage()?.setItem("key", "fixture");
    expect(messages.map((m) => m.origin)).toEqual(["https://lovable.dev"]);
  });
});

describe("saved preview storage safe-localStorage regression", () => {
  it("returns no storage during SSR", () => {
    vi.stubGlobal("window", undefined);
    expect(brokeredPreviewStorage()).toBeUndefined();
  });
  it("uses first-party storage on the custom domain without messaging any parent", () => {
    surface("masaarat.ai", true, "https://untrusted.example");
    const local = storage();
    vi.stubGlobal("localStorage", local);
    const adapter = brokeredPreviewStorage();
    adapter?.setItem("fixture", "synthetic-session");
    expect(adapter?.getItem("fixture")).toBe("synthetic-session");
    expect(local.getItem("fixture")).toBe("synthetic-session");
    adapter?.removeItem("fixture");
    expect(local.getItem("fixture")).toBeNull();
    expect(messages).toHaveLength(0);
  });
  it("does not crash when the storage read throws", () => {
    surface("masaarat.ai");
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new DOMException("synthetic blocked", "SecurityError");
      },
    });
    expect(brokeredPreviewStorage()).toBeUndefined();
  });
  it("does not crash when accessing the localStorage property itself throws", () => {
    surface("masaarat.ai");
    vi.stubGlobal("localStorage", undefined);
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get() {
        throw new DOMException("synthetic blocked getter", "SecurityError");
      },
    });
    expect(brokeredPreviewStorage()).toBeUndefined();
  });
  it("probes with a read, retaining existing storage at write quota", () => {
    surface("masaarat.ai");
    const local = storage();
    local.setItem.mockImplementation(() => {
      throw new DOMException("synthetic full", "QuotaExceededError");
    });
    vi.stubGlobal("localStorage", local);
    expect(brokeredPreviewStorage()).toBeDefined();
    expect(local.setItem).not.toHaveBeenCalled();
    expect(local.getItem).toHaveBeenCalledWith("__lovable_storage_probe__");
  });
  it("an unframed preview falls back safely with blocked storage", () => {
    surface(`id-preview--${project}.lovable.app`);
    vi.stubGlobal("localStorage", undefined);
    expect(brokeredPreviewStorage()).toBeUndefined();
  });
  it("keeps a new first-party session usable when storage becomes full", async () => {
    surface("masaarat.ai");
    const local = storage();
    local.setItem("fixture", "synthetic-old");
    vi.stubGlobal("localStorage", local);
    const adapter = brokeredPreviewStorage();
    if (!adapter) throw new Error("Expected storage");
    local.setItem.mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
    await adapter.setItem("fixture", "synthetic-new");
    expect(await adapter.getItem("fixture")).toBe("synthetic-new");
  });
  it("does not restore a first-party session after a blocked logout removal", async () => {
    surface("masaarat.ai");
    const local = storage();
    const originalRemove = local.removeItem.getMockImplementation()!;
    local.setItem("fixture", "synthetic-old");
    vi.stubGlobal("localStorage", local);
    const adapter = brokeredPreviewStorage();
    if (!adapter) throw new Error("Expected storage");
    local.removeItem.mockImplementation(() => { throw new DOMException("blocked", "SecurityError"); });
    await adapter.removeItem("fixture");
    expect(await adapter.getItem("fixture")).toBeNull();
    local.removeItem.mockImplementation(originalRemove);
    expect(await adapter.getItem("fixture")).toBeNull();
    expect(local.getItem("fixture")).toBeNull();
  });
  it("persists a pending session once storage recovers without changing another key", async () => {
    surface("masaarat.ai");
    const local = storage();
    const originalSet = local.setItem.getMockImplementation()!;
    local.setItem("other", "synthetic-other");
    vi.stubGlobal("localStorage", local);
    const adapter = brokeredPreviewStorage()!;
    local.setItem.mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
    await adapter.setItem("fixture", "synthetic-new");
    local.setItem.mockImplementation(originalSet);
    expect(await adapter.getItem("fixture")).toBe("synthetic-new");
    expect(local.getItem("fixture")).toBe("synthetic-new");
    expect(local.getItem("other")).toBe("synthetic-other");
  });
  it("supports actual Supabase sign-in, session reads and sign-out with unwritable storage", async () => {
    vi.stubGlobal("BroadcastChannel", undefined);
    const local = storage();
    local.setItem.mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
    local.removeItem.mockImplementation(() => { throw new DOMException("blocked", "SecurityError"); });
    vi.stubGlobal("localStorage", local);
    const userId = "22222222-2222-4222-8222-222222222222";
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const token = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ sub: userId, exp: Math.floor(Date.now() / 1000) + 3600 })}.c3ludGhldGlj`;
    const transport = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/token?grant_type=password")) {
        return new Response(JSON.stringify({ access_token: token, refresh_token: "synthetic-refresh", expires_in: 3600, token_type: "bearer", user: { id: userId } }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.includes("/logout")) return new Response("{}", { status: 200 });
      throw new Error(`Unexpected test request: ${url}`);
    });
    const client = createClient("http://127.0.0.1:9", "synthetic-anon", {
      global: { fetch: transport },
      auth: { storage: brokeredPreviewStorage(), storageKey: "synthetic-auth", autoRefreshToken: false, detectSessionInUrl: false, lock: async (_name, _timeout, action) => action() },
    });
    expect((await client.auth.signInWithPassword({ email: "synthetic@example.invalid", password: "synthetic-password" })).error).toBeNull();
    expect((await client.auth.getSession()).data.session?.user.id).toBe(userId);
    expect((await client.auth.signOut({ scope: "local" })).error).toBeNull();
    expect((await client.auth.getSession()).data.session).toBeNull();
    expect(transport).toHaveBeenCalledTimes(2);
  });
  it("retains an editor logout tombstone when local removal fails and the editor goes silent", async () => {
    surface(`id-preview--${project}.lovable.app`, true);
    const local = storage();
    local.setItem("fixture", "synthetic-old");
    local.removeItem.mockImplementation(() => { throw new DOMException("blocked", "SecurityError"); });
    vi.stubGlobal("localStorage", local);
    reply = () => "";
    const adapter = brokeredPreviewStorage();
    if (!adapter) throw new Error("Expected storage");
    expect(await adapter.getItem("fixture")).toBeNull();
    reply = undefined;
    const read = adapter.getItem("fixture");
    await vi.advanceTimersByTimeAsync(2000);
    expect(await read).toBeNull();
  });
  it("blocked third-party storage still reads, sets and revokes through the trusted editor", async () => {
    surface(`id-preview--${project}.lovable.app`, true);
    vi.stubGlobal("localStorage", undefined);
    reply = (m) => (m.type.endsWith(":get") ? "synthetic-session" : "");
    const broker = brokeredPreviewStorage();
    if (!broker) throw new Error("Expected broker");
    expect(await broker.getItem("fixture")).toBe("synthetic-session");
    await broker.setItem("fixture", "synthetic-session");
    await broker.removeItem("fixture");
    expect(messages.map(({ message }) => message.type)).toEqual([
      "lovable-preview-auth:get",
      "lovable-preview-auth:set",
      "lovable-preview-auth:remove",
    ]);
    expect(messages.every(({ origin }) => origin === "https://lovable.dev")).toBe(true);
    expect(events.get("message")?.size).toBe(0);
  });
  it("editor logout tombstone clears local session and cannot resurrect on silent fallback", async () => {
    surface(`id-preview--${project}.lovable.app`, true);
    const local = storage();
    local.setItem("fixture", "synthetic-old");
    vi.stubGlobal("localStorage", local);
    reply = () => "";
    const broker = brokeredPreviewStorage();
    if (!broker) throw new Error("Expected broker");
    expect(await broker.getItem("fixture")).toBeNull();
    expect(local.getItem("fixture")).toBeNull();
    reply = undefined;
    const silent = broker.getItem("fixture");
    await vi.advanceTimersByTimeAsync(2000);
    expect(await silent).toBeNull();
  });
  it("silent broker with blocked storage times out and retries once without crashing", async () => {
    surface(`id-preview--${project}.lovable.app`, true);
    vi.stubGlobal("localStorage", undefined);
    const broker = brokeredPreviewStorage();
    if (!broker) throw new Error("Expected broker");
    const read = broker.getItem("fixture");
    await vi.advanceTimersByTimeAsync(4250);
    expect(await read).toBeNull();
    expect(messages).toHaveLength(2);
    expect(events.get("message")?.size).toBe(0);
  });
  it("untrusted embeds never receive a session-bearing message", async () => {
    surface(`id-preview--${project}.lovable.app`, true, "https://untrusted.example");
    const local = storage();
    vi.stubGlobal("localStorage", local);
    reply = () => null;
    const broker = brokeredPreviewStorage();
    if (!broker) throw new Error("Expected broker");
    await broker.setItem("fixture", "synthetic-session");
    expect(messages).toHaveLength(0);
  });
  it.each([
    ["https://untrusted.example", true],
    ["https://lovable.dev", false],
  ] as const)(
    "rejects mismatched origin or parent (%s, from parent: %s)",
    async (origin, fromParent) => {
      surface(`id-preview--${project}.lovable.app`, true);
      vi.stubGlobal("localStorage", undefined);
      const broker = brokeredPreviewStorage();
      if (!broker) throw new Error("Expected broker");
      const read = broker.getItem("fixture");
      const first = messages[0];
      if (!first) throw new Error("Expected request");
      events.get("message")?.forEach((listener) =>
        listener({
          origin,
          source: fromParent ? window.parent : window,
          data: {
            type: "lovable-preview-auth:result",
            requestId: first.message.requestId,
            ok: true,
            value: "forged-synthetic-session",
          },
        } as MessageEvent),
      );
      await vi.advanceTimersByTimeAsync(4250);
      expect(await read).toBeNull();
      expect(messages).toHaveLength(2);
    },
  );
});
