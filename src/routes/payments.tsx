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
  accessState,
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
import { RedeemOffer } from "@/components/commerce/RedeemOffer";
import { ReceiptUpload, ReceiptView } from "@/components/commerce/ReceiptUpload";
import { useUiString } from "@/lib/locale/use-ui-strings";
import { paymobCopy, paymobStateMessage } from "@/lib/billing/paymob/copy";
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
  validateSearch: parsePaymentSearch,
  beforeLoad: ({ search }) => guardPaymentLink(requireAuthBeforeLoad, search.order, "customer"),
  component: PaymentRoute,
});
function PaymentRoute() {
  const { order } = Route.useSearch();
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
        <AuthSessionGate loginSearch={order ? { order, paymentView: "customer" } : undefined}>
          <Payments />
        </AuthSessionGate>
      </main>
    </div>
  );
}
function Payments() {
  const t = useUiString();
  const { order: targetOrderId } = Route.useSearch();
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
    enabled: !!user,
  });
  const target = useQuery({
    queryKey: ["commerce-order", user?.id, targetOrderId],
    queryFn: async () =>
      (await command({
        data: { action: "order", data: { id: targetOrderId } },
      })) as unknown as Order,
    enabled: !!user && !!targetOrderId,
  });
  const orders = targetOrderId
    ? target.data
      ? [
          {
            ...target.data,
            entitlement: rows.data?.entitlements.find((e) => e.order_id === targetOrderId),
          },
        ]
      : []
    : rows.data?.orders;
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
    } catch {
      setError(w.error);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <h1 className="text-2xl font-bold">{w.orders}</h1>
      <div className="flex gap-3">
        <Button onClick={refresh}>{w.refresh}</Button>
        <Link to="/pricing" search={{ locale }} className="text-primary underline">
          {w.package}
        </Link>
      </div>
      {targetOrderId && (
        <Link
          to="/payments"
          search={{ locale, order: undefined }}
          className="block text-primary underline"
        >
          {w.all}
        </Link>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {(rows.isError || (targetOrderId && target.isError)) && (
        <div role="alert" className="space-y-2 text-destructive">
          <p>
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
      {!targetOrderId && (
        <>
          <RedeemOffer />
          <MailPreferences />
          <section>
            <h2 className="text-xl font-bold">{w.access}</h2>
            {rows.isSuccess && rows.data.entitlements.length === 0 && (
              <p>{t("payments.state.noEntitlements")}</p>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              {rows.data?.entitlements.map((e) => (
                <article key={e.id} className="rounded-xl border p-4">
                  <strong>{e.package}</strong>
                  <p>{w[accessState(e)]}</p>
                  <p>
                    {new Date(e.starts_at).toLocaleDateString()} —{" "}
                    {new Date(e.ends_at).toLocaleDateString()}
                  </p>
                </article>
              ))}
            </div>
          </section>
        </>
      )}
      <section className="space-y-4">
        {!targetOrderId && rows.isSuccess && rows.data.orders.length === 0 && (
          <p>{t("payments.state.noOrders")}</p>
        )}
        {targetOrderId && target.isSuccess && !target.data && (
          <p role="status">{t("payments.state.requestedMissing")}</p>
        )}
        {orders?.map((o) => (
          <article key={o.id} className="rounded-xl border p-4 space-y-3">
            <h2 className="font-bold">
              <bdi>{o.reference}</bdi> · {commerceProductLabel(o.package, locale)}
            </h2>
            <p>
              {formatAmount(o.final_minor, o.currency, locale)} ·{" "}
              {o.method === "paymob"
                ? paymobStateMessage(locale, o.paymob_state)
                : o.method === "admin" && o.review_status === "confirmed"
                  ? w.complimentary
                  : (w[o.review_status as "pending"] ?? o.review_status)}
            </p>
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
              rows.isSuccess && (
                <p>
                  {w.paidWait}
                  {o.package === "kids" && (
                    <Link to="/kids/family" search={{ locale }} className="block underline">
                      {w.kids}
                    </Link>
                  )}
                </p>
              )}
            {o.review_status === "confirmed" && o.package === "academic" && (
              <Link to="/academic" search={{ locale }} className="block underline">
                Masaarat Academic
              </Link>
            )}
            {o.review_status === "confirmed" && o.package === "technical" && (
              <Link to="/technical/curriculum" search={{ locale }} className="block underline">
                Masaarat TECH
              </Link>
            )}
            {o.method === "paymob" && <p>{paymobCopy(locale).method}</p>}
            {o.method !== "paymob" &&
              ["awaiting_receipt", "pending", "more_info", "rejected"].includes(
                o.review_status,
              ) && (
                <>
                  <p className="whitespace-pre-wrap">
                    {paymentInstructions(o.instructions_snapshot, locale)}
                  </p>
                  <bdi className="break-all">{o.instructions_snapshot.destination}</bdi>
                  {o.instructions_snapshot.qr_url && (
                    <img
                      src={o.instructions_snapshot.qr_url}
                      alt={`${w.instapay} QR`}
                      className="max-h-48"
                    />
                  )}
                  <ReceiptUpload orderId={o.id} onUploaded={refresh} />
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => void run("cancel_order", { id: o.id })}
                  >
                    {w.cancel}
                  </Button>
                </>
              )}
            {o.method !== "paymob" && <OrderReceipts id={o.id} />}
            {o.review_status === "confirmed" && !o.commercial_purchase_id && (
              <p>
                {w.noAutopay}{" "}
                <Link to="/pricing" search={{ locale }} className="underline">
                  {w.renew}
                </Link>
              </p>
            )}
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
  return (
    <div className="flex gap-2">
      {result.data?.receipts?.map((r) => (
        <ReceiptView key={r.id} id={r.id} />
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
        <p role="alert">
          {locale === "en"
            ? "Could not update offer emails."
            : "تعذر تحميل أو حفظ إعداد رسائل العروض."}
        </p>
      )}
    </div>
  );
}
