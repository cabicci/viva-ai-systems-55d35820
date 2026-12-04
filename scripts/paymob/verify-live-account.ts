/** Read-only verification. Reads existing credentials from the process environment;
 * emits only account identifiers and booleans, never credentials or payer data.
 * No checkout, charge, callback setting, refund or entitlement is created.
 */
import { z } from "zod";
import { readTransactionWithApiKey } from "../../src/lib/billing/paymob/provider.server";
const key = process.env.PAYMOB_LIVE_API_KEY;
if (!key) throw new Error("PAYMOB_LIVE_API_KEY_REQUIRED_IN_SECURE_ENVIRONMENT");
try {
  const transaction = z
    .object({
      id: z.literal(180260431),
      integration_id: z.literal(4564356),
      owner: z.number().int().positive(),
      currency: z.literal("EGP"),
      success: z.literal(true),
      order: z.object({ merchant: z.object({ id: z.literal(495245) }) }),
    })
    .parse(await readTransactionWithApiKey(180260431, key));
  console.log(
    JSON.stringify({
      verified: true,
      integrationId: transaction.integration_id,
      merchantId: transaction.order.merchant.id,
      ownerId: transaction.owner,
      historicalSuccessfulPayment: true,
    }),
  );
} catch {
  console.error("PAYMOB_ACCOUNT_VERIFICATION_FAILED");
  process.exitCode = 1;
}
