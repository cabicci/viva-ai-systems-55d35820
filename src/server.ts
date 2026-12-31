import { groups } from "./lib/seo/outline";
import { isRestrictedSearchPath } from "./lib/seo/route-catalog";
import "./lib/error-capture";

import { brandedErrorResponse } from "./lib/error-page";
import { collectReport, monitorHtml, reportPath } from "./lib/content-security-monitor.server";
import { withPackageMarket } from "./lib/commerce/catalog/package-market.server";
import { withPageNonce } from "./lib/page-nonce.server";

type ServerEntry = {
  fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m as { default?: ServerEntry }).default ?? (m as unknown as ServerEntry),
    );
  }
  return serverEntryPromise;
}

function isCatastrophicSsrErrorBody(body: string, responseStatus: number): boolean {
  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    return false;
  }

  if (!payload || Array.isArray(payload) || typeof payload !== "object") {
    return false;
  }

  const fields = payload as Record<string, unknown>;
  const expectedKeys = new Set(["message", "status", "unhandled"]);
  if (!Object.keys(fields).every((key) => expectedKeys.has(key))) {
    return false;
  }

  return (
    fields.unhandled === true &&
    fields.message === "HTTPError" &&
    (fields.status === undefined || fields.status === responseStatus)
  );
}

const SSR_ERROR_BODY_LIMIT = 1024;
const SSR_ERROR_PROBE_TIMEOUT_MS = 100;
const SSR_ERROR_PROBE_CHUNKS = 128;

async function readSmallSsrError(response: Response): Promise<string | null> {
  if (
    !response.body ||
    response.bodyUsed ||
    response.body.locked ||
    Number(response.headers.get("content-length")) > SSR_ERROR_BODY_LIMIT
  )
    return null;

  const reader = response.clone().body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<null>((resolve) => {
    timeout = setTimeout(() => resolve(null), SSR_ERROR_PROBE_TIMEOUT_MS);
  });
  let bytes = 0;
  let text = "";
  try {
    for (let count = 0; count < SSR_ERROR_PROBE_CHUNKS; count++) {
      const part = await Promise.race([reader.read(), deadline]);
      if (part === null) return null;
      if (part.done) return text + decoder.decode();
      bytes += part.value.byteLength;
      if (bytes > SSR_ERROR_BODY_LIMIT) return null;
      text += decoder.decode(part.value, { stream: true });
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
    // Cancelling a tee branch can wait for the original response to finish.
    void reader.cancel().catch(() => {});
  }
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} instead of throwing.
async function normalizeCatastrophicSsrResponse(
  response: Response,
  request: Request,
): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await readSmallSsrError(response);
  if (body === null || !isCatastrophicSsrErrorBody(body, response.status)) {
    return response;
  }

  console.error("SSR_HTTP_ERROR_NORMALIZED");
  return brandedErrorResponse(request);
}

export default {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    const url = new URL(request.url);
    try {
      // MCP is isolated behind an explicit deployment switch. Its native calls
      // re-enter the normal dispatcher with the owner's verified session.
      if (
        url.pathname === "/api/mcp" ||
        url.pathname.startsWith("/api/mcp/") ||
        url.pathname === "/.well-known/oauth-protected-resource/api/mcp" ||
        url.pathname === "/.well-known/oauth-authorization-server"
      ) {
        const { handleMcp } = await import("./lib/mcp/endpoint.server");
        return await handleMcp(request, async (nativeRequest) => {
          // Payment exact-path handlers remain authoritative, as on normal traffic.
          const nativePath = new URL(nativeRequest.url).pathname;
          if (nativePath === "/api/billing/mode")
            return (await import("./lib/billing/mode-endpoint.server")).handleBillingMode(
              nativeRequest,
            );
          if (nativePath === "/api/stripe-live/checkout")
            return (await import("./lib/billing/live/endpoints.server")).handleLiveCheckout(
              nativeRequest,
            );
          if (nativePath === "/api/stripe-live/portal")
            return (await import("./lib/billing/live/endpoints.server")).handleLivePortal(
              nativeRequest,
            );
          return (await getServerEntry()).fetch(nativeRequest, env, ctx);
        });
      }
      // The published Worker reaches this entry even when its bundled file-route
      // dispatcher misses a server route. Each exact path shares its original
      // guarded handler with the file route; no blanket API bypass is allowed.
      if (url.pathname === "/api/billing/mode") {
        const { handleBillingMode } = await import("./lib/billing/mode-endpoint.server");
        return await handleBillingMode(request);
      }
      const pathname = url.pathname;
      if (pathname === reportPath) return await collectReport(request);
      if (pathname === "/api/course-playback") {
        const { handleCoursePlayback } = await import("./lib/course-playback.server");
        return await handleCoursePlayback(request);
      }
      if (pathname === "/api/meta/connect/callback") {
        const { facebookReturn } = await import("./lib/support/facebook-connect.server");
        return facebookReturn(request);
      }
      if (pathname === "/api/public/curriculum-seo") {
        const { handleCurriculumSeo } = await import("./lib/seo/verification.server");
        return handleCurriculumSeo(request);
      }
      const group = groups.find((name) => pathname === `/outline-${name}-sitemap.xml`);
      if (group) {
        const { serveOutlineSitemap } = await import("./lib/seo/outline-sitemap.server");
        return serveOutlineSitemap(request, group);
      }
      if (pathname === "/management-programs-sitemap.xml") {
        const { serveManagementSitemap } =
          await import("./lib/seo/management-program-sitemap.server");
        return serveManagementSitemap(request);
      }
      if (pathname === "/ai-programs-sitemap.xml") {
        const { serveAiProgramSitemap } = await import("./lib/seo/ai-program-sitemap.server");
        return serveAiProgramSitemap(request);
      }
      if (pathname === "/api/stripe-live/checkout") {
        const { handleLiveCheckout } = await import("./lib/billing/live/endpoints.server");
        return await handleLiveCheckout(request);
      }
      if (pathname === "/api/stripe-live/portal") {
        const { handleLivePortal } = await import("./lib/billing/live/endpoints.server");
        return await handleLivePortal(request);
      }
      if (pathname === "/api/public/stripe-live-webhook") {
        const { handleLiveWebhook } = await import("./lib/billing/live/endpoints.server");
        return await handleLiveWebhook(request);
      }
      if (pathname === "/api/public/support-whatsapp") {
        const { handleWhatsAppSupportRequest } = await import("./lib/support/endpoints.server");
        return await handleWhatsAppSupportRequest(request);
      }
      if (pathname === "/api/public/support-meta") {
        const { handleMetaSupportRequest } = await import("./lib/support/endpoints.server");
        return await handleMetaSupportRequest(request);
      }
      if (pathname === "/api/public/support-reconcile") {
        const { handleSupportReconcileRequest } = await import("./lib/support/endpoints.server");
        return await handleSupportReconcileRequest(request);
      }
      if (url.pathname === "/api/public/assistant-indexing") {
        const { handlePublicAutomaticIndexing } =
          await import("./lib/assistant-automation/public-endpoint.server");
        return await handlePublicAutomaticIndexing(request);
      }
      const handler = await getServerEntry();
      return await withPageNonce(async (nonce) => {
        const response = await withPackageMarket(request, () => handler.fetch(request, env, ctx));
        if (
          isRestrictedSearchPath(pathname) &&
          response.headers.get("content-type")?.includes("text/html")
        ) {
          const result = monitorHtml(response, url, nonce);
          result.headers.set("X-Robots-Tag", "noindex, nofollow");
          return result;
        }
        return monitorHtml(await normalizeCatastrophicSsrResponse(response, request), url, nonce);
      });
    } catch {
      console.error("SERVER_REQUEST_FAILED");
      return monitorHtml(brandedErrorResponse(request), url);
    }
  },
};
