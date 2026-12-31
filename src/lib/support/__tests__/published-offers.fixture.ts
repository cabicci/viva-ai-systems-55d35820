import type { PublicOffer } from "@/lib/commerce/catalog/package-public-prices";

// Synthetic menu. Production never imports a price from this fixture.
export const testOffers = async (): Promise<PublicOffer[]> => {
  function offer(
    area: PublicOffer["lines"][number],
    name: string,
    arabic: string,
    eg: number,
    intl: number,
  ): PublicOffer {
    return {
      name,
      description: name,
      sourceLocale: "en",
      translations: { "ar-EG": { name: arabic, description: arabic } },
      lines: [area],
      courses: [],
      rights: { reviews: false, videos: true, monthlyQuestions: 0 },
      prices: [
        { market: "EG", currency: "EGP", term: "month", amountMinor: eg },
        { market: "EG", currency: "EGP", term: "year", amountMinor: eg * 10 },
        { market: "INTL", currency: "USD", term: "month", amountMinor: intl },
        { market: "INTL", currency: "USD", term: "year", amountMinor: intl * 10 },
      ],
    };
  }
  return [
    offer("ai", "Sunrise", "الشروق", 17300, 723),
    offer("ai", "Harbor", "المرفأ", 28100, 1371),
    offer("technical", "Technical subscription", "اشتراك تقني", 30900, 1299),
    offer("academic", "Academic subscription", "اشتراك أكاديمي", 30900, 1299),
    offer("kids", "Family", "باقة الأسرة", 14500, 799),
  ];
};
