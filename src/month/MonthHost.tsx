import { useState } from "react";
import { Button } from "@/components/ui/button";
import { OrderTimingNote } from "@/components/commerce/OrderTimingNote";
import { MonthPreview } from "./MonthPreview";

export function MonthHost() {
  const [locale, setLocale] = useState<"ar-EG" | "en">("ar-EG");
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
      <MonthPreview key={locale} locale={locale} TimingNote={OrderTimingNote} />
    </main>
  );
}
