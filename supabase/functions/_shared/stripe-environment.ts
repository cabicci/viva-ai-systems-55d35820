// Server-only. Require explicit production configuration for new sales.
// Live is OFF unless BOTH the server
// env flag STRIPE_LIVE_ENABLED === "true" AND the database kill switch
// (billing.stripe_live_control) are on. Never import this into browser code.

export type StripeEnvironment = "live";

export const STRIPE_SECRET_NAMES = {
  live: { key: "STRIPE_LIVE_SECRET_KEY", webhook: "STRIPE_LIVE_WEBHOOK_SECRET" },
} as const;

export function assertKeyMatchesEnvironment(key: string, environment: StripeEnvironment): string {
  if (environment !== "live" || !/^(rk|sk)_live_\S+$/.test(key)) {
    throw new Error("STRIPE_LIVE_KEY_REQUIRED");
  }
  return key;
}

export function assertWebhookSecretShape(secret: string): string {
  if (!secret.startsWith("whsec_")) throw new Error("STRIPE_WEBHOOK_SECRET_INVALID");
  return secret;
}

// Every Stripe object/event carries livemode. Missing livemode is rejected.
export function assertObjectEnvironment(
  object: { livemode?: unknown } | null | undefined,
  environment: StripeEnvironment,
): void {
  if (environment !== "live" || object?.livemode !== true)
    throw new Error("STRIPE_ENVIRONMENT_MISMATCH");
}

export function assertMetadataEnvironment(
  metadata: Record<string, unknown> | null | undefined,
  environment: StripeEnvironment,
): void {
  if (environment !== "live" || metadata?.environment !== "live")
    throw new Error("STRIPE_ENVIRONMENT_MISMATCH");
}

// Database rows tagged with stripe_environment must match the request env.
export function assertRowEnvironment(
  row: { stripe_environment?: unknown } | null | undefined,
  environment: StripeEnvironment,
): void {
  if (environment !== "live" || row?.stripe_environment !== "live")
    throw new Error("STRIPE_ENVIRONMENT_MISMATCH");
}

export function lookupKeySuffix(environment: StripeEnvironment): string {
  if (environment !== "live") throw new Error("STRIPE_ENVIRONMENT_MISMATCH");
  return "_live_v1";
}

export type LiveGateDeps = {
  getEnv: (name: string) => string | undefined;
  databaseLiveEnabled: () => Promise<boolean>;
};

// Fail closed: env flag first (no DB/Stripe call when OFF), then DB switch.
export async function isLiveEnabled(deps: LiveGateDeps): Promise<boolean> {
  if (deps.getEnv("STRIPE_LIVE_ENABLED") !== "true") return false;
  try {
    return (await deps.databaseLiveEnabled()) === true;
  } catch {
    return false;
  }
}

export async function resolveStripeKey(
  environment: StripeEnvironment,
  deps: LiveGateDeps,
): Promise<string> {
  await assertLiveCheckoutAllowed(environment, deps);
  const value = deps.getEnv(STRIPE_SECRET_NAMES[environment].key);
  if (!value) throw new Error(`MISSING_${STRIPE_SECRET_NAMES[environment].key}`);
  return assertKeyMatchesEnvironment(value, environment);
}

function hex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function secureEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i += 1) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

export async function verifyStripeSignature(
  payload: string,
  header: string,
  secret: string,
  nowSeconds = Date.now() / 1000,
  toleranceSeconds = 300,
): Promise<boolean> {
  if (!secret.startsWith("whsec_")) return false;
  const parts = header.split(",");
  const timestamp = parts.find((p) => p.startsWith("t="))?.slice(2);
  const signatures = parts.filter((p) => p.startsWith("v1=")).map((p) => p.slice(3));
  if (!timestamp || signatures.length === 0) return false;
  const unix = Number(timestamp);
  if (!Number.isFinite(unix) || Math.abs(nowSeconds - unix) > toleranceSeconds) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${timestamp}.${payload}`),
  );
  const expected = hex(digest);
  return signatures.some((s) => secureEqual(s, expected));
}

// Never infer production from a missing setting or a key alone.
export function hasLiveCheckoutConfig(getEnv: LiveGateDeps["getEnv"]): boolean {
  if (getEnv("STRIPE_BILLING_MODE")?.trim().toLowerCase() !== "live") return false;
  try {
    assertKeyMatchesEnvironment(getEnv(STRIPE_SECRET_NAMES.live.key) ?? "", "live");
    return true;
  } catch {
    return false;
  }
}

// The kill switch gates NEW checkout creation only. Webhooks, refunds,
// portal sessions and price registration for existing Live objects are
// lifecycle operations and must not be blocked by it.
export async function assertLiveCheckoutAllowed(
  environment: StripeEnvironment,
  deps: LiveGateDeps,
): Promise<void> {
  if (
    environment !== "live" ||
    !hasLiveCheckoutConfig(deps.getEnv) ||
    !(await isLiveEnabled(deps))
  ) {
    throw new Error("STRIPE_LIVE_CHECKOUT_DISABLED");
  }
}

// Lifecycle operations (webhook/portal/refund) need the Live key but NOT the
// kill switch, so existing Live subscriptions keep working when new checkout
// is closed.
export function resolveLifecycleKey(
  environment: StripeEnvironment,
  getEnv: (name: string) => string | undefined,
): string {
  if (environment !== "live") throw new Error("STRIPE_ENVIRONMENT_MISMATCH");
  const value = getEnv(STRIPE_SECRET_NAMES.live.key);
  if (!value) throw new Error(`MISSING_${STRIPE_SECRET_NAMES[environment].key}`);
  return assertKeyMatchesEnvironment(value, environment);
}
