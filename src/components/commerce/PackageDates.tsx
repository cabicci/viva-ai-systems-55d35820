import { useLocale } from "@/lib/locale/locale-context";
import { getUiString } from "@/lib/locale/ui-strings";
import { formatPackageAmount } from "@/lib/commerce/catalog/package-display";
import type { PackageTiming } from "@/lib/commerce/catalog/package-calendar";
import type { CatalogueLabel } from "./PackageCatalogue";

const options: Intl.DateTimeFormatOptions = {
  timeZone: "Africa/Cairo",
  calendar: "gregory",
  numberingSystem: "latn",
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
};
const formatters = {
  en: new Intl.DateTimeFormat("en-GB", options),
  ar: new Intl.DateTimeFormat("ar-EG", options),
};

export function CairoInstant({ ms }: { ms: number }) {
  const { locale } = useLocale();
  return (
    <time className="tabular-nums" dateTime={new Date(ms).toISOString()}>
      {formatters[locale === "en" ? "en" : "ar"].format(ms)}
    </time>
  );
}
export function PackageDates({
  timing,
  components,
}: {
  timing: PackageTiming;
  components: readonly (string | undefined | null)[];
}) {
  const { locale } = useLocale();
  const t = (key: CatalogueLabel) => getUiString(locale, `plans.catalogue.${key}`);
  const date = (ms: number) => <CairoInstant ms={ms} />;
  const r = timing.renewal;
  return (
    <section className="mt-3 space-y-3 rounded-2xl border border-border bg-background p-4 text-sm">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-bold">{t(timing.estimate ? "datesEstimate" : "datesActual")}</h3>
        <span className="text-muted-foreground">{t("clock")}</span>
      </header>
      <ul className="divide-y">
        {timing.rights.map((right, i) => (
          <li key={i} className="space-y-1 py-3 first:pt-0 last:pb-0">
            <div className="flex flex-wrap justify-between gap-2 font-semibold">
              <bdi>
                {right.component === null ? (
                  <>
                    {t("questions")} · {right.questions}
                  </>
                ) : (
                  components[right.component] || t("datesItem")
                )}
              </bdi>
              {right.status === "active" ? (
                <span>{t("datesActive")}</span>
              ) : right.status === "ended" ? (
                <span>{t("datesEnded")}</span>
              ) : right.status === "queued" ? (
                <span>{t("datesWaiting")}</span>
              ) : right.status === "paused" ? (
                <span>{t("datesPause")}</span>
              ) : null}
            </div>
            <dl className="grid gap-x-3 gap-y-1 sm:grid-cols-2">
              <div>
                <dt className="text-muted-foreground">{t("datesStart")}</dt>
                <dd>{right.starts === null ? t("datesOpen") : date(right.starts)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t("datesEnd")}</dt>
                <dd>
                  {right.status === "permanent"
                    ? t("datesAlways")
                    : right.ends === null
                      ? t("datesUnknown")
                      : date(right.ends)}
                </dd>
              </div>
              {right.nextCycle !== null && (
                <div className="sm:col-span-2">
                  <dt className="text-muted-foreground">{t("datesRefill")}</dt>
                  <dd>{date(right.nextCycle)}</dd>
                </div>
              )}
            </dl>
            {right.afterCredit && <p>{t("datesCredit")}</p>}
            {right.freeDelay && right.status !== "paused" && <p>{t("datesFree")}</p>}
          </li>
        ))}
      </ul>
      {r.due !== null && r.amountMinor !== null ? (
        <p className="flex flex-wrap justify-between gap-2 rounded-xl bg-primary/[0.06] p-3">
          <span>
            {t(
              r.state === "estimate"
                ? "datesRenew"
                : r.state === "confirmed"
                  ? "datesAgreed"
                  : "datesConsent",
            )}
          </span>
          {date(r.due)}
          <bdi className="font-bold">
            {formatPackageAmount({ currency: r.currency, amountMinor: r.amountMinor }, locale)}
          </bdi>
        </p>
      ) : r.state === "separateDates" ? (
        <p>{t("datesSplit")}</p>
      ) : r.state === "stopped" ? (
        <p>{t("datesStop")}</p>
      ) : r.state === "covered" ? (
        <p>{t("datesCover")}</p>
      ) : null}
    </section>
  );
}
