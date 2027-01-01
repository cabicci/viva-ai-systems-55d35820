import { render, screen, within, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { afterEach, describe, it, expect, vi } from "vitest";
import { LocaleProvider } from "@/lib/locale/locale-context";
import { commerceCopy, formatAmount } from "@/lib/commerce/copy";
import { commandSchemas, type AdminData, type Order } from "@/lib/commerce/contracts";
import { AdminPayments } from "./AdminPayments";
import { adminPaymentsPresentation } from "@/lib/commerce/admin-payments-presentation";
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/commerce/commerce.functions", () => ({ commerceCommand: vi.fn() }));
vi.mock("./ReceiptUpload", () => ({ ReceiptUpload: () => null, ReceiptView: () => null }));
afterEach(cleanup);
const payment = "00000000-0000-4000-8000-000000000001",
  order = "00000000-0000-4000-8000-000000000002";
const empty: AdminData = {
  groups: [],
  invitations: [],
  orders: [],
  payments: [],
  grants: [],
  offers: [],
  refunds: [],
  allocations: [],
  methods: [],
  entitlements: [],
};
const sample: AdminData = {
  ...empty,
  payments: [
    {
      id: payment,
      amount_minor: 40000,
      currency: "EGP",
      method: "instapay",
      transaction_reference: "SYNTHETIC-TRANSFER",
    },
  ],
  allocations: [{ payment_id: payment, order_id: order, amount_minor: 33800 }],
  orders: [{ id: order, reference: "SYNTHETIC-PAID-ORDER" } as Order],
};
function setup(locale: "en" | "ar-EG" | "ar-MSA" | "ar-Gulf" = "en", data = sample, busy = false) {
  const run = vi.fn().mockResolvedValue({ ok: true });
  const view = (current: AdminData, b = busy) => (
    <LocaleProvider initialLocale={locale}>
      <AdminPayments data={current} orders={[]} access={[]} run={run} busy={b} />
    </LocaleProvider>
  );
  const rendered = render(view(data)),
    w = commerceCopy(locale),
    p = adminPaymentsPresentation(locale);
  fireEvent.click(
    within(screen.getByRole("navigation", { name: p.tasks })).getByRole("button", {
      name: p.refund,
    }),
  );
  const form = within(screen.getByRole("button", { name: w.refund }).closest("form")!);
  function fill(target = `${payment}:unallocated`, amount = "62") {
    fireEvent.change(form.getByLabelText(w.payments), { target: { value: target } });
    const currency = data.payments.find((p) => p.id === target.split(":")[0])!.currency;
    fireEvent.change(form.getByLabelText(`${w.amount} (${currency})`), {
      target: { value: amount },
    });
    fireEvent.change(form.getByLabelText(w.transaction), { target: { value: "SYNTHETIC-REFUND" } });
    fireEvent.change(form.getByLabelText(w.reason), {
      target: { value: "Synthetic external return" },
    });
    fireEvent.click(form.getByLabelText(w.funds));
  }
  async function saved() {
    expect(await form.findByRole("status")).toHaveTextContent(w.saved);
    await waitFor(() => expect(form.getByLabelText(w.payments)).toBeEnabled());
  }
  return {
    run,
    w,
    form,
    fill,
    saved,
    rerender: (next: AdminData, b = busy) => rendered.rerender(view(next, b)),
  };
}
describe("administrator records only the remaining unallocated refund", () => {
  it.each(["en", "ar-EG", "ar-MSA", "ar-Gulf"] as const)(
    "offers localized unallocated funds and preserves the paid order in %s",
    async (locale) => {
      const { run, w, form, fill, saved } = setup(locale);
      const option = form.getByRole("option", {
        name: `SYNTHETIC-TRANSFER · ${w.remaining} · ${formatAmount(6200, "EGP", locale)}`,
      });
      expect(option).toHaveValue(`${payment}:unallocated`);
      fill();
      expect(form.queryByLabelText(w.refundAccess)).toBeNull();
      fireEvent.click(form.getByRole("button", { name: w.refund }));
      expect(run).toHaveBeenCalledTimes(1);
      const payload = run.mock.calls[0]![1];
      expect(run.mock.calls[0]![0]).toBe("refund");
      expect(commandSchemas.refund.safeParse(payload).success).toBe(true);
      expect(payload).toMatchObject({
        payment_id: payment,
        order_id: undefined,
        amount_minor: 6200,
        revoke_access: false,
        funds_verified: true,
      });
      await saved();
    },
  );
  it("deducts cumulative unallocated returns, blocks an over-cap amount and suppresses exhausted choices", async () => {
    const data = {
      ...sample,
      refunds: [{ id: "refund1", payment_id: payment, order_id: null, amount_minor: 2000 }],
    };
    const { run, w, form, fill, saved, rerender } = setup("en", data);
    fill(undefined, "42.01");
    expect(form.getByRole("button", { name: w.refund })).toBeDisabled();
    fireEvent.submit(form.getByRole("button", { name: w.refund }).closest("form")!);
    expect(run).not.toHaveBeenCalled();
    fireEvent.change(form.getByLabelText(`${w.amount} (EGP)`), { target: { value: "42" } });
    fireEvent.click(form.getByRole("button", { name: w.refund }));
    expect(run.mock.calls[0]![1]).toMatchObject({ amount_minor: 4200 });
    await saved();
    rerender({
      ...data,
      refunds: [
        ...data.refunds,
        { id: "refund2", payment_id: payment, order_id: null, amount_minor: 4200 },
      ],
    });
    expect(form.getByLabelText(w.payments)).toBeEnabled();
    expect(form.queryByRole("option", { name: /Unallocated funds/ })).toBeNull();
    expect(form.getByRole("button", { name: w.refund })).toBeDisabled();
    fireEvent.submit(form.getByRole("button", { name: w.refund }).closest("form")!);
    expect(run).toHaveBeenCalledTimes(1);
  });
  it("keeps allocated refunds separate and cannot carry their revocation flag into unallocated funds", async () => {
    const { run, w, form, fill, saved } = setup();
    fill(`${payment}:${order}`, "10");
    fireEvent.click(form.getByLabelText(w.refundAccess));
    fireEvent.click(form.getByRole("button", { name: w.refund }));
    expect(run.mock.calls[0]![1]).toMatchObject({
      order_id: order,
      revoke_access: true,
      amount_minor: 1000,
    });
    await saved();
    fireEvent.change(form.getByLabelText(w.payments), {
      target: { value: `${payment}:unallocated` },
    });
    expect(form.queryByLabelText(w.refundAccess)).toBeNull();
    expect(form.getByRole("button", { name: w.refund })).toBeDisabled();
    fireEvent.click(form.getByLabelText(w.funds));
    fireEvent.click(form.getByRole("button", { name: w.refund }));
    expect(run.mock.calls[1]![1]).toMatchObject({ order_id: undefined, revoke_access: false });
    await saved();
  });
  it("preserves the same request key for an uncertain retry and never allocates again", async () => {
    const { run, w, form, fill } = setup();
    run.mockResolvedValue(undefined);
    fill();
    fireEvent.click(form.getByRole("button", { name: w.refund }));
    fireEvent.click(form.getByRole("button", { name: w.refund }));
    expect(run).toHaveBeenCalledTimes(1);
    expect(await form.findByRole("alert")).toHaveTextContent(
      adminPaymentsPresentation("en").savedInputs,
    );
    await waitFor(() => expect(form.getByRole("button", { name: w.refund })).toBeEnabled());
    fireEvent.click(form.getByRole("button", { name: w.refund }));
    expect(await form.findByRole("alert")).toHaveTextContent(
      adminPaymentsPresentation("en").savedInputs,
    );
    await waitFor(() => expect(form.getByRole("button", { name: w.refund })).toBeEnabled());
    expect(run).toHaveBeenCalledTimes(2);
    expect(run.mock.calls[1]).toEqual(run.mock.calls[0]);
    expect(run.mock.calls.every((call) => call[0] === "refund")).toBe(true);
  });
  it("shows exact USD cents independently and refuses busy or unverified submissions", async () => {
    const data = {
      ...empty,
      payments: [{ ...sample.payments[0], currency: "USD", amount_minor: 699 }],
    };
    const { run, w, form, fill, saved, rerender } = setup("en", data);
    fill(undefined, "6.99");
    expect(form.getByRole("option", { name: /Unallocated funds/ })).toHaveTextContent(
      formatAmount(699, "USD", "en"),
    );
    rerender(data, true);
    fireEvent.submit(form.getByRole("button", { name: w.refund }).closest("form")!);
    expect(run).not.toHaveBeenCalled();
    rerender(data, false);
    fireEvent.click(form.getByLabelText(w.funds));
    fireEvent.submit(form.getByRole("button", { name: w.refund }).closest("form")!);
    expect(run).not.toHaveBeenCalled();
    fireEvent.click(form.getByLabelText(w.funds));
    fireEvent.click(form.getByRole("button", { name: w.refund }));
    expect(run.mock.calls[0]![1]).toMatchObject({ amount_minor: 699, revoke_access: false });
    await saved();
  });
});

describe("general catalogue refunds use the whole order balance", () => {
  const second = "00000000-0000-4000-8000-000000000003";
  const key = payment + ":" + order;
  function split(previous = 0, total = 50000): AdminData {
    return {
      ...empty,
      orders: [
        {
          ...sample.orders[0],
          currency: "EGP",
          package: "catalogue",
          review_status: "confirmed",
          final_minor: total,
          review_version: 3,
          package_summary: {
            items: [],
            paid_minor: 50000,
            refunded_minor: previous,
            net_minor: 50000 - previous,
          },
        },
      ],
      payments: [
        { ...sample.payments[0], amount_minor: 30000 },
        {
          ...sample.payments[0],
          id: second,
          amount_minor: 20000,
          transaction_reference: "SYNTHETIC-PART2",
        },
      ],
      allocations: [
        { payment_id: payment, order_id: order, amount_minor: 30000 },
        { payment_id: second, order_id: order, amount_minor: 20000 },
      ],
      refunds: previous
        ? [{ id: "recorded", payment_id: second, order_id: order, amount_minor: previous }]
        : [],
    };
  }
  it.each(["en", "ar-EG", "ar-MSA", "ar-Gulf"] as const)(
    "distinguishes a paid allocation from a complete order refund in %s",
    async (locale) => {
      const p = adminPaymentsPresentation(locale);
      const { run, w, form, fill, saved } = setup(locale, split());
      fill(key, "300");
      expect(form.getByText(p.refundPart)).toBeInTheDocument();
      expect(form.queryByLabelText(w.refundAccess)).toBeNull();
      expect(form.queryByText(p.refundWhole)).toBeNull();
      fireEvent.click(form.getByRole("button", { name: w.refund }));
      expect(run.mock.calls[0]![1]).toMatchObject({
        order_id: order,
        payment_id: payment,
        amount_minor: 30000,
        revoke_access: false,
      });
      expect(run.mock.calls[0]![1]).not.toHaveProperty("package_return_line");
      await saved();
    },
  );
  it("rechecks the impact when another payment is returned or the amount is edited", async () => {
    const p = adminPaymentsPresentation("en");
    const { w, form, fill, rerender, run, saved } = setup("en", split());
    fill(key, "300");
    const submit = form.getByRole("button", { name: w.refund });
    expect(submit).toBeEnabled();
    rerender(split(20000));
    expect(form.getByText(p.refundWhole)).toBeInTheDocument();
    expect(
      form.getByText(formatAmount(50000, "EGP", "en"), { normalizer: (value) => value }),
    ).toBeInTheDocument();
    expect(form.getByLabelText(w.funds)).not.toBeChecked();
    fireEvent.submit(submit.closest("form")!);
    expect(run).not.toHaveBeenCalled();
    fireEvent.click(form.getByLabelText(w.funds));
    fireEvent.change(form.getByLabelText(w.amount + " (EGP)"), { target: { value: "299.99" } });
    expect(form.getByText(p.refundPart)).toBeInTheDocument();
    expect(submit).toBeDisabled();
    fireEvent.click(form.getByLabelText(w.funds));
    fireEvent.click(submit);
    expect(run.mock.calls[0]![1]).toMatchObject({ amount_minor: 29999, revoke_access: false });
    await saved();
  });
  it("discards earlier verification even if the original amount or transfer reference returns", () => {
    const { w, form, fill, rerender } = setup("en", split());
    fill(key, "300");
    const funds = form.getByLabelText(w.funds);
    const value = form.getByLabelText(w.amount + " (EGP)");
    fireEvent.change(value, { target: { value: "20" } });
    fireEvent.change(value, { target: { value: "300" } });
    expect(funds).not.toBeChecked();
    fireEvent.click(funds);
    rerender({
      ...split(),
      payments: [
        { ...split().payments[0], transaction_reference: "NEW-TRANSFER" },
        split().payments[1],
      ],
    });
    rerender(split());
    expect(funds).not.toBeChecked();
    fireEvent.click(funds);
    rerender({ ...split(), orders: [{ ...split().orders[0], reference: "NEW-ORDER" }] });
    expect(funds).not.toBeChecked();
  });
  it("does not promise cancellation for a fully returned partial payment", () => {
    const { form, fill } = setup("en", split(20000, 70000));
    fill(key, "300");
    expect(form.getByText(adminPaymentsPresentation("en").refundUnderpaid)).toBeInTheDocument();
  });
  it("does not submit when a record is missing, stale or in another currency", () => {
    const { form, fill, w, rerender, run } = setup("en", split());
    fill(key, "300");
    const submit = form.getByRole("button", { name: w.refund });
    for (const data of [
      { ...split(), orders: [] },
      { ...split(), payments: [split().payments[0], { ...split().payments[1], currency: "USD" }] },
      { ...split(), refunds: split(100).refunds },
      { ...split(), orders: [{ ...split().orders[0], currency: "USD" }] },
    ]) {
      rerender(data);
      expect(submit).toBeDisabled();
      expect(form.queryByLabelText(w.refundAccess)).toBeNull();
      expect(form.getByRole("alert")).toHaveTextContent(
        adminPaymentsPresentation("en").refundRefresh,
      );
      fireEvent.submit(submit.closest("form")!);
    }
    expect(run).not.toHaveBeenCalled();
  });

  const lineId = "00000000-0000-4000-8000-000000000004";
  function bundle(mode: "choose" | "line" | "general" = "choose", same = false): AdminData {
    const mock = split(mode === "choose" ? 0 : 5000);
    const ordered = mock.orders[0];
    ordered.method = "instapay";
    ordered.package_summary!.items = ["AI", same ? "AI" : "Business"].map((name) => ({
      name,
      names: {},
      term: "month",
      cancelled: false,
    }));
    ordered.package_refund = {
      mode,
      lines: [
        {
          id: lineId,
          name: "AI",
          term: "month",
          price_minor: 18000,
          returned_minor: mode === "line" ? 5000 : 0,
        },
        {
          id: "00000000-0000-4000-8000-000000000005",
          name: same ? "AI" : "Business",
          term: "month",
          price_minor: 32000,
          returned_minor: 0,
        },
      ],
    };
    return mock;
  }
  it.each(["en", "ar-EG", "ar-MSA", "ar-Gulf"] as const)(
    "requires an explicit target, then records just the selected discounted line in %s",
    async (locale) => {
      const { w, form, run, fill, saved } = setup(locale, bundle());
      const p = adminPaymentsPresentation(locale);
      fill(key, "180");
      const submit = form.getByRole("button", { name: w.refund });
      expect(submit).toBeDisabled();
      const select = form.getByLabelText(p.refundScope);
      expect(form.getByRole("option", { name: p.refundGeneral })).toBeInTheDocument();
      fireEvent.change(select, { target: { value: lineId } });
      expect(form.getByText(p.refundOne)).toBeInTheDocument();
      expect(form.queryByLabelText(w.refundAccess)).toBeNull();
      expect(submit).toBeDisabled();
      fireEvent.click(form.getByLabelText(w.funds));
      fireEvent.click(submit);
      expect(run).toHaveBeenCalledTimes(1);
      expect(commandSchemas.refund.parse(run.mock.calls[0]![1])).toMatchObject({
        order_id: order,
        amount_minor: 18000,
        package_return_line: lineId,
        revoke_access: true,
      });
      await saved();
    },
  );
  it("caps each line after earlier returns and excludes general refunds once a line is used", () => {
    const { w, form, fill } = setup("en", bundle("line"));
    const p = adminPaymentsPresentation("en");
    fill(key, "130.01");
    expect(form.queryByRole("option", { name: p.refundGeneral })).toBeNull();
    fireEvent.change(form.getByLabelText(p.refundScope), { target: { value: lineId } });
    fireEvent.click(form.getByLabelText(w.funds));
    expect(form.getByRole("button", { name: w.refund })).toBeDisabled();
    fireEvent.change(form.getByLabelText(w.amount + " (EGP)"), { target: { value: "129" } });
    expect(form.getByText(p.refundPart)).toBeInTheDocument();
    fireEvent.change(form.getByLabelText(w.amount + " (EGP)"), { target: { value: "130" } });
    expect(form.getByText(p.refundOne)).toBeInTheDocument();
  });
  it("prevents switching a general return to a package line", async () => {
    const { w, form, fill, run, saved } = setup("en", bundle("general"));
    fill(key, "50");
    expect(form.queryByLabelText(adminPaymentsPresentation("en").refundScope)).toBeNull();
    fireEvent.click(form.getByRole("button", { name: w.refund }));
    expect(run.mock.calls[0]![1]).not.toHaveProperty("package_return_line");
    await saved();
  });
  it("does not let an administrator guess between identical package labels", () => {
    const data = bundle("choose", true);
    data.orders[0].package_summary!.items.push({
      name: "Business",
      names: {},
      term: "month",
      cancelled: false,
    });
    data.orders[0].package_refund!.lines[1].price_minor = 20000;
    data.orders[0].package_refund!.lines.push({
      id: "00000000-0000-4000-8000-000000000006",
      name: "Business",
      term: "month",
      price_minor: 12000,
      returned_minor: 0,
    });
    const { w, form, fill } = setup("en", data);
    const p = adminPaymentsPresentation("en");
    fill(key, "180");
    expect(form.getByText(p.refundAmbiguous)).toBeInTheDocument();
    expect(within(form.getByLabelText(p.refundScope)).getAllByRole("option")).toHaveLength(2);
    expect(form.getByRole("button", { name: w.refund })).toBeDisabled();
  });
});
