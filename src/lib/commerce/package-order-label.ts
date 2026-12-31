import { commerceProductLabel } from "./copy";
import type { Order, PackageOrderItem } from "./contracts";
import type { SupportedLocale } from "@/lib/locale/types";

export function packageItemNames(items: PackageOrderItem[], locale: SupportedLocale) {
  return items.map((item) => item.names[locale] || item.name).join(locale === "en" ? ", " : "، ");
}

export function packageOrderName(order: Order, locale: SupportedLocale) {
  if (order.package !== "catalogue") return commerceProductLabel(order.package, locale);
  return (
    packageItemNames(order.package_summary?.items ?? [], locale) ||
    (locale === "en" ? "Package order" : "طلب باقات")
  );
}
