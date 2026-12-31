import { commercialCopy } from "@/lib/billing/commercial-copy";
import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { commerceCommand } from "@/lib/commerce/commerce.functions";
import { useLocale } from "@/lib/locale/locale-context";
import { commerceCopy, commerceProductLabel, formatAmount } from "@/lib/commerce/copy";
import { adminOfferCopy } from "@/lib/commerce/admin-offer-copy";
import { simpleOfferSchema, type SimpleOfferInput } from "@/lib/commerce/offer-input";
import { dayInput, instant } from "@/lib/commerce/admin-ui";
import type { AdminData, Offer, PackageKey } from "@/lib/commerce/contracts";
import { Button } from "@/components/ui/button";
import { Field, Select, Panel, type RunCommand } from "./AdminShared";
import { RegisteredEmailPicker } from "./RegisteredEmailPicker";
import { AccessNoticeStatus } from "./AccessNoticeStatus";
import { accessNoticeCommand } from "@/lib/commerce/access-notice.functions";

type Price = {
  package: PackageKey | "question_topup";
  market: "EG" | "INTL";
  billing_interval: "month" | "year" | "one_time";
  original_minor: number;
  currency: string;
};
const makeCode = () => `MAS-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
export function AdminOffers({
  data,
  run,
  busy,
  onInvitations,
}: {
  data: AdminData;
  run: RunCommand;
  busy: boolean;
  onInvitations?: () => void;
}) {
  const { locale } = useLocale(),
    w = commerceCopy(locale),
    s = adminOfferCopy(locale);
  const policy = commercialCopy(locale);
  const periodLabel = (period: string) =>
    period === "one_time"
      ? locale === "en"
        ? "One payment"
        : "دفعة واحدة"
      : w[period as "month" | "year"];
  const packageLabel = (key: string) =>
    key === "question_topup" ? policy.topup : commerceProductLabel(key, locale);
  const command = useServerFn(commerceCommand);
  const sendCoupon = useServerFn(accessNoticeCommand);
  const [audience, setAudience] = useState<SimpleOfferInput["audience"]>("individual");
  const [emails, setEmails] = useState(""),
    [groupName, setGroupName] = useState("");
  const [percent, setPercent] = useState("20"),
    [code, setCode] = useState(makeCode),
    [mode, setMode] = useState<"time" | "count">("time");
  const [until, setUntil] = useState(() => dayInput(15)),
    [limit, setLimit] = useState("100");
  const [review, setReview] = useState<SimpleOfferInput>(),
    [created, setCreated] = useState<Offer>();
  const [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [sending, setSending] = useState(false);
  const sendLock = useRef(false),
    saveLock = useRef(false);
  const [queuedCoupons, setQueuedCoupons] = useState<string[]>([]);
  async function queuePublicCoupon(id: string) {
    if (sendLock.current) return;
    sendLock.current = true;
    setSending(true);
    setError("");
    try {
      await sendCoupon({ data: { action: "queue_public_coupon", data: { id } } });
      setQueuedCoupons((current) => [...current, id]);
    } catch {
      setError(locale === "en" ? "Could not queue the coupon email." : "تعذر جدولة بريد الكوبون.");
    } finally {
      sendLock.current = false;
      setSending(false);
    }
  }
  const publicCouponMail = (offer: Offer) => {
    if (
      offer.package !== "question_topup" ||
      offer.delivery_mode !== "coupon" ||
      offer.audience_emails?.length ||
      !offer.enabled
    )
      return null;
    return queuedCoupons.includes(offer.id) ? (
      <p role="status">{locale === "en" ? "Coupon email queued." : "اتجدول بريد الكوبون."}</p>
    ) : (
      <Button
        variant="outline"
        disabled={busy || sending}
        onClick={() => void queuePublicCoupon(offer.id)}
      >
        {locale === "en" ? "Email learners opted into offers" : "أرسل للموافقين على رسائل العروض"}
      </Button>
    );
  };
  const catalogue = useQuery({
    queryKey: ["commerce-offer-catalogue"],
    queryFn: async () =>
      (await command({ data: { action: "offer_catalogue", data: {} } })) as unknown as Price[],
  });
  const price = catalogue.data?.find(
    (p) => p.market === "EG" && p.package === "question_topup" && p.billing_interval === "one_time",
  );
  const validPercent =
    Number.isInteger(Number(percent)) && Number(percent) >= 1 && Number(percent) <= 99;
  const final = price
    ? price.original_minor - Math.floor((price.original_minor * Number(percent)) / 100)
    : 0;
  const offers =
    created && !data.offers.some((o) => o.id === created.id)
      ? [created, ...data.offers]
      : data.offers;
  function prepare(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (!price) return;
    try {
      setReview(
        simpleOfferSchema.parse({
          key: crypto.randomUUID(),
          audience,
          emails:
            audience === "public"
              ? []
              : [
                  ...new Set(
                    emails
                      .split(/[\s,;]+/)
                      .filter(Boolean)
                      .map((e) => e.toLowerCase()),
                  ),
                ],
          group_name: groupName,
          package: price.package,
          product_scope: "question_topup",
          discount_duration: "once",
          discount_duration_months: null,
          market: price.market,
          billing_interval: price.billing_interval,
          percent: Number(percent),
          delivery: "coupon",
          code,
          locale,
          limit_mode: mode,
          valid_until: audience === "public" && mode === "time" ? instant(until) : null,
          max_redemptions: audience === "public" && mode === "count" ? Number(limit) : null,
          expected_price_minor: price.original_minor,
        }),
      );
    } catch {
      setError(s.validation);
    }
  }
  async function save() {
    if (!review || saveLock.current) return;
    saveLock.current = true;
    try {
      const r = await run("simple_offer", review);
      if (r) {
        setCreated(r as Offer);
        setReview(undefined);
        setMessage("");
      }
    } finally {
      saveLock.current = false;
    }
  }
  function summary(p: SimpleOfferInput) {
    return (
      <dl className="grid gap-3 rounded-lg bg-muted/40 p-4 sm:grid-cols-2">
        <div>
          <dt>{s.audience}</dt>
          <dd className="break-words">
            {s[p.audience]}
            {p.emails.length > 0 && ` (${p.emails.length})`}
            <div className="max-h-36 overflow-auto" dir="ltr">
              {p.emails.join(" · ")}
            </div>
          </dd>
        </div>
        <div>
          <dt>{s.plan}</dt>
          <dd>
            {packageLabel(p.package)} · {periodLabel(p.billing_interval)} ·{" "}
            {p.market === "EG" ? s.egypt : s.international}
          </dd>
        </div>
        <div>
          <dt>{policy.duration}</dt>
          <dd>{policy.once}</dd>
        </div>
        <div>
          <dt>{policy.couponScope}</dt>
          <dd>{policy.topupScope}</dd>
        </div>
        <div>
          <dt>{s.percent}</dt>
          <dd>{p.percent}%</dd>
        </div>
        <div>
          <dt>{s.after}</dt>
          <dd>
            {formatAmount(
              p.expected_price_minor - Math.floor((p.expected_price_minor * p.percent) / 100),
              price?.currency ?? "EGP",
              locale,
            )}
          </dd>
        </div>
        <div>
          <dt>{s.deliveryStep}</dt>
          <dd>
            {s[p.delivery]} {p.delivery === "coupon" && <bdi>{p.code}</bdi>}
          </dd>
        </div>
        <div>
          <dt>{s.limitMode}</dt>
          <dd>
            {p.audience !== "public"
              ? s.expiryNote
              : p.limit_mode === "count"
                ? `${p.max_redemptions} · ${s.noExpiry}`
                : `${new Date(p.valid_until!).toLocaleString(locale === "en" ? "en-US" : "ar")} · ${s.unlimited}`}
          </dd>
        </div>
      </dl>
    );
  }
  return (
    <div className="space-y-6">
      <Panel title={s.title}>
        <p>{policy.topupScope}</p>
        {onInvitations && (
          <Button variant="outline" disabled={busy} onClick={onInvitations}>
            {w.canonicalInvitations}
          </Button>
        )}
        {created ? (
          <div className="space-y-4" role="status">
            <h3 className="text-lg font-bold">{s.created}</h3>
            <p className="text-2xl font-bold" dir="ltr">
              {created.code}
            </p>
            <p>{s.couponHint}</p>
            {publicCouponMail(created)}
            <AccessNoticeStatus id={created.id} />
            <div className="flex flex-wrap gap-3">
              <Button
                variant="outline"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(created.code);
                    setMessage(s.copied);
                  } catch {
                    setMessage(s.copyFailed);
                  }
                }}
              >
                {s.copy}
              </Button>
            </div>
            <Button
              variant="outline"
              disabled={sending}
              onClick={() => {
                setCreated(undefined);
                setCode(makeCode());
                setMessage("");
                setError("");
              }}
            >
              {s.another}
            </Button>
          </div>
        ) : review ? (
          <div className="space-y-4">
            <h3 className="font-bold">{s.reviewTitle}</h3>
            {summary(review)}
            <p>{s.once}</p>
            <div className="flex flex-wrap gap-3">
              <Button disabled={busy} onClick={() => void save()}>
                {s.confirm}
              </Button>
              <Button variant="outline" disabled={busy} onClick={() => setReview(undefined)}>
                {s.edit}
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={prepare} className="space-y-6">
            <fieldset className="space-y-3">
              <legend className="font-semibold">{s.audience}</legend>
              <div className="grid gap-2 sm:grid-cols-3">
                {(["individual", "group", "public"] as const).map((value) => (
                  <label
                    key={value}
                    className={`flex min-h-14 cursor-pointer items-center gap-2 rounded-lg border p-3 ${audience === value ? "border-primary bg-primary/5" : ""}`}
                  >
                    <input
                      type="radio"
                      name="audience"
                      checked={audience === value}
                      onChange={() => setAudience(value)}
                    />
                    {s[value]}
                  </label>
                ))}
              </div>
              {audience !== "public" && (
                <>
                  <RegisteredEmailPicker
                    disabled={busy}
                    selected={emails.split(/[\s,;]+/).filter(Boolean)}
                    onSelect={(email) =>
                      setEmails((current) =>
                        audience === "individual"
                          ? email
                          : [
                              ...new Set([
                                ...current
                                  .split(/[\s,;]+/)
                                  .filter(Boolean)
                                  .map((value) => value.toLowerCase()),
                                email,
                              ]),
                            ].join("\n"),
                      )
                    }
                  />
                  <label className="grid gap-1">
                    {s.emails}
                    <textarea
                      className="min-h-24 w-full rounded border bg-background p-3"
                      dir="ltr"
                      value={emails}
                      onChange={(e) => setEmails(e.target.value)}
                      required
                    />
                  </label>
                  <p className="text-sm text-muted-foreground">{s.emailHint}</p>
                  {audience === "group" && (
                    <Field label={s.groupName} value={groupName} onChange={setGroupName} />
                  )}
                </>
              )}
            </fieldset>
            <fieldset className="space-y-3">
              <legend className="font-semibold">{policy.topupScope}</legend>
              <div className="grid gap-3 sm:grid-cols-2">
                <p>{price && formatAmount(price.original_minor, price.currency, locale)}</p>
                <label className="grid gap-1 text-sm">
                  {s.percent}
                  <input
                    type="number"
                    min="1"
                    max="99"
                    step="1"
                    value={percent}
                    onChange={(event) => setPercent(event.target.value)}
                    required
                    className="min-h-11 w-full rounded-md border bg-background px-3"
                  />
                </label>
              </div>
              {catalogue.isPending && <p>{w.pending}</p>}
              {catalogue.error && <p role="alert">{w.error}</p>}
              {price && validPercent && (
                <p className="rounded-lg bg-primary/5 p-3 text-lg">
                  {s.after}: <strong>{formatAmount(final, price.currency, locale)}</strong>
                </p>
              )}
              <p className="text-sm text-muted-foreground">
                {locale === "en"
                  ? "Top-up discounts must be between 1% and 99%."
                  : "خصم رصيد الأسئلة من ١٪ إلى ٩٩٪."}
              </p>
            </fieldset>
            <fieldset className="space-y-3">
              <legend className="font-semibold">{s.deliveryStep}</legend>
              <Field
                label={s.code}
                value={code}
                onChange={(v) => setCode(v.toUpperCase())}
                required
              />
              <p className="text-sm text-muted-foreground">{s.codeHint}</p>
              {audience === "public" ? (
                <>
                  <Select
                    label={s.limitMode}
                    value={mode}
                    onChange={(v) => setMode(v as "time" | "count")}
                    options={[
                      ["time", s.time],
                      ["count", s.count],
                    ]}
                  />
                  {mode === "time" ? (
                    <Field
                      label={s.until}
                      type="datetime-local"
                      value={until}
                      onChange={setUntil}
                      required
                    />
                  ) : (
                    <Field
                      label={s.total}
                      type="number"
                      value={limit}
                      onChange={setLimit}
                      required
                    />
                  )}
                </>
              ) : (
                <p>{s.expiryNote}</p>
              )}
              <p className="text-sm text-muted-foreground">{s.once}</p>
            </fieldset>
            <Button type="submit" disabled={busy || !price || !validPercent}>
              {s.review}
            </Button>
          </form>
        )}
        {message && <p role="status">{message}</p>}
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
      </Panel>
      <Panel title={s.existing}>
        {offers.length === 0 ? (
          <p>{s.none}</p>
        ) : (
          offers.map((o) => (
            <article
              key={o.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3"
            >
              <div className="min-w-0 space-y-1">
                <strong>
                  <bdi>{o.code}</bdi>
                </strong>
                <p>
                  {packageLabel(o.package)}
                  {o.billing_interval && ` · ${periodLabel(o.billing_interval)}`} ·{" "}
                  {o.kind === "percent"
                    ? `${o.value_minor}%`
                    : o.kind === "complimentary"
                      ? s.free
                      : w.fixed}
                </p>
                <p>
                  {o.valid_until
                    ? new Date(o.valid_until).toLocaleString(locale === "en" ? "en-US" : "ar")
                    : s.noExpiry}{" "}
                  · {o.max_redemptions ?? s.unlimited}
                </p>
                {o.delivery_mode === "coupon" && <AccessNoticeStatus id={o.id} />}
              </div>
              <div className="flex flex-wrap gap-2">
                {publicCouponMail(o)}
                {o.enabled && (
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => void run("offer_state", { id: o.id, enabled: false })}
                  >
                    {w.pause}
                  </Button>
                )}
              </div>
            </article>
          ))
        )}
      </Panel>
    </div>
  );
}
