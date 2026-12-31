import { PAID_PURCHASES_PAUSED } from "@/lib/commerce/purchase-policy";
import { getUiString } from "@/lib/locale/ui-strings";
import { publicPriceCards, type PublicOffer } from "@/lib/commerce/catalog/package-public-prices";
import type { TopicRef } from "./context";
import type { SupportLang } from "./sources";

function planName(label: string) {
  const name = label.trim().toLowerCase();
  if (/^(?:pro\s*(?:[+＋]|plus)|برو\s*(?:[+＋]|بلس))$/.test(name)) return "pro plus";
  return name === "برو" ? "pro" : name;
}

// Show only an exact match. Never infer a product from the cheapest plan,
// a bundle containing the track, or the price of a past order.
export function publishedPriceFacts(
  offers: PublicOffer[] | null,
  topic: TopicRef,
  lang: SupportLang,
  paused = PAID_PURCHASES_PAUSED,
) {
  const ar = lang === "ar";
  const locale = ar ? "ar-EG" : "en";
  const noPrice = [
    ar ? "راجع صفحة الأسعار للباقات المتاحة حاليًا." : "See the pricing page for current plans.",
  ];
  if (offers === null) return [getUiString(locale, "plans.catalogue.failed")];
  if (!topic.area || !topic.market) return noPrice;
  if (!offers.length) return [getUiString(locale, "plans.catalogue.empty")];
  if (topic.term === "quarterly" || topic.term === "semiannual")
    return [
      ar
        ? "الاشتراكات المعروضة شهرية أو سنوية بس."
        : "Displayed subscriptions are monthly or yearly only.",
    ];
  if (topic.plan === "topup" || topic.plan === "lifetime") return noPrice;
  const cards = publicPriceCards(offers, locale);
  if (cards.length !== offers.length) return [getUiString(locale, "plans.catalogue.failed")];
  const market = topic.market === "domestic" ? "EG" : "INTL";
  const requested = topic.plan?.replaceAll("_", " ");
  const lines: string[] = [];
  const seen = new Set<string>();
  for (const [index, offer] of offers.entries()) {
    if (offer.lines.length !== 1 || offer.lines[0] !== topic.area || offer.courses.length) continue;
    const label = cards[index].name;
    if (!label || /[<>@\\\r\n]|https?:|www\./i.test(label)) continue;
    if (requested && planName(offer.name) !== requested && planName(label) !== requested) continue;
    const terms: string[] = [];
    for (const p of offer.prices) {
      if (
        p.market !== market ||
        p.term === "permanent" ||
        (topic.term && topic.term !== (p.term === "month" ? "monthly" : "yearly"))
      )
        continue;
      const n = (p.amountMinor / 100).toFixed(p.amountMinor % 100 ? 2 : 0);
      const amount =
        p.currency === "EGP" ? (ar ? n + " جنيه" : n + " EGP") : ar ? n + " دولار" : "$" + n;
      terms.push(
        amount +
          (p.term === "month" ? (ar ? " في الشهر" : " per month") : ar ? " في السنة" : " per year"),
      );
    }
    if (!terms.length) continue;
    const id = requested ?? planName(label);
    if (seen.has(id)) return noPrice;
    seen.add(id);
    lines.push(label + ": " + terms.join(ar ? " أو " : " or ") + ".");
  }
  if (!lines.length || lines.length > 4) return noPrice;
  if (paused) lines.push(getUiString(locale, "plans.catalogue.displayOnly"));
  return [...lines, getUiString(locale, "pricing.price.taxExclusive")];
}
