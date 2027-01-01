import { z } from "zod";
import {
  assertLiveCheckoutAllowed,
  assertWebhookSecretShape,
  STRIPE_SECRET_NAMES,
} from "../../../../supabase/functions/_shared/stripe-environment";
import { trustedLiveOriginFor } from "../../billing/live/origin";
import type { LiveDeps } from "../../billing/live/stripe-live";
import { PACKAGE_PURCHASES_PAUSED } from "../purchase-policy";

const id = z.string().uuid();
const checkout = z.string().regex(/^cs_live_[A-Za-z0-9]{1,180}$/);
const snapshot = z
  .object({
    order: id,
    amount: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    currency: z.enum(["EGP", "USD"]),
    expires: z.string().datetime({ offset: true }),
    session: checkout.nullable(),
  })
  .strict();

function requireMatch(valid: boolean): asserts valid {
  if (!valid) throw new Error("PACKAGE_CHECKOUT_UNAVAILABLE");
}

async function configuredProduct(request: Request, deps: LiveDeps) {
  if (PACKAGE_PURCHASES_PAUSED) throw new Error("PACKAGE_SALES_PAUSED");
  requireMatch(!!trustedLiveOriginFor(request));
  const webhook = deps.getEnv(STRIPE_SECRET_NAMES.live.webhook) ?? "";
  assertWebhookSecretShape(webhook);
  requireMatch(/^whsec_\S+$/.test(webhook));
  const product = z
    .string()
    .regex(/^prod_[A-Za-z0-9]{1,180}$/)
    .parse(deps.getEnv("STRIPE_LIVE_PACKAGE_PRODUCT_ID"));
  await assertLiveCheckoutAllowed("live", deps);
  return product;
}

export async function packageCardAvailable(request: Request, deps?: LiveDeps) {
  try {
    const runtime = deps ?? (await import("../../billing/live/runtime.server")).liveRuntime();
    await configuredProduct(request, runtime);
    return true;
  } catch {
    return false;
  }
}

// Shared identity checks, separate allowed states for opening and for recovery.
function sameSession(order: z.infer<typeof snapshot>, buyer: string, session: string) {
  return z.object({
    id: z.literal(session),
    object: z.literal("checkout.session"),
    mode: z.literal("payment"),
    livemode: z.literal(true),
    client_reference_id: z.literal(order.order),
    metadata: z.object({
      masaarat_package_order: z.literal(order.order),
      masaarat_package_buyer: z.literal(buyer),
    }),
    amount_total: z.literal(order.amount),
    amount_subtotal: z.literal(order.amount),
    currency: z.literal(order.currency.toLowerCase()),
    expires_at: z.literal(Math.floor(Date.parse(order.expires) / 1000)),
    payment_method_types: z.tuple([z.literal("card")]),
  });
}

// Read the bound session only. A late webhook still owns all activation decisions.
// Failure, a pending payment or any mismatch must keep the attempt recoverable.
export async function expiredWithoutPayment(
  request: Request,
  buyer: string,
  evidence: unknown,
  deps: Pick<LiveDeps, "stripe">,
): Promise<boolean> {
  if (!trustedLiveOriginFor(request) || !id.safeParse(buyer).success) return false;
  try {
    const order = snapshot
      .extend({ unresolved: z.literal(true), session: checkout })
      .parse(evidence);
    if (Date.parse(order.expires) > Date.now()) return false;
    const closed = sameSession(order, buyer, order.session)
      .extend({
        status: z.literal("expired"),
        payment_status: z.literal("unpaid"),
        payment_intent: z
          .string()
          .regex(/^pi_[A-Za-z0-9]{1,180}$/)
          .nullable(),
      })
      .parse(await deps.stripe<unknown>("/checkout/sessions/" + order.session));
    if (closed.payment_intent === null) return true;
    return z
      .object({
        object: z.literal("payment_intent"),
        id: z.literal(closed.payment_intent),
        livemode: z.literal(true),
        status: z.enum(["requires_payment_method", "canceled"]),
        metadata: z.object({
          masaarat_package_order: z.literal(order.order),
          masaarat_package_buyer: z.literal(buyer),
        }),
        amount: z.literal(order.amount),
        amount_received: z.literal(0),
        amount_capturable: z.literal(0),
        currency: z.literal(order.currency.toLowerCase()),
      })
      .safeParse(await deps.stripe<unknown>("/payment_intents/" + closed.payment_intent)).success;
  } catch {
    return false;
  }
}

// Browser input cannot supply the binding. Only the authenticated lookup
// provides this evidence, and the service rechecks it under the order lock.
export async function recordExpiredPackage(
  request: Request,
  buyer: string,
  evidence: unknown,
  deps: Pick<LiveDeps, "stripe" | "rpc">,
) {
  if (!(await expiredWithoutPayment(request, buyer, evidence, deps))) return false;
  const order = snapshot.extend({ unresolved: z.literal(true), session: checkout }).parse(evidence);
  return (
    (await deps.rpc<boolean>("package_stripe_unpaid", {
      buyer,
      target: order.order,
      checkout: order.session,
      amount: order.amount,
      denomination: order.currency,
      cutoff: order.expires,
    })) === true
  );
}

export async function openPackageCheckout(
  request: Request,
  buyer: string,
  prepare: () => Promise<unknown>,
  deps: LiveDeps,
) {
  requireMatch(id.safeParse(buyer).success);
  const product = await configuredProduct(request, deps);
  const order = snapshot.parse(await prepare());
  const currency = order.currency.toLowerCase();
  const expiry = Math.floor(Date.parse(order.expires) / 1000);
  const remaining = expiry - Date.now() / 1000;
  if (remaining <= 0) throw new Error("PACKAGE_ORDER_EXPIRED");
  let session = order.session;
  if (!session) {
    // The order, not the retry time or the spelling of the host, fixes every parameter.
    if (remaining < 1800 || remaining > 86400) throw new Error("PACKAGE_CHECKOUT_UNAVAILABLE");
    const back = "https://masaarat.ai/payments?order=" + order.order;
    const params = new URLSearchParams({
      mode: "payment",
      client_reference_id: order.order,
      "payment_method_types[0]": "card",
      "adaptive_pricing[enabled]": "false",
      "automatic_tax[enabled]": "false",
      allow_promotion_codes: "false",
      "line_items[0][price_data][currency]": currency,
      "line_items[0][price_data][product]": product,
      "line_items[0][price_data][unit_amount]": String(order.amount),
      "line_items[0][quantity]": "1",
      success_url: back,
      cancel_url: back,
      expires_at: String(expiry),
    });
    for (const [key, value] of Object.entries({
      masaarat_package_order: order.order,
      masaarat_package_buyer: buyer,
    })) {
      params.set("metadata[" + key + "]", value);
      params.set("payment_intent_data[metadata][" + key + "]", value);
    }
    const created = await deps.stripe<unknown>("/checkout/sessions", {
      method: "POST",
      params,
      idempotencyKey: "package-live-" + order.order,
    });
    session = z.object({ id: checkout, livemode: z.literal(true) }).parse(created).id;
  }
  // A replayed POST can contain a stale status. Re-read before returning any link.
  const current = sameSession(order, buyer, session)
    .extend({
      status: z.literal("open"),
      payment_status: z.literal("unpaid"),
      url: z.string().url(),
    })
    .parse(await deps.stripe<unknown>("/checkout/sessions/" + session));
  const url = new URL(current.url);
  requireMatch(
    url.origin === "https://checkout.stripe.com" &&
      !url.username &&
      !url.password &&
      url.pathname === "/c/pay/" + session &&
      current.expires_at > Date.now() / 1000,
  );
  requireMatch(
    (await deps.rpc<boolean>("package_bind_stripe", {
      buyer,
      target: order.order,
      checkout: session,
      amount: order.amount,
      denomination: order.currency,
    })) === true,
  );
  return current.url;
}
