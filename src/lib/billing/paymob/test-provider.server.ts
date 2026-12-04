/** Unconnected, test-only provider adapter. No public route or production store.
 * Live calls remain unsupported until the owner reviews the full integration.
 */
import { z } from "zod";
import {
  buildIntentionBody,
  verifyIntentionResponse,
  OWNER_REPORTED_LIVE_INTEGRATIONS,
  OWNER_REPORTED_TEST_INTEGRATIONS,
  OWNER_REPORTED_MERCHANT_ID,
  PAYMOB_EGYPT_API,
  PAYMOB_EGYPT_CHECKOUT,
  type PaymobCanonicalQuote,
} from "./protocol";

export const PAYMOB_TEST_SECRET_NAMES = [
  "PAYMOB_TEST_SECRET_KEY",
  "PAYMOB_TEST_PUBLIC_KEY",
  "PAYMOB_TEST_HMAC_SECRET",
  "PAYMOB_TEST_API_KEY",
] as const;
export type PaymobTestConfiguration = {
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
export function readPaymobTestConfiguration(
  getEnv = (name: string) => process.env[name],
): PaymobTestConfiguration {
  if (getEnv("PAYMOB_TEST_QA_ENABLED") !== "true") throw new Error("PAYMOB_TEST_QA_DISABLED");
  const secretKey = getEnv("PAYMOB_TEST_SECRET_KEY");
  const publicKey = getEnv("PAYMOB_TEST_PUBLIC_KEY");
  const hmacSecret = getEnv("PAYMOB_TEST_HMAC_SECRET");
  const apiKey = getEnv("PAYMOB_TEST_API_KEY");
  const integrationId = Number(getEnv("PAYMOB_TEST_INTEGRATION_ID"));
  const ownerId = Number(getEnv("PAYMOB_TEST_OWNER_ID"));
  if (
    !secretKey ||
    !publicKey ||
    !hmacSecret ||
    !apiKey ||
    !Number.isSafeInteger(integrationId) ||
    integrationId <= 0 ||
    !Number.isSafeInteger(ownerId) ||
    ownerId <= 0 ||
    !OWNER_REPORTED_TEST_INTEGRATIONS.some((id) => id === integrationId) ||
    OWNER_REPORTED_LIVE_INTEGRATIONS.some((id) => id === integrationId)
  )
    throw new Error("PAYMOB_TEST_CONFIGURATION_REQUIRED");
  // Fail before contacting Paymob if a Live key was supplied to test QA.
  if (!/^(egy_)?sk_test_/.test(secretKey) || !/^(egy_)?pk_test_/.test(publicKey))
    throw new Error("PAYMOB_TEST_CONFIGURATION_INVALID");
  return {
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

/** No production implementation of this store exists. Cannot be invoked from the UI. */
export async function createTestIntention(
  quote: PaymobCanonicalQuote,
  billing: unknown,
  callbacks: { notificationUrl: string; redirectionUrl: string },
  store: IntentionPreparationStore,
  dependencies: { getEnv?: (name: string) => string | undefined; fetch?: typeof fetch } = {},
) {
  const config = readPaymobTestConfiguration(dependencies.getEnv);
  if (quote.environment !== "test" || quote.integrationId !== config.integrationId)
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
    if (!/^egy_csk_test_/.test(credential)) throw new Error("PAYMOB_TEST_INTENTION_INVALID");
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

export async function readTestTransaction(
  transactionId: number,
  dependencies: { getEnv?: (name: string) => string | undefined; fetch?: typeof fetch } = {},
): Promise<unknown> {
  const config = readPaymobTestConfiguration(dependencies.getEnv);
  if (!Number.isSafeInteger(transactionId) || transactionId <= 0)
    throw new Error("PAYMOB_TRANSACTION_INVALID");
  const request = dependencies.fetch ?? fetch;
  const auth = await request("https://accept.paymob.com/api/auth/tokens", {
    method: "POST",
    redirect: "manual",
    signal: AbortSignal.timeout(15_000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ api_key: config.apiKey }),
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
