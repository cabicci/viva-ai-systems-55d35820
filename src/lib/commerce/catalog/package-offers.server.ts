import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { accountQuotations } from "./package-quote-rpc.server";
import { packageMarket } from "./package-market.server";

export function offersForAccount(request: Request, buyer: string, expected: string) {
  if (buyer !== expected) throw new Error("PACKAGE_ACCOUNT_CHANGED");
  const market = packageMarket(request);
  if (!market) return null;
  return accountQuotations(
    (name, args) => supabaseAdmin.rpc(name as never, args as never),
    buyer,
    market,
  );
}
