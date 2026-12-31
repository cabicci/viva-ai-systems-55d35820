import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useLocale } from "@/lib/locale/locale-context";
import { getUiString } from "@/lib/locale/ui-strings";
import { formatPackageAmount } from "@/lib/commerce/catalog/package-display";
import type { PriceLine, PriceGroup, ReviewedPrice } from "@/lib/commerce/catalog/package-review";
import type { PackageChoice } from "@/lib/commerce/catalog/package-selection";
import type { CatalogueLabel } from "./PackageCatalogue";
function useLabels() {
  const { locale } = useLocale();
  return (key: CatalogueLabel) => getUiString(locale, `plans.catalogue.${key}`);
}
function Money({ value, currency }: { value: number; currency: ReviewedPrice["currency"] }) {
  const { locale } = useLocale();
  return (
    <bdi className="font-bold tabular-nums">
      {formatPackageAmount({ amountMinor: value, currency }, locale)}
    </bdi>
  );
}
export function PriceDetails({
  line,
  term,
  currency,
}: {
  line: PriceLine;
  term: PackageChoice["term"];
  currency: ReviewedPrice["currency"];
}) {
  const t = useLabels();
  const detail = (label: CatalogueLabel, value: number, saving = false) => (
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <dt>{t(label)}</dt>
      <dd>
        {saving && <span aria-hidden="true">− </span>}
        <Money value={value} currency={currency} />
      </dd>
    </div>
  );
  return (
    <div className="mt-3 space-y-2 rounded-2xl bg-muted/50 p-4 text-sm">
      <dl className="space-y-1">
        {detail("originalPrice", line.originalMinor)}
        {line.bundleDiscountMinor > 0 && detail("bundleSaving", line.bundleDiscountMinor, true)}
        {line.couponDiscountMinor > 0 && detail("couponSaving", line.couponDiscountMinor, true)}
        {detail("due", line.finalMinor)}
        {line.timing?.renewal.state !== "covered" &&
          line.renewalMinor !== null &&
          line.timing?.renewal.due == null &&
          detail("nextPrice", line.renewalMinor)}
        {line.timing?.renewal.state !== "covered" &&
          line.afterCouponMinor !== null &&
          line.afterCouponMinor !== line.renewalMinor &&
          detail("regular", line.afterCouponMinor)}
      </dl>
      {line.couponDiscountMinor > 0 &&
        line.renewalMinor !== null &&
        line.renewalMinor > line.finalMinor &&
        line.afterCouponMinor === line.renewalMinor && <p>{t("datesFirstOnly")}</p>}
      {term === "permanent" ? (
        <p>{t("once")}</p>
      ) : line.renewalMinor === null ? (
        <p>{t("noAuto")}</p>
      ) : null}
    </div>
  );
}

export function PriceTotal({ result }: { result: ReviewedPrice }) {
  const t = useLabels();
  return (
    <div aria-live="polite" className="rounded-2xl border border-primary/30 bg-primary/[0.06] p-5">
      <div className="flex flex-wrap items-center justify-between gap-3 text-xl font-black">
        <span>{t("totalDue")}</span>
        <Money value={result.totalMinor} currency={result.currency} />
      </div>
      {result.totalMinor === 0 && <p className="mt-2 text-sm font-semibold">{t("noneDue")}</p>}
    </div>
  );
}
export type CouponGroup = Pick<PriceGroup, "key" | "kind" | "term" | "first">;
type Controls = {
  groups: CouponGroup[];
  recipients: (string | undefined)[];
  code: string;
  group: string;
  pending: boolean;
  applied: boolean;
  onEdit: (code: string, group: string) => void;
  onApply: () => void;
  onClear: () => void;
};
export function CouponControls({
  groups,
  recipients,
  code,
  group,
  pending,
  applied,
  onEdit,
  onApply,
  onClear,
}: Controls) {
  const t = useLabels();
  const label = (g: CouponGroup) => {
    if (g.key.endsWith("/family")) return [t("familyLabel"), t(g.term)].join(" · ");
    const category =
      g.kind === "assistant" ? t("assistant") : g.kind === "track" ? t("tracks") : t("courses");
    return [category, t(g.term), g.kind === "assistant" ? recipients[g.first] : null]
      .filter(Boolean)
      .join(" · ");
  };
  return (
    <fieldset className="min-w-0 space-y-3">
      <legend className="font-bold">{t("couponInput")}</legend>
      {groups.length > 1 && (
        <label className="block text-sm">
          {t("chooseGroup")}
          <select
            className="mt-1 min-h-11 w-full min-w-0 rounded-xl border border-input bg-background px-3"
            value={group}
            onChange={(e) => onEdit(code, e.target.value)}
          >
            <option value="" disabled>
              {t("chooseGroup")}
            </option>
            {groups.map((g) => (
              <option key={g.key} value={g.key}>
                {label(g)}
              </option>
            ))}
          </select>
          <span className="mt-1 block text-sm text-muted-foreground">{t("couponHint")}</span>
        </label>
      )}
      <div className="flex flex-wrap gap-2">
        <Input
          type="text"
          dir="auto"
          className="h-11 w-full min-w-0 flex-auto sm:w-48"
          aria-label={t("couponInput")}
          placeholder={t("couponInput")}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => onEdit(e.target.value, group)}
          value={code}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (!pending && !applied && code.trim() && group) onApply();
            }
          }}
        />
        <Button
          type="button"
          className="min-h-11"
          onClick={onApply}
          disabled={pending || applied || !code.trim() || !group}
        >
          {t("applyCode")}
        </Button>
        {!!code && (
          <Button type="button" className="min-h-11" variant="outline" onClick={onClear}>
            {t("clearCode")}
          </Button>
        )}
      </div>
      {applied && (
        <p role="status" className="text-sm font-semibold">
          {t("codeSaved")}
        </p>
      )}
    </fieldset>
  );
}
