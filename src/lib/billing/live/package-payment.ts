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

type Notice = {
  id: string;
  type: string;
  created: number;
  data: { object: Record<string, unknown> };
};
type Change = { id: string; amount: number; state: "refund" | "open" | "won" | "lost" };
const linked = z.object({
  charge: chargeId,
  payment_intent: intentId,
  currency,
  amount,
});
const returned = linked.extend({
  object: z.literal("refund"),
  id: z.string().regex(/^re_[A-Za-z0-9]{1,180}$/),
  // Refund objects can omit livemode. The signed envelope, session, intent and charge cannot.
  livemode: z.literal(true).optional(),
  status: z.enum(["pending", "requires_action", "succeeded", "failed", "canceled"]),
});
const disputed = linked.extend({
  object: z.literal("dispute"),
  id: z.string().regex(/^dp_[A-Za-z0-9]{1,180}$/),
  livemode: z.literal(true),
  status: z.enum([
    "warning_needs_response",
    "warning_under_review",
    "warning_closed",
    "needs_response",
    "under_review",
    "appeal_needs_response",
    "appeal_under_review",
    "lost",
    "won",
    "prevented",
  ]),
});
const completeList = z.object({
  object: z.literal("list"),
  has_more: z.literal(false),
  data: z.array(z.unknown()).max(100),
});

// The raw notification can be older than the refund or the outcome of the
// dispute. Reconcile the complete charge snapshot, not the event amount.
async function paymentChanges(
  event: Notice,
  paid: z.infer<typeof charge>,
  stripe: LiveDeps["stripe"],
): Promise<Change[]> {
  const changes: Change[] = [];
  const raw = event.data.object;
  const fromRefund = event.type.startsWith("refund.");
  const fromDispute = event.type.startsWith("charge.dispute.");
  const seen = new Set<string>();
  const match = (entry: z.infer<typeof linked> & { id: string }) => {
    check(
      !seen.has(entry.id) &&
        entry.charge === paid.id &&
        entry.payment_intent === paid.payment_intent &&
        entry.currency === paid.currency &&
        entry.amount <= paid.amount,
    );
    seen.add(entry.id);
  };
  if (
    paid.refunded ||
    paid.amount_refunded !== 0 ||
    fromRefund ||
    event.type === "charge.refunded"
  ) {
    const list = completeList.parse(
      await stripe<unknown>("/refunds?charge=" + paid.id + "&limit=100"),
    );
    let total = 0;
    for (const item of list.data) {
      const row = returned.parse(item);
      match(row);
      if (row.status !== "succeeded") continue;
      total += row.amount;
      changes.push({ id: row.id, amount: row.amount, state: "refund" });
    }
    check(
      total > 0 &&
        total === paid.amount_refunded &&
        total <= paid.amount &&
        paid.refunded === (total === paid.amount),
    );
    if (fromRefund) check(changes.some((c) => c.id === raw.id && c.amount === raw.amount));
  }
  if (paid.disputed || fromDispute) {
    const list = completeList.parse(
      await stripe<unknown>("/disputes?charge=" + paid.id + "&limit=100"),
    );
    check(list.data.length > 0);
    let matched = false;
    for (const item of list.data) {
      const row = disputed.parse(item);
      match(row);
      if (row.id === raw.id && row.amount === raw.amount) matched = true;
      // An issuer inquiry is not a dispute. In particular do not record
      // warning_closed as a win: a later chargeback may use the same ID.
      if (row.status.startsWith("warning_")) continue;
      const state =
        row.status === "lost" ? "lost" : ["won", "prevented"].includes(row.status) ? "won" : "open";
      changes.push({ id: row.id, amount: row.amount, state });
    }
    if (fromDispute) check(matched);
  }
  return changes;
}

type FailedReturn = { id: string; amount: number; state: "refund_failed" | "refund_canceled" };

export async function handlePackageRisk(
  event: Notice,
  candidate: unknown,
  stripe: LiveDeps["stripe"],
  rpc: LiveDeps["rpc"],
  terminalRefund?: unknown,
): Promise<LiveResult> {
  const intent = payment.parse(candidate);
  let failed: FailedReturn | undefined;
  const raw = event.data.object;
  const fromRefund = event.type.startsWith("refund.");
  if (fromRefund) {
    const signed = returned.parse(raw);
    if (terminalRefund !== undefined) {
      // The trusted current result may be newer than the signed event.
      const latest = returned.parse(terminalRefund);
      check(
        (latest.status === "failed" || latest.status === "canceled") &&
          latest.id === signed.id &&
          latest.amount === signed.amount &&
          latest.currency === signed.currency &&
          latest.charge === signed.charge &&
          latest.payment_intent === signed.payment_intent &&
          latest.amount <= intent.amount,
      );
      failed = {
        id: latest.id,
        amount: latest.amount,
        state: latest.status === "failed" ? "refund_failed" : "refund_canceled",
      };
    }
    check(
      signed.payment_intent === intent.id &&
        signed.charge === intent.latest_charge &&
        signed.currency === intent.currency,
    );
  } else if (event.type === "charge.refunded") {
    const signed = charge.parse(raw);
    check(
      signed.id === intent.latest_charge &&
        signed.payment_intent === intent.id &&
        signed.currency === intent.currency &&
        signed.amount === intent.amount &&
        signed.amount_refunded > 0,
    );
  } else {
    check(event.type.startsWith("charge.dispute."));
    const signed = disputed.parse(raw);
    check(
      signed.payment_intent === intent.id &&
        signed.charge === intent.latest_charge &&
        signed.currency === intent.currency,
    );
  }
  const buyer = intent.metadata.masaarat_package_buyer;
  if (await financialDeliveryExpired(buyer, rpc))
    return { status: 200, body: { received: true, financial_erased: true } };
  const list = completeList.parse(
    await stripe<unknown>("/checkout/sessions?payment_intent=" + intent.id + "&limit=100"),
  );
  check(list.data.length === 1);
  const current = session.parse(list.data[0]);
  check(
    current.status === "complete" &&
      current.payment_status === "paid" &&
      current.client_reference_id === intent.metadata.masaarat_package_order,
  );
  return settlePackage(event, current, intent, stripe, rpc, failed);
}

// Called only after the shared webhook has authenticated the original, unmodified body.
// The marker routes the event. Only the saved order and retrieved objects can fund it.
export async function handlePackagePaymentEvent(
  event: Notice,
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
  return settlePackage(event, current, intent, stripe, rpc);
}

async function settlePackage(
  event: Notice,
  current: z.infer<typeof session>,
  intent: z.infer<typeof payment>,
  stripe: LiveDeps["stripe"],
  rpc: LiveDeps["rpc"],
  failed?: FailedReturn,
): Promise<LiveResult> {
  const { masaarat_package_order: target, masaarat_package_buyer: buyer } = current.metadata;
  check(
    current.amount_subtotal === current.amount_total &&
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
  // A terminal failure cannot settle a payment or apply a new refund.
  const changes = failed ? [failed] : await paymentChanges(event, paid, stripe);
  const status = await rpc<string>(
    changes.length ? "package_stripe_adjust" : "package_stripe_paid",
    {
      ...(changes.length ? { changes } : {}),
      buyer,
      target,
      checkout: current.id,
      notification: event.id,
      intent: intent.id,
      charge: paid.id,
      amount: paid.amount,
      denomination: paid.currency.toUpperCase(),
      paid_at: new Date(paid.created * 1000).toISOString(),
    },
  );
  if (failed) {
    check(status === "review" || status === "ignored");
    return {
      status: 200,
      body: status === "ignored" ? { received: true, ignored: true } : { received: true, status },
    };
  }
  check(
    (changes.length ? ["recorded", "review"] : ["confirmed", "duplicate", "review"]).includes(
      status,
    ),
  );
  return { status: 200, body: { received: true, status } };
}
