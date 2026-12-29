import { useLocale } from "@/lib/locale/locale-context";
import { LOCALE_META, type SupportedLocale } from "@/lib/locale/types";

const copy: Record<SupportedLocale, { bundle: string; coupon: string; renewal: string }> = {
  "ar-EG": { bundle: "خصم التجميع", coupon: "خصم الكوبون", renewal: "سعر التجديد" },
  "ar-MSA": { bundle: "خصم التجميع", coupon: "خصم الكوبون", renewal: "سعر التجديد" },
  "ar-Gulf": { bundle: "خصم التجميع", coupon: "خصم الكوبون", renewal: "سعر التجديد" },
  en: { bundle: "Bundle discount", coupon: "Coupon discount", renewal: "Renewal price" },
};

function shown(text: string | undefined) {
  return typeof text === "string" && text.trim() ? text.trim() : undefined;
}

/**
 * The saving on one chosen line, and what its renewal will cost. It goes under the line's final
 * price, which stays where it is: no original or final price is repeated here.
 *
 * Every text arrives ready to show; nothing is read, compared or added up, and nothing can be
 * pressed. With no text at all, nothing is rendered.
 */
export function OfferLineSavings({
  bundleDiscountText,
  couponDiscountText,
  renewalPriceText,
}: {
  bundleDiscountText?: string;
  couponDiscountText?: string;
  /**
   * Pass it only when a renewal was agreed. The agreed price together with its period, as one
   * ready phrase; it is shown once.
   */
  renewalPriceText?: string;
}) {
  const { locale } = useLocale();
  const text = copy[locale];
  const bundle = shown(bundleDiscountText);
  const coupon = shown(couponDiscountText);
  const renewal = shown(renewalPriceText);

  if (!bundle && !coupon && !renewal) return null;

  return (
    <div dir={LOCALE_META[locale].dir} className="space-y-1 break-words">
      {bundle && (
        <p>
          {text.bundle}: <bdi className="font-medium">{bundle}</bdi>
        </p>
      )}
      {coupon && (
        <p>
          {text.coupon}: <bdi className="font-medium">{coupon}</bdi>
        </p>
      )}
      {renewal && (
        <p className="text-muted-foreground">
          {text.renewal}: <bdi>{renewal}</bdi>
        </p>
      )}
    </div>
  );
}
