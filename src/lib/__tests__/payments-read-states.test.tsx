import type { ComponentType, ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { getUiString } from "@/lib/locale/ui-strings";
import type { SupportedLocale } from "@/lib/locale/types";
import { commerceCopy, formatAmount } from "@/lib/commerce/copy";
import type { Entitlement, Order } from "@/lib/commerce/contracts";
const state = vi.hoisted(() => ({
  Page: undefined as ComponentType | undefined,
  locale: "en" as SupportedLocale,
  order: undefined as string | undefined,
  authLoading: false,
  paused: true,
  user: { id: "synthetic-user" } as { id: string } | null,
  navigate: vi.fn(),
  command: vi.fn(),
  refetch: vi.fn(),
  targetRefetch: vi.fn(),
  invalidate: vi.fn(),
  rows: {} as Record<string, unknown>,
  target: {} as Record<string, unknown>,
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: ComponentType }) => {
    state.Page = options.component;
    return { ...options, useSearch: () => ({ order: state.order, locale: state.locale }) };
  },
  useNavigate: () => state.navigate,
  Link: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: ({ queryKey }: { queryKey: string[] }) =>
    queryKey[0] === "commerce-my"
      ? state.rows
      : queryKey[0] === "commerce-order"
        ? state.target
        : {},
  useQueryClient: () => ({ invalidateQueries: state.invalidate }),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: () => state.command }));
vi.mock("@/lib/commerce/purchase-policy", () => ({
  get PAID_PURCHASES_PAUSED() {
    return state.paused;
  },
}));
vi.mock("@/lib/commerce/commerce.functions", () => ({ commerceCommand: {} }));
vi.mock("@/lib/commerce/access-notice.functions", () => ({ accessNoticeCommand: {} }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user: state.user, loading: state.authLoading }),
}));
vi.mock("@/lib/locale/locale-context", () => ({ useLocale: () => ({ locale: state.locale }) }));
vi.mock("@/lib/locale/use-ui-strings", () => ({
  useUiString: () => (key: Parameters<typeof getUiString>[1]) => getUiString(state.locale, key),
}));
vi.mock("@/components/dashboard/Sidebar", () => ({ Sidebar: () => null }));
vi.mock("@/components/commerce/ReceiptUpload", () => ({
  ReceiptUpload: () => <span>Transfer upload</span>,
  ReceiptView: () => null,
}));
import "@/routes/payments";
beforeEach(() => {
  vi.clearAllMocks();
  state.locale = "en";
  state.order = undefined;
  state.authLoading = false;
  state.paused = true;
  state.user = { id: "synthetic-user" };
  state.rows = { isLoading: false, isSuccess: false, isError: false, refetch: state.refetch };
  state.target = {
    isLoading: false,
    isSuccess: false,
    isError: false,
    refetch: state.targetRefetch,
  };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
function setup() {
  const Page = state.Page!;
  return render(<Page />);
}
it("keeps focus on the same main landmark when authentication finishes", () => {
  state.authLoading = true;
  state.user = null;
  const Page = state.Page!;
  const { rerender } = render(<Page />);
  const main = screen.getByRole("main");

  expect(main).toHaveAttribute("id", "main-content");
  expect(main).toHaveAttribute("tabindex", "-1");
  expect(screen.queryByRole("heading", { name: "Orders" })).toBeNull();
  expect(state.navigate).not.toHaveBeenCalled();
  main.focus();

  state.authLoading = false;
  state.user = { id: "synthetic-user" };
  rerender(<Page />);

  expect(screen.getByRole("main")).toBe(main);
  expect(main).toHaveFocus();
  expect(screen.getByRole("heading", { name: "Orders" })).toBeVisible();
  expect(state.navigate).not.toHaveBeenCalled();
});
it("redirects a signed-out visitor without mounting protected orders", () => {
  state.user = null;
  state.order = "00000000-0000-4000-8000-000000000009";
  setup();

  expect(screen.getByRole("main")).toHaveAttribute("id", "main-content");
  expect(screen.queryByRole("heading", { name: "Orders" })).toBeNull();
  expect(state.navigate).toHaveBeenCalledWith({
    to: "/login",
    search: {
      order: "00000000-0000-4000-8000-000000000009",
      paymentView: "customer",
      locale: "en",
    },
    replace: true,
  });
  expect(state.command).not.toHaveBeenCalled();
});
it("does not carry a malformed order into sign-in after hydration", () => {
  state.user = null;
  state.order = "not-a-uuid";
  setup();
  expect(state.navigate).toHaveBeenCalledWith({
    to: "/login",
    search: { locale: "en" },
    replace: true,
  });
  expect(state.command).not.toHaveBeenCalled();
});
it("keeps the language when a session expires without an order", () => {
  state.user = null;
  state.locale = "ar-Gulf";
  setup();
  expect(state.navigate).toHaveBeenCalledWith({
    to: "/login",
    search: { locale: "ar-Gulf" },
    replace: true,
  });
  expect(state.command).not.toHaveBeenCalled();
});
it("shows loading without a premature empty or access-loss message", () => {
  state.rows.isLoading = true;
  setup();
  expect(screen.getByRole("status")).toHaveTextContent("Loading orders and access records");
  expect(screen.queryByText("No orders are recorded here yet.")).toBeNull();
  expect(state.command).not.toHaveBeenCalled();
});
it.each(["en", "ar-EG", "ar-MSA", "ar-Gulf"] as const)(
  "distinguishes successful empty lists in %s without asserting entitlement loss",
  (locale) => {
    state.locale = locale;
    state.rows = { ...state.rows, isSuccess: true, data: { orders: [], entitlements: [] } };
    setup();
    expect(screen.getByText(getUiString(locale, "payments.state.noOrders"))).toBeTruthy();
    expect(screen.getByText(getUiString(locale, "payments.state.noEntitlements"))).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(state.command).not.toHaveBeenCalled();
  },
);
it("shows a read error with an explicit read retry and no successful-empty claim", () => {
  state.rows.isError = true;
  setup();
  expect(screen.getByRole("alert")).toHaveTextContent("We could not load your records");
  expect(screen.getByRole("alert")).toHaveClass("text-foreground");
  expect(
    screen.getByRole("alert").querySelector(".bg-destructive[aria-hidden=true]"),
  ).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(state.refetch).toHaveBeenCalledTimes(1);
  expect(state.command).not.toHaveBeenCalled();
  expect(screen.queryByText("No orders are recorded here yet.")).toBeNull();
});
it("distinguishes a requested-order loading failure and retries both reads", () => {
  state.order = "synthetic-order";
  state.target.isError = true;
  setup();
  expect(screen.getByRole("alert")).toHaveTextContent("We could not load the requested order");
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(state.refetch).toHaveBeenCalledTimes(1);
  expect(state.targetRefetch).toHaveBeenCalledTimes(1);
  expect(state.command).not.toHaveBeenCalled();
});
it("explains a successful requested-order read that returns no available order", () => {
  state.order = "synthetic-order";
  state.target = { ...state.target, isSuccess: true, data: null };
  setup();
  expect(screen.getByRole("status")).toHaveTextContent("The requested order was not found");
  expect(state.command).not.toHaveBeenCalled();
});

function confirmedOrder(changes: Partial<Order> = {}, entitlements: Entitlement[] = []) {
  const order = {
    id: "monthly-order",
    reference: "SAMPLE-MONTH",
    user_id: "synthetic-user",
    review_status: "confirmed",
    package: "pro",
    billing_interval: "month",
    method: "instapay",
    final_minor: 12300,
    currency: "EGP",
    group_id: null,
    instructions_snapshot: { instructions: "Test instructions", destination: "Test only" },
    ...changes,
  };
  state.order = order.id;
  state.target = { ...state.target, isSuccess: true, data: order };
  state.rows = { ...state.rows, isSuccess: true, data: { orders: [order], entitlements } };
}

const monthly: Entitlement = {
  id: "direct",
  order_id: "monthly-order",
  user_id: "synthetic-user",
  package: "pro",
  grant_id: null,
  starts_at: "2027-01-01T10:00:00Z",
  ends_at: "2027-02-01T10:00:00Z",
  revoked_at: null,
};

function expectNoRenewal() {
  const w = commerceCopy(state.locale);
  expect(screen.queryByRole("link", { name: w.renew })).toBeNull();
  expect(screen.queryByText(w.noAutopay)).toBeNull();
}

function freezeMidMonth() {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2027-01-15T12:00:00Z"));
}

it.each([0, 4])(
  "cancels only the displayed transfer revision %i and refreshes on conflict",
  async (review_version) => {
    confirmedOrder({ package: "catalogue", review_status: "pending", review_version });
    state.command.mockRejectedValueOnce(new Error("PACKAGE_REVIEW_CHANGED"));
    setup();
    fireEvent.click(screen.getByRole("button", { name: commerceCopy("en").cancel }));
    expect(await screen.findByText(/The order changed/)).toBeInTheDocument();
    expect(state.command).toHaveBeenCalledExactlyOnceWith({
      data: { action: "cancel_order", data: { id: "monthly-order", review_version } },
    });
    expect(state.invalidate).toHaveBeenCalledWith({
      queryKey: ["commerce-order", "synthetic-user"],
    });
    expect(state.invalidate).toHaveBeenCalledWith({ queryKey: ["commerce-my", "synthetic-user"] });
  },
);
it("does not guess the version when a transfer was read without it", () => {
  confirmedOrder({ package: "catalogue", review_status: "pending" });
  setup();
  expect(screen.getByRole("button", { name: commerceCopy("en").cancel })).toBeDisabled();
});

it.each(["stripe", "bank", "instapay", "wallet"] as const)("receipt deadline for %s", (method) => {
  confirmedOrder({
    package: "catalogue",
    review_status: "pending",
    method,
    expires_at: "2028-01-01T23:12:00Z",
    instructions_snapshot: {
      code: method,
      enabled: true,
      currencies: ["EGP"],
      instructions: "Test instructions",
      destination: "Test only",
      qr_url: "https://example.invalid/qr.png",
    },
  });
  setup();
  expect(screen.getByText("SAMPLE-MONTH")).toBeInTheDocument();
  expect(!!screen.queryByText(/Awaiting card payment confirmation/)).toBe(method === "stripe");
  const transfer = method !== "stripe";
  expect(!!screen.queryByText("Transfer upload")).toBe(transfer);
  expect(!!screen.queryByText("Test instructions")).toBe(transfer);
  const deadline = screen.queryByText(/Receipt upload deadline/);
  if (transfer) {
    expect(screen.getByRole("img", { name: commerceCopy("en")[method] + " QR" })).toBeVisible();
    expect(deadline).toHaveTextContent("Cairo time");
    expect(deadline?.querySelector("time")).toHaveAttribute("datetime", "2028-01-01T23:12:00.000Z");
    expect(deadline?.querySelector("time")).toHaveTextContent(/^2 Jan 2028, 0?1:12$/);
  } else {
    expect(deadline).toBeNull();
    expect(screen.queryByRole("img", { name: / QR$/ })).toBeNull();
  }
  expect(state.command).not.toHaveBeenCalled();
});

it("keeps active dates and pricing navigation during the sale pause without inviting payment", () => {
  freezeMidMonth();
  confirmedOrder({}, [monthly]);
  const page = setup();
  const w = commerceCopy("en");
  expect(screen.getByText(w.active)).toBeVisible();
  expect(page.container.querySelectorAll("time")).toHaveLength(2);
  expect(screen.getByRole("link", { name: w.package })).toHaveAttribute("href", "/pricing");
  expectNoRenewal();
});

it.each([
  ["pro", "month", "instapay", "active"],
  ["pro_plus", "month", "wallet", "expired"],
  ["pro", "year", "bank", "expired"],
] as const)(
  "offers renewal only on the %s %s order paid by %s when %s",
  (pack, interval, method, status) => {
    freezeMidMonth();
    state.paused = false;
    const right = { ...monthly, package: pack };
    if (status === "expired") {
      right.starts_at = interval === "month" ? "2026-12-01T10:00:00Z" : "2026-01-01T10:00:00Z";
      right.ends_at = monthly.starts_at;
    }
    confirmedOrder({ package: pack, billing_interval: interval, method }, [right]);
    state.order = undefined;
    setup();
    const w = commerceCopy("en");
    const card = screen.getByText("SAMPLE-MONTH").closest("article");
    expect(screen.getAllByText(w[status])).toHaveLength(2);
    const link = screen.getByRole("link", { name: w.renew });
    expect(link).toHaveAttribute("href", "/pricing");
    expect(card).toContainElement(link);
    expect(card).toContainElement(screen.getByText(w.noAutopay));
  },
);

it.each([
  { billing_interval: "year" },
  { billing_interval: "other" },
  { review_status: "pending" },
  { review_status: "cancelled" },
  { group_id: "invitation-group" },
  { commercial_purchase_id: "one-time" },
  { commercial_purchase: { kind: "question_topup", wallet_scope: "account", state: "fulfilled" } },
  { method: "admin" },
  { method: "stripe" },
  { final_minor: 0 },
] satisfies Partial<Order>[])(
  "withholds manual renewal for %j even with an active right",
  (changes) => {
    freezeMidMonth();
    state.paused = false;
    confirmedOrder(changes, [monthly]);
    setup();
    expectNoRenewal();
  },
);

it.each(["kids", "technical", "academic"] as const)("excludes matching %s access", (pack) => {
  freezeMidMonth();
  state.paused = false;
  confirmedOrder({ package: pack }, [{ ...monthly, package: pack }]);
  setup();
  expectNoRenewal();
});

it.each([
  { revoked_at: "2027-01-11T10:00:00Z" },
  { ends_at: "invalid" },
  { ends_at: monthly.starts_at },
  { order_id: "another" },
  { grant_id: "invitation", order_id: null },
  { grant_id: "inconsistent" },
] satisfies Partial<Entitlement>[])(
  "withholds renewal for a non-direct or invalid right %j",
  (changes) => {
    freezeMidMonth();
    state.paused = false;
    const right = { ...monthly, ...changes };
    confirmedOrder({ entitlement: right }, [right]);
    setup();
    if (changes.grant_id) expect(screen.getByText(commerceCopy("en").active)).toBeVisible();
    expectNoRenewal();
  },
);

it.each([
  ["ar-EG", "بيانات اشتراكك مش ظاهرة دلوقتي. اضغط تحديث، ولو فضلت المشكلة تواصل مع الدعم."],
  ["ar-MSA", "لا تظهر بيانات اشتراكك حاليًا. اضغط على تحديث، وإذا استمرت المشكلة فتواصل مع الدعم."],
  ["ar-Gulf", "بيانات اشتراكك ما تظهر الحين. اضغط تحديث، وإذا استمرت المشكلة تواصل مع الدعم."],
  [
    "en",
    "Your subscription details are unavailable right now. Select Refresh. If the problem continues, contact support.",
  ],
] as const)("offers refresh and support for a missing monthly right in %s", (locale, message) => {
  state.locale = locale;
  state.paused = false;
  confirmedOrder();
  const page = setup();
  const w = commerceCopy(locale);
  expect(screen.getByText(message)).toBeVisible();
  expect(message).toContain(w.refresh);
  expect(screen.getByRole("button", { name: w.refresh })).toBeVisible();
  expect(screen.getByRole("link", { name: getUiString(locale, "nav.contact") })).toHaveAttribute(
    "href",
    "/contact",
  );
  expect(page.container.querySelector("time")).toBeNull();
  expect(screen.queryByText(w.paidWait)).toBeNull();
  expect(screen.getByRole("article")).not.toHaveTextContent(/دعوة|الدعوة|invitation/i);
  expectNoRenewal();
});

it("shows the same help without dates if two rights match the order", () => {
  state.paused = false;
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2031-01-10T10:00:00Z"));
  const rights = ["first", "second"].map<Entitlement>((id) => ({
    id,
    order_id: "monthly-order",
    user_id: "synthetic-user",
    package: "pro_plus",
    grant_id: null,
    starts_at: "2031-01-01T10:00:00Z",
    ends_at: "2031-02-01T10:00:00Z",
    revoked_at: null,
  }));
  confirmedOrder({ package: "pro_plus" }, rights);
  const page = setup();
  expect(screen.getByText(commerceCopy("en").subscriptionDetailsUnavailable)).toBeVisible();
  expect(page.container.querySelector("time")).toBeNull();
  expectNoRenewal();
});

it.each([
  { package: "kids" },
  { group_id: "invitation-group" },
  { package: "academic" },
  { package: "technical" },
  { final_minor: 0 },
  { method: "admin" },
  { billing_interval: "year" },
  { commercial_purchase_id: "one-time" },
  { review_status: "refunded" },
] satisfies Partial<Order>[])(
  "does not diagnose an individual monthly purchase for %j",
  (changes) => {
    confirmedOrder(changes);
    setup();
    const w = commerceCopy("en");
    expect(screen.getByText("SAMPLE-MONTH")).toBeVisible();
    expect(screen.queryByText(w.subscriptionDetailsUnavailable)).toBeNull();
    expect(screen.queryByText(w.paidWait)).toBeNull();
    if (changes.package === "kids") {
      expect(screen.getByRole("link", { name: w.kids })).toHaveAttribute("href", "/kids/family");
    }
  },
);

it.each(["isLoading", "isError"])("waits for a successful list read during %s", (flag) => {
  confirmedOrder();
  state.rows = { ...state.rows, isSuccess: false, [flag]: true };
  setup();
  expect(screen.getByText("SAMPLE-MONTH")).toBeVisible();
  expect(screen.queryByText(commerceCopy("en").subscriptionDetailsUnavailable)).toBeNull();
  expect(screen.queryByText(commerceCopy("en").paidWait)).toBeNull();
});

it.each(["en", "ar-EG", "ar-MSA", "ar-Gulf"] as const)(
  "shows the net paid and cancelled item in %s",
  (locale) => {
    state.locale = locale;
    const data: Partial<Order> = {
      package: "catalogue",
      review_status: "confirmed",
      currency: "EGP",
      final_minor: 36000,
      package_summary: {
        items: [
          { name: "Sample A", term: "year", names: { "ar-EG": "باقة الأعمال" }, cancelled: true },
          { name: "Sample B", term: "permanent", names: {}, cancelled: false },
        ],
        paid_minor: 36000,
        refunded_minor: 14400,
        net_minor: 21600,
      },
    };
    confirmedOrder(data);
    setup();
    const card = screen
      .getByText(locale === "en" ? "Partial refund" : "استرداد جزئي")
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
    expect(card?.textContent).toContain(formatAmount(21600, "EGP", locale));
    expect(card?.textContent).toContain(formatAmount(14400, "EGP", locale));
    expectNoRenewal();
  },
);
