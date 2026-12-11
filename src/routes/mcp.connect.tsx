import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { ConnectionManager } from "@/components/mcp/ConnectionManager";

const search = z.object({
  locale: z.enum(["ar-EG", "ar-MSA", "ar-Gulf", "en"]).optional().catch(undefined),
  request: z
    .string()
    .regex(/^[A-Za-z0-9_-]{43}$/)
    .optional(),
  approval: z
    .string()
    .regex(/^[A-Za-z0-9_-]{43}$/)
    .optional(),
});
export const Route = createFileRoute("/mcp/connect")({
  validateSearch: search,
  head: () => ({
    meta: [
      { title: "اتصالات مساعدك — مسارات" },
      { name: "robots", content: "noindex,nofollow" },
      { name: "referrer", content: "no-referrer" },
    ],
  }),
  component: Connections,
});
function Connections() {
  const params = Route.useSearch();
  return (
    <ConnectionManager key={params.request ?? params.approval ?? "connections"} params={params} />
  );
}
