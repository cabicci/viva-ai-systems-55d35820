/** Unconnected offline candidate. No admin client, route, provider enablement or
 * entitlement mutation. Its SQL source is not installed in production.
 */
import { z } from "zod";
import {
  hmacProjection,
  validateBinding,
  verifyPaymobEvidence,
  verifyProcessedCallback,
  type PaymobBinding,
  type PaymobEvidence,
} from "./protocol";
import {
  readPaymobTestConfiguration,
  readTestTransaction,
  type IntentionPreparationStore,
} from "./test-provider.server";

export type CandidateLedgerRpc = (
  action: "claim" | "bind" | "ambiguous" | "lookup" | "record",
  userId: string | null,
  orderId: string | null,
  data: Record<string, unknown>,
) => Promise<unknown>;

export async function paymobFingerprint(text: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

const claimBody = z.object({
  amount: z.number().int().positive(),
  currency: z.literal("EGP"),
  payment_methods: z.array(z.number().int().positive()).length(1),
  special_reference: z.string().regex(/^masaarat-paymob-test-[a-f0-9-]{36}$/),
});

export function candidateIntentionStore(rpc: CandidateLedgerRpc): IntentionPreparationStore {
  return {
    async claimNew(userId, orderId, body) {
      const canonical = claimBody.parse(body);
      const serialized = JSON.stringify(body);
      if (serialized.length > 64_000) throw new Error("PAYMOB_CLAIM_INVALID");
      return z.boolean().parse(
        await rpc("claim", userId, orderId, {
          amountMinor: canonical.amount,
          currency: canonical.currency,
          integrationId: canonical.payment_methods[0],
          reference: canonical.special_reference,
          bodyDigest: await paymobFingerprint(serialized),
        }),
      );
    },
    async bind(userId, orderId, ids) {
      await rpc("bind", userId, orderId, ids);
    },
    async ambiguous(userId, orderId) {
      await rpc("ambiguous", userId, orderId, {});
    },
  };
}

const resultSchema = z
  .object({
    state: z.enum(["pending", "failed", "canceled", "paid", "held"]),
    replay: z.boolean(),
    fulfilled: z.literal(false),
  })
  .strict();

/** Signature validation precedes any store lookup or provider inquiry.
 * Result is an INTERNAL evidence result, NEVER a webhook acknowledgement or a grant.
 */
export async function recordTestCallback(
  raw: string,
  signature: string | null,
  rpc: CandidateLedgerRpc,
  dependencies: {
    getEnv?: (name: string) => string | undefined;
    fetch?: typeof fetch;
    now?: number;
  } = {},
) {
  const config = readPaymobTestConfiguration(dependencies.getEnv);
  const signed = await verifyProcessedCallback(raw, signature, config.hmacSecret);
  if (signed.integration_id !== config.integrationId || signed.owner !== config.ownerId)
    throw new Error("PAYMOB_TEST_CALLBACK_MISMATCH");
  const input = await rpc("lookup", null, null, { providerOrderId: signed.order.id });
  if (input === null) throw new Error("PAYMOB_RESERVATION_NOT_FOUND");
  const binding: PaymobBinding = validateBinding(input);
  if (
    binding.environment !== "test" ||
    binding.integrationId !== config.integrationId ||
    binding.merchantId !== config.merchantId ||
    binding.ownerId !== config.ownerId
  )
    throw new Error("PAYMOB_TEST_BINDING_MISMATCH");
  const evidence: PaymobEvidence = await verifyPaymobEvidence(
    raw,
    signature,
    config.hmacSecret,
    binding,
    (id) => readTestTransaction(id, dependencies),
    dependencies.now,
  );
  return resultSchema.parse(
    await rpc("record", binding.userId, binding.localOrderId, {
      fingerprint: await paymobFingerprint(hmacProjection(signed)),
      evidence,
    }),
  );
}
