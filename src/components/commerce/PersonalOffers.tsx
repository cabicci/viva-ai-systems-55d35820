import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  confirmPackageCountry,
  readPackageOffers,
  reviewPackageOffers,
} from "@/lib/commerce/catalog/package-offers.functions";
import { PackagePicker } from "./PackagePicker";
import { PACKAGE_PURCHASES_PAUSED } from "@/lib/commerce/purchase-policy";
import { Button } from "@/components/ui/button";
import { ResidenceCountry } from "@/components/ResidenceCountry";
import { isResidenceCountry } from "@/lib/commerce/catalog/residence-country";
import { useLocale } from "@/lib/locale/locale-context";
import { getUiString } from "@/lib/locale/ui-strings";
import { readAttempt } from "@/lib/commerce/catalog/package-attempt";
import { RecoverPackageOrder } from "./RecoverPackageOrder";
import { PackagePayment } from "./PackagePayment";

type Offers = Awaited<ReturnType<typeof readPackageOffers>>;
type Props = { buyer: string; fallback: ReactNode };

function CountryConfirmation({
  buyer,
  suggested,
  refresh,
}: {
  buyer: string;
  suggested: string | null;
  refresh: () => void;
}) {
  const { locale } = useLocale();
  const [country, setCountry] = useState(() => (isResidenceCountry(suggested) ? suggested : ""));
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const sending = useRef(false);
  async function confirm() {
    if (sending.current || !isResidenceCountry(country)) return;
    sending.current = true;
    setBusy(true);
    try {
      const result = await confirmPackageCountry({ data: { expectedAccountId: buyer, country } });
      if (result?.principal !== buyer || !isResidenceCountry(result.country)) {
        setUncertain(true);
        return;
      }
      // Another tab may have confirmed a different country first. Read the saved prices afresh.
      refresh();
    } catch {
      setUncertain(true);
    }
  }
  return (
    <div className="mx-auto max-w-lg space-y-4 rounded-2xl border bg-card p-5 text-start">
      {uncertain ? (
        <>
          <p role="alert">{getUiString(locale, "plans.catalogue.countryUnknown")}</p>
          <Button type="button" variant="outline" onClick={refresh}>
            {getUiString(locale, "plans.catalogue.retry")}
          </Button>
        </>
      ) : (
        <>
          <ResidenceCountry
            label={getUiString(locale, "plans.catalogue.countryLabel")}
            value={country}
            onChange={setCountry}
            disabled={busy}
          />
          <p className="text-sm leading-relaxed">
            {getUiString(locale, "plans.catalogue.countryHint")}
          </p>
          <Button type="button" onClick={confirm} disabled={!country || busy} aria-busy={busy}>
            {getUiString(locale, "plans.catalogue.countryConfirm")}
          </Button>
        </>
      )}
    </div>
  );
}

// Account data never enters the public route loader or the shared route cache.
export default function PersonalOffers(props: Props) {
  return <BuyerOffers key={props.buyer} {...props} />;
}

function BuyerOffers({ buyer, fallback }: Props) {
  const { locale } = useLocale();
  const [offers, setOffers] = useState<Offers | null>();
  const [pending, setPending] = useState(() => readAttempt(buyer));
  const [attempt, reload] = useState(0);
  function refreshOffers() {
    setOffers(undefined);
    reload((n) => n + 1);
  }
  useEffect(() => {
    if (pending) return;
    let active = true;
    const refresh = async () => {
      await Promise.resolve();
      if (!active) return;
      try {
        const next = await readPackageOffers({ data: { expectedAccountId: buyer } });
        if (!active) return;
        if (next?.principal !== buyer || ("kind" in next && next.kind !== "country_required")) {
          setOffers(null);
          return;
        }
        setOffers(next);
      } catch {
        if (active) setOffers(null);
      }
    };
    void refresh();
    return () => {
      active = false;
    };
  }, [attempt, buyer, pending]);
  if (pending && pending.buyer === buyer)
    return (
      <RecoverPackageOrder
        attempt={pending}
        onReleased={() => {
          setPending(null);
          setOffers(undefined);
        }}
      />
    );
  if (offers === undefined) return fallback;
  if (offers && "kind" in offers) {
    return (
      <>
        <CountryConfirmation
          buyer={buyer}
          suggested={offers.suggestedCountry ?? null}
          refresh={refreshOffers}
        />
        {fallback}
      </>
    );
  }
  const country = offers?.buyerCountry;
  const confirmed = isResidenceCountry(country) && (
    <p className="text-center text-sm font-medium" role="status">
      {getUiString(locale, "plans.catalogue.countrySaved")}{" "}
      <bdi>
        {new Intl.DisplayNames([locale === "en" ? "en" : "ar"], { type: "region" }).of(country) ??
          country}
      </bdi>
    </p>
  );
  if (!offers || !confirmed || !offers.source.rows.length) {
    const empty = confirmed && offers?.source.rows.length === 0;
    return (
      <>
        {confirmed}
        <div className="space-y-3 text-center" role="status">
          <p>
            {getUiString(
              locale,
              empty ? "plans.catalogue.noMarketOffers" : "plans.catalogue.personalFailed",
            )}
          </p>
          {!empty && (
            <Button type="button" variant="outline" onClick={refreshOffers}>
              {getUiString(locale, "plans.catalogue.retry")}
            </Button>
          )}
        </div>
        {fallback}
      </>
    );
  }
  const unavailable = !offers.methods.length;
  return (
    <>
      {confirmed}
      {!PACKAGE_PURCHASES_PAUSED && unavailable && (
        <p role="status" className="text-center">
          {getUiString(locale, "pricing.checkout.error")}
        </p>
      )}
      <PackagePicker
        embedded
        source={offers.source}
        principal={buyer}
        recipients={offers.recipients}
        snapshot={offers.snapshot}
        onRetry={() => reload((n) => n + 1)}
        onInvalidated={refreshOffers}
        renderReviewed={(selection, total) =>
          PACKAGE_PURCHASES_PAUSED || unavailable ? null : (
            <PackagePayment
              key={JSON.stringify([buyer, offers.snapshot, selection, total, offers.methods])}
              source={offers.source}
              principal={buyer}
              recipients={offers.recipients}
              selection={selection}
              methods={offers.methods}
              reviewedTotal={total}
              recover={() => setPending(readAttempt(buyer))}
              refresh={refreshOffers}
            />
          )
        }
        review={(choices, discount) =>
          reviewPackageOffers({
            data: { expectedAccountId: buyer, choices, ...(discount ? { discount } : {}) },
          })
        }
      />
    </>
  );
}
