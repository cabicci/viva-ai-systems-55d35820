import type { ReactNode } from "react";
import { useAuth } from "@/lib/auth-context";
import { CardOutcomeContext, useCardOutcomeStore } from "@/lib/commerce/card-outcome";

/** Keep unresolved card attempts across page changes, only within the current session. */
export function CardOutcomeProvider({ children }: { children: ReactNode }) {
  const store = useCardOutcomeStore(useAuth());
  return <CardOutcomeContext.Provider value={store}>{children}</CardOutcomeContext.Provider>;
}
