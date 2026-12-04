import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { brokeredPreviewStorage } from "@/integrations/supabase/previewAuthStorage";

// Synthetic strings only. No browser sessions, credentials, external sends or
// generated-storage changes. Exercise the actual saved generated implementation.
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
              data: {
                type: "lovable-preview-auth:result",
                requestId: message.requestId,
                ok: true,
                value,
              },
            } as MessageEvent),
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
  vi.stubGlobal("location", { hostname: host, ancestorOrigins: [ancestor] });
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

describe("saved preview storage safe-localStorage regression", () => {
  it("returns no storage during SSR", () => {
    vi.stubGlobal("window", undefined);
    expect(brokeredPreviewStorage()).toBeUndefined();
  });
  it("uses first-party storage on the custom domain without messaging any parent", () => {
    surface("masaarat.ai", true, "https://untrusted.example");
    const local = storage();
    vi.stubGlobal("localStorage", local);
    expect(brokeredPreviewStorage()).toBe(local);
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
    expect(brokeredPreviewStorage()).toBe(local);
    expect(local.setItem).not.toHaveBeenCalled();
    expect(local.getItem).toHaveBeenCalledWith("__lovable_storage_probe__");
  });
  it("an unframed preview falls back safely with blocked storage", () => {
    surface(`id-preview--${project}.lovable.app`);
    vi.stubGlobal("localStorage", undefined);
    expect(brokeredPreviewStorage()).toBeUndefined();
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
    expect(messages.map(({ origin }) => origin)).toEqual(["https://lovable.dev"]);
  });
  it("ignores a forged reply from an untrusted origin even with a matching request id", async () => {
    surface(`id-preview--${project}.lovable.app`, true);
    vi.stubGlobal("localStorage", undefined);
    const broker = brokeredPreviewStorage();
    if (!broker) throw new Error("Expected broker");
    const read = broker.getItem("fixture");
    const first = messages[0];
    if (!first) throw new Error("Expected request");
    events.get("message")?.forEach((listener) =>
      listener({
        origin: "https://untrusted.example",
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
  });
});
