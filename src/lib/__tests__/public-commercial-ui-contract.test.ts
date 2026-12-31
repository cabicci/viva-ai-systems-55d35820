import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PlanPrices } from "@/components/site/PlanPrices";
import { APPROVED_PRICES_MINOR } from "@/lib/billing/catalogue/prices";
import { LocaleProvider } from "@/lib/locale/locale-context";

function source(path: string): string {
  return readFileSync(resolve(process.cwd(), path), "utf8");
}

describe("public commercial UI contract", () => {
  it("shows only published packages and preserves free entry and family returns", () => {
    const pricing = source("src/routes/pricing.tsx");
    expect(pricing).toContain("pricing.plan.free.name");
    expect(pricing).toContain("readPublicPrices()");
    expect(pricing).toContain("publicPriceCards(");
    expect(pricing).toContain("<PublicCatalogue");
    expect(pricing).not.toMatch(
      /PlanPrices|StripeCheckoutButtons|CommercialPurchases|pricing\.plan\.pro|pricing\.compare\./,
    );
    expect(pricing).not.toMatch(/\/kids\/pricing|#kids/);
    const family = source("src/routes/kids.pricing.tsx");
    expect(family).toContain('createFileRoute("/kids/pricing")');
    expect(family).toContain('to: "/pricing"');
    expect(family).toContain("locale: search.locale");
    expect(family).toContain("replace: true");
    expect(family).not.toMatch(
      /checkout|resolvePortalUrl|PlanPrices|PaymentMethods|CommercialPurchases|functions\.invoke/i,
    );
  });

  it("keeps previously quoted amounts consistent for the original checkout components", () => {
    expect(APPROVED_PRICES_MINOR.EG.pro.month).toBe(16_900);
    expect(APPROVED_PRICES_MINOR.EG.pro_plus.month).toBe(30_900);

    const displays = {
      pro: ["169 EGP", "1690 EGP", "6.99 USD", "69.90 USD"],
      pro_plus: ["309 EGP", "3090 EGP", "12.99 USD", "129.90 USD"],
    } as const;
    for (const plan of ["pro", "pro_plus"] as const) {
      const view = render(
        createElement(LocaleProvider, {
          initialLocale: "en",
          children: createElement(PlanPrices, { plan }),
        }),
      );
      for (const price of displays[plan]) expect(view.container).toHaveTextContent(price);
      view.unmount();
    }
  });

  it("provides a real mobile navigation trigger instead of hiding navigation", () => {
    const navbar = source("src/components/site/Navbar.tsx");

    const mobileTrigger = navbar.match(/<SheetTrigger asChild>([\s\S]*?)<\/SheetTrigger>/)?.[1];
    expect(mobileTrigger).toContain("min-[1180px]:hidden");
    expect(mobileTrigger).toContain('aria-label={t("nav.menu")}');
    expect(navbar).toMatch(
      /<nav\s+aria-label=\{t\("nav\.menu"\)\}\s+className="hidden [^"]*min-\[1180px\]:flex/,
    );
    expect(navbar).not.toContain('className="hidden md:flex items-center gap-8');
  });
});
