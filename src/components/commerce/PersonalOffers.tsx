import { useEffect, useState, type ReactNode } from "react";
import {
  readPackageOffers,
  reviewPackageOffers,
} from "@/lib/commerce/catalog/package-offers.functions";
import { PackagePicker } from "./PackagePicker";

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
  const [attempt, reload] = useState(0);
  useEffect(() => {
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
  }, [attempt, buyer]);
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
      review={(choices, discount) =>
        reviewPackageOffers({
          data: { expectedAccountId: buyer, choices, ...(discount ? { discount } : {}) },
        })
      }
    />
  );
}
