import { useState } from "react";
import { Button } from "@/components/ui/button";
import { OrderTimingNote } from "@/components/commerce/OrderTimingNote";
import { MonthPreview } from "./MonthPreview";

export function MonthHost() {
  const [locale, setLocale] = useState<"ar-EG" | "en">("ar-EG");
  const [plans,showPlans]=useState(false);
  const english = locale === "en";
  function changeLocale() {
    const next = english ? "ar-EG" : "en";
    document.documentElement.lang = next;
    document.documentElement.dir = next === "en" ? "ltr" : "rtl";
    document.title = english ? "مسارات | تجربة اشتراك شهر" : "Masaarat | One month demo";
    setLocale(next);
  }
  return (
    <main>
      <div className="mx-auto flex max-w-5xl justify-end px-4 py-2">
        <Button type="button" variant="outline" onClick={changeLocale} lang={english ? "ar" : "en"}>
          {english ? "العربية" : "English"}
        </Button>
      </div>
      {plans ? <section className="glass mx-auto max-w-2xl space-y-4 rounded-2xl border p-6" data-testid="plans">
        <h1 tabIndex={-1} ref={node=>{ node?.focus(); }} className="text-2xl font-bold">{english?"Plans":"الباقات"}</h1>
        <OrderTimingNote title={english?"Pro, one month":"Pro، شهر واحد"}
          description={english?"You left the offer. No new order was placed.":"خرجت من العرض. ما اتعملش طلب جديد."}/>
      </section> : <MonthPreview key={locale} locale={locale} TimingNote={OrderTimingNote} onPlans={()=>showPlans(true)} />}
    </main>
  );
}
