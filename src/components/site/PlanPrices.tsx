import { useUiString } from "@/lib/locale/use-ui-strings";
import { APPROVED_PRICES_MINOR } from "@/lib/billing/catalogue/prices";
type PaidPlanKey = "pro" | "pro_plus";
/** Prices of one plan in minor units, already checked by the caller. */
export type PlanPriceValues = {
  EG: { currencyCode: "EGP"; month: number; year: number };
  INTL: { currencyCode: "USD"; month: number; year: number };
};
function formatMinorUnits(amount: number) {
  const major = amount / 100;
  return Number.isInteger(major) ? String(major) : major.toFixed(2);
}
/** Display only: shows the prices it is given and knows no plan and no amount. */
export function PlanPriceView({ prices }: { prices: PlanPriceValues }) {
  const t = useUiString();
  const { EG: egypt, INTL: international } = prices;

  return (
    <div className="mb-5 rounded-xl border border-border/60 bg-background/60 p-4">
      <p className="font-bold">
        {formatMinorUnits(egypt.month)} {egypt.currencyCode}{" "}
        <span className="text-xs font-normal text-muted-foreground">
          / {t("pricing.price.month")}
        </span>
      </p>
      <p className="mt-1 text-sm text-muted-foreground">
        {formatMinorUnits(egypt.year)} {egypt.currencyCode} / {t("pricing.price.year")}
      </p>
      <p className="mt-3 border-t border-border/50 pt-3 text-xs text-muted-foreground">
        {t("pricing.price.international")}: {formatMinorUnits(international.month)}{" "}
        {international.currencyCode} / {t("pricing.price.month")} ·{" "}
        {formatMinorUnits(international.year)} {international.currencyCode} /{" "}
        {t("pricing.price.year")}
      </p>
      <p className="mt-2 text-[11px] text-muted-foreground">{t("pricing.price.taxExclusive")}</p>
    </div>
  );
}
export function PlanPrices({ plan }: { plan: PaidPlanKey }) {
  const { EG, INTL } = APPROVED_PRICES_MINOR;
  return (
    <PlanPriceView
      prices={{
        EG: { currencyCode: EG.currencyCode, ...EG[plan] },
        INTL: { currencyCode: INTL.currencyCode, ...INTL[plan] },
      }}
    />
  );
}
