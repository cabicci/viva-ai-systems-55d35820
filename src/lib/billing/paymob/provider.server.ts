/** Server-only transport shared by isolated Test verification and Live checkout. */
import { z } from "zod";
import {
  buildIntentionBody,
  verifyIntentionResponse,
  OWNER_REPORTED_TEST_INTEGRATIONS,
  OWNER_REPORTED_MERCHANT_ID,
  PAYMOB_EGYPT_API,
  PAYMOB_EGYPT_CHECKOUT,
  type PaymobCanonicalQuote,
} from "./protocol";

export type PaymobConfiguration = {
  environment: "test" | "live";
  secretKey: string;
  publicKey: string;
  hmacSecret: string;
  apiKey: string;
  integrationId: number;
  merchantId: number;
  ownerId: number;
};
const token = z.string().min(1).max(20_000);

/** Only called inside authorized server execution; tests inject synthetic values.
 * No missing-key error includes any value or anything derived from one.
 */
export function readPaymobConfiguration(
  getEnv = (name: string) => process.env[name],
): PaymobConfiguration {
  const environment = getEnv("PAYMOB_MODE") ?? "test";
  if (environment !== "test" && environment !== "live") throw new Error("PAYMOB_MODE_INVALID");
  const prefix = environment === "live" ? "PAYMOB_LIVE_" : "PAYMOB_TEST_";
  // Intake can be disabled independently; callbacks must keep reconciling existing orders.
  const secretKey = getEnv(prefix + "SECRET_KEY");
  const publicKey = getEnv(prefix + "PUBLIC_KEY");
  const hmacSecret = getEnv(prefix + "HMAC_SECRET");
  const apiKey = getEnv(prefix + "API_KEY");
  const integrationId = Number(getEnv(prefix + "INTEGRATION_ID"));
  const ownerId = Number(getEnv(prefix + "OWNER_ID"));
  const allowed = environment === "test" ? OWNER_REPORTED_TEST_INTEGRATIONS : [4564356, 2783594];
  if (
    !secretKey ||
    !publicKey ||
    !hmacSecret ||
    !apiKey ||
    !Number.isSafeInteger(ownerId) ||
    ownerId <= 0 ||
    !allowed.some((id) => id === integrationId)
  )
    throw new Error("PAYMOB_CONFIGURATION_REQUIRED");
  if (
    !new RegExp(`^(egy_)?sk_${environment}_`).test(secretKey) ||
    !new RegExp(`^(egy_)?pk_${environment}_`).test(publicKey)
  )
    throw new Error("PAYMOB_CONFIGURATION_INVALID");
  return {
    environment,
    secretKey,
    publicKey,
    hmacSecret,
    apiKey,
    integrationId,
    merchantId: OWNER_REPORTED_MERCHANT_ID,
    ownerId,
  };
}

export interface IntentionPreparationStore {
  /** Must atomically bind user+order+exact body and claim creation once. Not in-memory. */
  claimNew(userId: string, orderId: string, body: unknown): Promise<boolean>;
  /** Transactionally store IDs only; never client_secret/payment_keys/billing data. */
  bind(
    userId: string,
    orderId: string,
    ids: { intentionId: string; providerOrderId: number },
  ): Promise<void>;
  /** Must retain an uncertain attempt, not release reservations or initiate another charge. */
  ambiguous(userId: string, orderId: string): Promise<void>;
}

/** The store must reserve and bind exactly one durable intention before returning its URL. */
export async function createIntention(
  quote: PaymobCanonicalQuote,
  billing: unknown,
  callbacks: { notificationUrl: string; redirectionUrl: string },
  store: IntentionPreparationStore,
  dependencies: { getEnv?: (name: string) => string | undefined; fetch?: typeof fetch } = {},
) {
  const config = readPaymobConfiguration(dependencies.getEnv);
  const enabled = (dependencies.getEnv ?? ((name: string) => process.env[name]))(
    config.environment === "live" ? "PAYMOB_LIVE_ENABLED" : "PAYMOB_TEST_QA_ENABLED",
  );
  if (enabled !== "true") throw new Error("PAYMOB_CHECKOUT_DISABLED");
  if (quote.environment !== config.environment || quote.integrationId !== config.integrationId)
    throw new Error("PAYMOB_TEST_SELECTION_INVALID");
  const body = buildIntentionBody(quote, billing, callbacks);
  if (!(await store.claimNew(quote.userId, quote.localOrderId, body)))
    throw new Error("PAYMOB_INTENTION_ALREADY_STARTED");
  try {
    const response = await (dependencies.fetch ?? fetch)(PAYMOB_EGYPT_API, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
      headers: { Authorization: `Token ${config.secretKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (response.status !== 201) throw new Error("PAYMOB_INTENTION_CREATE_UNCONFIRMED");
    const input: unknown = await response.json();
    const ids = verifyIntentionResponse(input, quote);
    const credential = z.object({ client_secret: token }).parse(input).client_secret;
    if (!new RegExp(`^(egy_)?csk_${config.environment}_`).test(credential))
      throw new Error("PAYMOB_TEST_INTENTION_INVALID");
    await store.bind(quote.userId, quote.localOrderId, ids);
    const url = new URL(PAYMOB_EGYPT_CHECKOUT);
    url.searchParams.set("publicKey", config.publicKey);
    url.searchParams.set("clientSecret", credential);
    // Transient checkout URL is for the authenticated caller only, never a log/ledger.
    return { url: url.href, ...ids };
  } catch {
    await store.ambiguous(quote.userId, quote.localOrderId);
    throw new Error("PAYMOB_INTENTION_RECONCILIATION_REQUIRED");
  }
}

export async function readTransaction(
  transactionId: number,
  dependencies: { getEnv?: (name: string) => string | undefined; fetch?: typeof fetch } = {},
): Promise<unknown> {
  const config = readPaymobConfiguration(dependencies.getEnv);
  return readTransactionWithApiKey(transactionId, config.apiKey, dependencies.fetch);
}

/** Also used by the private account verification script before owner binding. */
export async function readTransactionWithApiKey(
  transactionId: number,
  apiKey: string,
  request: typeof fetch = fetch,
): Promise<unknown> {
  if (!Number.isSafeInteger(transactionId) || transactionId <= 0)
    throw new Error("PAYMOB_TRANSACTION_INVALID");
  const auth = await request("https://accept.paymob.com/api/auth/tokens", {
    method: "POST",
    redirect: "manual",
    signal: AbortSignal.timeout(15_000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ api_key: apiKey }),
  });
  if (!auth.ok) throw new Error("PAYMOB_READBACK_AUTH_UNAVAILABLE");
  const bearer = z.object({ token }).parse(await auth.json()).token;
  const response = await request(
    `https://accept.paymob.com/api/acceptance/transactions/${transactionId}`,
    {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
      headers: { Authorization: `Bearer ${bearer}` },
    },
  );
  if (!response.ok) throw new Error("PAYMOB_READBACK_UNAVAILABLE");
  return response.json();
}
