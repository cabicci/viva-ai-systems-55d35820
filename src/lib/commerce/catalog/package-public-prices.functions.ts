import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { publishedOffers, PUBLIC_PACKAGES_ENABLED } from "./package-public-prices";

export const readPublicPrices = createServerFn({ method: "GET" }).handler(async () => {
  if (!PUBLIC_PACKAGES_ENABLED) return [];
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return null;
  // Never forward a visitor's cookies or use an elevated key for display prices.
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await client
    .rpc("package_public_prices")
    .abortSignal(AbortSignal.timeout(3000));
  if (error || !Array.isArray(data)) return null;
  const offers = publishedOffers(data);
  return offers.length === data.length ? offers : null;
});
