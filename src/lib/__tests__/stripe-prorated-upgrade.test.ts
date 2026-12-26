import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const webhook = readFileSync(resolve(process.cwd(), "src/lib/billing/live/stripe-live.ts"), "utf8");
const portal = webhook.slice(
  webhook.indexOf("export async function createLivePortal("),
  webhook.indexOf("type StripeEvent ="),
);
const endpoints = readFileSync(resolve("src/lib/billing/live/endpoints.server.ts"), "utf8");
const portalEndpoint = endpoints.slice(
  endpoints.indexOf("export async function handleLivePortal("),
  endpoints.indexOf("export async function handleLiveWebhook("),
);
const runtime = readFileSync(resolve("src/lib/billing/live/runtime.server.ts"), "utf8");
const environment = readFileSync(
  resolve("supabase/functions/_shared/stripe-environment.ts"),
  "utf8",
);
const migration = readFileSync(
  resolve(process.cwd(), "supabase/migrations/20260918173000_stripe_customer_portal_upgrade.sql"),
  "utf8",
);

describe("Stripe prorated subscription upgrades", () => {
  it("creates authenticated live Billing Portal sessions", () => {
    expect(portal).toContain("billing_portal/sessions");
    expect(runtime).toContain('resolveLifecycleKey("live", getEnv)');
    expect(environment).toContain("STRIPE_LIVE_KEY_REQUIRED");
    expect(portal).toContain("configuration.livemode !== true");
    expect(portal).toContain('cancel.mode !== "at_period_end"');
    expect(portal).toContain("get_stripe_portal_context");
    expect(portalEndpoint).toContain("await authenticateBearer(request)");
    expect(portalEndpoint).toContain('if (!user) return Response.json({ error: "UNAUTHORIZED"');
    expect(portalEndpoint).toContain("await createLivePortal(user, parsed.data.scope");
  });

  it("resolves webhook plan identity from the active Stripe price", () => {
    expect(webhook).toContain("resolve_stripe_subscription_plan");
    expect(webhook).toContain("subscription.items?.data?.[0]?.price");
    expect(webhook).toContain("p_gateway_price_id: authoritativePriceId");
    expect(migration).toContain("gateway_price_id = p_gateway_price_id");
  });

  it("keeps portal and price-resolution RPCs service-role only", () => {
    expect(migration).toContain("STRIPE_PORTAL_SERVICE_ONLY");
    expect(migration).toContain("STRIPE_PRICE_RESOLUTION_SERVICE_ONLY");
    expect(migration).toContain(
      "GRANT EXECUTE ON FUNCTION public.get_stripe_portal_context(uuid) TO service_role",
    );
  });
});
