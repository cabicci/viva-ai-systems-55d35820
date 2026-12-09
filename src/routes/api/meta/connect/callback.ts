import { createFileRoute } from "@tanstack/react-router";
export const Route = createFileRoute("/api/meta/connect/callback")({
  server: {
    handlers: {
      GET: async ({ request }) =>
        (await import("@/lib/support/facebook-connect.server")).facebookReturn(request),
    },
  },
});
