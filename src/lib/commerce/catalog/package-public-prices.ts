import { z } from "zod";
import { getLineCopy } from "@/lib/learning-lines";
import type { SupportedLocale } from "@/lib/locale/types";
import { packageText, publicPackageFields } from "./package-editor";
import { formatPackageAmount, type DisplayPackage, type DisplayMarket } from "./package-display";

// Enable the page and server together only after the public read is approved.
export const PUBLIC_PACKAGES_ENABLED = true;

const title = z.string().trim().min(1);
const course = z
  .object({
    title: title.nullable(),
    titles: z
      .object({
        "ar-EG": title.optional(),
        "ar-MSA": title.optional(),
        "ar-Gulf": title.optional(),
        en: title.optional(),
      })
      .strict(),
  })
  .strict();
const catalogue = z.array(
  publicPackageFields.extend({ courses: z.array(course).max(250) }).strict(),
);
export type PublicOffer = z.infer<typeof catalogue>[number];
export type PriceCard = Pick<
  DisplayPackage,
  "name" | "description" | "lines" | "original" | "rights" | "kind" | "partial"
> & {
  audience?: "family";
  components: { name: string; throughMs?: number }[];
  terms: (DisplayPackage["terms"][number] & { market: DisplayMarket })[];
};

// Reject the entire response on unexpected fields. Never forward raw rows.
export function publishedOffers(raw: unknown): PublicOffer[] {
  const result = catalogue.safeParse(raw);
  return result.success ? result.data : [];
}

export function publicPriceCards(offers: PublicOffer[], locale: SupportedLocale): PriceCard[] {
  const lines = getLineCopy(locale);
  const cards: PriceCard[] = [];
  for (const offer of offers) {
    const copy = packageText(offer, locale);
    const first = offer.prices[0];
    if (!first || (!copy && offer.sourceLocale)) return [];
    const components = offer.lines.map((line) => ({ name: lines[line] }));
    for (const c of offer.courses) {
      const name = c.titles[locale] ?? c.title;
      if (!name) return [];
      components.push({ name });
    }
    const family = offer.lines.length === 1 && offer.lines[0] === "kids" && !offer.courses.length;
    cards.push({
      name: copy?.name ?? offer.name,
      description: copy?.description ?? offer.description,
      original: !copy,
      lines: offer.lines,
      components,
      rights: { monthlyQuestions: offer.rights.monthlyQuestions },
      kind: first.term === "permanent" ? "course" : components.length ? "track" : "assistant",
      audience: family ? "family" : undefined,
      partial: false,
      terms: offer.prices.map((p) => ({
        market: p.market,
        term: p.term,
        amount: formatPackageAmount(p, locale),
      })),
    });
  }
  return cards;
}
