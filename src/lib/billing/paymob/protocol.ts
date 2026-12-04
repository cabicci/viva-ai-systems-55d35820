/** Offline-reviewed protocol only. Not imported by checkout, routes or commerce.
 * A verified payment is evidence, NOT permission to write an entitlement.
 */
import { z } from "zod";

export const PAYMOB_EGYPT_API = "https://accept.paymob.com/v1/intention/";
export const PAYMOB_EGYPT_CHECKOUT = "https://eg.checkout.paymob.com/";
const positiveId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const minorAmount = z.number().int().positive().max(1_000_000_000);
const environment = z.enum(["test", "live"]);
const boundedText = z.string().min(1).max(200);
const bool = z.boolean();

// These IDs are owner-reported LIVE integrations, not test credentials.
export const OWNER_REPORTED_LIVE_INTEGRATIONS = [4564356, 2783594, 4866444] as const;
// Dashboard facts verified by the owner; none of these enables a public rail.
export const OWNER_REPORTED_TEST_INTEGRATIONS = [2766053, 2765991] as const;
export const OWNER_REPORTED_MERCHANT_ID = 495245;
export const SUBSCRIPTION_INTEGRATION = 4866444;

const bindingSchema = z
  .object({
    provider: z.literal("paymob_eg"),
    environment,
    localOrderId: z.string().uuid(),
    userId: z.string().uuid(),
    reference: z.string().regex(/^masaarat-paymob-(test|live)-[a-f0-9-]{36}$/),
    amountMinor: minorAmount,
    currency: z.literal("EGP"),
    integrationId: positiveId,
    merchantId: positiveId,
    ownerId: positiveId,
    providerOrderId: positiveId,
    intentionId: boundedText,
    createdAt: z.string().datetime({ offset: true }),
  })
  .strict();
export type PaymobBinding = z.infer<typeof bindingSchema>;

function fail(code: string): never {
  // Never include provider bodies, URLs, credentials or personal data in errors.
  throw new Error(code);
}

export function validateBinding(input: unknown): PaymobBinding {
  const binding = bindingSchema.parse(input);
  if (
    binding.reference !== `masaarat-paymob-${binding.environment}-${binding.localOrderId}` ||
    !binding.intentionId.startsWith(`pi_${binding.environment}_`) ||
    binding.integrationId === SUBSCRIPTION_INTEGRATION ||
    (binding.environment === "test" &&
      OWNER_REPORTED_LIVE_INTEGRATIONS.some((id) => id === binding.integrationId))
  )
    fail("PAYMOB_BINDING_INVALID");
  return binding;
}

const billingSchema = z
  .object({
    first_name: z.string().trim().min(1).max(80),
    last_name: z.string().trim().min(1).max(80),
    email: z.string().email().max(254),
    phone_number: z.string().regex(/^\+[1-9][0-9]{7,14}$/),
  })
  .strict();

const quoteSchema = z
  .object({
    provider: z.literal("paymob_eg"),
    environment,
    localOrderId: z.string().uuid(),
    userId: z.string().uuid(),
    amountMinor: minorAmount,
    currency: z.literal("EGP"),
    integrationId: positiveId,
    title: z.string().trim().min(1).max(120),
  })
  .strict();
export type PaymobCanonicalQuote = z.infer<typeof quoteSchema>;

/** Only a future authenticated, locked canonical quote may supply this input.
 * There is intentionally no browser input/route accepting quote amounts.
 */
export function buildIntentionBody(
  input: PaymobCanonicalQuote,
  billingInput: unknown,
  callbacks: { notificationUrl: string; redirectionUrl: string },
) {
  const quote = quoteSchema.parse(input);
  if (
    quote.integrationId === SUBSCRIPTION_INTEGRATION ||
    (quote.environment === "test" &&
      OWNER_REPORTED_LIVE_INTEGRATIONS.some((id) => id === quote.integrationId))
  )
    fail("PAYMOB_INTEGRATION_NOT_SUPPORTED");
  const notification = new URL(callbacks.notificationUrl);
  const redirection = new URL(callbacks.redirectionUrl);
  for (const url of [notification, redirection]) {
    if (url.protocol !== "https:" || url.username || url.password || url.hash || url.search)
      fail("PAYMOB_CALLBACK_INVALID");
  }
  if (
    notification.origin !== redirection.origin ||
    notification.pathname !== "/api/public/paymob/notification" ||
    redirection.pathname !== "/payments/paymob-return"
  )
    fail("PAYMOB_CALLBACK_INVALID");
  return {
    amount: quote.amountMinor,
    currency: quote.currency,
    payment_methods: [quote.integrationId],
    items: [{ name: quote.title, amount: quote.amountMinor, quantity: 1 }],
    billing_data: billingSchema.parse(billingInput),
    special_reference: `masaarat-paymob-${quote.environment}-${quote.localOrderId}`,
    expiration: 3600,
    notification_url: notification.href,
    redirection_url: redirection.href,
  };
}

const intentionSchema = z.object({
  object: z.literal("paymentintention"),
  id: boundedText,
  intention_order_id: positiveId,
  special_reference: boundedText,
  intention_detail: z.object({ amount: minorAmount, currency: z.literal("EGP") }),
  payment_methods: z
    .array(
      z.object({
        integration_id: positiveId,
        method_type: z.literal("online"),
        currency: z.literal("EGP"),
        live: bool,
      }),
    )
    .length(1),
});

/** Projection excludes client_secret and payment_keys; those must never enter a ledger/log. */
export function verifyIntentionResponse(input: unknown, quoteInput: PaymobCanonicalQuote) {
  const response = intentionSchema.parse(input);
  const quote = quoteSchema.parse(quoteInput);
  const method = response.payment_methods[0];
  if (
    !method ||
    method.integration_id !== quote.integrationId ||
    method.live !== (quote.environment === "live") ||
    response.intention_detail.amount !== quote.amountMinor ||
    response.special_reference !== `masaarat-paymob-${quote.environment}-${quote.localOrderId}` ||
    !response.id.startsWith(`pi_${quote.environment}_`) ||
    quote.integrationId === SUBSCRIPTION_INTEGRATION ||
    (quote.environment === "test" &&
      OWNER_REPORTED_LIVE_INTEGRATIONS.some((id) => id === quote.integrationId))
  )
    fail("PAYMOB_INTENTION_MISMATCH");
  return { intentionId: response.id, providerOrderId: response.intention_order_id };
}

// Exact 20-field Paymob POST HMAC projection; do not alphabetically sort nested JSON.
// Unsigned fields such as is_live, merchant_order_id, extras and email are NOT trusted.
const transactionSchema = z.object({
  amount_cents: minorAmount,
  created_at: z.string().min(1).max(60),
  currency: z.string().min(1).max(8),
  error_occured: bool,
  has_parent_transaction: bool,
  id: positiveId,
  integration_id: positiveId,
  is_3d_secure: bool,
  is_auth: bool,
  is_capture: bool,
  is_refunded: bool,
  is_standalone_payment: bool,
  is_voided: bool,
  order: z.object({ id: positiveId }),
  owner: positiveId,
  pending: bool,
  source_data: z.object({
    pan: z.string().max(100),
    sub_type: z.string().max(100),
    type: z.string().max(100),
  }),
  success: bool,
});
export type PaymobSignedTransaction = z.infer<typeof transactionSchema>;

export function hmacProjection(input: unknown): string {
  const t = transactionSchema.parse(input);
  return [
    t.amount_cents,
    t.created_at,
    t.currency,
    t.error_occured,
    t.has_parent_transaction,
    t.id,
    t.integration_id,
    t.is_3d_secure,
    t.is_auth,
    t.is_capture,
    t.is_refunded,
    t.is_standalone_payment,
    t.is_voided,
    t.order.id,
    t.owner,
    t.pending,
    t.source_data.pan,
    t.source_data.sub_type,
    t.source_data.type,
    t.success,
  ].join("");
}

export async function verifyProcessedCallback(
  raw: string,
  signature: string | null,
  hmacSecret: string,
): Promise<PaymobSignedTransaction> {
  if (!hmacSecret || !signature || !/^[a-fA-F0-9]{128}$/.test(signature) || raw.length > 64_000)
    fail("PAYMOB_CALLBACK_REJECTED");
  let envelope: unknown;
  try {
    envelope = JSON.parse(raw);
  } catch {
    fail("PAYMOB_CALLBACK_REJECTED");
  }
  const parsed = z
    .object({ type: z.literal("TRANSACTION"), obj: transactionSchema })
    .safeParse(envelope);
  if (!parsed.success) fail("PAYMOB_CALLBACK_REJECTED");
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(hmacSecret),
    { name: "HMAC", hash: "SHA-512" },
    false,
    ["verify"],
  );
  const bytes = Uint8Array.from(signature.match(/.{2}/g) ?? [], (pair) =>
    Number.parseInt(pair, 16),
  );
  if (
    !(await crypto.subtle.verify(
      "HMAC",
      key,
      bytes,
      new TextEncoder().encode(hmacProjection(parsed.data.obj)),
    ))
  )
    fail("PAYMOB_CALLBACK_REJECTED");
  return parsed.data.obj;
}

export type PaymobEvidence = {
  state: "pending" | "failed" | "paid" | "held";
  transactionId: number;
  providerOrderId: number;
  intentionId: string;
  localOrderId: string;
  userId: string;
  environment: "test" | "live";
  amountMinor: number;
};

/** Readback dependency MUST use the matching environment's authenticated provider API.
 * No service/entitlement mutation is performed here, even after a valid HMAC.
 */
export async function verifyPaymobEvidence(
  raw: string,
  signature: string | null,
  hmacSecret: string,
  bindingInput: unknown,
  readback: (transactionId: number) => Promise<unknown>,
  now = Date.now(),
): Promise<PaymobEvidence> {
  const signed = await verifyProcessedCallback(raw, signature, hmacSecret);
  const binding = validateBinding(bindingInput);
  if (
    signed.order.id !== binding.providerOrderId ||
    signed.integration_id !== binding.integrationId ||
    signed.owner !== binding.ownerId ||
    signed.currency !== binding.currency ||
    signed.amount_cents !== binding.amountMinor
  )
    fail("PAYMOB_PAYMENT_MISMATCH");
  // Naive timestamps in Paymob's official examples are opaque provider-local
  // values, NOT UTC or Cairo instants. Their exact signed representation must
  // match authenticated inquiry below, together with the immutable order graph.
  // Only explicit offsets permit a chronological comparison with our UTC binding.
  if (!Number.isFinite(now)) fail("PAYMOB_PAYMENT_TIME_MISMATCH");
  if (/(Z|[+-]\d{2}:\d{2})$/.test(signed.created_at)) {
    const created = Date.parse(signed.created_at);
    const orderCreated = Date.parse(binding.createdAt);
    if (!Number.isFinite(created) || created < orderCreated - 300_000 || created > now + 300_000)
      fail("PAYMOB_PAYMENT_TIME_MISMATCH");
  } else if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?$/.test(signed.created_at)) {
    fail("PAYMOB_TIMESTAMP_INVALID");
  }
  const actualInput = await readback(signed.id);
  const actual = transactionSchema.parse(actualInput);
  const merchant = z
    .object({
      order: z.object({
        merchant: z.object({ id: positiveId }),
        merchant_order_id: boundedText,
      }),
    })
    .parse(actualInput);
  if (
    hmacProjection(actual) !== hmacProjection(signed) ||
    merchant.order.merchant.id !== binding.merchantId ||
    merchant.order.merchant_order_id !== binding.reference
  )
    fail("PAYMOB_READBACK_MISMATCH");
  if (
    signed.source_data.type !== "card" ||
    signed.is_auth ||
    signed.is_capture ||
    !signed.is_standalone_payment ||
    signed.has_parent_transaction
  )
    fail("PAYMOB_OPERATION_NOT_SUPPORTED");
  const state =
    signed.is_refunded || signed.is_voided
      ? "held"
      : signed.pending
        ? "pending"
        : signed.error_occured || !signed.success
          ? "failed"
          : "paid";
  return {
    state,
    transactionId: signed.id,
    providerOrderId: binding.providerOrderId,
    intentionId: binding.intentionId,
    localOrderId: binding.localOrderId,
    userId: binding.userId,
    environment: binding.environment,
    amountMinor: binding.amountMinor,
  };
}

/** Called inside a future database transaction, never a replacement for one.
 * Successful evidence arriving after a confirmed payment cannot grant twice.
 * Refunded/voided evidence holds only THIS provider-owned order; no inferred refund.
 */
export function planPaymobTransition(
  current: { state: "pending" | "failed" | "canceled" | "paid" | "held"; paymentId: number | null },
  evidence: PaymobEvidence,
): { state: typeof current.state; grant: boolean; requiresReview: boolean } {
  if (current.state === "held") return { state: "held", grant: false, requiresReview: true };
  if (
    current.paymentId !== null &&
    current.paymentId !== evidence.transactionId &&
    evidence.state === "paid"
  )
    return { state: "held", grant: false, requiresReview: true };
  if (evidence.state === "held") return { state: "held", grant: false, requiresReview: true };
  if (current.state === "paid") return { state: "paid", grant: false, requiresReview: false };
  if (current.state === "canceled" && evidence.state === "paid")
    return { state: "held", grant: false, requiresReview: true };
  if (current.state === "canceled")
    return { state: "canceled", grant: false, requiresReview: false };
  if (evidence.state === "paid") return { state: "paid", grant: true, requiresReview: false };
  if (current.state === "failed") return { state: "failed", grant: false, requiresReview: false };
  return { state: evidence.state, grant: false, requiresReview: false };
}

/** No documented provider idempotency guarantee was verified. An uncertain
 * intention creation MUST NOT be repeated with a new reference or payment.
 */
export function mayCreateIntention(state: "new" | "creating" | "bound" | "ambiguous" | "terminal") {
  return state === "new";
}
