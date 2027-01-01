import { useEffect, useRef, useState } from "react";
import { CairoInstant } from "./PackageDates";
import { commercialCopy } from "@/lib/billing/commercial-copy";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/lib/locale/locale-context";
import { getUiString } from "@/lib/locale/ui-strings";
import { uncertainCardCopy } from "@/lib/commerce/card-outcome";
import { commerceCopy } from "@/lib/commerce/copy";
import { forgetAttempt, type PackageAttempt } from "@/lib/commerce/catalog/package-attempt";
import { recoverPackageOrder } from "@/lib/commerce/catalog/package-recovery.functions";

export function RecoverPackageOrder({
  attempt,
  onReleased,
}: {
  attempt: PackageAttempt;
  onReleased: () => void;
}) {
  const { locale } = useLocale();
  const live = useRef(false);
  const busy = useRef(false);
  const [waiting, wait] = useState(false);
  const [unknown, mark] = useState(false);
  const [card, setCard] = useState<string>();
  const [knownOrder, setKnownOrder] = useState<string | null>(null);
  const [until, setUntil] = useState<number | null>(null);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const w = commerceCopy(locale);
  async function recover() {
    if (busy.current) return;
    busy.current = true;
    wait(true);
    mark(false);
    try {
      const result = await recoverPackageOrder({ data: { attempt, continueCard: !!card } });
      if (!live.current) return;
      if (result.status === "unknown") {
        mark(true);
        setUntil(result.until);
        setKnownOrder(result.order);
        setCard(undefined);
        return;
      }
      if (result.status === "card") {
        setCard(result.order);
        return;
      }
      if (result.status === "closed") {
        forgetAttempt(attempt.buyer, attempt.requestId);
        onReleased();
        return;
      }
      window.location.assign(
        result.url ?? "/payments?" + new URLSearchParams({ order: result.order, locale }),
      );
      if (!result.url) forgetAttempt(attempt.buyer, attempt.requestId);
    } catch {
      if (live.current) mark(true);
    } finally {
      busy.current = false;
      if (live.current) wait(false);
    }
  }
  const linked = card ?? knownOrder;
  return (
    <section className="glass space-y-4 rounded-2xl p-6">
      <h2 className="font-bold">
        {w.methods} · {w[attempt.method]}
      </h2>
      <p role="status">{card ? w.cardPending : uncertainCardCopy(locale).message}</p>
      {unknown && (
        <p role="alert">
          {until ? (
            <>
              {getUiString(locale, "plans.catalogue.quoteExpiry")} · <CairoInstant ms={until} /> ·{" "}
              {getUiString(locale, "plans.catalogue.clock")}
            </>
          ) : (
            w.error
          )}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-4">
        <Button type="button" disabled={waiting} onClick={recover}>
          {card ? commercialCopy(locale).buy : getUiString(locale, "plans.catalogue.retry")}
        </Button>
        <a
          href={
            "/payments?locale=" +
            encodeURIComponent(locale) +
            (linked ? "&order=" + encodeURIComponent(linked) : "")
          }
          className="underline"
        >
          {w.orders}
        </a>
      </div>
    </section>
  );
}
