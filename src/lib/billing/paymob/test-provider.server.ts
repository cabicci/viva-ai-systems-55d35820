/** Compatibility adapter for the saved isolated Test checks. */
import { createIntention, readTransaction, readPaymobConfiguration } from "./provider.server";
import type { PaymobCanonicalQuote } from "./protocol";
import type { IntentionPreparationStore } from "./provider.server";
export type { IntentionPreparationStore } from "./provider.server";
export const PAYMOB_TEST_SECRET_NAMES = [
  "PAYMOB_TEST_SECRET_KEY",
  "PAYMOB_TEST_PUBLIC_KEY",
  "PAYMOB_TEST_HMAC_SECRET",
  "PAYMOB_TEST_API_KEY",
] as const;
type Deps = { getEnv?: (name: string) => string | undefined; fetch?: typeof fetch };
function testEnv(getEnv: (name: string) => string | undefined = (name) => process.env[name]) {
  if (getEnv("PAYMOB_TEST_QA_ENABLED") !== "true") throw new Error("PAYMOB_TEST_QA_DISABLED");
  return (name: string) => (name === "PAYMOB_MODE" ? "test" : getEnv(name));
}
export function readPaymobTestConfiguration(getEnv?: Deps["getEnv"]) {
  try {
    return readPaymobConfiguration(testEnv(getEnv));
  } catch (e) {
    const m = (e as Error).message;
    throw new Error(m.replace("PAYMOB_CONFIGURATION", "PAYMOB_TEST_CONFIGURATION"));
  }
}
export async function createTestIntention(
  quote: PaymobCanonicalQuote,
  billing: unknown,
  callbacks: { notificationUrl: string; redirectionUrl: string },
  store: IntentionPreparationStore,
  deps: Deps = {},
) {
  readPaymobTestConfiguration(deps.getEnv);
  return createIntention(quote, billing, callbacks, store, {
    ...deps,
    getEnv: testEnv(deps.getEnv),
  });
}
export async function readTestTransaction(id: number, deps: Deps = {}) {
  readPaymobTestConfiguration(deps.getEnv);
  return readTransaction(id, { ...deps, getEnv: testEnv(deps.getEnv) });
}
