import type { PriceCard } from "@/lib/commerce/catalog/package-public-prices";
import { useId, type ReactNode } from "react";
import { LineLogo } from "@/components/site/LearningLines";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/lib/locale/locale-context";
import { LOCALE_META } from "@/lib/locale/types";
import { getUiString, type UiStringKey } from "@/lib/locale/ui-strings";
import { PACKAGE_PURCHASES_PAUSED } from "@/lib/commerce/purchase-policy";
import {
  visiblePackages,
  type PublishedOffers,
  type DisplayPackage,
} from "@/lib/commerce/catalog/package-display";

type Props = {
  embedded?: boolean;
  source: PublishedOffers | "loading" | "error";
  onRetry: () => void;
  renderChoice?: (card: DisplayPackage) => ReactNode;
  renderSelection?: (cards: DisplayPackage[]) => ReactNode;
  selectionCount?: number;
};
const groups = [
  ["track", "tracks"],
  ["course", "courses"],
  ["assistant", "assistant"],
] as const;
export type CatalogueLabel = LabelSuffix<UiStringKey>;
type LabelSuffix<K> = K extends `plans.catalogue.${infer L}` ? L : never;

export function PackageCatalogue({
  embedded = false,
  source,
  onRetry,
  renderChoice,
  renderSelection,
  selectionCount,
}: Props) {
  const { locale } = useLocale();
  const t = (key: CatalogueLabel) => getUiString(locale, `plans.catalogue.${key}`);
  const meta = LOCALE_META[locale];
  const view = typeof source === "string" ? null : visiblePackages(source, locale);
  const ownPath =
    view &&
    new Set(
      view.cards
        .filter((c) => c.kind === "course")
        .flatMap((c) => c.components.map((x) => x.target)),
    ).size > 1;
  const Container = embedded ? "section" : "main";
  const GroupTitle = embedded ? "h3" : "h2";
  const Title = embedded ? "h2" : "h1";
  return (
    <Container
      id={embedded ? undefined : "main-content"}
      aria-labelledby={embedded ? "package-plans-title" : undefined}
      className="flex-1"
      lang={meta.lang}
      dir={meta.dir}
      style={embedded ? undefined : { background: "var(--gradient-hero)" }}
    >
      <div
        className={
          embedded ? "space-y-9" : "mx-auto w-full max-w-7xl space-y-9 px-4 py-10 sm:px-6 md:py-16"
        }
      >
        <header className="mx-auto max-w-3xl space-y-4 text-center">
          <Title
            id="package-plans-title"
            tabIndex={-1}
            className={
              embedded
                ? "text-2xl font-black"
                : "text-3xl font-black tracking-tight text-foreground sm:text-5xl"
            }
          >
            {t(embedded ? "additional" : "title")}
          </Title>
          {view?.cards.length ? (
            <p className="text-lg leading-relaxed text-muted-foreground">{t("intro")}</p>
          ) : null}
          {PACKAGE_PURCHASES_PAUSED && (
            <p className="rounded-2xl border border-primary/30 bg-card px-4 py-3 text-sm font-medium">
              {t("paused")}
            </p>
          )}
        </header>
        {source === "loading" ? (
          <p role="status" className="text-center">
            {t("loading")}
          </p>
        ) : !view ? (
          <div className="space-y-4 text-center">
            <p role="alert">{t("failed")}</p>
            <Button type="button" onClick={onRetry}>
              {t("retry")}
            </Button>
          </div>
        ) : (
          <>
            {view.incomplete && (
              <p role="status" className="text-center">
                {t("incomplete")}
              </p>
            )}
            {!view.cards.length && !view.incomplete && (
              <p role="status" className="text-center">
                {t("empty")}
              </p>
            )}
            {!!selectionCount && renderSelection && (
              <div className="sticky top-20 z-10 flex justify-end pointer-events-none">
                <a
                  className="pointer-events-auto rounded-full bg-primary px-5 py-3 text-sm font-bold text-primary-foreground shadow-md focus-visible:outline-2 focus-visible:outline-offset-4"
                  href="#package-choices"
                >
                  {t("goToChoices")} ({selectionCount})
                </a>
              </div>
            )}
            {groups.map(([kind, key]) => {
              const list = view.cards.filter((c) => c.kind === kind);
              if (!list.length) return null;
              return (
                <section key={kind} aria-labelledby={"package-" + key} className="space-y-5">
                  <GroupTitle className="text-2xl font-black" id={"package-" + key}>
                    {t(key)}
                  </GroupTitle>
                  {kind === "course" && ownPath && (
                    <div className="glass rounded-2xl border border-primary/30 p-5">
                      <p className="font-bold text-primary">{t("own")}</p>
                      <p className="mt-1">{t("custom")}</p>
                    </div>
                  )}
                  {kind === "assistant" && (
                    <p className="text-muted-foreground">{t("helperNote")}</p>
                  )}
                  <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
                    {list.map((c) => (
                      <OfferCard key={c.packageId} card={c} id={"offer-" + c.packageId}>
                        {renderChoice?.(c)}
                      </OfferCard>
                    ))}
                  </div>
                </section>
              );
            })}
            {renderSelection?.(view.cards)}
          </>
        )}
      </div>
    </Container>
  );
}

type CardProps = {
  card: Omit<DisplayPackage, "terms" | "components" | "packageId" | "revision" | "audience"> & {
    audience?: DisplayPackage["audience"];
    terms: (DisplayPackage["terms"][number] & { market?: "EG" | "INTL" })[];
    components: { name?: string; throughMs?: number }[];
  };
  id?: string;
  children?: ReactNode;
};
function OfferCard({ card: c, id, children }: CardProps) {
  const { locale } = useLocale();
  const t = (key: CatalogueLabel) => getUiString(locale, `plans.catalogue.${key}`);
  const local = useId();
  const heading = id ?? local;
  const Title = id ? "h3" : "h4";
  const date = new Intl.DateTimeFormat(locale === "en" ? "en-GB" : "ar-EG-u-nu-latn", {
    timeZone: "Africa/Cairo",
    dateStyle: "medium",
    timeStyle: "short",
  });
  return (
    <article
      aria-labelledby={heading}
      className="flex min-w-0 flex-col gap-4 rounded-3xl border border-border bg-card p-5 shadow-sm [overflow-wrap:anywhere] sm:p-6"
    >
      {c.lines.length > 0 && (
        <div aria-hidden="true" className="flex flex-wrap items-center gap-3">
          {c.lines.map((l) => (
            <div key={l} className="w-32 max-w-full">
              <LineLogo line={l} />
            </div>
          ))}
        </div>
      )}
      <div>
        {c.original && <span className="text-sm text-muted-foreground">{t("original")}</span>}
        <Title tabIndex={-1} dir="auto" id={heading} className="text-xl font-black">
          {c.name}
        </Title>
        <p dir="auto" className="mt-2 whitespace-pre-line leading-relaxed text-muted-foreground">
          {c.description}
        </p>
        {c.audience === "family" && <p className="mt-2 font-semibold">{t("familyLabel")}</p>}
      </div>
      <dl className="space-y-2 rounded-2xl bg-primary/[0.06] p-4">
        {c.terms.map((p) => (
          <div
            key={(p.market ?? "") + p.term}
            className="flex flex-wrap items-baseline justify-between gap-2"
          >
            <dt className="font-medium">
              {p.market && (
                <>
                  {getUiString(
                    locale,
                    p.market === "EG" ? "pricing.price.egypt" : "pricing.price.international",
                  )}{" "}
                  ·{" "}
                </>
              )}
              {t(p.term)}
            </dt>
            <dd className="text-xl font-black tabular-nums text-primary">
              <bdi>{p.amount}</bdi>
            </dd>
          </div>
        ))}
      </dl>
      {c.partial && <p className="font-semibold">{t("partial")}</p>}
      <ul className="list-disc space-y-2 ps-5 marker:text-primary">
        {c.components.map((x, i) => (
          <li key={i}>
            <bdi>{x.name}</bdi>
            {x.throughMs != null && (
              <span className="block text-sm font-medium">
                {t("free")}{" "}
                <time dateTime={new Date(x.throughMs).toISOString()}>
                  {date.format(x.throughMs)}
                </time>{" "}
                {t("clock")}
              </span>
            )}
          </li>
        ))}
        {c.rights.monthlyQuestions > 0 && (
          <li>
            {t("questions")}{" "}
            <strong>
              {c.rights.monthlyQuestions.toLocaleString(locale === "en" ? "en" : "ar-EG-u-nu-latn")}
            </strong>
          </li>
        )}
      </ul>
      {children && <div className="mt-auto">{children}</div>}
    </article>
  );
}

export function PublicCatalogue({ cards }: { cards: PriceCard[] }) {
  const { locale } = useLocale();
  const t = (key: CatalogueLabel) => getUiString(locale, `plans.catalogue.${key}`);
  return (
    <div className="space-y-9">
      <header className="mx-auto max-w-3xl space-y-4 text-center">
        <h2 className="text-2xl font-black">{t("additional")}</h2>
        <p className="text-muted-foreground">{getUiString(locale, "pricing.price.taxExclusive")}</p>
        {PACKAGE_PURCHASES_PAUSED && (
          <p className="rounded-2xl border border-primary/30 bg-card px-4 py-3 text-sm font-medium">
            {t("displayOnly")}
          </p>
        )}
      </header>
      {groups.map(([kind, key]) => {
        const list = cards.filter((c) => c.kind === kind);
        return list.length ? (
          <section key={kind} aria-labelledby={"package-" + key} className="space-y-5">
            <h3 className="text-xl font-black" id={"package-" + key}>
              {t(key)}
            </h3>
            {kind === "assistant" && <p className="text-muted-foreground">{t("helperNote")}</p>}
            <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
              {list.map((card, index) => (
                <OfferCard card={card} key={index} />
              ))}
            </div>
          </section>
        ) : null;
      })}
    </div>
  );
}
