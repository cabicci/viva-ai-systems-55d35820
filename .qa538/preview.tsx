// Isolated entry only. The preview builder replaces auth, navigation and
// service clients. No search parameter selects an identity or supplies a price.
import * as React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { LocaleProvider } from "@/lib/locale/locale-context";
import { LOCALE_META } from "@/lib/locale/types";
import { isSupportedLocale } from "@/lib/locale/resolve-locale";
import { Route as Core } from "@/routes/pricing";
import { Route as Kids } from "@/routes/kids.pricing";
import { Route as Academic } from "@/routes/academic.pricing";
import { Route as Technical } from "@/routes/technical.pricing";
import { Route as Invitation } from "@/routes/invitations.$invitationId";
import { Route as Payments } from "@/routes/payments";
import { CommercialPurchases } from "@/components/billing/CommercialPurchases";
import { RedeemOffer } from "@/components/commerce/RedeemOffer";

// Both articles share one selection component on /pricing. Keep them together
// at the original grid width, including at the mobile breakpoint.
function Purchases() {
  return (
    <main id="main-content" className="flex-1" style={{ background: "var(--gradient-hero)" }}>
      <div className="container mx-auto px-4 py-12 md:py-16 max-w-5xl space-y-14">
        <CommercialPurchases area="ai" />
      </div>
    </main>
  );
}

// The standalone offer form uses the /payments content width, without the
// unrelated mail preferences and order list. The order case uses PaymentRoute.
function Redemption() {
  return (
    <div className="min-h-dvh bg-background">
      <main id="main-content" className="mx-auto max-w-5xl space-y-6 px-4 py-8">
        <RedeemOffer />
      </main>
    </div>
  );
}

const screens = new Map<string, React.ComponentType | undefined>([
  ["core", Core.options.component],
  ["kids", Kids.options.component],
  ["academic", Academic.options.component],
  ["technical", Technical.options.component],
  ["course", Purchases],
  ["topup", Purchases],
  ["redeem", Redemption],
  ["invite", Invitation.options.component],
  ["order", Payments.options.component],
]);

const params = new URLSearchParams(location.search);
const screen = params.get("screen");
const locale = params.get("locale");
const Screen = screen ? screens.get(screen) : undefined;
const root = document.getElementById("root");
if (!root || !screen || !Screen || !isSupportedLocale(locale)) {
  throw new Error("Invalid preview configuration");
}

const { dir, lang } = LOCALE_META[locale];
document.documentElement.dir = dir;
document.documentElement.lang = lang;
if (!document.querySelector('meta[name="viewport"]')) {
  const viewport = document.createElement("meta");
  viewport.name = "viewport";
  viewport.content = "width=device-width, initial-scale=1";
  document.head.append(viewport);
}

// Run only local fixture handlers while Chromium stays offline. A rejected
// fixture call must surface without a background retry or focus refetch.
const client = new QueryClient({
  defaultOptions: {
    queries: {
      networkMode: "always",
      retry: false,
      refetchOnReconnect: false,
      refetchOnWindowFocus: false,
    },
    mutations: { networkMode: "always", retry: false },
  },
});

createRoot(root).render(
  <QueryClientProvider client={client}>
    <LocaleProvider initialLocale={locale} effectiveLocale={locale}>
      <div data-screen={screen} data-locale={locale}>
        <Screen />
      </div>
    </LocaleProvider>
  </QueryClientProvider>,
);
