import { createFileRoute } from "@tanstack/react-router";
import { handlePaymob } from "@/lib/billing/paymob/endpoints.server";

export const Route = createFileRoute("/api/public/paymob/notification")({
  server: {
    handlers: {
      GET: ({ request }) => handlePaymob(request),
      POST: ({ request }) => handlePaymob(request),
    },
  },
});
