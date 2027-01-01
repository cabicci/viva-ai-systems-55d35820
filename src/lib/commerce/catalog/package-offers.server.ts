import { accountQuotations } from "./package-quote-rpc.server";
import { packageMarket } from "./package-market.server";

export async function offersForAccount(buyer: string, expected: string) {
  const location = await packageMarket(buyer, expected);
  if (!location) return null;
  return {
    buyerCountry: location.country,
    ...accountQuotations(
      async (name, args) => {
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { data, error } = await supabaseAdmin.rpc(name as never, args as never);
        return { data, error };
      },
      buyer,
      location.market,
    ),
  };
}
