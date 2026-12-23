import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LocaleProvider } from "@/lib/locale/locale-context";
import { SUPPORTED_LOCALES } from "@/lib/locale/types";
import { PlanAllowance } from "./PlanAllowance";

afterEach(cleanup);
describe("localized subscription benefit bullets", () => {
  for (const family of [false, true]) {
    it.each(SUPPORTED_LOCALES)(
      `${family ? "Kids" : "Academic and Technical"} states quota and validity as bullets in %s`,
      (locale) => {
        render(
          <LocaleProvider initialLocale={locale}>
            <PlanAllowance family={family} />
          </LocaleProvider>,
        );
        const list = within(screen.getByRole("list"));
        const items = list.getAllByRole("listitem");
        expect(items).toHaveLength(5);
        const en = locale === "en";
        const hits = [
          family ? /(?:^|[^\d٠-٩])(?:100|١٠٠)(?![\d٠-٩])/ : /(?:^|[^\d٠-٩])(?:300|٣٠٠)(?![\d٠-٩])/,
          en ? /active subscription/ : /اشتراك.*ساري|سريان الاشتراك/,
          en ? /do not roll over/ : /مش بيترحّل|لا يُرحّل|ما يترحّل/,
          en ? /next renewal/ : /التجديد الجاي|التجديد القادم/,
          en ? /^Two reports per package each month/ : /^تقريران شهريًا لكل باقة/,
        ].map((pattern) => items.filter((item) => pattern.test(item.textContent ?? "")));
        expect(hits.map((group) => group.length)).toEqual([1, 1, 1, 1, 1]);
        expect(new Set(hits.flat()).size).toBe(5);
        expect(hits[4]![0]).toHaveTextContent(
          en ? /Separate from assistant questions/ : /مستقلة عن أسئلة المساعد/,
        );
      },
    );
  }
});
