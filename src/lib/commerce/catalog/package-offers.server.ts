import { accountQuotations } from "./package-quote-rpc.server";
import { packageMarket } from "./package-market.server";

export function offersForAccount(request: Request, buyer: string, expected: string) {
  if (buyer !== expected) throw new Error("PACKAGE_ACCOUNT_CHANGED");
  const market = packageMarket(request);
  if (!market) return null;
  return accountQuotations(
    async (name, args) => {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data, error } = await supabaseAdmin.rpc(name as never, args as never);
      return { data, error };
    },
    buyer,
    market,
  );
}
