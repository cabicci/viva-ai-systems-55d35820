import { getUiString } from "@/lib/locale/ui-strings";
import { commerceProductLabel } from "./copy";
import type { Order, PackageOrderItem } from "./contracts";
import type { SupportedLocale } from "@/lib/locale/types";

export function packageItemNames(items: PackageOrderItem[], locale: SupportedLocale) {
  return items
    .map((item) => {
      const name = item.names[locale] || item.name;
      if (item.term !== "month" && item.term !== "year" && item.term !== "permanent") return name;
      return name + " (" + getUiString(locale, `plans.catalogue.${item.term}`) + ")";
    })
    .join(locale === "en" ? ", " : "، ");
}

export function packageOrderName(order: Order, locale: SupportedLocale) {
  if (order.package !== "catalogue") return commerceProductLabel(order.package, locale);
  return (
    packageItemNames(order.package_summary?.items ?? [], locale) ||
    (locale === "en" ? "Package order" : "طلب باقات")
  );
}
