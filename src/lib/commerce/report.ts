import type { AdminData } from "./contracts";
import { exportCsv } from "./imports";
import { accessState } from "./copy";

const columns = [
  "package",
  "status",
  "amount_minor",
  "currency",
  "source_id",
  "group_id",
  "starts_at",
  "ends_at",
  "reference",
] as const;

function row(
  record: string,
  id: string,
  fields: Partial<Record<(typeof columns)[number], string | number | null>>,
) {
  return [record, id, ...columns.map((column) => fields[column] ?? "")];
}

/** Export commercial references only. Allocations are included in gross payments. */
export function exportCommerce(data: AdminData): string {
  const currencies = new Map(data.payments.map((payment) => [payment.id, payment.currency]));
  return exportCsv(
    ["record", "id", ...columns],
    [
      ...data.orders.map((o) =>
        row("order", o.id, {
          package: o.package,
          status: o.review_status,
          amount_minor: o.final_minor,
          currency: o.currency,
          group_id: o.group_id,
          ends_at: o.expires_at,
          reference: o.reference,
        }),
      ),
      ...data.payments.map((p) =>
        row("payment", p.id, {
          status: "confirmed",
          amount_minor: p.amount_minor,
          currency: p.currency,
          group_id: p.group_id,
          reference: p.transaction_reference,
        }),
      ),
      ...data.allocations.map((a) =>
        row("allocation", a.order_id, {
          status: "allocated",
          amount_minor: a.amount_minor,
          currency: currencies.get(a.payment_id),
          source_id: a.payment_id,
        }),
      ),
      ...data.refunds.map((r) =>
        row("refund", r.id, {
          status: "recorded",
          amount_minor: r.amount_minor,
          currency: currencies.get(r.payment_id),
          source_id: r.payment_id,
          reference: r.order_id,
        }),
      ),
      ...data.grants.map((g) =>
        row("complimentary_grant", g.id, {
          package: g.package,
          amount_minor: 0,
          source_id: g.invitation_id,
        }),
      ),
      ...data.entitlements.map((e) =>
        row("access", e.id, {
          package: e.package,
          status: accessState(e),
          source_id: e.order_id ?? e.grant_id,
          starts_at: e.starts_at,
          ends_at: e.ends_at,
        }),
      ),
      ...data.invitations.map((i) =>
        row("invitation", i.id, {
          package: i.package,
          status: i.revoked_at ? "revoked" : i.accepted_at ? "accepted" : "pending",
          source_id: i.order_id,
          group_id: i.group_id,
          ends_at: i.deadline,
        }),
      ),
      ...data.offers.map((o) =>
        row("offer", o.id, {
          package: o.package,
          status: o.enabled ? "enabled" : "disabled",
          ends_at: o.valid_until,
        }),
      ),
      ...(data.audit ?? []).map((a) =>
        row("audit", a.id, {
          status: a.action,
          starts_at: a.created_at,
        }),
      ),
    ],
  );
}
