import { createClient } from "npm:@supabase/supabase-js@2.105.4";
import { sendTransactionalEmail } from "../_shared/resend.ts";
import { handleCommerceInvitations, invitationClients } from "./handler.ts";
Deno.serve(async (request) => {
  // Reuse the project's already configured mail transport and Supabase secrets.
  const url = Deno.env.get("SUPABASE_URL"),
    publishable = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY"),
    key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),
    apiKey = Deno.env.get("RESEND_API_KEY"),
    from = Deno.env.get("RESEND_FROM_EMAIL");
  if (!url || !publishable || !key || !apiKey || !from) return new Response(null, { status: 503 });
  if (request.method === "POST" && request.headers.get("Authorization")?.startsWith("Bearer ")) {
    const allowed = await fetch(new URL("/rest/v1/rpc/masaarat_account_access", url), {
      method: "POST",
      redirect: "error",
      headers: {
        Authorization: request.headers.get("Authorization")!,
        apikey: publishable,
        "Content-Type": "application/json",
      },
      body: "{}",
    });
    if (!allowed.ok) return new Response(null, { status: 403 });
  }
  const clients = invitationClients(
    { url, anonKey: publishable, serviceKey: key },
    (endpoint, clientKey, options) => createClient(endpoint, clientKey, options),
  );
  return handleCommerceInvitations(request, clients, (message) =>
    sendTransactionalEmail(
      { apiKey, from, replyTo: Deno.env.get("RESEND_REPLY_TO_EMAIL"), enabled: true },
      message,
    ),
  );
});
