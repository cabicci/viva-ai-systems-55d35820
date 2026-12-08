import { Link } from "@tanstack/react-router";
import { Footer } from "./Footer";
import { Navbar } from "./Navbar";
import { useLocale } from "@/lib/locale/locale-context";
import { useLocaleLinkSearch } from "@/lib/locale/use-locale-link-search";
import { purchasePolicies, type PurchasePolicy } from "@/lib/purchase-policies";

export function PurchasePolicyPage({ kind }: { kind: PurchasePolicy }) {
  const { locale, dir } = useLocale();
  const search = useLocaleLinkSearch();
  const copy = purchasePolicies(locale);
  const policy = copy[kind];
  return (
    <div className="min-h-dvh flex flex-col" dir={dir}>
      <Navbar />
      <main id="main-content" className="flex-1 container mx-auto max-w-3xl px-4 py-12 space-y-8">
        <header>
          <h1 className="text-3xl md:text-4xl font-black mb-3">{policy.title}</h1>
          <p className="text-muted-foreground leading-relaxed">{policy.intro}</p>
        </header>
        {policy.sections.map(([title, body]) => (
          <section key={title}>
            <h2 className="text-lg font-bold mb-2">{title}</h2>
            <p className="leading-relaxed">{body}</p>
          </section>
        ))}
        <section>
          <h2 className="text-lg font-bold mb-2">{copy.requestTitle}</h2>
          <p className="leading-relaxed">{policy.request}</p>
          <div className="mt-2 flex flex-wrap gap-4 text-primary underline">
            <a href="mailto:support@masaarat.ai" dir="ltr">support@masaarat.ai</a>
            <Link to="/contact" search={search()}>{copy.contact}</Link>
          </div>
        </section>
        <aside className="border-t pt-6 text-sm leading-relaxed">
          <p>{copy.rights}</p>
          <div className="mt-2 flex flex-wrap gap-4 text-primary underline">
            <a href="https://cpa.gov.eg/ar-eg/تشريعات">{copy.law}</a>
            <a href="https://cpa.gov.eg/ar-eg/كيف-تتقدم-بشكوى">{copy.complaint}</a>
          </div>
        </aside>
      </main>
      <Footer />
    </div>
  );
}
