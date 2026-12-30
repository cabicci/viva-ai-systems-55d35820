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

import { AdminSettings } from "@/components/commerce/AdminSettings";
import { commerceCopy } from "@/lib/commerce/copy";
function Journey(){
  const [sample,showAdmin]=React.useState("");
  React.useEffect(()=>{
    const show=(event)=>showAdmin(event.detail);
    window.addEventListener("fixture-preview",show);
    return ()=>window.removeEventListener("fixture-preview",show);
  },[]);
  const [opened,view]=React.useState(false);
  React.useEffect(()=>{
    const show=()=>view(true);
    window.addEventListener("show-order",show);
    return ()=>window.removeEventListener("show-order",show);
  },[]);
  if(sample)return <div data-admin="" style={{padding:16}}><AdminSettings
    data={{methods:[{code:"bank",enabled:true,currencies:["EGP"],destination:sample,instructions:"Demo"}]}}
    w={commerceCopy(locale)} run={()=>{throw Error("blocked")}} busy={false}/></div>;
  const Component=opened?Payments.options.component:Core.options.component;
  return <Component/>;
}

const params = new URLSearchParams(location.search);
const screen = params.get("screen");
const locale = params.get("locale");
const Screen=screen==="pricing"?Journey:null;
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
        <Screen />
      </div>
    </LocaleProvider>
  </QueryClientProvider>,
);
