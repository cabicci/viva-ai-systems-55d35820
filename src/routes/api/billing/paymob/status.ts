import { createFileRoute } from "@tanstack/react-router";
import { handlePaymob } from "@/lib/billing/paymob/endpoints.server";

export const Route = createFileRoute("/api/billing/paymob/status")({
  server: {
    handlers: {
      GET: ({ request }) => handlePaymob(request),
      POST: ({ request }) => handlePaymob(request),
    },
  },
});
