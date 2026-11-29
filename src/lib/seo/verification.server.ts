import { z } from "zod";
import { verifySeoIdentity } from "../assistant-automation/github-identity.server";
import { assertIndexerBackend } from "../assistant-automation/public-indexer-target";
import { automationRpc } from "../assistant-automation/store.server";
import { SEO_ENDPOINT, seoIssueLabels } from "./verification";

const count = z.number().int().nonnegative().max(1_000_000);
const issue = z.object({
  locale: z.enum(["en", "ar-EG", "ar-MSA", "ar-Gulf", "all"]),
  path: z
    .string()
    .max(512)
    .regex(/^\/[A-Za-z0-9_/%.-]+(?:\?locale=(?:en|ar-EG|ar-MSA|ar-Gulf))?$/),
  code: z.enum(
    Object.keys(seoIssueLabels) as [
      keyof typeof seoIssueLabels,
      ...(keyof typeof seoIssueLabels)[],
    ],
  ),
});
const command = z.discriminatedUnion("action", [
  z.object({ action: z.literal("claim") }).strict(),
  z
    .object({
      action: z.literal("finish"),
      lease: z.uuid(),
      report: z
        .object({
          checked: count,
          failures: count,
          issues: z.array(issue).max(40),
        })
        .refine(
          (r) => r.issues.length === Math.min(r.failures, 40) && (r.checked > 0 || r.failures > 0),
        ),
    })
    .strict(),
]);
export async function handleCurriculumSeo(request: Request) {
  const reply = (data: unknown, status = 200) =>
    Response.json(data, { status, headers: { "cache-control": "no-store" } });
  if (request.method !== "POST") return reply(null, 405);
  try {
    assertIndexerBackend(process.env.SUPABASE_URL);
    if (request.url !== SEO_ENDPOINT) return reply(null, 404);
  } catch {
    return reply(null, 503);
  }
  try {
    await verifySeoIdentity(request);
  } catch {
    return reply(null, 403);
  }
  try {
    const raw = await request.text();
    if (raw.length > 40_000) return reply(null, 413);
    const result = command.safeParse(JSON.parse(raw));
    if (!result.success) return reply(null, 400);
    const data = result.data;
    try {
      return reply(
        data.action === "claim"
          ? await automationRpc("curriculum_seo_claim", {})
          : await automationRpc("curriculum_seo_finish", {
              p_lease: data.lease,
              p_report: data.report,
            }),
      );
    } catch {
      return reply(null, 503);
    }
  } catch {
    return reply(null, 400);
  }
}
