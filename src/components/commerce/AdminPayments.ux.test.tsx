import React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render, screen, within, fireEvent, cleanup, act } from "@testing-library/react";
import type { AdminData, Order, Entitlement } from "@/lib/commerce/contracts";
import type { SupportedLocale } from "@/lib/locale/types";
import { commerceCopy, formatAmount } from "@/lib/commerce/copy";
import {
  adminPaymentsPresentation,
  type AdminPaymentTask,
} from "@/lib/commerce/admin-payments-presentation";

const h = vi.hoisted(() => ({
  locale: "en" as SupportedLocale,
  pending: false,
  error: null as unknown,
  refetch: vi.fn(),
  command: vi.fn(),
  detail: { receipts: [] } as unknown,
}));
vi.mock("@/lib/locale/locale-context", () => ({ useLocale: () => ({ locale: h.locale }) }));
vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({
    data: h.detail,
    isPending: h.pending,
    isFetching: false,
    error: h.error,
    refetch: h.refetch,
  }),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: () => h.command }));
vi.mock("@/lib/commerce/commerce.functions", () => ({
  commerceCommand: () => {
    throw Error("REAL_SERVER_FORBIDDEN");
  },
}));
vi.mock("@/components/ui/button", () => ({
  Button: ({ variant, ...props }: any) => <button {...props} />,
}));
vi.mock("./ReceiptUpload", () => ({
  ReceiptUpload: () => <div>Receipt upload boundary</div>,
  ReceiptView: () => <div>Receipt view boundary</div>,
}));
import { AdminPayments } from "./AdminPayments";

const empty = (): AdminData => ({
  groups: [],
  orders: [],
  invitations: [],
  payments: [],
  entitlements: [],
  offers: [],
  grants: [],
  refunds: [],
  allocations: [],
  methods: [],
});
const order = (id = "order-a", override: Partial<Order> = {}): Order => ({
  id,
  reference: `REF-${id}`,
  user_id: "synthetic-user",
  recipient_email: `${id}@example.test`,
  package: "pro",
  billing_interval: "month",
  review_status: "pending",
  method: "bank",
  group_id: null,
  original_minor: 10000,
  final_minor: 10000,
  currency: "EGP",
  expires_at: "2099-01-01T00:00:00Z",
  instructions_snapshot: {
    code: "bank",
    enabled: true,
    instructions: "Synthetic only",
    destination: "Synthetic",
    currencies: ["EGP"],
  },
  ...override,
});
const entitlement = (id: string): Entitlement => ({
  id,
  user_id: "synthetic-user",
  package: "pro",
  order_id: "order-a",
  grant_id: null,
  starts_at: "2020-01-01T00:00:00Z",
  ends_at: "2099-01-01T00:00:00Z",
  revoked_at: null,
});
beforeEach(() => {
  vi.clearAllMocks();
  h.locale = "en";
  h.pending = false;
  h.error = null;
  h.detail = { receipts: [] };
});
afterEach(cleanup);
function setup(
  data = { ...empty(), orders: [order()] },
  options: { orders?: Order[]; access?: Entitlement[]; initial?: string; busy?: boolean } = {},
) {
  const run = vi
    .fn<(action: string, data: unknown) => Promise<unknown>>()
    .mockResolvedValue({ ok: true });
  const view = (busy = options.busy ?? false, balancesUnavailable = false) => (
    <AdminPayments
      data={data}
      orders={options.orders ?? data.orders}
      access={options.access ?? data.entitlements}
      initialOrderId={options.initial}
      run={run}
      busy={busy}
      balancesUnavailable={balancesUnavailable}
    />
  );
  const rendered = render(view());
  const p = adminPaymentsPresentation(h.locale),
    w = commerceCopy(h.locale);
  const choose = (task: AdminPaymentTask) =>
    fireEvent.click(
      within(screen.getByRole("navigation", { name: p.tasks })).getByRole("button", {
        name: p[task],
      }),
    );
  const section = (task: AdminPaymentTask) => within(screen.getByRole("region", { name: p[task] }));
  return {
    run,
    p,
    w,
    choose,
    section,
    rerender: (busy: boolean, unavailable = false) => rendered.rerender(view(busy, unavailable)),
  };
}
const input = (scope: ReturnType<typeof within>, label: string, value: string) =>
  fireEvent.change(scope.getByLabelText(label), { target: { value } });
async function submit(scope: ReturnType<typeof within>) {
  await act(async () =>
    fireEvent.submit(
      scope
        .getAllByRole("button")
        .find((b: HTMLElement) => b.getAttribute("type") === "submit")!
        .closest("form")!,
    ),
  );
}
function paymentInputs(s: ReturnType<typeof setup>, verify = true) {
  s.choose("record");
  const form = s.section("record");
  input(form, `${s.w.received} (EGP)`, "100");
  input(form, s.w.transaction, "TRANSFER-100");
  input(form, s.w.receivedAt, "2026-11-05T10:00");
  if (verify) fireEvent.click(form.getByLabelText(s.w.funds));
  return form;
}

it.each(["en", "ar-EG", "ar-MSA", "ar-Gulf"] as const)(
  "separates the actual task views and explains empty results in %s",
  (locale) => {
    h.locale = locale;
    const s = setup(empty());
    const nav = screen.getByRole("navigation", { name: s.p.tasks });
    expect(nav.querySelectorAll("button")).toHaveLength(4);
    expect(nav.closest("[dir]")?.getAttribute("dir")).toBe(locale === "en" ? "ltr" : "rtl");
    expect(s.section("review").getByText(s.p.noOrders)).toBeTruthy();
    expect(screen.queryByRole("region", { name: s.p.refund })).toBeNull();
    s.choose("record");
    expect(s.section("record").getByText(s.p.noEligible)).toBeTruthy();
    s.choose("access");
    expect(s.section("access").getByText(s.p.noAccess)).toBeTruthy();
    s.choose("refund");
    expect(s.section("refund").getByText(s.p.noRefunds)).toBeTruthy();
    expect(s.run).not.toHaveBeenCalled();
    expect(h.command).not.toHaveBeenCalled();
  },
);
it.each(["en", "ar-EG", "ar-MSA", "ar-Gulf"] as const)(
  "keeps both access records and hides retired tiers in %s",
  async (locale) => {
    h.locale = locale;
    const rows: Entitlement[] = [
      entitlement("access-a"),
      { ...entitlement("access-b"), package: "pro_plus" },
    ];
    const s = setup({ ...empty(), entitlements: rows });
    s.choose("access");
    const records = s.section("access").getAllByRole("article");
    expect(records).toHaveLength(2);
    for (const row of records) {
      expect(row.textContent).toContain(
        locale === "en" ? "AI subscription" : "اشتراك الذكاء الاصطناعي",
      );
      expect(row.textContent).not.toMatch(/\bpro(?:_plus)?\b/i);
      expect(row.textContent).toContain("2020-01-01 — 2099-01-01");
      expect(within(row).getByRole("button", { name: s.w.revoke })).toBeTruthy();
    }
    expect(within(records[0]).getByText("access-a")).toBeTruthy();
    const second = within(records[1]);
    expect(second.getByText("access-b")).toBeTruthy();
    expect(s.run).not.toHaveBeenCalled();
    input(second, s.w.reason, "Check the selected record");
    await act(async () => fireEvent.click(second.getByRole("button", { name: s.w.revoke })));
    expect(s.run).toHaveBeenCalledTimes(1);
    expect(s.run).toHaveBeenCalledWith(
      "manage_access",
      expect.objectContaining({ id: "access-b", operation: "revoke" }),
    );
  },
);
it("uses the supplied filtered orders/access and preserves the initial order selection in its summary", () => {
  const a = order(),
    b = order("hidden-order"),
    first = entitlement("shown-access"),
    other = entitlement("hidden-access");
  const s = setup(
    { ...empty(), orders: [a, b], entitlements: [first, other] },
    { orders: [a], access: [first], initial: a.id },
  );
  expect(s.section("review").getByText(a.reference)).toBeTruthy();
  expect(s.section("review").queryByText(b.reference)).toBeNull();
  s.choose("record");
  const summary = s.section("record").getByRole("region", { name: s.p.selection });
  expect(summary.textContent).toContain(a.reference);
  expect(summary.textContent).toContain(a.recipient_email);
  s.choose("access");
  expect(s.section("access").getAllByRole("article")).toHaveLength(1);
  expect(s.run).not.toHaveBeenCalled();
});
it.each(["pending", "confirmed"])(
  "keeps %s card payments out of manual receipt and allocation controls",
  (review_status) => {
    const card = order("online", { method: "stripe", package: "catalogue", review_status });
    const s = setup({ ...empty(), orders: [card] }, { initial: card.id });
    const review = s.section("review");
    expect(review.getByText(card.reference)).toBeTruthy();
    expect(!!review.queryByText(s.w.cardPending)).toBe(review_status === "pending");
    expect(review.queryByText("Receipt upload boundary")).toBeNull();
    expect(review.queryByText(s.p.receiptEmpty)).toBeNull();
    expect(review.queryByText(s.w.reject)).toBeNull();
    s.choose("record");
    expect(s.section("record").getByText(s.p.noSelection)).toBeTruthy();
    expect(s.section("record").getByText(s.p.noEligible)).toBeTruthy();
    expect(s.run).not.toHaveBeenCalled();
  },
);

it("shows pending/failed receipt reads separately and retries without a financial command", () => {
  h.pending = true;
  h.detail = undefined;
  const s = setup();
  expect(s.section("review").getByText(s.p.receiptLoading)).toBeTruthy();
  h.pending = false;
  h.error = new Error("synthetic read failure");
  s.rerender(false);
  expect(s.section("review").getByRole("alert").textContent).toContain(s.p.receiptFailed);
  fireEvent.click(s.section("review").getByRole("button", { name: s.p.retry }));
  expect(h.refetch).toHaveBeenCalledTimes(1);
  expect(s.run).not.toHaveBeenCalled();
});
it("keeps confirmation inputs and the exact request key through a failed result and task switching", async () => {
  const s = setup(undefined, { initial: "order-a" });
  s.run.mockResolvedValueOnce(undefined);
  let form = paymentInputs(s);
  await submit(form);
  expect(form.getByRole("alert").textContent).toBe(s.p.savedInputs);
  const first = s.run.mock.calls[0];
  expect(first[0]).toBe("confirm");
  expect(first[1]).toEqual({
    key: expect.any(String),
    method: "bank",
    currency: "EGP",
    group_id: undefined,
    amount_minor: 10000,
    transaction_reference: "TRANSFER-100",
    received_at: new Date("2026-11-05T10:00").toISOString(),
    funds_verified: true,
    reuse_review: "",
    allocations: [{ order_id: "order-a", amount_minor: 10000 }],
  });
  s.choose("access");
  s.choose("record");
  form = s.section("record");
  expect((form.getByLabelText(s.w.transaction) as HTMLInputElement).value).toBe("TRANSFER-100");
  expect((form.getByLabelText(s.w.funds) as HTMLInputElement).checked).toBe(true);
  await submit(form);
  expect(s.run.mock.calls[1]).toEqual(first);
  // A success response alone cannot prove full settlement.
  expect(form.getByRole("status").textContent).toBe(s.w.saved);
});
it("reports the actual partial balance when a confirmation reply was lost", async () => {
  const a = order("confirm", { package: "catalogue", review_version: 1 });
  const data: AdminData = { ...empty(), orders: [a] };
  const s = setup(data, { initial: a.id });
  const form = paymentInputs(s);
  input(form, s.w.received + " (EGP)", "50");
  input(form, s.w.paymentAllocation + " (EGP)", "50");
  s.run.mockResolvedValueOnce(undefined);
  await submit(form);
  data.orders = [{ ...a, review_version: 2 }];
  data.allocations = [{ order_id: a.id, payment_id: "pay", amount_minor: 5000 }];
  s.rerender(false);
  fireEvent.click(form.getByRole("button", { name: s.p.clearSelection }));
  fireEvent.click(form.getByRole("checkbox", { name: /REF-confirm/ }));
  fireEvent.click(form.getByLabelText(s.w.funds));
  await submit(form);
  expect(s.run.mock.calls).toHaveLength(2);
  expect(s.run.mock.calls[1][1]).toMatchObject({
    key: (s.run.mock.calls[0][1] as { key: string }).key,
    allocations: [{ order_id: a.id, amount_minor: 5000, review_version: 2 }],
  });
  expect(form.getByRole("status").textContent).toBe(s.w.partialPaymentRecorded);
});
it("freezes a package allocation and clears verification on a new revision without changing the retry key", async () => {
  const a = order("a", { package: "catalogue", review_version: 0 });
  const data: AdminData = { ...empty(), orders: [a] };
  const s = setup(data, { initial: a.id });
  const form = paymentInputs(s);
  s.run.mockRejectedValueOnce(new Error("offline"));
  await submit(form);
  const first = s.run.mock.calls[0][1] as { key: string };
  expect(first).toMatchObject({
    allocations: [{ order_id: a.id, amount_minor: 10000, review_version: 0 }],
  });
  data.orders = [{ ...a, review_version: 1 }];
  data.allocations = [{ order_id: a.id, payment_id: "other", amount_minor: 1000 }];
  s.rerender(false);
  expect(form.getByText(s.p.reselect)).toBeTruthy();
  expect(form.getByLabelText(s.w.funds)).not.toBeChecked();
  expect(form.getByLabelText(s.w.funds)).toBeDisabled();
  expect(form.getByLabelText(s.w.transaction)).toHaveValue("TRANSFER-100");
  expect(form.getByLabelText(`${s.w.paymentAllocation} (EGP)`)).toHaveValue(100);
  await submit(form);
  expect(s.run).toHaveBeenCalledTimes(1);
  data.allocations = [];
  data.orders = [{ ...a, review_version: 2 }];
  s.rerender(false);
  fireEvent.click(form.getByRole("button", { name: s.p.clearSelection }));
  fireEvent.click(form.getByRole("checkbox", { name: /REF-a/ }));
  fireEvent.click(form.getByLabelText(s.w.funds));
  await submit(form);
  expect(s.run.mock.calls[1]).toEqual([
    "confirm",
    {
      ...first,
      allocations: [{ order_id: a.id, amount_minor: 10000, review_version: 2 }],
    },
  ]);
});

it("keeps an uncertain allocation key, then rotates it for an intentional equal second allocation", async () => {
  const a = order("same", {
    package: "catalogue",
    review_version: 2,
    original_minor: 9000,
    final_minor: 9000,
  });
  const data: AdminData = {
    ...empty(),
    orders: [a],
    payments: [
      {
        id: "pay",
        amount_minor: 9000,
        currency: "EGP",
        method: "bank",
        user_id: "synthetic-user",
        transaction_reference: "EXISTING",
      },
    ],
    allocations: [{ order_id: a.id, payment_id: "pay", amount_minor: 4000 }],
  };
  const s = setup(data, { initial: a.id });
  s.choose("record");
  const form = s.section("record");
  input(form, s.w.allocateExisting, "pay");
  input(form, `${s.w.paymentAllocation} (EGP)`, "25.00");
  fireEvent.click(form.getByLabelText(s.w.funds));
  s.run.mockResolvedValueOnce(undefined);
  await submit(form);
  data.orders = [{ ...a, review_version: 3 }];
  data.allocations = [{ order_id: a.id, payment_id: "pay", amount_minor: 6500 }];
  s.rerender(false);
  fireEvent.click(form.getByRole("button", { name: s.p.clearSelection }));
  fireEvent.click(form.getByRole("checkbox", { name: /REF-same/ }));
  fireEvent.click(form.getByLabelText(s.w.funds));
  await submit(form);
  expect(s.run.mock.calls).toHaveLength(2);
  expect(s.run.mock.calls[1][1]).toEqual({
    ...(s.run.mock.calls[0][1] as object),
    allocations: [{ order_id: a.id, amount_minor: 2500, review_version: 3 }],
  });
  expect(form.getByRole("status").textContent).toBe(s.w.partialPaymentRecorded);
  expect(form.queryByText(s.w.paymentRecorded)).toBeNull();
  s.rerender(false, true);
  expect(form.getByRole("status").textContent).toBe(s.w.saved);
  s.rerender(false);
  input(form, s.w.allocateExisting, "pay");
  fireEvent.click(form.getByRole("checkbox", { name: /REF-same/ }));
  fireEvent.click(form.getByLabelText(s.w.funds));
  await submit(form);
  expect(s.run.mock.calls).toHaveLength(3);
  const before = s.run.mock.calls[1][1] as { key: string };
  expect((s.run.mock.calls[2][1] as { key: string }).key).not.toBe(before.key);
  expect(s.run.mock.calls[2][1]).toMatchObject({
    key: expect.any(String),
    allocations: [{ order_id: a.id, amount_minor: 2500, review_version: 3 }],
  });
  data.orders = [{ ...a, review_version: 4, review_status: "confirmed" }];
  data.allocations = [{ order_id: a.id, payment_id: "pay", amount_minor: 9000 }];
  s.rerender(false);
  const statuses = form.getAllByRole("status").map((el) => el.textContent);
  expect(statuses).toContain(s.w.paymentRecorded);
  expect(statuses).toContain(s.p.noEligible);
  expect(form.queryByText(s.w.partialPaymentRecorded)).toBeNull();
});

it("never silently drops an order from a group or allocates to an unversioned package", async () => {
  const a = order("a", { group_id: "g", package: "catalogue", review_version: 4 });
  const b = order("b", { ...a, id: "b", reference: "REF-b", review_version: 7 });
  const data: AdminData = {
    ...empty(),
    orders: [a, b],
    payments: [
      {
        id: "pay",
        method: "bank",
        group_id: "g",
        currency: "EGP",
        transaction_reference: "EXISTING",
        amount_minor: 20000,
      },
    ],
  };
  const s = setup(data, { initial: a.id });
  s.choose("record");
  const form = s.section("record");
  input(form, s.w.allocateExisting, "pay");
  fireEvent.click(form.getByRole("checkbox", { name: /REF-b/ }));
  fireEvent.click(form.getByLabelText(s.w.funds));
  data.orders = [a];
  s.rerender(false);
  await submit(form);
  expect(s.run).not.toHaveBeenCalled();
  expect(form.getByText(s.p.reselect)).toBeTruthy();
  data.orders = [{ ...a, review_version: undefined }, b];
  s.rerender(false);
  fireEvent.click(form.getByRole("button", { name: s.p.clearSelection }));
  fireEvent.click(form.getByRole("checkbox", { name: /REF-a/ }));
  expect(form.getByLabelText(s.w.funds)).toBeDisabled();
  await submit(form);
  expect(s.run).not.toHaveBeenCalled();
  data.orders = [a, b];
  s.rerender(false);
  fireEvent.click(form.getByRole("button", { name: s.p.clearSelection }));
  fireEvent.click(form.getByRole("checkbox", { name: /REF-a/ }));
  fireEvent.click(form.getByRole("checkbox", { name: /REF-b/ }));
  fireEvent.click(form.getByLabelText(s.w.funds));
  data.orders = [b, a];
  s.rerender(false);
  await submit(form);
  expect(s.run).toHaveBeenCalledTimes(1);
  expect(s.run).toHaveBeenCalledWith(
    "allocate",
    expect.objectContaining({
      allocations: [
        { order_id: "a", amount_minor: 10000, review_version: 4 },
        { order_id: "b", amount_minor: 10000, review_version: 7 },
      ],
    }),
  );
});

it("blocks direct form submission when funds are unverified or the parent is busy", async () => {
  const s = setup(undefined, { initial: "order-a" });
  const form = paymentInputs(s, false);
  await submit(form);
  expect(s.run).not.toHaveBeenCalled();
  fireEvent.click(form.getByLabelText(s.w.funds));
  s.rerender(true);
  await submit(s.section("record"));
  expect(s.run).not.toHaveBeenCalled();
  expect(screen.getByText(s.p.saving)).toBeTruthy();
});
it("explains incompatible selected orders and makes no financial call", async () => {
  const s = setup(
    { ...empty(), orders: [order(), order("other", { currency: "USD" })] },
    { initial: "order-a" },
  );
  const form = paymentInputs(s);
  fireEvent.click(form.getByRole("checkbox", { name: /REF-other/ }));
  expect(form.getByRole("alert").textContent).toBe(s.p.incompatible);
  await submit(form);
  expect(s.run).not.toHaveBeenCalled();
});
it("retains allocation arguments and rejects a payment owned by an incompatible source", async () => {
  const data = {
    ...empty(),
    orders: [order()],
    payments: [
      {
        id: "payment-a",
        amount_minor: 12000,
        currency: "EGP",
        method: "bank",
        user_id: "synthetic-user",
        transaction_reference: "EXISTING-A",
      },
      {
        id: "payment-other",
        amount_minor: 12000,
        currency: "EGP",
        method: "bank",
        user_id: "other-user",
        transaction_reference: "EXISTING-OTHER",
      },
    ],
  };
  const s = setup(data, { initial: "order-a" });
  s.choose("record");
  const form = s.section("record");
  input(form, s.w.allocateExisting, "payment-other");
  fireEvent.click(form.getByLabelText(s.w.funds));
  expect(form.getByRole("alert").textContent).toBe(s.p.incompatibleSource);
  await submit(form);
  expect(s.run).not.toHaveBeenCalled();
  input(form, s.w.allocateExisting, "payment-a");
  input(form, s.w.reason, "Reviewed balance");
  await submit(form);
  expect(s.run.mock.calls[0]).toEqual([
    "allocate",
    {
      payment_id: "payment-a",
      key: expect.any(String),
      reuse_review: "Reviewed balance",
      allocations: [{ order_id: "order-a", amount_minor: 10000 }],
    },
  ]);
});
it("locks task switching and prevents a duplicate while a local command is unresolved", async () => {
  const s = setup(undefined, { initial: "order-a" });
  let resolve!: (value: unknown) => void;
  s.run.mockImplementationOnce(
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  const form = paymentInputs(s);
  await submit(form);
  await submit(form);
  expect(s.run).toHaveBeenCalledTimes(1);
  const accessButton = within(screen.getByRole("navigation", { name: s.p.tasks })).getByRole(
    "button",
    { name: s.p.access },
  ) as HTMLButtonElement;
  expect(accessButton.disabled).toBe(true);
  expect(form.getByLabelText(s.w.transaction).closest("fieldset")?.disabled).toBe(true);
  await act(async () => resolve(undefined));
  expect(accessButton.disabled).toBe(false);
  expect(form.getByRole("alert").textContent).toBe(s.p.savedInputs);
});
it("preserves a failed unallocated refund and its key through task switches without revoking order access", async () => {
  const data = {
    ...empty(),
    orders: [order()],
    payments: [
      {
        id: "payment-a",
        amount_minor: 12000,
        currency: "EGP",
        method: "bank",
        transaction_reference: "EXISTING-A",
      },
    ],
    allocations: [{ payment_id: "payment-a", order_id: "order-a", amount_minor: 10000 }],
  };
  const s = setup(data);
  s.run.mockRejectedValueOnce(new Error("synthetic"));
  s.choose("refund");
  let form = s.section("refund");
  input(form, s.w.payments, "payment-a:unallocated");
  input(form, `${s.w.amount} (EGP)`, "20");
  input(form, s.w.transaction, "RETURN-20");
  input(form, s.w.reason, "Returned externally");
  fireEvent.click(form.getByLabelText(s.w.funds));
  expect(form.queryByLabelText(s.w.refundAccess)).toBeNull();
  expect(form.getByRole("region", { name: s.p.refundTarget }).textContent).toContain("EXISTING-A");
  await submit(form);
  const first = s.run.mock.calls[0];
  expect(first).toEqual([
    "refund",
    {
      payment_id: "payment-a",
      order_id: undefined,
      amount_minor: 2000,
      reference: "RETURN-20",
      reason: "Returned externally",
      funds_verified: true,
      revoke_access: false,
      key: expect.any(String),
    },
  ]);
  expect(form.getByRole("alert").textContent).toBe(s.p.savedInputs);
  s.choose("review");
  s.choose("refund");
  form = s.section("refund");
  await submit(form);
  expect(s.run.mock.calls[1]).toEqual(first);
  expect(form.getByRole("status").textContent).toBe(s.w.saved);
});
it("keeps allocated refund target/revocation arguments and blocks over-cap or unverified values", async () => {
  const data = {
    ...empty(),
    orders: [order()],
    payments: [
      {
        id: "payment-a",
        amount_minor: 10000,
        currency: "EGP",
        method: "bank",
        transaction_reference: "EXISTING-A",
      },
    ],
    allocations: [{ payment_id: "payment-a", order_id: "order-a", amount_minor: 10000 }],
  };
  const s = setup(data);
  s.choose("refund");
  const form = s.section("refund");
  input(form, s.w.payments, "payment-a:order-a");
  input(form, `${s.w.amount} (EGP)`, "101");
  input(form, s.w.transaction, "RETURN");
  input(form, s.w.reason, "Returned externally");
  await submit(form);
  expect(s.run).not.toHaveBeenCalled();
  fireEvent.click(form.getByLabelText(s.w.funds));
  await submit(form);
  expect(s.run).not.toHaveBeenCalled();
  input(form, `${s.w.amount} (EGP)`, "10");
  fireEvent.click(form.getByLabelText(s.w.refundAccess));
  await submit(form);
  expect(s.run.mock.calls[0]).toEqual([
    "refund",
    {
      payment_id: "payment-a",
      order_id: "order-a",
      amount_minor: 1000,
      reference: "RETURN",
      reason: "Returned externally",
      funds_verified: true,
      revoke_access: true,
      key: expect.any(String),
    },
  ]);
});
it("requires fresh receipt details and protects partial funds without blocking requests for information", async () => {
  const a = order("a", { package: "catalogue", review_version: 0 });
  const data: AdminData = { ...empty(), orders: [a] };
  h.detail = { ...a, receipts: [{ id: "first" }] };
  const s = setup(data);
  const card = within(s.section("review").getByRole("article"));
  const button = (name: string) => card.getByRole("button", { name });
  input(card, s.w.reason, "Please clarify");
  s.run.mockResolvedValueOnce(false);
  await act(async () => fireEvent.click(button(s.w.cancel)));
  expect(s.run).toHaveBeenCalledWith("cancel_order", { id: a.id, review_version: 0 });
  data.orders = [{ ...a, review_version: 1 }];
  data.allocations = [{ payment_id: "pay", order_id: a.id, amount_minor: 1000 }];
  s.rerender(false);
  expect(card.queryByText("Receipt view boundary")).toBeNull();
  expect(button(s.w.moreInfo)).toBeDisabled();
  h.detail = { ...data.orders[0], receipts: [{ id: "new" }] };
  s.rerender(false);
  expect(card.getByText("Receipt view boundary")).toBeTruthy();
  expect(button(s.w.moreInfo)).toBeDisabled();
  fireEvent.click(button(s.p.reviewed));
  expect(card.getByText(s.p.hasFunds)).toBeTruthy();
  expect(button(s.w.reject)).toBeDisabled();
  expect(button(s.w.cancel)).toBeDisabled();
  expect(card.getByLabelText(s.w.reason)).toHaveValue("Please clarify");
  await act(async () => fireEvent.click(button(s.w.moreInfo)));
  expect(s.run).toHaveBeenLastCalledWith("review", {
    id: a.id,
    status: "more_info",
    reason: "Please clarify",
    review_version: 1,
  });
});

it("keeps order review failure beside the order and preserves its reason and exact action", async () => {
  const s = setup();
  s.run.mockResolvedValueOnce(undefined);
  const card = within(s.section("review").getByRole("article"));
  input(card, s.w.reason, "Receipt needs review");
  await act(async () => fireEvent.click(card.getByRole("button", { name: s.w.reject })));
  expect(s.run.mock.calls[0]).toEqual([
    "review",
    { id: "order-a", status: "rejected", reason: "Receipt needs review" },
  ]);
  expect(card.getByRole("alert").textContent).toBe(s.p.savedInputs);
  s.choose("access");
  s.choose("review");
  expect((card.getByLabelText(s.w.reason) as HTMLInputElement).value).toBe("Receipt needs review");
});
it("keeps access actions scoped and retains the request key and reason after a failed revoke", async () => {
  const s = setup({ ...empty(), orders: [order()], entitlements: [entitlement("access-a")] });
  s.run.mockResolvedValueOnce(undefined);
  s.choose("access");
  const panel = s.section("access");
  expect(panel.queryByRole("button", { name: s.w.extend })).toBeNull();
  input(panel, s.w.reason, "Synthetic scoped revocation");
  await act(async () => fireEvent.click(panel.getByRole("button", { name: s.w.revoke })));
  const first = s.run.mock.calls[0];
  expect(first).toEqual([
    "manage_access",
    {
      id: "access-a",
      operation: "revoke",
      reason: "Synthetic scoped revocation",
      key: expect.any(String),
    },
  ]);
  expect(panel.getByRole("alert").textContent).toBe(s.p.savedInputs);
  s.choose("review");
  s.choose("access");
  await act(async () =>
    fireEvent.click(s.section("access").getByRole("button", { name: s.w.revoke })),
  );
  expect(s.run.mock.calls[1]).toEqual(first);
});

it.each(["en", "ar-EG", "ar-MSA", "ar-Gulf"] as const)(
  "shows a full return in order review in %s",
  (locale) => {
    h.locale = locale;
    const data: Partial<Order> = {
      package: "catalogue",
      review_status: "refunded",
      currency: "EGP",
      final_minor: 36000,
      package_summary: {
        items: [
          { name: "Sample A", term: "year", names: { "ar-EG": "باقة الأعمال" }, cancelled: true },
          { name: "Sample B", term: "permanent", names: {}, cancelled: true },
        ],
        paid_minor: 36000,
        refunded_minor: 36000,
        net_minor: 0,
      },
    };
    const s = setup({ ...empty(), orders: [order("returned", data)] });
    const card = screen
      .getByText(locale === "en" ? "Full refund" : "استرداد كامل")
      .closest("article");
    expect(card).toHaveTextContent(locale === "ar-EG" ? "باقة الأعمال" : "Sample A");
    expect(card).toHaveTextContent(
      locale === "en" ? "Sample B (Permanent access)" : "Sample B (وصول دائم)",
    );
    expect(card).toHaveTextContent(
      locale === "en"
        ? "Sample A (Annual)"
        : locale === "ar-EG"
          ? "باقة الأعمال (سنوي)"
          : "Sample A (سنوي)",
    );
    expect(card).not.toHaveTextContent("catalogue");
    expect(card).toHaveTextContent(locale === "en" ? "Cancelled packages" : "الباقات الملغاة");
    expect(card?.textContent).toContain(formatAmount(0, "EGP", locale));
    expect(card?.textContent).toContain(formatAmount(36000, "EGP", locale));
    expect(s.run).not.toHaveBeenCalled();
  },
);
