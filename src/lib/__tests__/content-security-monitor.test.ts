// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import server from "../../server";

const { serve } = vi.hoisted(() => ({ serve: vi.fn() }));
vi.mock("@tanstack/react-start/server-entry", () => ({ default: { fetch: serve } }));
afterEach(() => { serve.mockReset(); vi.restoreAllMocks(); });

const origin = "https://masaarat.ai";
const fetchPage = (path: string, init?: RequestInit) => server.fetch(new Request(origin + path, init), {}, {});

it.each(["/", "/login", "/forgot-password", "/learn/intro/intro-m1-l1-what-is-ai"])(
  "adds monitoring to %s and preserves the streamed document and session headers", async (path) => {
    serve.mockResolvedValue(new Response("lesson", {
      headers: { "Content-Type": "text/html; charset=utf-8", "Set-Cookie": "fixture=1" },
    }));
    const result = await fetchPage(path);
    expect(result.headers.get("Content-Security-Policy")).toBeNull();
    expect(result.headers.get("Content-Security-Policy-Report-Only")).toContain("report-uri /api/csp-report");
    expect(result.headers.get("Set-Cookie")).toBe("fixture=1");
    expect(await result.text()).toBe("lesson");
  },
);

it("leaves a quiz JSON response alone", async () => {
  const answer = Response.json({ saved: true });
  serve.mockResolvedValue(answer);
  expect(await fetchPage("/quiz")).toBe(answer);
});

const post = (body: string, type = "application/csp-report") =>
  fetchPage("/api/csp-report", { method: "POST", headers: { "Content-Type": type }, body });

it("accepts a browser report and logs only the directive and resource category", async () => {
  const log = vi.spyOn(console, "info").mockImplementation(() => {});
  const result = await post(JSON.stringify({ "csp-report": {
    disposition: "report", "effective-directive": "script-src-elem",
    "document-uri": origin + "/login?private=1", "blocked-uri": "inline", "script-sample": "private",
  } }));
  expect(result.status).toBe(204);
  expect(log.mock.calls).toEqual([["CSP_REPORT_ONLY", "script-src-elem", "inline"]]);
});

it("bounds the collector input before parsing it", async () => {
  expect((await fetchPage("/api/csp-report")).status).toBe(405);
  expect((await post("{}", "text/plain")).status).toBe(415);
  expect((await post("x".repeat(17 * 1024))).status).toBe(413);
});
