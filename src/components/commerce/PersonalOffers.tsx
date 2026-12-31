import { useEffect, useState, type ReactNode } from "react";
import {
  readPackageOffers,
  reviewPackageOffers,
} from "@/lib/commerce/catalog/package-offers.functions";
import { PackagePicker } from "./PackagePicker";
import { PACKAGE_PURCHASES_PAUSED } from "@/lib/commerce/purchase-policy";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/lib/locale/locale-context";
import { getUiString } from "@/lib/locale/ui-strings";
import { readAttempt } from "@/lib/commerce/catalog/package-attempt";
import { RecoverPackageOrder } from "./RecoverPackageOrder";
import { PackagePayment } from "./PackagePayment";

type Offers = Awaited<ReturnType<typeof readPackageOffers>>;

// Account data never enters the public route loader or the shared route cache.
export default function PersonalOffers({
  buyer,
  fallback,
}: {
  buyer: string;
  fallback: ReactNode;
}) {
  const { locale } = useLocale();
  const [offers, setOffers] = useState<Offers | undefined>(undefined);
  const [pending, setPending] = useState(() => readAttempt(buyer));
  const [attempt, reload] = useState(0);
  useEffect(() => {
    if (pending) return;
    let active = true;
    const refresh = async () => {
      await Promise.resolve();
      if (!active) return;
      try {
        const next = await readPackageOffers({ data: { expectedAccountId: buyer } });
        if (active) setOffers(next?.principal === buyer ? next : null);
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
  if (!offers || offers.principal !== buyer || !offers.source.rows.length) {
    const empty = offers?.principal === buyer && offers.source.rows.length === 0;
    return (
      <>
        <div className="space-y-3 text-center" role="status">
          <p>
            {getUiString(
              locale,
              empty ? "plans.catalogue.noMarketOffers" : "plans.catalogue.personalFailed",
            )}
          </p>
          {!empty && (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setOffers(undefined);
                reload((n) => n + 1);
              }}
            >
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
        onInvalidated={() => {
          setOffers(undefined);
          reload((n) => n + 1);
        }}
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
              refresh={() => {
                setOffers(undefined);
                reload((n) => n + 1);
              }}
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
