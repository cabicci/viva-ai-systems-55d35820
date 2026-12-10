import assert from "node:assert/strict";
import { localOrigin } from "../b023_contextual_v2_validation/local-guards.mjs";

// Only these disposable browser contexts enforce. The Worker itself stays report-only.
export async function observeLocalEnforcement(context, base) {
  localOrigin(base, "preview");
  const seen = new Set();
  const documents = [];
  const violations = [];
  await context.exposeBinding("recordTestCspViolation", ({ frame }, directive, kind, file, line, column) => {
    if (new URL(frame.url()).origin === base) violations.push([directive, kind, file, line, column]);
  });
  await context.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      if (event.effectiveDirective.startsWith("script-src") && ["inline", "eval"].includes(event.blockedURI)) {
        const file = event.sourceFile?.match(/\/assets\/([\w.-]+\.js)\b/)?.[1] ?? "document";
        void window.recordTestCspViolation(event.effectiveDirective, event.blockedURI, file, event.lineNumber, event.columnNumber);
      }
    });
  });
  context.on("response", (response) => {
    const req = response.request();
    if (new URL(req.url()).origin !== base || req.resourceType() !== "document" || req.method() !== "GET") return;
    const headers = response.headers();
    if (!headers["content-type"]?.includes("text/html") || !response.ok()) return;
    const policy = headers["content-security-policy"];
    const nonce = policy?.match(/'nonce-([A-Za-z0-9+/]{24})'/)?.[1];
    assert.ok(nonce && !seen.has(nonce), "Each document requires a fresh nonce");
    seen.add(nonce);
    documents.push(new URL(req.url()).pathname);
  });
  return (requiredPath) => {
    assert.ok(documents.includes(requiredPath), "Expected enforced document: " + requiredPath);
    assert.deepEqual(violations, [], "Unexpected first-party inline/eval violation");
  };
}
