import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PublicCatalogue } from "@/components/commerce/PackageCatalogue";
import { publicPriceCards, type PublicOffer } from "@/lib/commerce/catalog/package-public-prices";
import { SUPPORTED_LOCALES } from "@/lib/locale/types";
import { getUiString } from "@/lib/locale/ui-strings";

const state = vi.hoisted(() => ({ locale: "en" }));
vi.mock("@/lib/locale/locale-context", () => ({ useLocale: () => state }));
vi.mock("@/components/site/LearningLines", () => ({ LineLogo: () => null }));

describe("Family prices in the single public catalogue", () => {
  it.each(SUPPORTED_LOCALES)(
    "shows only published amounts and preserves parent guidance in %s",
    (locale) => {
      state.locale = locale;
      const family: PublicOffer = {
        name: "Family demo",
        description: "Demo offer",
        sourceLocale: locale,
        translations: {},
        lines: ["kids"],
        courses: [],
        rights: { reviews: false, videos: true, monthlyQuestions: 0 },
        prices: [
          { market: "INTL", term: "month", currency: "USD", amountMinor: 1051 },
          { market: "EG", term: "year", currency: "EGP", amountMinor: 172200 },
        ],
      };
      const cards = publicPriceCards([family], locale);
      expect(cards).toHaveLength(1);
      expect(cards[0].audience).toBe("family");
      const { container, rerender } = render(<PublicCatalogue cards={cards} />);
      expect(
        screen.getByText(getUiString(locale, "plans.catalogue.familyLabel")),
      ).toBeInTheDocument();
      expect(container.textContent).not.toMatch(
        /Pro Plus|Review payment details|راجع تفاصيل الدفع|Manual transfers require|التحويل اليدوي/i,
      );
      expect([...container.querySelectorAll("dd bdi")].map((x) => x.textContent)).toEqual(
        cards[0].terms.map((p) => p.amount),
      );
      expect(cards[0].terms).toHaveLength(2);
      expect(screen.queryByRole("button")).toBeNull();
      expect(screen.queryByRole("link")).toBeNull();
      rerender(<PublicCatalogue cards={[]} />);
      expect(screen.queryByText("Family demo")).toBeNull();
      expect(container.querySelectorAll("dd bdi")).toHaveLength(0);
    },
  );
});
