// This candidate policy is observed only. Keep the collector on the document origin.
export const reportPath = "/api/csp-report";
const backend = "abyqqeboyrkkwhjpwmtd.supabase.co";
const policy = (nonce?: string) => [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  `script-src 'self'${nonce ? ` 'nonce-${nonce}'` : ""} https://www.googletagmanager.com https://connect.facebook.net`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  `img-src 'self' data: blob: https://${backend} https://*.b-cdn.net`,
  `connect-src 'self' https://${backend} wss://${backend} https://*.google-analytics.com`,
  "frame-src 'self' https://iframe.mediadelivery.net https://player.mediadelivery.net",
  "media-src 'self' blob: https://*.b-cdn.net",
  `report-uri ${reportPath}`,
].join("; ");

// Lovable embeds its private preview in the editor. Its public app alias and custom
// domains receive the same protection as the published platform.
function isEditorPreview(url: URL): boolean {
  return url.protocol === "https:" && (
    url.hostname === "preview--viva-ai-systems.lovable.app" ||
    url.hostname.endsWith(".lovableproject.com") ||
    url.hostname.endsWith(".lovableproject-dev.com") ||
    (url.hostname.startsWith("id-preview--") && url.hostname.endsWith(".lovable.app"))
  );
}

export function monitorHtml(response: Response, url: URL, nonce?: string): Response {
  if (!/^text\/html\b/i.test(response.headers.get("content-type") ?? "")) return response;
  const result = new Response(response.body, response);
  result.headers.append("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (!isEditorPreview(url)) result.headers.append("Content-Security-Policy", "frame-ancestors 'self'");
  result.headers.append("Content-Security-Policy-Report-Only", policy(nonce));
  if (nonce) result.headers.set("Cache-Control", "private, no-store");
  return result;
}

const maxBytes = 16 * 1024;
const directives = new Set([
  "default-src", "base-uri", "object-src", "script-src", "script-src-elem", "script-src-attr",
  "style-src", "style-src-elem", "style-src-attr", "font-src", "img-src", "connect-src",
  "frame-src", "media-src", "worker-src", "manifest-src", "form-action",
]);

export async function collectReport(request: Request): Promise<Response> {
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/csp-report")
    return new Response(null, { status: 415 });
  if (Number(request.headers.get("content-length")) > maxBytes) return new Response(null, { status: 413 });

  const reader = request.body?.getReader();
  if (!reader) return new Response(null, { status: 400 });
  const decoder = new TextDecoder();
  let size = 0;
  let json = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        void reader.cancel().catch(() => {});
        return new Response(null, { status: 413 });
      }
      json += decoder.decode(value, { stream: true });
    }
    const report = JSON.parse(json + decoder.decode())?.["csp-report"];
    const origin = new URL(request.url).origin;
    if (report?.disposition === "report" && typeof report["document-uri"] === "string"
      && new URL(report["document-uri"]).origin === origin && directives.has(report["effective-directive"])) {
      // Reports may contain sign-in codes, signed video URLs or student data. Log only categories.
      const blocked = report["blocked-uri"];
      let source = "external-or-other";
      if (["inline", "eval", "data", "blob", "wasm-eval"].includes(blocked)) source = blocked;
      else if (typeof blocked === "string" && URL.canParse(blocked) && new URL(blocked).origin === origin) source = "self";
      console.info("CSP_REPORT_ONLY", report["effective-directive"], source);
    }
    return new Response(null, { status: 204 });
  } catch {
    return new Response(null, { status: 400 });
  } finally {
    reader.releaseLock();
  }
}
