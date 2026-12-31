import { z } from "zod";
import type { LiveDeps, LiveResult } from "./stripe-live";
import { financialDeliveryExpired } from "../../../../supabase/functions/_shared/account-financial-gate";

const ref = z.string().uuid();
const metadata = z.object({
  masaarat_package_order: ref,
  masaarat_package_buyer: ref,
});
export function isPackagePayment(value: unknown) {
  return (
    !!value &&
    typeof value === "object" &&
    ("masaarat_package_order" in value || "masaarat_package_buyer" in value)
  );
}

const checkoutId = z.string().regex(/^cs_live_[A-Za-z0-9]{1,180}$/);
const intentId = z.string().regex(/^pi_[A-Za-z0-9]{1,180}$/);
const chargeId = z.string().regex(/^ch_[A-Za-z0-9]{1,180}$/);
const amount = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const currency = z.enum(["egp", "usd"]);
const customer = z
  .string()
  .regex(/^cus_[A-Za-z0-9]+$/)
  .nullable();
const session = z.object({
  id: checkoutId,
  object: z.literal("checkout.session"),
  mode: z.literal("payment"),
  livemode: z.literal(true),
  subscription: z.null(),
  metadata,
  customer,
  client_reference_id: ref,
  amount_total: amount,
  amount_subtotal: amount,
  currency,
  payment_status: z.enum(["paid", "unpaid"]),
  status: z.enum(["open", "complete", "expired"]),
  payment_intent: intentId.nullable(),
});
const payment = z.object({
  id: intentId,
  object: z.literal("payment_intent"),
  livemode: z.literal(true),
  status: z.literal("succeeded"),
  metadata,
  customer,
  currency,
  amount,
  amount_received: amount,
  latest_charge: chargeId,
});
const charge = z.object({
  id: chargeId,
  object: z.literal("charge"),
  livemode: z.literal(true),
  status: z.literal("succeeded"),
  customer,
  currency,
  amount,
  amount_captured: amount,
  paid: z.literal(true),
  captured: z.literal(true),
  payment_intent: intentId,
  created: amount,
  refunded: z.boolean(),
  disputed: z.boolean(),
  amount_refunded: z.number().int().nonnegative(),
  payment_method_details: z.object({ type: z.literal("card") }),
});

function check(ok: boolean): asserts ok {
  if (!ok) throw new Error("PACKAGE_PAYMENT_MISMATCH");
}

// Called only after the shared webhook has authenticated the original, unmodified body.
// The marker routes the event. Only the saved order and retrieved objects can fund it.
export async function handlePackagePaymentEvent(
  event: { id: string; type: string; created: number; data: { object: Record<string, unknown> } },
  stripe: LiveDeps["stripe"],
  rpc: LiveDeps["rpc"],
): Promise<LiveResult | null> {
  const raw = event.data.object;
  if (!event.type.startsWith("checkout.session.") || !isPackagePayment(raw.metadata)) return null;
  if (
    !["checkout.session.completed", "checkout.session.async_payment_succeeded"].includes(event.type)
  )
    return { status: 200, body: { received: true, ignored: true } };
  const signed = session.parse(raw);
  const current = session.parse(await stripe<unknown>("/checkout/sessions/" + signed.id));
  const { masaarat_package_order: target, masaarat_package_buyer: buyer } = current.metadata;
  check(
    current.id === signed.id &&
      current.client_reference_id === target &&
      signed.client_reference_id === target &&
      signed.metadata.masaarat_package_order === target &&
      signed.metadata.masaarat_package_buyer === buyer &&
      current.customer === signed.customer &&
      current.amount_total === signed.amount_total &&
      current.amount_subtotal === current.amount_total &&
      signed.amount_subtotal === signed.amount_total &&
      current.currency === signed.currency &&
      current.status === "complete" &&
      signed.status === "complete",
  );
  if (await financialDeliveryExpired(buyer, rpc))
    return { status: 200, body: { received: true, financial_erased: true } };
  if (signed.payment_status === "unpaid" && event.type === "checkout.session.completed")
    return { status: 200, body: { received: true, pending: true } };
  check(
    current.payment_status === "paid" &&
      signed.payment_status === "paid" &&
      current.payment_intent !== null &&
      current.payment_intent === signed.payment_intent,
  );
  const intent = payment.parse(await stripe<unknown>("/payment_intents/" + current.payment_intent));
  check(
    intent.id === current.payment_intent &&
      intent.customer === current.customer &&
      intent.metadata.masaarat_package_buyer === buyer &&
      intent.metadata.masaarat_package_order === target &&
      intent.amount === current.amount_total &&
      intent.amount_received === intent.amount &&
      intent.currency === current.currency,
  );
  const paid = charge.parse(await stripe<unknown>("/charges/" + intent.latest_charge));
  check(
    paid.id === intent.latest_charge &&
      paid.payment_intent === intent.id &&
      paid.customer === intent.customer &&
      paid.amount === intent.amount &&
      paid.amount_captured === paid.amount &&
      paid.currency === intent.currency &&
      paid.created <= event.created,
  );
  if (paid.refunded || paid.disputed || paid.amount_refunded !== 0)
    throw new Error("PACKAGE_PAYMENT_UNDER_REVIEW");
  const status = await rpc<string>("package_stripe_paid", {
    buyer,
    target,
    checkout: current.id,
    notification: event.id,
    intent: intent.id,
    charge: paid.id,
    amount: paid.amount,
    denomination: paid.currency.toUpperCase(),
    paid_at: new Date(paid.created * 1000).toISOString(),
  });
  check(["confirmed", "duplicate", "review"].includes(status));
  return { status: 200, body: { received: true, status } };
}
