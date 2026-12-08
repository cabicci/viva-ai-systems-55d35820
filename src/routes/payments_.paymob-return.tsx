import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { lastPaymobStatus } from "@/lib/billing/paymob/client";
import { paymobCopy } from "@/lib/billing/paymob/copy";
import type { PaymobStatus } from "@/lib/billing/paymob/contracts";
import { useLocale } from "@/lib/locale/locale-context";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/payments_/paymob-return")({
  head: () => ({
    meta: [
      { title: "Payment status — Masaarat" },
      { name: "robots", content: "noindex,nofollow" },
      { name: "referrer", content: "no-referrer" },
    ],
  }),
  component: PaymobReturn,
});
function PaymobReturn() {
  const { locale } = useLocale();
  const w = paymobCopy(locale);
  const [status, setStatus] = useState<PaymobStatus | null>(null);
  const [busy, setBusy] = useState(true);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setBusy(true);
    // The provider's query string is deliberately not payment evidence.
    void lastPaymobStatus()
      .then((result) => {
        if (active) setStatus(result);
      })
      .catch(() => {
        if (active) setStatus(null);
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [revision]);
  const message = !status
    ? w.noOrder
    : status.state === "paid"
      ? w.paid
      : status.state === "held" || status.state === "ambiguous"
        ? w.review
        : status.state === "failed"
          ? w.failed
          : w.pending;
  return (
    <main className="container max-w-xl space-y-6 py-16">
      <h1 className="text-2xl font-bold">{w.title}</h1>
      <p role="status" aria-live="polite">
        {busy ? w.pending : message}
      </p>
      {status && (
        <p>
          <bdi>{status.reference}</bdi>
        </p>
      )}
      <Button disabled={busy} onClick={() => setRevision((r) => r + 1)}>
        {w.refresh}
      </Button>
      <Link className="block text-primary underline" to="/payments" search={{ locale }}>
        {w.orders}
      </Link>
    </main>
  );
}
