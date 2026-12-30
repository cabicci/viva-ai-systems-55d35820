// Isolated entry only. The preview builder replaces auth, navigation and
// service clients. No search parameter selects an identity or supplies a price.
import * as React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { LocaleProvider } from "@/lib/locale/locale-context";
import { LOCALE_META } from "@/lib/locale/types";
import { isSupportedLocale } from "@/lib/locale/resolve-locale";
import { Route as Core } from "@/routes/pricing";
import { Route as Payments } from "@/routes/payments";

const screens = new Map<string, React.ComponentType | undefined>([
  ["pricing", Core.options.component],
  ["return", Payments.options.component],
  ["noaccess", Payments.options.component],
  ["active", Payments.options.component],
  ["expired", Payments.options.component],
  ["revoked", Payments.options.component],
  ["foreign", Payments.options.component],
  ["invalid", Payments.options.component],
  ["loading", Payments.options.component],
  ["error", Payments.options.component],
  ["list", Payments.options.component],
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

// Only the real payments queries opt back into focus refetch. The fake
// transport stays online in memory while Chromium remains offline.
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
        <style>{`
          [data-sample] { background:var(--foreground); color:var(--background);
            font:bold 14px/1.4 Tajawal,sans-serif; text-align:center; padding:6px 10px; }
          body:has([role=dialog]) [data-sample] { position:fixed; inset:0 0 auto; z-index:120; }
        `}</style>
        <div data-sample="">
          {locale === "en"
            ? "Private preview · Sample prices and orders only"
            : "معاينة خاصة · الأسعار والطلبات تجريبية"}
        </div>
        <Screen />
      </div>
    </LocaleProvider>
  </QueryClientProvider>,
);
