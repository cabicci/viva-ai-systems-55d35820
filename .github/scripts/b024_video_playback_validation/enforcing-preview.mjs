import http from "node:http";
import assert from "node:assert/strict";

// Both listeners and the data service are the fixed disposable B024 loopback targets.
assert.equal(process.env.B023_BASE_URL, "http://127.0.0.1:4173");
assert.equal(process.env.SUPABASE_URL, "http://127.0.0.1:54321");
http.createServer((request, result) => {
  const upstream = http.request({
    hostname: "127.0.0.1", port: 4174, path: request.url,
    method: request.method, headers: request.headers,
  }, (response) => {
    const headers = { ...response.headers };
    if (headers["content-type"]?.includes("text/html")) {
      const policy = headers["content-security-policy-report-only"];
      if (!policy || headers["content-security-policy"] !== "frame-ancestors 'self'") {
        response.resume();
        result.writeHead(502).end("Expected frame protection and a separate monitoring policy");
        return;
      }
      // Same directives, with the production database origin mapped to its local counterpart.
      headers["content-security-policy"] = headers["content-security-policy"] + "; " + policy
        .replaceAll("https://abyqqeboyrkkwhjpwmtd.supabase.co", "http://127.0.0.1:54321")
        .replace("wss://abyqqeboyrkkwhjpwmtd.supabase.co", "ws://127.0.0.1:54321");
    }
    result.writeHead(response.statusCode, headers);
    response.on("error", () => result.destroy());
    response.pipe(result);
  });
  upstream.on("error", () => result.writeHead(502).end());
  result.on("close", () => upstream.destroy());
  request.pipe(upstream);
}).listen(4173, "127.0.0.1");
