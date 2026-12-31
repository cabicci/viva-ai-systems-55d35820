import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/lib/locale/locale-context";
import { LOCALE_META, type SupportedLocale } from "@/lib/locale/types";
import { getUiString } from "@/lib/locale/ui-strings";
import { currentSubscriptionData } from "@/lib/billing/subscription-display";
import { formatPackageAmount } from "@/lib/commerce/catalog/package-display";
import type {
  Membership,
  MembershipCommand,
  MembershipSnapshot,
  PreviousApproval,
} from "@/lib/commerce/catalog/package-memberships";
import { PackageDates, CairoInstant } from "./PackageDates";
import type { CatalogueLabel } from "./PackageCatalogue";

type Props = {
  accountId: string;
  read: (locale: SupportedLocale) => Promise<MembershipSnapshot>;
  change?: (command: MembershipCommand) => Promise<unknown>;
  embedded?: { empty: string | null };
};
type Active = Extract<Membership, { active: true }>;
function useLabels() {
  const { locale } = useLocale();
  return (key: CatalogueLabel) => getUiString(locale, `plans.catalogue.${key}`);
}

function Balance({ balance: b }: { balance: NonNullable<Active["balance"]> }) {
  const t = useLabels();
  return (
    <section className="my-3 rounded-2xl bg-muted/50 p-4">
      <h4 className="font-semibold">{t("myUsage")}</h4>
      <dl className="mt-2 flex flex-wrap gap-x-6 gap-y-2 text-sm">
        <div>
          <dt>{t("myRemaining")}</dt>
          <dd className="text-lg font-bold tabular-nums">
            <bdi>
              {b.remaining} / {b.limit}
            </bdi>
          </dd>
        </div>
        <div>
          <dt>{t("myUsed")}</dt>
          <dd>{b.used}</dd>
        </div>
        <div>
          <dt>{t("myReserved")}</dt>
          <dd>{b.reserved}</dd>
        </div>
      </dl>
      {b.status === "paused" ? (
        <p>{t("mySaved")}</p>
      ) : b.status === "queued" ? (
        <p>{t("myLater")}</p>
      ) : null}
    </section>
  );
}
function Controls({
  item,
  submit,
  busy,
}: {
  item: Active | PreviousApproval;
  submit: (command: MembershipCommand) => void;
  busy: boolean;
}) {
  const t = useLabels();
  const { locale } = useLocale();
  const [mode, setMode] = useState<MembershipCommand["decision"] | null>(null);
  const previous = useRef<MembershipCommand["decision"] | null>(null);
  const openerStop = useRef<HTMLButtonElement | null>(null);
  const openerAccept = useRef<HTMLButtonElement | null>(null);
  const cancel = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (mode) cancel.current?.focus();
    else if (previous.current)
      (previous.current === "stop" ? openerStop : openerAccept).current?.focus();
  }, [mode]);
  const { stop } = item;
  const accept = "accept" in item ? item.accept : null;
  if (!accept && !stop) return null;
  const pick = (decision: MembershipCommand["decision"]) => {
    previous.current = decision;
    setMode(decision);
  };
  if (!mode)
    return (
      <div className="mt-4 flex flex-wrap gap-2">
        {stop && (
          <Button
            type="button"
            className="min-h-11"
            variant="outline"
            disabled={busy}
            ref={openerStop}
            onClick={() => pick("stop")}
          >
            {t("myStop")}
          </Button>
        )}
        {accept && (
          <Button
            type="button"
            className="min-h-11"
            disabled={busy}
            ref={openerAccept}
            onClick={() => pick("accept")}
          >
            {t(
              "timing" in item && item.timing.renewal.state === "stopped"
                ? "myRestart"
                : "myReview",
            )}
          </Button>
        )}
      </div>
    );
  const key = mode === "stop" ? stop : accept?.key;
  if (!key) return null;
  return (
    <fieldset className="mt-4 min-w-0 rounded-2xl border border-primary/30 p-4">
      <legend className="px-1 font-bold">{t(mode === "stop" ? "myStop" : "myOffer")}</legend>
      {mode === "stop" ? (
        <p>{t("timing" in item ? "myStopInfo" : "myEarlierCancel")}</p>
      ) : (
        accept && (
          <div className="flex flex-wrap gap-3">
            <CairoInstant ms={accept.due} />
            <bdi className="font-bold">
              {formatPackageAmount(
                { amountMinor: accept.amountMinor, currency: accept.currency },
                locale,
              )}
            </bdi>
            <span>{t("clock")}</span>
          </div>
        )
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          type="button"
          className="min-h-11"
          ref={cancel}
          disabled={busy}
          variant="outline"
          onClick={() => setMode(null)}
        >
          {t("myCancel")}
        </Button>
        <Button
          type="button"
          className="min-h-11"
          disabled={busy}
          onClick={() =>
            submit({
              ref: item.ref,
              decision: mode,
              actionKey: key,
              requestId: crypto.randomUUID(),
            })
          }
        >
          {t(mode === "stop" ? "myConfirmStop" : "myConsent")}
        </Button>
      </div>
    </fieldset>
  );
}
function Account({ accountId, read, change, embedded }: Props) {
  const Container = embedded ? "div" : "main";
  const GroupTitle = embedded ? "h3" : "h2";
  const ItemTitle = embedded ? "h4" : "h3";
  const { locale } = useLocale();
  const t = useLabels();
  const meta = LOCALE_META[locale];
  const [snapshot, setSnapshot] = useState<MembershipSnapshot>();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<"myStale" | "myDone" | null>(null);
  const [generation, reload] = useState(0);
  const lock = useRef(false);
  const intent = useRef(0);
  const title = useRef<HTMLHeadingElement>(null);
  const focusTitle = useRef(false);
  const reader = useRef(read);
  useEffect(() => {
    reader.current = read;
  }, [read]);
  useEffect(() => {
    let mounted = true;
    const request = intent.current;
    const current = () => mounted && request === intent.current;
    async function refresh() {
      await Promise.resolve();
      if (!current()) return;
      try {
        const data = currentSubscriptionData(await reader.current(locale), accountId, false);
        if (!data) throw new Error("ACCOUNT_CHANGED");
        if (current()) setSnapshot(data);
      } catch {
        if (current()) {
          setFailed(true);
          setSnapshot(undefined);
        }
      } finally {
        if (current()) {
          setBusy(false);
          lock.current = false;
          if (focusTitle.current) {
            title.current?.focus();
            focusTitle.current = false;
          }
        }
      }
    }
    void refresh();
    return () => {
      mounted = false;
    };
  }, [generation, accountId, locale]);
  const refresh = (note: "myStale" | "myDone" | null, automatic = false) => {
    focusTitle.current = !automatic;
    setFailed(false);
    if (!automatic) setSnapshot(undefined);
    setNotice(note);
    reload((x) => x + 1);
  };
  useEffect(() => {
    if (!snapshot || busy || failed) return;
    // Measure elapsed time from receipt. Keep the reviewed screen visible on
    // background refresh. A changed action key remounts its confirmation.
    const timer = setTimeout(() => {
      if (!lock.current) refresh(null, true);
    }, 60000);
    return () => clearTimeout(timer);
  }, [snapshot, busy, failed]);
  const submit = async (command: MembershipCommand) => {
    if (!change || lock.current) return;
    intent.current += 1;
    lock.current = true;
    setBusy(true);
    setNotice(null);
    try {
      await change(command);
      refresh("myDone");
    } catch {
      refresh("myStale");
    }
  };
  if (embedded && !busy && !failed && snapshot && !snapshot.groups.length)
    return embedded.empty ? <p>{embedded.empty}</p> : null;
  return (
    <Container
      id={embedded ? undefined : "main-content"}
      lang={meta.lang}
      dir={meta.dir}
      style={embedded ? undefined : { background: "var(--gradient-hero)" }}
      className={embedded ? "mt-4 min-w-0" : "flex-1"}
    >
      <div
        className={
          embedded
            ? "space-y-4 [overflow-wrap:anywhere]"
            : "mx-auto max-w-6xl space-y-7 px-4 py-10 [overflow-wrap:anywhere] sm:px-6 md:py-16"
        }
      >
        {!embedded && (
          <header className="flex flex-wrap items-center justify-between gap-3">
            <h1
              tabIndex={-1}
              ref={title}
              className="text-3xl font-black text-foreground sm:text-4xl"
            >
              {t("myPlans")}
            </h1>
            {snapshot && (
              <Button
                variant="outline"
                type="button"
                className="min-h-11"
                disabled={busy}
                onClick={() => refresh(null)}
              >
                {t("myRefresh")}
              </Button>
            )}
          </header>
        )}
        {failed ? (
          <div role="alert" className="space-y-3">
            <p>{t(embedded ? "myPackagesFailed" : "myFailed")}</p>
            <Button type="button" onClick={() => refresh(null)}>
              {t("retry")}
            </Button>
          </div>
        ) : busy || !snapshot ? (
          <p role="status">{t(busy ? "mySaving" : "myLoading")}</p>
        ) : (
          <>
            {notice && <p role={notice === "myStale" ? "alert" : "status"}>{t(notice)}</p>}
            {!snapshot.groups.length && !snapshot.previous?.length && <p>{t("myEmpty")}</p>}
            {!embedded &&
              snapshot.previous?.map((row) => (
                <section
                  className="space-y-3 rounded-2xl border border-border bg-card p-4"
                  key={row.stop}
                >
                  <h2 className="font-bold">{t("myEarlier")}</h2>
                  <p>{t("myEarlierInfo")}</p>
                  <p>
                    {t("myEarlierDate")} <CairoInstant ms={row.approvedAt} /> · {t("clock")}
                  </p>
                  {change && <Controls item={row} busy={busy} submit={submit} />}
                </section>
              ))}
            {snapshot.groups.map((g, i) => (
              <section key={i} aria-labelledby={"subscriber-" + i} className="space-y-4">
                <GroupTitle
                  id={"subscriber-" + i}
                  className={embedded ? "text-lg font-bold" : "text-2xl font-bold"}
                >
                  <bdi>{g.name}</bdi>
                </GroupTitle>
                <div
                  className={
                    embedded ? "grid min-w-0 grid-cols-1 gap-4" : "grid gap-5 lg:grid-cols-2"
                  }
                >
                  {g.items.map((item) => (
                    <article
                      key={item.ref}
                      aria-label={item.name}
                      className="min-w-0 rounded-3xl border border-border bg-card p-4 text-card-foreground shadow-sm sm:p-6"
                    >
                      <header className="flex flex-wrap items-center justify-between gap-2">
                        <ItemTitle
                          className={embedded ? "text-base font-bold" : "text-xl font-bold"}
                        >
                          <bdi>{item.name}</bdi>
                        </ItemTitle>
                        <span className="text-sm">{t(item.term)}</span>
                      </header>
                      {item.path && (
                        <p>
                          <bdi>{item.path}</bdi>
                        </p>
                      )}
                      {!item.active ? (
                        <p className="mt-4">{t("myPending")}</p>
                      ) : (
                        <>
                          {item.timing.renewal.state === "disputed" ? (
                            <p className="mt-4 rounded-xl bg-muted p-3" role="status">
                              {t("paymentDisputed")}
                            </p>
                          ) : (
                            <>
                              <PackageDates timing={item.timing} components={item.components} />
                              {item.balance && <Balance balance={item.balance} />}
                              {item.children && (
                                <div className="mt-3">
                                  <p className="text-sm font-semibold">{t("familyLabel")}</p>
                                  {item.children.length > 0 && (
                                    <details>
                                      <summary className="min-h-11 cursor-pointer py-3 font-semibold">
                                        {t("familyChildren")}
                                      </summary>
                                      {item.children.some((c) => c.balance) && (
                                        <p className="mb-3 text-sm text-muted-foreground">
                                          {t("childHelp")}
                                        </p>
                                      )}
                                      <ul className="space-y-3">
                                        {item.children.map((child, index) => (
                                          <li key={index}>
                                            <bdi className="break-words">{child.name}</bdi>
                                            {child.balance && <Balance balance={child.balance} />}
                                          </li>
                                        ))}
                                      </ul>
                                    </details>
                                  )}
                                </div>
                              )}
                            </>
                          )}
                          {!embedded && change && (
                            <Controls
                              key={JSON.stringify([
                                item.ref,
                                item.stop,
                                item.accept?.key,
                                item.timing.renewal.due,
                              ])}
                              item={item}
                              busy={busy}
                              submit={submit}
                            />
                          )}
                        </>
                      )}
                    </article>
                  ))}
                </div>
              </section>
            ))}
          </>
        )}
      </div>
    </Container>
  );
}
export function PackageMemberships(props: Props) {
  const { locale } = useLocale();
  return <Account key={props.accountId + ":" + locale} {...props} />;
}
