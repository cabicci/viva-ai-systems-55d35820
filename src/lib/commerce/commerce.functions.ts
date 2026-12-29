import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { quoteDecision } from "./quote-decision";
import { parseCommand } from "./contracts";
import { validateReceipt } from "./receipts";

// Untrusted transport exceptions can include request details, even for a synchronous throw.
async function guarded<T>(
  run: () => PromiseLike<T>,
  fallback = "COMMERCE_UNAVAILABLE",
): Promise<T> {
  try {
    return await run();
  } catch {
    throw new Error(fallback);
  }
}
const receiptFailure = "COMMERCE_RECEIPT_UNAVAILABLE";

export const commerceCommand = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(parseCommand)
  .handler(async ({ data, context }): Promise<import("@/integrations/supabase/types").Json> => {
    if (
      (data.action === "invitation" || data.action === "accept") &&
      data.expectedAccountId !== undefined &&
      data.expectedAccountId !== context.userId
    ) {
      throw new Error("ACCOUNT_CHANGED");
    }
    if (data.action === "email_confirmation") {
      const orderId = (data.data as { id: string }).id;
      const queued = (await guarded(
        () =>
          context.supabase.rpc(
            "queue_commerce_payment_confirmation" as never,
            { p_order: orderId } as never,
          ),
        "COMMERCE_CONFIRMATION_UNAVAILABLE",
      )) as unknown as { data: { id: string; status: string } | null; error: unknown };
      if (queued.error || !queued.data) throw new Error("COMMERCE_CONFIRMATION_UNAVAILABLE");
      const mail = queued.data as { status: string };
      if (mail.status === "sent") return { mail_status: "accepted" };
      if (!["pending", "sending"].includes(mail.status))
        throw new Error("COMMERCE_CONFIRMATION_UNAVAILABLE");
      try {
        const { dispatchImmediateMail } = await import("@/lib/mail-dispatch.server");
        const sent = await dispatchImmediateMail({ stream: "commerce", id: orderId });
        return { mail_status: sent.accepted ? "accepted" : "queued" };
      } catch {
        return { mail_status: "queued" };
      }
    }
    // Keep the user's verified JWT all the way through the SQL authorization
    // boundary. No service role is used for orders/grants/admin commands.
    const { data: result, error } = await guarded(() =>
      context.supabase.rpc(
        "commerce_command" as never,
        { p_action: data.action, p_data: data.data } as never,
      ),
    );
    if (error) {
      const allowed = [
        "COMMERCE_PHONE_REQUIRED",
        "COMMERCE_OFFER_ALREADY_USED",
        "COMMERCE_OFFER_LIMIT",
        "COMMERCE_PRICE_CHANGED",
        "COMMERCE_METHOD_UNAVAILABLE",
        "COMMERCE_RETRY_CONFLICT",
        "COMMERCE_OFFER_INELIGIBLE",
        "COMMERCE_INVITATION_EXPIRED",
        "COMMERCE_ADMIN_REQUIRED",
      ];
      const code = allowed.find((value) => value === error.message);
      throw new Error(code ?? "COMMERCE_UNAVAILABLE");
    }
    if (
      (data.action === "quote" || data.action === "one_time_quote") &&
      result &&
      typeof result === "object" &&
      !Array.isArray(result)
    ) {
      const quote = result as Record<
        string,
        import("@/integrations/supabase/types").Json | undefined
      >;
      const selection = data.data as {
        package?: string;
        market?: "EG" | "INTL";
        billing_interval?: "month" | "year";
        academicAssistant?: boolean;
        kind?: string;
        code?: string;
      };
      const topup = data.action === "one_time_quote" && selection.kind === "question_topup";
      const packageKey =
        data.action === "quote" ? selection.package : topup ? "question_topup" : null;
      const market = topup ? "EG" : selection.market;
      const interval = topup ? "one_time" : selection.billing_interval;
      const currency = market === "EG" ? "EGP" : market === "INTL" ? "USD" : null;
      const automaticKids =
        packageKey === "kids" &&
        !!selection.code?.trim() &&
        quote.automatic_discount === true &&
        quote.offer_id == null;
      const decision = quoteDecision(
        quote,
        data.action === "one_time_quote" ? "one_time" : "subscription",
        selection.market,
      );
      if (decision === "invalid") return { ...quote, live_stripe_available: false };
      if (decision === "activate") return quote;
      const offerId = typeof quote.offer_id === "string" ? quote.offer_id : null;

      if (packageKey && (offerId || automaticKids)) {
        let available = false;
        // Manual renewals stay on the established manual term. The automatic
        // Kids decision is rechecked in the coded Live checkout on confirmation.
        if (!selection.academicAssistant && quote.term_renewal !== true && currency) {
          try {
            const { liveRuntime } = await import("@/lib/billing/live/runtime.server");
            const { hasLiveCheckoutConfig } =
              await import("../../../supabase/functions/_shared/stripe-environment");
            const runtime = liveRuntime();
            if (
              hasLiveCheckoutConfig(runtime.getEnv) &&
              runtime.getEnv("STRIPE_LIVE_ENABLED") === "true" &&
              (await runtime.databaseLiveEnabled())
            ) {
              if (automaticKids) {
                available = true;
              } else if (offerId && market && interval) {
                const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
                const mapped = await supabaseAdmin
                  .from("stripe_live_offer_mappings")
                  .select("duration,duration_in_months")
                  .eq("offer_id", offerId)
                  .eq("enabled", true)
                  .eq("package", packageKey)
                  .eq("market_code", market)
                  .eq("currency", currency)
                  .eq("billing_interval", interval)
                  .in("duration", topup ? ["once"] : ["once", "repeating", "forever"])
                  .order("version", { ascending: false })
                  .limit(1);
                available =
                  !mapped.error &&
                  !!mapped.data?.some((mapping) =>
                    mapping.duration === "repeating"
                      ? !topup &&
                        Number.isInteger(mapping.duration_in_months) &&
                        Number(mapping.duration_in_months) >= 1 &&
                        Number(mapping.duration_in_months) <= 1200
                      : (mapping.duration === "once" ||
                          (!topup && mapping.duration === "forever")) &&
                        mapping.duration_in_months === null,
                  );
              }
            }
          } catch {
            // A payment-channel lookup failure does not invalidate a manual quote.
            available = false;
          }
        }
        return { ...quote, live_stripe_available: available };
      }
    }
    if (data.action === "confirm" || data.action === "allocate") {
      // Payment is already committed. A mail failure must never roll it back or
      // prompt the administrator to create another payment. Batch retries use
      // the same stored outbox and provider idempotency key.
      try {
        const { dispatchImmediateMail } = await import("@/lib/mail-dispatch.server");
        const allocations = (data.data as { allocations: { order_id: string }[] }).allocations;
        await Promise.allSettled(
          allocations
            .slice(0, 5)
            .map(async (allocation) =>
              dispatchImmediateMail({ stream: "commerce", id: allocation.order_id }),
            ),
        );
      } catch {
        // Payment committed. The existing outbox retries delivery.
      }
    }
    return result;
  });
export const uploadCommerceReceipt = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) =>
    z
      .object({
        orderId: z.string().uuid(),
        mime: z.enum(["image/jpeg", "image/png", "application/pdf"]),
        base64: z.string().min(12).max(7_000_000),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await guarded(
      () => import("@/integrations/supabase/client.server"),
      receiptFailure,
    );
    const rpc = async (action: string, parameters: unknown) => {
      const result = await guarded(
        () =>
          supabaseAdmin.rpc(
            "commerce_receipt" as never,
            { p_actor: context.userId, p_action: action, p_data: parameters } as never,
          ),
        receiptFailure,
      );
      if (result.error) {
        if (action === "authorize" && result.error.message === "COMMERCE_RECEIPT_FORBIDDEN")
          throw new Error("COMMERCE_RECEIPT_FORBIDDEN");
        throw new Error(receiptFailure);
      }
      return result.data;
    };
    await rpc("authorize", { order_id: data.orderId });
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(data.base64)) throw new Error("Invalid receipt encoding");
    const bytes = Uint8Array.from(atob(data.base64), (c) => c.charCodeAt(0));
    validateReceipt(bytes, data.mime);
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)))
      .map((x) => x.toString(16).padStart(2, "0"))
      .join("");
    const id = crypto.randomUUID(),
      path = `${data.orderId}/${id}`;
    // Register the private object before upload, so an uncertain storage result
    // always has an owned retention manifest. Never leave an untracked object.
    const receipt = await rpc("attach", {
      id,
      order_id: data.orderId,
      storage_path: path,
      mime: data.mime,
      size_bytes: bytes.length,
      digest,
    });
    try {
      const stored = await supabaseAdmin.storage
        .from("commerce-receipts")
        .upload(path, bytes, { contentType: data.mime, upsert: false });
      if (stored.error) throw new Error("Receipt could not be stored");
    } catch {
      // Only release the manifest after confirmed removal. Leave uncertain
      // state to the financial retention worker, including failed discard.
      try {
        const cleanup = await supabaseAdmin.storage.from("commerce-receipts").remove([path]);
        if (
          cleanup.error === null &&
          cleanup.data?.length === 1 &&
          cleanup.data[0]?.name === path
        ) {
          await rpc("discard", { id, order_id: data.orderId });
        }
      } catch {
        // Do not expose storage or cleanup details to the caller.
      }
      throw new Error(receiptFailure);
    }
    // The manifest transaction already queued a durable sales notification.
    // Dispatch only after storage succeeds; mail failure never deletes a receipt.
    try {
      const { dispatchImmediateMail } = await import("@/lib/mail-dispatch.server");
      await dispatchImmediateMail({ stream: "commerce_receipt", id });
    } catch {
      // The existing scheduled worker retries the same outbox message.
    }
    return receipt;
  });
export const readCommerceReceipt = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const row = await supabaseAdmin.rpc(
      "commerce_receipt" as never,
      { p_actor: context.userId, p_action: "read", p_data: { id: data.id } } as never,
    );
    if (row.error) throw new Error("Receipt access denied");
    const path = (row.data as unknown as { storage_path: string }).storage_path;
    const file = await supabaseAdmin.storage.from("commerce-receipts").download(path);
    if (file.error || !file.data) throw new Error("Receipt unavailable");
    const bytes = new Uint8Array(await file.data.arrayBuffer());
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    // No publicly reusable signed URL; every download rechecks authorization.
    return { base64: btoa(binary), mime: file.data.type };
  });

export const previewCommerceInvitation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const response = await context.supabase.rpc(
      "commerce_command" as never,
      { p_action: "admin_list", p_data: {} } as never,
    );
    if (response.error) throw new Error("Administrator required");
    const rows = response.data as unknown as { invitations: import("./contracts").Invitation[] };
    const row = rows.invitations.find((x) => x.id === data.id);
    if (!row) throw new Error("Invitation missing");
    const { invitationContent } = await import("../../../supabase/functions/_shared/masaarat-mail");
    return invitationContent(row);
  });

export const dispatchCommerceInvitations = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({ groupId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    // Invoke the new explicit batch endpoint using the verified caller JWT.
    // Mail credentials remain in the existing Supabase mail environment.
    const response = await context.supabase.functions.invoke("commerce-invitations", {
      body: { group_id: data.groupId },
    });
    if (response.error) throw new Error("Invitation batch unavailable");
    return response.data as { accepted: number; pending: number; claimed: number };
  });
