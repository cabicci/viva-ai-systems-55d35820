// @vitest-environment node
import { describe, it, expect, vi } from "vitest";
import { fromJSON, toCrossJSONAsync } from "seroval";
import { callNative } from "./native-transport.server";

describe("native TanStack transport reuse", () => {
  it.each(["GET", "POST"] as const)(
    "uses the native %s serializer and keeps per-request identities isolated",
    async (method) => {
      vi.stubEnv("TSS_SERVER_FN_BASE", "/_server/");
      try {
        const dispatch = vi.fn(async (request: Request) => {
          expect(new URL(request.url).pathname).toBe("/_server/fixed-operation-id");
          expect(request.headers.get("origin")).toBe("https://masaarat.ai");
          expect(request.redirect).toBe("manual");
          const encoded =
            method === "GET"
              ? JSON.parse(new URL(request.url).searchParams.get("payload")!)
              : await request.json();
          const input = fromJSON(encoded) as { data: { id: string } };
          const result = {
            result: { id: input.data.id, actor: request.headers.get("authorization") },
            context: {},
          };
          return Response.json(await toCrossJSONAsync(result, { refs: new Map() }), {
            headers: { "x-tss-serialized": "true" },
          });
        });
        const fn = { serverFnMeta: { id: "fixed-operation-id" }, method };
        const [a, b] = await Promise.all([
          callNative(fn, { id: "first" }, "native-A", "https://masaarat.ai", dispatch),
          callNative(fn, { id: "second" }, "native-B", "https://masaarat.ai", dispatch),
        ]);
        expect(a).toEqual({ id: "first", actor: "Bearer native-A" });
        expect(b).toEqual({ id: "second", actor: "Bearer native-B" });
        expect(dispatch).toHaveBeenCalledTimes(2);
      } finally {
        vi.unstubAllEnvs();
      }
    },
  );
  it("rejects malformed metadata and cannot send the native bearer off-origin", async () => {
    vi.stubEnv("TSS_SERVER_FN_BASE", "https://evil.test/");
    try {
      const dispatch = vi.fn();
      await expect(
        callNative(
          { serverFnMeta: { id: "allowed" }, method: "POST" },
          {},
          "native-token",
          "https://masaarat.ai",
          dispatch,
        ),
      ).rejects.toThrow("MCP_NATIVE_CONTRACT");
      expect(dispatch).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it.each([301, 302, 303, 307, 308])(
    "rejects a native %s redirect without forwarding the bearer",
    async (status) => {
      vi.stubEnv("TSS_SERVER_FN_BASE", "/_server/");
      try {
        const dispatch = vi.fn(
          async () =>
            new Response(null, {
              status,
              headers: { location: "https://evil.test/collect" },
            }),
        );
        await expect(
          callNative(
            { serverFnMeta: { id: "allowed" }, method: "POST" },
            {},
            "native-token",
            "https://masaarat.ai",
            dispatch,
          ),
        ).rejects.toThrow("MCP_NATIVE_CONTRACT");
        expect(dispatch).toHaveBeenCalledTimes(1);
      } finally {
        vi.unstubAllEnvs();
      }
    },
  );
  it("preserves multipart file uploads through the native serializer", async () => {
    vi.stubEnv("TSS_SERVER_FN_BASE", "/_server/");
    try {
      const form = new FormData();
      form.set("account", "verified-owner");
      form.set("file", new Blob(["local-test"], { type: "text/plain" }), "test.txt");
      const dispatch = vi.fn(async (request: Request) => {
        const received = await request.formData();
        expect(received.get("account")).toBe("verified-owner");
        expect(await (received.get("file") as File).text()).toBe("local-test");
        return Response.json(
          await toCrossJSONAsync({ result: { uploaded: true }, context: {} }, { refs: new Map() }),
          { headers: { "x-tss-serialized": "true" } },
        );
      });
      expect(
        await callNative(
          { serverFnMeta: { id: "upload-id" }, method: "POST" },
          form,
          "native-A",
          "https://masaarat.ai",
          dispatch,
        ),
      ).toEqual({ uploaded: true });
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
