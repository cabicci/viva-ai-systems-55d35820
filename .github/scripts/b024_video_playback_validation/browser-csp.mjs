import assert from "node:assert/strict";
import { localOrigin } from "../b023_contextual_v2_validation/local-guards.mjs";

// Only these disposable browser contexts enforce. The Worker itself stays report-only.
export async function enforceForLocalBrowser(context, base, database) {
  localOrigin(base, "preview");
  localOrigin(database, "disposable database");
  const seen = new Set();
  const documents = [];
  const violations = [];
  await context.exposeBinding("recordTestCspViolation", ({ frame }, directive, kind) => {
    if (new URL(frame.url()).origin === base) violations.push([directive, kind]);
  });
  await context.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      if (event.effectiveDirective.startsWith("script-src") && ["inline", "eval"].includes(event.blockedURI))
        void window.recordTestCspViolation(event.effectiveDirective, event.blockedURI);
    });
  });
  await context.route(base + "/**", async (route) => {
    const req = route.request();
    if (req.resourceType() !== "document" || req.frame().parentFrame() || req.method() !== "GET")
      return route.fallback();
    const response = await route.fetch({ maxRedirects: 0 });
    const headers = response.headers();
    if (!headers["content-type"]?.includes("text/html")) return route.fulfill({ response });
    assert.ok(!headers["content-security-policy"], "Worker must stay in monitoring mode");
    const policy = headers["content-security-policy-report-only"];
    const nonce = policy?.match(/'nonce-([A-Za-z0-9+/]{24})'/)?.[1];
    assert.ok(nonce && !seen.has(nonce), "Each document requires a fresh nonce");
    seen.add(nonce);
    const html = await response.text();
    const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
      .filter(([, attrs, body]) => body.trim() && !/type="application\/(?:ld\+)?json"/i.test(attrs));
    assert.ok(scripts.length > 0 && scripts.every(([, attrs]) => attrs.includes('nonce="' + nonce + '"')),
      "Expected the renderer's inline scripts to match the response nonce");
    // Use the corresponding local data service in this disposable environment.
    const localPolicy = policy.replaceAll("https://abyqqeboyrkkwhjpwmtd.supabase.co", database)
      .replace("wss://abyqqeboyrkkwhjpwmtd.supabase.co", database.replace("http:", "ws:"));
    documents.push(new URL(req.url()).pathname);
    await route.fulfill({ response, headers: { ...headers, "content-security-policy": localPolicy } });
  });
  return (requiredPath) => {
    assert.ok(documents.includes(requiredPath), "Expected enforced document: " + requiredPath);
    assert.deepEqual(violations, [], "Unexpected first-party inline/eval violation");
  };
}
