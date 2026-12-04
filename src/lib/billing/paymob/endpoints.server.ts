import { z } from "zod";
import { trustedLiveOriginFor } from "../live/origin";
import { paymobCheckoutSchema, paymobStatusSchema } from "./contracts";
import { paymobRuntime, type PaymobRuntime } from "./runtime.server";
import type { PaymobBinding } from "./protocol";

const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers });
const orderSchema = z.object({
  orderId: z.string().uuid(),
  amountMinor: z.number().int().positive(),
  currency: z.literal("EGP"),
  title: z.string().min(1).max(120),
});
async function readBody(request: Request, maximum: number) {
  // Enforce actual bytes as well as declared length, including chunked requests.
  if (Number(request.headers.get("content-length")) > maximum) throw new Error("PAYMOB_BODY_LIMIT");
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maximum) throw new Error("PAYMOB_BODY_LIMIT");
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.length;
  }
  return new TextDecoder().decode(body);
}

export async function handlePaymob(
  request: Request,
  deps: PaymobRuntime = paymobRuntime(),
): Promise<Response> {
  const path = new URL(request.url).pathname;
  if (path === "/api/billing/paymob/available") {
    if (request.method !== "GET") return reply({ error: "METHOD_NOT_ALLOWED" }, 405);
    try {
      if (!deps.checkoutEnabled() || deps.configuration().environment !== "live")
        return reply({ available: false });
      return reply({ available: (await deps.command("available", null)) === true });
    } catch {
      return reply({ available: false });
    }
  }
  if (request.method !== "POST") return reply({ error: "METHOD_NOT_ALLOWED" }, 405);
  if (path === "/api/public/paymob/notification") {
    try {
      // Existing orders keep settling when new checkout is switched off.
      const config = deps.configuration();
      if (config.environment !== "live") return reply({ error: "PAYMOB_UNAVAILABLE" }, 503);
      const raw = await readBody(request, 64_000);
      const hmac = new URL(request.url).searchParams.get("hmac");
      let signed;
      try {
        signed = await deps.verifyProcessedCallback(raw, hmac, config.hmacSecret);
      } catch {
        return reply({ error: "INVALID_NOTIFICATION" }, 400);
      }
      const binding = await deps.command<PaymobBinding | null>("lookup", null, {
        providerOrderId: signed.order.id,
      });
      if (!binding) return reply({ error: "BINDING_NOT_READY" }, 409);
      if (
        binding.environment !== "live" ||
        binding.integrationId !== config.integrationId ||
        binding.ownerId !== config.ownerId ||
        binding.merchantId !== config.merchantId
      )
        return reply({ error: "BINDING_MISMATCH" }, 400);
      const evidence = await deps.verifyPaymobEvidence(
        raw,
        hmac,
        config.hmacSecret,
        binding,
        deps.readTransaction,
      );
      await deps.command("record", binding.userId, { orderId: binding.localOrderId, evidence });
      return reply({ received: true });
    } catch {
      return reply({ error: "NOTIFICATION_NOT_RECONCILED" }, 503);
    }
  }
  if (path !== "/api/billing/paymob/checkout" && path !== "/api/billing/paymob/status")
    return reply({ error: "NOT_FOUND" }, 404);
  const origin = trustedLiveOriginFor(request);
  if (!origin) return reply({ error: "UNTRUSTED_ORIGIN" }, 403);
  let orderId: string | undefined;
  try {
    const user = await deps.authenticate(request);
    if (!user) return reply({ error: "UNAUTHORIZED" }, 401);
    let input: unknown;
    try {
      input = JSON.parse(await readBody(request, 8_000));
    } catch {
      return reply({ error: "INVALID_INPUT" }, 400);
    }
    if (path.endsWith("/status")) {
      const parsed = z.object({ orderId: z.string().uuid() }).strict().safeParse(input);
      if (!parsed.success) return reply({ error: "INVALID_INPUT" }, 400);
      return reply(paymobStatusSchema.parse(await deps.command("status", user.id, parsed.data)));
    }
    const parsed = paymobCheckoutSchema.safeParse(input);
    if (!parsed.success) return reply({ error: "INVALID_INPUT" }, 400);
    if (!deps.checkoutEnabled()) return reply({ error: "PAYMOB_UNAVAILABLE" }, 503);
    const config = deps.configuration();
    if (config.environment !== "live") return reply({ error: "PAYMOB_UNAVAILABLE" }, 503);
    const order = orderSchema.parse(
      await deps.command("reserve", user.id, {
        selection: parsed.data.selection,
        environment: "live",
        integrationId: config.integrationId,
        merchantId: config.merchantId,
        ownerId: config.ownerId,
      }),
    );
    orderId = order.orderId;
    const result = await deps.createIntention(
      {
        provider: "paymob_eg",
        environment: "live",
        localOrderId: orderId,
        userId: user.id,
        amountMinor: order.amountMinor,
        currency: "EGP",
        title: order.title,
        integrationId: config.integrationId,
      },
      { ...parsed.data.billing, email: user.email },
      {
        notificationUrl: `${origin}/api/public/paymob/notification`,
        redirectionUrl: `${origin}/payments/paymob-return`,
      },
      {
        claimNew: (uid, id) => deps.command<boolean>("claim", uid, { orderId: id }),
        bind: async (uid, id, ids) => {
          await deps.command("bind", uid, { orderId: id, ...ids });
        },
        ambiguous: async (uid, id) => {
          await deps.command("ambiguous", uid, { orderId: id });
        },
      },
    );
    return reply({ url: result.url, orderId });
  } catch {
    // No provider response, secret, email or raw database error reaches the browser.
    return reply(
      {
        error: orderId ? "PAYMOB_REVIEW_REQUIRED" : "PAYMOB_UNAVAILABLE",
        ...(orderId ? { orderId } : {}),
      },
      orderId ? 409 : 503,
    );
  }
}
