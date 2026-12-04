import { authenticateBearer } from "../live/runtime.server";
import { createIntention, readPaymobConfiguration, readTransaction } from "./provider.server";
import { verifyPaymobEvidence, verifyProcessedCallback } from "./protocol";

/** No Stripe environment headers or provider identifiers cross this boundary. */
async function command<T>(action: string, userId: string | null, data: unknown = {}): Promise<T> {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("PAYMOB_DATABASE_UNAVAILABLE");
  const response = await fetch(`${url}/rest/v1/rpc/paymob_command`, {
    method: "POST",
    redirect: "manual",
    signal: AbortSignal.timeout(20_000),
    headers: {
      apikey: key,
      ...(!key.startsWith("sb_") ? { Authorization: `Bearer ${key}` } : {}),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ p_action: action, p_user: userId, p_data: data }),
  });
  if (!response.ok) throw new Error("PAYMOB_DATABASE_REJECTED");
  return response.json() as Promise<T>;
}

export function paymobRuntime() {
  return {
    command,
    authenticate: authenticateBearer,
    configuration: readPaymobConfiguration,
    checkoutEnabled: () =>
      process.env.PAYMOB_MODE === "live" && process.env.PAYMOB_LIVE_ENABLED === "true",
    createIntention,
    readTransaction,
    verifyPaymobEvidence,
    verifyProcessedCallback,
  };
}
export type PaymobRuntime = ReturnType<typeof paymobRuntime>;
