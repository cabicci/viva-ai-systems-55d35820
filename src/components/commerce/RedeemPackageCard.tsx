import { useId, useRef, useState, useEffect } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import { getUiString } from "@/lib/locale/ui-strings";
import type { SupportedLocale } from "@/lib/locale/types";
import { formatPackageAmount } from "@/lib/commerce/catalog/package-display";
import {
  PACKAGE_REDEMPTION_ENABLED,
  type CardPreview,
} from "@/lib/commerce/catalog/package-discounts";
import {
  previewPackageCard,
  confirmPackageCard,
} from "@/lib/commerce/catalog/package-redemption.functions";
import type { CatalogueLabel } from "./PackageCatalogue";

type Props = { accountId: string; locale: SupportedLocale; onActivated: () => void };
export function RedeemPackageCard(props: Props) {
  return PACKAGE_REDEMPTION_ENABLED ? (
    <CardForm {...props} key={props.accountId + "/" + props.locale} />
  ) : null;
}

function CardForm({ accountId, locale, onActivated }: Props) {
  const t = (key: CatalogueLabel) => getUiString(locale, `plans.catalogue.${key}`);
  const prepare = useServerFn(previewPackageCard);
  const confirm = useServerFn(confirmPackageCard);
  const [code, setCode] = useState("");
  const [result, setResult] = useState<CardPreview>();
  const [message, notify] = useState<
    "cardInvalid" | "cardFailed" | "cardUnknown" | "cardDone" | "cardAlready"
  >();
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const mounted = useRef(false);
  const label = useId();
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const choice = result?.kind === "choose" ? result : undefined;
  const offer = result?.kind === "preview" ? result : undefined;
  function success(already: boolean) {
    setCode("");
    setResult(undefined);
    notify(already ? "cardAlready" : "cardDone");
    onActivated();
  }
  async function submit(recipient: string | null) {
    if (pending.current) return;
    const clean = code.trim();
    if (!offer && !/^[a-f0-9]{32}$/i.test(clean)) {
      notify("cardInvalid");
      return;
    }
    pending.current = true;
    setBusy(true);
    notify(undefined);
    try {
      if (offer) {
        const ok = await confirm({
          data: { expectedAccountId: accountId, quoteId: offer.quoteId },
        });
        if (!ok) throw new Error("CARD_UNCONFIRMED");
        if (mounted.current) success(false);
      } else {
        const view = await prepare({
          data: { expectedAccountId: accountId, code: clean, recipient },
        });
        if (!mounted.current) return;
        if (!view) {
          setResult(undefined);
          notify("cardInvalid");
          return;
        }
        if (view.kind === "activated") {
          success(true);
          return;
        }
        setResult(view);
      }
    } catch {
      if (mounted.current) {
        setResult(undefined);
        notify(offer ? "cardUnknown" : "cardFailed");
      }
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  const done = message === "cardDone" || message === "cardAlready";
  const money = (amountMinor: number) =>
    formatPackageAmount({ amountMinor, currency: offer!.currency }, locale);
  return (
    <section
      className="mt-5 min-w-0 space-y-3 rounded-xl border border-primary/25 bg-primary/5 p-4 [overflow-wrap:anywhere]"
      aria-labelledby={label}
    >
      <h3 id={label} className="font-bold">
        {t("cardTitle")}
      </h3>
      {!result && !done && (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void submit(null);
          }}
        >
          <label className="block space-y-1 text-sm">
            <span>{t("couponInput")}</span>
            <input
              value={code}
              disabled={busy}
              onChange={(e) => {
                setCode(e.currentTarget.value);
                notify(undefined);
              }}
              autoComplete="off"
              spellCheck={false}
              required
              maxLength={80}
              dir="ltr"
              className="min-h-11 w-full rounded-xl border border-input bg-background px-3 font-mono text-base"
            />
          </label>
          <Button className="w-full" disabled={busy || !code.trim()} type="submit">
            {t("cardReview")}
          </Button>
        </form>
      )}
      {choice && (
        <fieldset disabled={busy} className="min-w-0 space-y-2">
          <legend>{t("beneficiary")}</legend>
          {choice.allowSelf && (
            <Button
              type="button"
              className="w-full"
              variant="outline"
              onClick={() => void submit(accountId)}
            >
              {t("self")}
            </Button>
          )}
          {choice.children.map((k) => (
            <Button
              type="button"
              key={k.id}
              className="h-auto min-h-11 w-full whitespace-normal"
              variant="outline"
              onClick={() => void submit(k.id)}
            >
              <bdi>{k.name}</bdi>
            </Button>
          ))}
          {!choice.allowSelf && !choice.children.length && <p role="alert">{t("noChild")}</p>}
        </fieldset>
      )}
      {offer && (
        <>
          <p className="text-lg font-bold">
            <bdi>{offer.names[locale] || offer.name}</bdi>
          </p>
          <dl className="space-y-2 text-sm">
            {(
              [
                [
                  "beneficiary",
                  offer.family ? t("familyLabel") : (offer.recipientName ?? t("self")),
                ],
                ["period", t(offer.term)],
                ["originalPrice", money(offer.originalMinor)],
                ["couponSaving", money(offer.discountMinor)],
                ["totalDue", money(offer.totalMinor)],
              ] as const
            ).map(([key, value]) => (
              <div key={key} className="flex flex-wrap justify-between gap-2 last:font-bold">
                <dt>{t(key)}</dt>
                <dd>
                  <bdi>{value}</bdi>
                </dd>
              </div>
            ))}
          </dl>
          <p className="text-sm text-muted-foreground">{t("cardNoPayment")}</p>
          <Button
            type="button"
            variant="hero"
            className="w-full"
            disabled={busy}
            onClick={() => void submit(null)}
          >
            {t("cardActivate")}
          </Button>
        </>
      )}
      {busy && <p role="status">{t(offer ? "mySaving" : "reviewing")}</p>}
      {message && <p role={done ? "status" : "alert"}>{t(message)}</p>}
      {(result || done) && (
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => {
            setResult(undefined);
            notify(undefined);
            setCode("");
          }}
        >
          {t(done ? "cardAnother" : "myCancel")}
        </Button>
      )}
    </section>
  );
}
