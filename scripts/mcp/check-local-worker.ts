/** Local-only smoke test against the actual production Worker build.
 * Start wrangler dev --local on port 8791 with MCP_ENABLED=false and no secrets.
 * No hosted URL, real identity, provider operation or financial request is used. */
import { readdir, readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { callNative } from "../../src/lib/mcp/native-transport.server";

const origin = "http://127.0.0.1:8791";
process.env.TSS_SERVER_FN_BASE = "/_serverFn/";
async function findId(prefix: string, name: string) {
  for (const file of await readdir(".output/server/_ssr")) {
    if (!file.startsWith(prefix) || !file.endsWith(".mjs")) continue;
    const text = await readFile(`.output/server/_ssr/${file}`, "utf8");
    const match = text.match(new RegExp(`id: "([a-f0-9]+)",\\s+name: "${name}"`));
    if (match) return match[1];
  }
  throw new Error(`Compiled native export missing: ${name}`);
}
const dispatch = async (request: Request) => {
  assert.equal(new URL(request.url).origin, origin);
  const response = await fetch(request, { redirect: "error" });
  assert.equal(
    response.headers.get("content-type")?.includes("text/html"),
    false,
    "Native RPC fell through to page HTML",
  );
  return response;
};
const disabled = await fetch(`${origin}/api/mcp`, { redirect: "error" });
assert.equal(disabled.status, 404);
assert.equal((await disabled.json()).error, "MCP_NOT_ENABLED");
const session = await callNative(
  {
    serverFnMeta: { id: await findId("learner-auth.functions-", "assertLearnerSession") },
    method: "GET",
  },
  {},
  "",
  origin,
  dispatch,
);
assert.equal(session, null, "Anonymous session acquired an identity");
await assert.rejects(
  callNative(
    { serverFnMeta: { id: await findId("outline-functions-", "fetchOutline") }, method: "GET" },
    { group: "invalid", locale: "xx", id: "invalid/path" },
    "",
    origin,
    dispatch,
  ),
);
await assert.rejects(
  callNative(
    {
      serverFnMeta: { id: await findId("wow-experience.functions-", "runWowPath") },
      method: "POST",
    },
    { pathId: "business", idea: "Local denied request" },
    "",
    origin,
    dispatch,
  ),
);
console.log(
  JSON.stringify({
    worker: "local production build",
    disabledEndpoint: "passed",
    nativeGetSerialization: "passed",
    nativeValidation: "passed",
    nativePostAuthenticationDenial: "passed",
    hostedRequests: 0,
  }),
);
