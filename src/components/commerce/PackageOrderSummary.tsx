import { commerceProductLabel, formatAmount } from "@/lib/commerce/copy";
import type { Order, PackageOrderItem } from "@/lib/commerce/contracts";
import type { SupportedLocale } from "@/lib/locale/types";

function names(items: PackageOrderItem[], locale: SupportedLocale) {
  return items.map((item) => item.names[locale] || item.name).join(locale === "en" ? ", " : "، ");
}

export function packageOrderName(order: Order, locale: SupportedLocale) {
  if (order.package !== "catalogue") return commerceProductLabel(order.package, locale);
  return (
    names(order.package_summary?.items ?? [], locale) ||
    (locale === "en" ? "Package order" : "طلب باقات")
  );
}

export function PackageOrderSummary({ order, locale }: { order: Order; locale: SupportedLocale }) {
  const summary = order.package_summary;
  if (!summary || summary.paid_minor <= 0 || order.package !== "catalogue") return null;
  const { paid_minor, refunded_minor, net_minor, items } = summary;
  const english = locale === "en";
  const cancelled = items.filter((item) => item.cancelled);
  const labels = english
    ? ["Paid", "Refunded", "Net paid"]
    : ["المدفوع", "المبلغ المسترد", "الصافي بعد الاسترداد"];
  const values = refunded_minor > 0 ? [paid_minor, refunded_minor, net_minor] : [paid_minor];
  const status =
    net_minor === 0
      ? english
        ? "Full refund"
        : "استرداد كامل"
      : english
        ? "Partial refund"
        : "استرداد جزئي";
  return (
    <div className="space-y-2 rounded-lg bg-muted/50 p-3 text-sm">
      {refunded_minor > 0 && <p className="font-semibold">{status}</p>}
      <dl className="grid gap-2 sm:grid-cols-3">
        {values.map((amount, i) => (
          <div key={labels[i]} className="min-w-0">
            <dt className="text-muted-foreground">{labels[i]}</dt>
            <dd className="font-medium tabular-nums">
              <bdi>{formatAmount(amount, order.currency, locale)}</bdi>
            </dd>
          </div>
        ))}
      </dl>
      {cancelled.length > 0 && (
        <p>
          {english ? "Cancelled packages" : "الباقات الملغاة"} ·{" "}
          <bdi>{names(cancelled, locale)}</bdi>
        </p>
      )}
    </div>
  );
}
