import { createClient } from "npm:@supabase/supabase-js@2.105.4";
import { sendTransactionalEmail } from "../_shared/resend.ts";
import { handleCommerceInvitations, invitationClients } from "./handler.ts";
Deno.serve(async (request) => {
  // Reuse the project's already configured mail transport and Supabase secrets.
  const url = Deno.env.get("SUPABASE_URL"),
    anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY"),
    serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),
    apiKey = Deno.env.get("RESEND_API_KEY"),
    from = Deno.env.get("RESEND_FROM_EMAIL");
  if (!url || !anonKey || !serviceKey || !apiKey || !from)
    return new Response(null, { status: 503 });
  const clients = invitationClients({ url, anonKey, serviceKey }, (endpoint, key, options) =>
    createClient(endpoint, key, options),
  );
  return handleCommerceInvitations(request, clients, (message) =>
    sendTransactionalEmail(
      { apiKey, from, replyTo: Deno.env.get("RESEND_REPLY_TO_EMAIL"), enabled: true },
      message,
    ),
  );
});
