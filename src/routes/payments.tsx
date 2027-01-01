import { isTransfer } from "@/lib/commerce/payment-catalog";
import { packageOrderName } from "@/lib/commerce/package-order-label";
import { CairoInstant } from "@/components/commerce/PackageDates";
import { PackageOrderSummary } from "@/components/commerce/PackageOrderSummary";
import { guardPaymentLink, parsePaymentSearch } from "@/lib/commerce/payment-links";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { commerceCommand } from "@/lib/commerce/commerce.functions";
import { accessNoticeCommand } from "@/lib/commerce/access-notice.functions";
import {
  commerceCopy,
  formatAmount,
  paymentInstructions,
  commerceProductLabel,
} from "@/lib/commerce/copy";
import { commercialCopy } from "@/lib/billing/commercial-copy";
import type { Order, Entitlement } from "@/lib/commerce/contracts";
import { requireAuthBeforeLoad, AuthSessionGate } from "@/lib/auth-route-guard";
import { useLocale } from "@/lib/locale/locale-context";
import { useAuth } from "@/lib/auth-context";
import { Sidebar } from "@/components/dashboard/Sidebar";
import { Button } from "@/components/ui/button";
import { orderAccess } from "@/lib/commerce/order-access";
import { PAID_PURCHASES_PAUSED } from "@/lib/commerce/purchase-policy";
import { AccessDates } from "@/components/commerce/AccessDates";
import { TransferDestination } from "@/components/commerce/TransferDestination";
import { ReceiptUpload, ReceiptView } from "@/components/commerce/ReceiptUpload";
import { useUiString } from "@/lib/locale/use-ui-strings";
export const Route = createFileRoute("/payments")({
  head: () => ({
    meta: [
      { title: "Orders and package access | Masaarat" },
      {
        name: "description",
        content: "Your Masaarat transfer orders, payment review and package access.",
      },
      { property: "og:title", content: "Orders and package access | Masaarat" },
      {
        property: "og:description",
        content: "Your Masaarat transfer orders, payment review and package access.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  validateSearch: (
    raw: Record<string, unknown>,
  ): { order?: string; invalidOrder?: boolean; locale?: string } => {
    const { order, ...language } = parsePaymentSearch(raw);
    if (raw.order !== undefined && !order) return { ...language, invalidOrder: true };
    return { ...language, order: order?.toLowerCase() };
  },
  beforeLoad: ({ search }) =>
    guardPaymentLink(requireAuthBeforeLoad, search.order, "customer", search.locale),
  component: PaymentRoute,
});
function PaymentRoute() {
  const { order, locale } = parsePaymentSearch(Route.useSearch());
  const { user, loading } = useAuth();
  const ready = !loading && !!user;

  return (
    <div className="min-h-dvh bg-background">
      {ready && <Sidebar />}
      <main
        id="main-content"
        tabIndex={-1}
        className={ready ? "mx-auto max-w-5xl space-y-6 px-4 py-8" : undefined}
      >
        <AuthSessionGate
          loginSearch={order ? { locale, order, paymentView: "customer" } : { locale }}
        >
          <Payments />
        </AuthSessionGate>
      </main>
    </div>
  );
}
function ErrorMark() {
  return (
    <span aria-hidden="true" className="me-2 inline-block size-2 rounded-full bg-destructive" />
  );
}
function Payments() {
  const t = useUiString();
  const { order, invalidOrder } = Route.useSearch();
  const targetOrderId = invalidOrder ? undefined : order;
  const { locale } = useLocale(),
    w = commerceCopy(locale),
    { user } = useAuth(),
    command = useServerFn(commerceCommand),
    qc = useQueryClient();
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const rows = useQuery({
    queryKey: ["commerce-my", user?.id],
    queryFn: async () =>
      (await command({ data: { action: "my_list", data: {} } })) as unknown as {
        orders: Order[];
        entitlements: Entitlement[];
      },
    enabled: !!user && !invalidOrder,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });
  const target = useQuery({
    queryKey: ["commerce-order", user?.id, targetOrderId],
    queryFn: async () => {
      try {
        return (await command({
          data: { action: "order", data: { id: targetOrderId } },
        })) as unknown as Order | null;
      } catch (error) {
        if (error instanceof Error && error.message === "COMMERCE_ORDER_FORBIDDEN") return null;
        throw error;
      }
    },
    enabled: !!user && !!targetOrderId,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });
  const requested = !!targetOrderId || !!invalidOrder;
  // The order command also serves administrators. This page is for the buyer only.
  const ownedTarget =
    target.isSuccess && target.data?.id === targetOrderId && target.data?.user_id === user?.id
      ? target.data
      : null;
  const mine = rows.isSuccess && user ? rows.data : undefined;
  const visible = requested ? (ownedTarget ? [ownedTarget] : []) : (mine?.orders ?? []);
  const orders = visible
    .filter((order) => user && order.user_id === user.id)
    .map((order) => {
      const listed = requested ? mine?.orders.find((item) => item.id === order.id) : order;
      const linked = { ...order, entitlement: listed?.entitlement };
      return {
        ...order,
        entitlement: mine && user ? orderAccess(linked, mine.entitlements, user.id) : undefined,
      };
    });
  function renewalFor(order: Order) {
    const { billing_interval: interval, entitlement } = order;
    if (
      PAID_PURCHASES_PAUSED ||
      order.review_status !== "confirmed" ||
      (order.package !== "pro" && order.package !== "pro_plus") ||
      (interval !== "month" && interval !== "year") ||
      !["bank", "wallet", "instapay"].includes(order.method) ||
      !(order.final_minor > 0) ||
      order.group_id !== null ||
      order.commercial_purchase_id ||
      order.commercial_purchase ||
      !entitlement ||
      entitlement.order_id !== order.id ||
      entitlement.grant_id !== null ||
      entitlement.revoked_at !== null
    )
      return;
    return {
      interval,
      content: (
        <p>
          {w.noAutopay}{" "}
          <Link to="/pricing" search={{ locale }} className="text-foreground underline">
            {w.renew}
          </Link>
        </p>
      ),
    } as const;
  }
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["commerce-my", user?.id] });
    void qc.invalidateQueries({ queryKey: ["user-subscription"] });
    void qc.invalidateQueries({ queryKey: ["commerce-order", user?.id] });
  };
  async function run(action: string, data: unknown) {
    setBusy(true);
    setError("");
    try {
      const r = await command({ data: { action, data } });
      refresh();
      return r;
    } catch (cause) {
      if (action === "cancel_order") refresh();
      setError(
        cause instanceof Error && cause.message.includes("PACKAGE_REVIEW_CHANGED")
          ? {
              "ar-EG": "حالة الطلب اتغيّرت. راجع آخر حالة قبل ما تلغيه.",
              "ar-Gulf": "تغيّرت حالة الطلب. راجع آخر حالة قبل الإلغاء.",
              "ar-MSA": "تغيّرت حالة الطلب. راجع آخر حالة قبل الإلغاء.",
              en: "The order changed. Check its latest status before cancelling.",
            }[locale]
          : w.error,
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <h1 className="text-2xl font-bold">{w.orders}</h1>
      <div className="flex gap-3">
        <Button onClick={refresh}>{w.refresh}</Button>
        <Link to="/pricing" search={{ locale }} className="text-foreground underline">
          {w.package}
        </Link>
      </div>
      {requested && (
        <Link
          to="/payments"
          search={{ locale, order: undefined }}
          className="block text-foreground underline"
        >
          {w.all}
        </Link>
      )}
      {error && (
        <p role="alert" className="text-foreground">
          <ErrorMark />
          {error}
        </p>
      )}
      {(rows.isError || (targetOrderId && target.isError)) && (
        <div role="alert" className="space-y-2 text-foreground">
          <p>
            <ErrorMark />
            {t(
              targetOrderId && target.isError
                ? "payments.state.requestedError"
                : "payments.state.readError",
            )}
          </p>
          <Button
            variant="outline"
            onClick={() => {
              void rows.refetch();
              if (targetOrderId) void target.refetch();
            }}
          >
            {t("payments.state.retry")}
          </Button>
        </div>
      )}
      {(rows.isLoading || (targetOrderId && target.isLoading)) && (
        <p role="status">{t("payments.state.loading")}</p>
      )}
      {!requested && (
        <>
          <MailPreferences />
          <section>
            <h2 className="text-xl font-bold">{w.access}</h2>
            {rows.isSuccess && rows.data.entitlements.length === 0 && (
              <p>{t("payments.state.noEntitlements")}</p>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              {mine?.entitlements
                .filter((e) => e.user_id === user?.id)
                .map((e) => (
                  <article key={e.id} className="rounded-xl border p-4">
                    <strong>{commerceProductLabel(e.package, locale)}</strong>
                    <AccessDates access={e} locale={locale} />
                  </article>
                ))}
            </div>
          </section>
        </>
      )}
      <section className="space-y-4">
        {!requested && rows.isSuccess && rows.data.orders.length === 0 && (
          <p>{t("payments.state.noOrders")}</p>
        )}
        {(invalidOrder || (targetOrderId && target.isSuccess && !ownedTarget)) && (
          <p role="status">{t("payments.state.requestedMissing")}</p>
        )}
        {orders.map((o) => (
          <article key={o.id} className="space-y-3 break-words rounded-xl border p-4">
            <h2 className="font-bold">
              <bdi>{o.reference}</bdi> · {packageOrderName(o, locale)}
            </h2>
            <p>
              {formatAmount(o.final_minor, o.currency, locale)}
              {!o.package_summary?.refunded_minor && " · "}
              {o.package_summary?.refunded_minor
                ? null
                : o.method === "admin" && o.review_status === "confirmed"
                  ? w.complimentary
                  : o.method === "stripe" && o.review_status === "pending"
                    ? w.cardPending
                    : (w[o.review_status as "pending"] ?? o.review_status)}
            </p>
            <PackageOrderSummary order={o} locale={locale} />
            {o.entitlement && (
              <AccessDates access={o.entitlement} locale={locale} renewal={renewalFor(o)} />
            )}
            <p>{o.review_reason}</p>
            {o.commercial_purchase && (
              <p>
                {o.commercial_purchase.state === "held"
                  ? locale === "en"
                    ? "This purchase is on hold. Contact support."
                    : "تم تعليق هذا الشراء. تواصل مع الدعم."
                  : o.commercial_purchase.state === "fulfilled"
                    ? o.package === "lifetime_course"
                      ? commercialCopy(locale).lifetimeDetail
                      : commercialCopy(locale).topupDetail
                    : o.commercial_purchase.state === "expired"
                      ? w.expired
                      : w.pending}
              </p>
            )}
            {o.review_status === "confirmed" &&
              !o.entitlement &&
              !o.commercial_purchase_id &&
              !o.commercial_purchase &&
              o.group_id === null &&
              (o.package === "pro" || o.package === "pro_plus") &&
              o.billing_interval === "month" &&
              o.method !== "admin" &&
              o.final_minor > 0 &&
              rows.isSuccess && (
                <div>
                  <p>{w.subscriptionDetailsUnavailable}</p>
                  <Link
                    to="/contact"
                    search={{ locale }}
                    className="inline-flex min-h-11 items-center font-bold text-foreground underline"
                  >
                    {t("nav.contact")}
                  </Link>
                </div>
              )}
            {o.review_status === "confirmed" &&
              o.package === "kids" &&
              !o.entitlement &&
              !o.commercial_purchase_id &&
              rows.isSuccess && (
                <Link
                  to="/kids/family"
                  search={{ locale }}
                  className="block text-foreground underline"
                >
                  {w.kids}
                </Link>
              )}
            {o.review_status === "confirmed" && o.package === "academic" && (
              <Link to="/academic" search={{ locale }} className="block text-foreground underline">
                Masaarat Academic
              </Link>
            )}
            {o.review_status === "confirmed" && o.package === "technical" && (
              <Link
                to="/technical/curriculum"
                search={{ locale }}
                className="block text-foreground underline"
              >
                Masaarat TECH
              </Link>
            )}
            {isTransfer(o.method) &&
              ["awaiting_receipt", "pending", "more_info", "rejected"].includes(
                o.review_status,
              ) && (
                <>
                  {o.package === "catalogue" && Number.isFinite(Date.parse(o.expires_at)) && (
                    <p className="text-sm font-medium">
                      {t("payments.receiptDeadline")} ·{" "}
                      <CairoInstant ms={Date.parse(o.expires_at)} /> · {t("plans.catalogue.clock")}
                    </p>
                  )}
                  <p className="whitespace-pre-wrap">
                    {paymentInstructions(o.instructions_snapshot, locale)}
                  </p>
                  <TransferDestination value={o.instructions_snapshot.destination} />
                  {o.instructions_snapshot.qr_url && (
                    <img
                      src={o.instructions_snapshot.qr_url}
                      alt={`${w[o.method]} QR`}
                      className="max-h-48"
                    />
                  )}
                  <ReceiptUpload orderId={o.id} onUploaded={refresh} />
                  <Button
                    variant="outline"
                    disabled={busy || (o.package === "catalogue" && o.review_version == null)}
                    onClick={() =>
                      void run("cancel_order", {
                        id: o.id,
                        ...(o.package === "catalogue" ? { review_version: o.review_version } : {}),
                      })
                    }
                  >
                    {w.cancel}
                  </Button>
                </>
              )}
            {isTransfer(o.method) &&
              (targetOrderId ? <ReceiptList order={o} /> : <OrderReceipts id={o.id} />)}
          </article>
        ))}
      </section>
    </>
  );
}
function OrderReceipts({ id }: { id: string }) {
  const command = useServerFn(commerceCommand),
    { user } = useAuth();
  const result = useQuery({
    queryKey: ["commerce-order", user?.id, id],
    queryFn: async () =>
      (await command({ data: { action: "order", data: { id } } })) as unknown as Order,
    enabled: !!user,
  });
  if (!result.isSuccess || result.data?.id !== id || result.data.user_id !== user?.id) return null;
  return <ReceiptList order={result.data} />;
}

function ReceiptList({ order }: { order: Order }) {
  return (
    <div className="flex gap-2">
      {order.receipts
        ?.filter((receipt) => receipt.order_id === order.id)
        .map((receipt) => (
          <ReceiptView key={receipt.id} id={receipt.id} />
        ))}
    </div>
  );
}

function MailPreferences() {
  const { locale } = useLocale(),
    w = commerceCopy(locale),
    command = useServerFn(commerceCommand);
  const { user } = useAuth();
  const accessNotice = useServerFn(accessNoticeCommand);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const offers = useQuery({
    queryKey: ["access-notice-preferences", user?.id],
    enabled: !!user,
    queryFn: async () =>
      (await accessNotice({ data: { action: "preferences", data: {} } })) as unknown as {
        opted_in: boolean;
      },
  });
  const row = useQuery({
    queryKey: ["commerce-self-mail-preferences", user?.id],
    enabled: !!user,
    queryFn: async () =>
      (await command({ data: { action: "my_mail_preferences", data: {} } })) as {
        marketing_opt_out: boolean;
      },
  });
  return (
    <div id="mail-preferences">
      <label className="flex gap-2 min-h-11 items-center">
        <input
          type="checkbox"
          checked={row.data?.marketing_opt_out ?? false}
          disabled={!row.data}
          onChange={async (e) => {
            await command({
              data: {
                action: "my_mail_preferences",
                data: { marketing_opt_out: e.target.checked },
              },
            });
            await row.refetch();
            await offers.refetch();
          }}
        />
        {w.optOut}
      </label>
      <label className="flex gap-2 min-h-11 items-center">
        <input
          type="checkbox"
          checked={offers.data?.opted_in ?? false}
          disabled={!offers.data || saving}
          onChange={async (event) => {
            const opted_in = event.target.checked;
            setSaving(true);
            setFailed(false);
            try {
              await accessNotice({ data: { action: "preferences", data: { opted_in } } });
              await Promise.all([offers.refetch(), row.refetch()]);
            } catch {
              setFailed(true);
            } finally {
              setSaving(false);
            }
          }}
        />
        {locale === "en"
          ? "Email me about Masaarat offers"
          : "أوافق على استقبال عروض مسارات بالبريد"}
      </label>
      {(failed || offers.isError) && (
        <p role="alert" className="text-foreground">
          <ErrorMark />
          {locale === "en"
            ? "Could not update offer emails."
            : "تعذر تحميل أو حفظ إعداد رسائل العروض."}
        </p>
      )}
    </div>
  );
}
