import { useEffect, useRef, useState } from "react";
import {
  forgetAttempt,
  readAttempt,
  rememberAttempt,
} from "@/lib/commerce/catalog/package-attempt";
import { uncertainCardCopy } from "@/lib/commerce/card-outcome";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/lib/locale/locale-context";
import { getUiString } from "@/lib/locale/ui-strings";
import { commercialCopy } from "@/lib/billing/commercial-copy";
import { commerceCopy } from "@/lib/commerce/copy";
import { PAID_PURCHASES_PAUSED } from "@/lib/commerce/purchase-policy";
import { isTransfer, type CheckoutMethod } from "@/lib/commerce/payment-catalog";
import { preparePackageOffers } from "@/lib/commerce/catalog/package-offers.functions";
import { submitPackageCardPayment } from "@/lib/commerce/catalog/package-checkout.functions";
import { submitPackageTransfer } from "@/lib/commerce/catalog/package-transfer.functions";
import type { ReviewedPrice } from "@/lib/commerce/catalog/package-review";
import { visiblePackages, formatPackageAmount } from "@/lib/commerce/catalog/package-display";
import { CheckoutStep } from "./CheckoutStep";
import type { PickerProps, ReviewedChoices } from "./PackagePicker";
import { CairoInstant, PackageDates } from "./PackageDates";
import { PriceDetails, PriceTotal } from "./PackagePriceDetails";

type Locked = { quoteId: string; expiresAtMs: number; view: ReviewedPrice; requestId: string };
type Props = Pick<PickerProps, "source" | "principal" | "recipients"> & {
  selection: ReviewedChoices;
  methods: CheckoutMethod[];
  reviewedTotal: number;
  refresh: () => void;
  recover: () => void;
};

// Remounted on a different account, set of choices, name, coupon or catalogue.
export function PackagePayment({
  source,
  principal,
  recipients,
  selection,
  methods,
  reviewedTotal,
  refresh,
  recover,
}: Props) {
  const { locale } = useLocale();
  const w = commerceCopy(locale);
  const live = useRef(false);
  const pending = useRef(false);
  const [open, show] = useState(false);
  const [busy, working] = useState(false);
  const [saved, save] = useState<Locked>();
  const [method, select] = useState<CheckoutMethod>();
  const [error, fail] = useState<string>();
  const [expired, expire] = useState(false);
  const [attempted, lock] = useState(false);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => expire(true), Math.max(0, saved.expiresAtMs - Date.now()));
    return () => clearTimeout(timer);
  }, [saved]);
  if (PAID_PURCHASES_PAUSED || !reviewedTotal) return null;
  if (!methods.length)
    return (
      <p role="status">
        {w.methods} · {w.unavailable}
      </p>
    );
  const cards = visiblePackages(source, locale)?.cards ?? [];
  const invalid = getUiString(locale, "plans.catalogue.priceError");
  const retry = getUiString(locale, "plans.catalogue.refreshPrices");
  async function toggle(value: boolean) {
    if (pending.current) return;
    show(value);
    if (!value && attempted) {
      recover();
      return;
    }
    if (!value || saved) return;
    pending.current = true;
    working(true);
    fail(undefined);
    try {
      const { choices, discount } = selection;
      const { view, quoteId, expiresAtMs } = await preparePackageOffers({
        data: {
          expectedAccountId: principal,
          choices,
          ...(discount ? { discount } : {}),
        },
      });
      if (!live.current) return;
      if (
        !view.ok ||
        !quoteId ||
        !expiresAtMs ||
        view.totalMinor <= 0 ||
        view.alreadyOwned.length ||
        view.currency !== (source.market === "EG" ? "EGP" : "USD") ||
        (discount && !view.groups.some((g) => g.key === discount.group && g.applied))
      )
        throw new Error("OFFER_CHANGED");
      const lines = view.groups.flatMap((g) => g.lines);
      if (
        lines.length !== choices.length ||
        new Set(lines.map((line) => line.index)).size !== choices.length ||
        lines.some(
          (line) =>
            !line.timing ||
            !cards.some((card) => card.packageId === choices[line.index]?.packageId),
        )
      )
        throw new Error("OFFER_CHANGED");
      save({ quoteId, expiresAtMs, view, requestId: crypto.randomUUID() });
    } catch {
      if (live.current) fail(invalid);
    } finally {
      pending.current = false;
      if (live.current) working(false);
    }
  }
  async function confirm() {
    if (!saved || !method || !methods.includes(method) || pending.current) return;
    if (!attempted && Date.now() >= saved.expiresAtMs) {
      expire(true);
      return;
    }
    const attempt = {
      buyer: principal,
      quoteId: saved.quoteId,
      requestId: saved.requestId,
      method,
    };
    if (!attempted && !rememberAttempt(attempt)) {
      if (readAttempt(principal)) recover();
      else fail(w.error);
      return;
    }
    pending.current = true;
    working(true);
    lock(true);
    fail(undefined);
    const data = { quoteId: saved.quoteId, requestId: saved.requestId, titles: selection.titles };
    try {
      const target =
        method === "stripe"
          ? await submitPackageCardPayment({ data })
          : "/payments?" +
            new URLSearchParams({
              order: await submitPackageTransfer({ data: { ...data, method } }),
              locale,
            });
      if (live.current) {
        window.location.assign(target);
        if (method !== "stripe") forgetAttempt(principal, saved.requestId);
      }
    } catch {
      pending.current = false;
      if (live.current) {
        working(false);
        fail(uncertainCardCopy(locale).message);
      }
    }
  }
  return (
    <CheckoutStep
      title={w.methods}
      open={open}
      onOpenChange={toggle}
      busy={busy}
      disabled={busy}
      trigger={commercialCopy(locale).buy}
      locale={locale}
      error={error}
    >
      {!saved && busy && <p role="status">{getUiString(locale, "plans.catalogue.reviewing")}</p>}
      {saved && (!expired || attempted) && (
        <>
          {saved.view.totalMinor !== reviewedTotal && (
            <p role="alert">
              {w.original} ·{" "}
              <bdi>
                {formatPackageAmount(
                  { amountMinor: reviewedTotal, currency: saved.view.currency },
                  locale,
                )}
              </bdi>{" "}
              → {w.amount} ·{" "}
              <bdi>
                {formatPackageAmount(
                  { amountMinor: saved.view.totalMinor, currency: saved.view.currency },
                  locale,
                )}
              </bdi>
            </p>
          )}
          {saved.view.groups
            .flatMap((g) => g.lines)
            .map((line) => {
              const choice = selection.choices[line.index];
              const card = cards.find((c) => c.packageId === choice.packageId)!;
              const person =
                choice.beneficiaryId === principal
                  ? getUiString(locale, "plans.catalogue.self")
                  : recipients.find((p) => p.id === choice.beneficiaryId)?.name;
              return (
                <section key={line.index} className="rounded-2xl border p-3">
                  <h3 className="font-bold">
                    <bdi>{card.name}</bdi> · <bdi>{person}</bdi>
                  </h3>
                  <PriceDetails line={line} currency={saved.view.currency} term={choice.term} />
                  {line.timing && (
                    <PackageDates
                      timing={line.timing}
                      components={card.components.map((c) => c.name)}
                    />
                  )}
                </section>
              );
            })}
          <PriceTotal result={saved.view} />
          <p className="text-sm">
            {w.paymentExpiry} · <CairoInstant ms={saved.expiresAtMs} /> ·{" "}
            {getUiString(locale, "plans.catalogue.clock")}
          </p>
          <fieldset disabled={busy || attempted}>
            <legend className="font-semibold">{w.methods}</legend>
            {methods.map((code) => (
              <label key={code} className="flex min-h-11 cursor-pointer items-center gap-3">
                <input
                  type="radio"
                  name="package-method"
                  checked={method === code}
                  onChange={() => select(code)}
                />
                {w[code]}
              </label>
            ))}
          </fieldset>
          {method && isTransfer(method) && <p className="text-sm">{w.receiptNote}</p>}
          <Button type="button" disabled={busy || !method} onClick={confirm}>
            {attempted ? getUiString(locale, "plans.catalogue.retry") : w.continue}
          </Button>
        </>
      )}
      {attempted && error && (
        <a className="underline" href={"/payments?locale=" + encodeURIComponent(locale)}>
          {w.orders}
        </a>
      )}
      {((expired && !attempted) || (!saved && error)) && (
        <Button type="button" disabled={busy} onClick={refresh}>
          {retry}
        </Button>
      )}
    </CheckoutStep>
  );
}
