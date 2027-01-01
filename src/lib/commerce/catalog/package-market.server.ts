import { isResidenceCountry } from "./residence-country";
import type { DisplayMarket } from "./package-display";

// A signup preference may prefill the form. Only a confirmed server record
// can choose a pricing market. Never use the UI locale or a request header.
export function suggestedCountry(metadata: unknown): string | null {
  if (!metadata || typeof metadata !== "object" || !("signup_country" in metadata)) return null;
  const code = metadata.signup_country;
  return isResidenceCountry(code) ? code : null;
}

type CountryRpc = (
  buyer: string,
  country: string | null,
) => PromiseLike<{ data: unknown; error: unknown }>;

async function storedCountry(buyer: string, country: string | null) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin.rpc(
    "package_buyer_country" as never,
    {
      principal: buyer,
      selected_country: country,
    } as never,
  );
  return { data, error };
}

export async function buyerCountry(
  buyer: string,
  expected: string,
  country: string | null,
  rpc: CountryRpc = storedCountry,
): Promise<string | null> {
  if (!buyer || buyer !== expected) throw new Error("PACKAGE_ACCOUNT_CHANGED");
  if (country !== null && !isResidenceCountry(country)) throw new Error("PACKAGE_INVALID_COUNTRY");
  const { data, error } = await rpc(buyer, country);
  if (error) throw new Error("PACKAGE_COUNTRY_UNAVAILABLE");
  if (data === null && country === null) return null;
  if (!isResidenceCountry(data)) throw new Error("PACKAGE_COUNTRY_UNAVAILABLE");
  // Another tab may have confirmed first. Always return the stored country.
  return data;
}

export async function packageMarket(
  buyer: string,
  expected: string,
  rpc?: CountryRpc,
): Promise<{ country: string; market: DisplayMarket } | null> {
  const code = await buyerCountry(buyer, expected, null, rpc);
  return code ? { country: code, market: code === "EG" ? "EG" : "INTL" } : null;
}
