import { createStart, createMiddleware } from "@tanstack/react-start";

import { brandedErrorResponse } from "./lib/error-page";
import { attachSupabaseAuth } from "@/integrations/supabase/auth-attacher";

const errorMiddleware = createMiddleware().server(async ({ request, next }) => {
  // Requests under /lovable/ go straight to next(), outside the try/catch below.
  // For other requests, errors with statusCode are rethrown. Other errors are logged
  // and replaced with the branded error page.
  if (new URL(request.url).pathname.startsWith("/lovable/")) {
    return next();
  }
  try {
    return await next();
  } catch (error) {
    if (error != null && typeof error === "object" && "statusCode" in error) {
      throw error;
    }
    console.error(error);
    return brandedErrorResponse(request);
  }
});

// Check authenticated calls before any handler can switch to service context.
const accountAccess = createMiddleware({ type: "function" }).server(async ({ next }) => {
  const { requireActiveCaller } = await import("@/lib/ssr-request-auth.server");
  await requireActiveCaller();
  return next();
});

export const startInstance = createStart(() => ({
  requestMiddleware: [errorMiddleware],
  functionMiddleware: [attachSupabaseAuth, accountAccess],
}));
