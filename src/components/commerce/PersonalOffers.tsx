import { useEffect, useState, type ReactNode } from "react";
import {
  readPackageOffers,
  reviewPackageOffers,
} from "@/lib/commerce/catalog/package-offers.functions";
import { PackagePicker } from "./PackagePicker";
import { PAID_PURCHASES_PAUSED } from "@/lib/commerce/purchase-policy";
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
  const [offers, setOffers] = useState<Offers>(null);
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
          setOffers(null);
        }}
      />
    );
  if (!offers || offers.principal !== buyer || !offers.source.rows.length) return fallback;
  return (
    <PackagePicker
      embedded
      source={offers.source}
      principal={buyer}
      recipients={offers.recipients}
      snapshot={offers.snapshot}
      onRetry={() => reload((n) => n + 1)}
      onInvalidated={() => {
        setOffers(null);
        reload((n) => n + 1);
      }}
      renderReviewed={(selection, total) =>
        PAID_PURCHASES_PAUSED ? null : (
          <PackagePayment
            key={JSON.stringify([buyer, offers.snapshot, selection, total])}
            source={offers.source}
            principal={buyer}
            recipients={offers.recipients}
            selection={selection}
            methods={offers.methods}
            reviewedTotal={total}
            recover={() => setPending(readAttempt(buyer))}
            refresh={() => {
              setOffers(null);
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
  );
}
