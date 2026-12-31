import { z } from "zod";
import { assertLiveCheckoutAllowed } from "../../../../supabase/functions/_shared/stripe-environment";
import { trustedLiveOriginFor } from "../../billing/live/origin";
import type { LiveDeps } from "../../billing/live/stripe-live";
import { PAID_PURCHASES_PAUSED } from "../purchase-policy";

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
  if (PAID_PURCHASES_PAUSED) throw new Error("PACKAGE_SALES_PAUSED");
  requireMatch(!!trustedLiveOriginFor(request));
  await assertLiveCheckoutAllowed("live", deps);
  return z
    .string()
    .regex(/^prod_[A-Za-z0-9]{1,180}$/)
    .parse(deps.getEnv("STRIPE_LIVE_PACKAGE_PRODUCT_ID"));
}

export async function packageCardAvailable(request: Request, deps: LiveDeps) {
  try {
    await configuredProduct(request, deps);
    return true;
  } catch {
    return false;
  }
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
  const current = z
    .object({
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
      currency: z.literal(currency),
      expires_at: z.literal(expiry),
      payment_method_types: z.tuple([z.literal("card")]),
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
