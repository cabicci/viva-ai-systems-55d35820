import React from "react";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { render, screen, fireEvent, cleanup, act } from "@testing-library/react";

type TestRoute = {
  component: React.ComponentType;
  beforeLoad: (options: { search: { order?: string; locale?: string } }) => unknown;
};

const h = vi.hoisted(() => ({
  component: (() => null) as TestRoute["component"],
  beforeLoad: (() => undefined) as TestRoute["beforeLoad"],
  data: undefined as Record<string, unknown[]> | undefined,
  error: null as unknown,
  pending: false,
  locale: "en",
  target: undefined as string | undefined,
  command: vi.fn(),
  download: vi.fn(),
  query: vi.fn(),
  current: true,
  refetch: vi.fn(),
  invalidate: vi.fn(),
  guard: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (config: TestRoute) => {
    h.component = config.component;
    h.beforeLoad = config.beforeLoad;
    return { useSearch: () => ({ order: h.target }) };
  },
  Link: ({ children }: React.PropsWithChildren) => <a href="/admin">{children}</a>,
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: (options: { enabled: boolean }) => {
    h.query(options);
    return {
      data: options.enabled ? h.data : undefined,
      error: h.error,
      isPending: h.pending,
      refetch: h.refetch,
    };
  },
  useQueryClient: () => ({ invalidateQueries: h.invalidate }),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: () => h.command }));
vi.mock("@/lib/admin-route-guard", () => ({
  requireAdminBeforeLoad: (...args: unknown[]) => h.guard(...args),
}));
vi.mock("@/lib/commerce/payment-links", () => ({
  parsePaymentSearch: (x: unknown) => x,
  guardPaymentLink: (
    guard: (...args: unknown[]) => unknown,
    order: unknown,
    audience: unknown,
    locale?: string,
  ) => guard(order, audience, locale),
}));
vi.mock("@/lib/commerce/admin-ui", () => ({ download: h.download }));
vi.mock("@/lib/commerce/admin-views.functions", () => ({ adminCommerceView: h.command }));
vi.mock("@/lib/commerce/commerce.functions", () => ({
  commerceCommand: () => {
    throw Error("REAL_SERVER_BOUNDARY");
  },
}));
vi.mock("@/lib/commerce/admin-offer-copy", () => ({
  offerError: () => "Synthetic command failure",
}));
vi.mock("@/lib/locale/locale-context", () => ({ useLocale: () => ({ locale: h.locale }) }));
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user: { id: "synthetic-admin" }, isAuthGenerationCurrent: () => h.current }),
}));
vi.mock("@/components/ui/button", () => ({
  Button: ({
    variant,
    ...props
  }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: string }) => <button {...props} />,
}));
vi.mock("@/components/commerce/AdminShared", () => ({
  Select: ({
    label,
    options,
    onChange,
    value,
  }: {
    label: string;
    options: [string, string][];
    onChange: (value: string) => void;
    value: string;
  }) => (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      {options.map(([v, t]) => (
        <option key={v} value={v}>
          {t}
        </option>
      ))}
    </select>
  ),
}));
vi.mock("@/components/commerce/AdminPayments", () => ({
  AdminPayments: ({
    orders,
    access,
    initialOrderId,
  }: {
    orders: unknown[];
    access: { id: string }[];
    initialOrderId?: string;
  }) => (
    <div data-testid="payments">
      Payments rows:{orders.length}; target:{initialOrderId ?? ""}; access:
      {access.map((row) => row.id).join(",")}
    </div>
  ),
}));
vi.mock("@/components/commerce/AdminOffers", () => ({
  AdminOffers: ({
    run,
    onInvitations,
  }: {
    run: (action: string, payload: unknown) => unknown;
    onInvitations: () => void;
  }) => (
    <div data-testid="offers">
      <button onClick={() => void run("synthetic-offer", {})}>Synthetic command</button>
      <button onClick={onInvitations}>Open invitations</button>
    </div>
  ),
}));
vi.mock("@/components/commerce/AdminLiveOffers", () => ({
  AdminLiveOffers: () => <div data-testid="card-offers">Card offers</div>,
}));
vi.mock("@/components/commerce/AdminGroups", () => ({
  AdminGroups: ({ data }: { data: { invitations: unknown[] } }) => (
    <div data-testid="groups">Group invitations:{data.invitations.length}</div>
  ),
}));
vi.mock("@/components/commerce/AdminEmailAccess", () => ({
  AdminEmailAccess: () => <div data-testid="email-access">Email access</div>,
}));
vi.mock("@/components/commerce/AdminFreeAccess", () => ({
  AdminFreeAccess: () => <div data-testid="free-access">Access grants</div>,
}));
vi.mock("@/components/commerce/AdminPackages", () => ({
  AdminPackages: ({ actorId }: { actorId: string }) => <div data-testid="packages">{actorId}</div>,
}));
vi.mock("@/components/commerce/AdminSettings", () => ({
  AdminSettings: () => <div data-testid="settings">Instructions</div>,
}));
import "@/routes/admin.commerce";

beforeEach(() => {
  vi.clearAllMocks();
  h.locale = "en";
  h.current = true;
  h.target = undefined;
  h.error = null;
  h.pending = false;
  h.data = {
    orders: [
      {
        id: "synthetic-order",
        recipient_email: "example@example.test",
        reference: "synthetic-reference",
        package: "pro",
        review_status: "pending",
      },
    ],
    entitlements: [],
    grants: [],
    invitations: [],
    audit: [],
  };
  h.command.mockResolvedValue({ ok: true });
  h.invalidate.mockResolvedValue(undefined);
});
afterEach(cleanup);
function show() {
  const Page = h.component;
  return render(<Page />);
}
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

it("loads only the active shared view and skips sections with their own data", async () => {
  const options = () => h.query.mock.calls.at(-1)?.[0];
  show();
  expect(options().queryKey).toEqual(["commerce-admin", "synthetic-admin", "payments"]);
  await options().queryFn();
  expect(h.command).toHaveBeenCalledWith({
    data: { view: "payments", expectedAccountId: "synthetic-admin" },
  });
  for (const [label, view] of [
    ["Offers and groups", "offers"],
    ["Group history", "groups"],
    ["Settings and history", "settings"],
    ["Administrator action history", "audit"],
  ]) {
    click(label);
    expect(options().queryKey).toEqual(["commerce-admin", "synthetic-admin", view]);
    await options().queryFn();
    expect(h.command).toHaveBeenLastCalledWith({
      data: { view, expectedAccountId: "synthetic-admin" },
    });
  }
  click("Packages");
  expect(options().enabled).toBe(false);
  await screen.findByTestId("packages");
  click("Access");
  expect(options().enabled).toBe(false);
  click("Access grants");
  expect(options().enabled).toBe(false);
  click("Offers and groups");
  click("Card-payment discounts");
  expect(options().enabled).toBe(false);
  expect(h.command).toHaveBeenCalledTimes(5);
});

it.each([true, false])(
  "requests CSV on demand only and checks the same account before downloading (%s)",
  async (current) => {
    let resolve!: (response: string) => void;
    h.command.mockReturnValueOnce(
      new Promise<string>((ok) => {
        resolve = ok;
      }),
    );
    show();
    expect(h.command).not.toHaveBeenCalled();
    click("Export available records");
    expect(h.command).toHaveBeenCalledWith({
      data: { view: "export", expectedAccountId: "synthetic-admin" },
    });
    expect(screen.getByRole("button", { name: "Export available records" })).toBeDisabled();
    expect(h.download).not.toHaveBeenCalled();
    h.current = current;
    await act(async () => resolve("synthetic-report"));
    if (current)
      expect(h.download).toHaveBeenCalledWith("Masaarat_Commerce_Export.csv", "synthetic-report");
    else expect(h.download).not.toHaveBeenCalled();
  },
);

it("does not export stale local records if verification fails", async () => {
  h.command.mockRejectedValueOnce(new Error("ADMIN_VERIFICATION_REQUIRED"));
  show();
  await act(async () => click("Export available records"));
  expect(h.download).not.toHaveBeenCalled();
  expect(screen.getByRole("alert")).toBeVisible();
});

it("opens packages only when selected and passes the current administrator", async () => {
  show();
  click("Settings and history");
  expect(screen.queryByTestId("packages")).toBeNull();
  click("Packages");
  expect((await screen.findByTestId("packages")).textContent).toBe("synthetic-admin");
  click("Payment instructions");
  expect(screen.queryByTestId("packages")).toBeNull();
});

it("presents four primary areas and mounts only the selected functional view", () => {
  show();
  expect(
    screen.getByRole("navigation", { name: "Administration areas" }).querySelectorAll("button"),
  ).toHaveLength(4);
  expect(screen.getByTestId("payments")).toBeTruthy();
  click("Offers and groups");
  expect(screen.getByTestId("offers")).toBeTruthy();
  expect(screen.queryByTestId("groups")).toBeNull();
  expect(screen.queryByTestId("card-offers")).toBeNull();
  click("Group history");
  expect(screen.getByTestId("groups")).toBeTruthy();
  expect(screen.queryByTestId("offers")).toBeNull();
  click("Card-payment discounts");
  expect(screen.getByTestId("card-offers")).toBeTruthy();
  expect(screen.queryByTestId("groups")).toBeNull();
  expect(h.command).not.toHaveBeenCalled();
});
it("keeps grants and invitations separate from payment and offer forms", () => {
  show();
  click("Access");
  expect(screen.getByTestId("email-access")).toBeTruthy();
  expect(screen.queryByRole("combobox")).toBeNull();
  click("Access grants");
  expect(screen.getByTestId("free-access")).toBeTruthy();
  expect(screen.queryByTestId("email-access")).toBeNull();
  expect(screen.queryByTestId("offers")).toBeNull();
  expect(h.command).not.toHaveBeenCalled();
});
it("shows payment states only in payment view and no state filter or export on settings/history", () => {
  show();
  expect(screen.getByRole("combobox").querySelectorAll("option")).toHaveLength(11);
  expect(screen.queryByRole("option", { name: "Sent" })).toBeNull();
  click("Settings and history");
  expect(screen.getByTestId("settings")).toBeTruthy();
  expect(screen.queryByRole("combobox")).toBeNull();
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByRole("button", { name: "Export available records" })).toBeNull();
  click("Administrator action history");
  expect(screen.getByRole("textbox")).toBeTruthy();
  expect(screen.queryByRole("combobox")).toBeNull();
  expect(screen.queryByRole("button", { name: "Export available records" })).toBeNull();
});
it("resets search and filters when changing functional context", () => {
  show();
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "does-not-match" } });
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "rejected" } });
  expect(screen.getByTestId("payments").textContent).toContain("rows:0");
  click("Offers and groups");
  click("Payments");
  expect(screen.getByTestId("payments").textContent).toContain("rows:1");
  expect((screen.getByRole("combobox") as HTMLSelectElement).value).toBe("all");
});
it("retains the scheduled entitlement filter and forwards only future access", () => {
  const make = (id: string, start: number, end: number) => ({
    id,
    user_id: "synthetic-user",
    package: "pro",
    starts_at: new Date(Date.now() + start).toISOString(),
    ends_at: new Date(Date.now() + end).toISOString(),
    revoked_at: null,
  });
  h.data!.entitlements = [
    make("future-access", 86400000, 172800000),
    make("active-access", -86400000, 86400000),
    make("expired-access", -172800000, -86400000),
  ];
  show();
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "scheduled" } });
  expect((screen.getByRole("combobox") as HTMLSelectElement).value).toBe("scheduled");
  const forwarded = screen.getByTestId("payments").textContent;
  expect(forwarded).toContain("access:future-access");
  expect(forwarded).not.toContain("active-access");
  expect(forwarded).not.toContain("expired-access");
});
it("preserves target-order forwarding and the existing admin guard wiring", async () => {
  h.target = "synthetic-order";
  show();
  expect(screen.getByTestId("payments").textContent).toContain("target:synthetic-order");
  await h.beforeLoad({ search: { order: "synthetic-order" } });
  expect(h.guard).toHaveBeenCalledWith("synthetic-order", "admin", undefined);
  await h.beforeLoad({ search: { locale: "en" } });
  expect(h.guard).toHaveBeenLastCalledWith(undefined, "admin", "en");
});
it("communicates loading rather than a successful empty response", () => {
  h.data = undefined;
  h.pending = true;
  show();
  expect(screen.getByRole("status").textContent).toContain("Loading");
  expect(screen.queryByTestId("payments")).toBeNull();
});
it("communicates a failed read and retains an explicit retry action", () => {
  h.data = undefined;
  h.error = new Error("synthetic network failure");
  show();
  expect(screen.getByRole("alert").textContent).toContain("Could not load");
  click("Refresh");
  expect(h.refetch).toHaveBeenCalledTimes(1);
  expect(h.command).not.toHaveBeenCalled();
});
it("keeps stale records and export unavailable after a failed refresh", () => {
  h.error = new Error("synthetic refresh failure");
  show();
  expect(screen.getByRole("alert")).toBeVisible();
  expect(screen.getByTestId("payments")).not.toBeVisible();
  expect(screen.getByRole("button", { name: "Export available records" })).toBeDisabled();
  click("Refresh");
  expect(h.refetch).toHaveBeenCalledTimes(1);
});
it("keeps context fixed while a parent financial command is pending", async () => {
  let resolve!: (value: unknown) => void;
  h.command.mockReturnValue(
    new Promise((r) => {
      resolve = r;
    }),
  );
  show();
  click("Offers and groups");
  await act(async () => click("Synthetic command"));
  expect((screen.getByRole("button", { name: "Payments" }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  await act(async () => resolve({ ok: true }));
  expect((screen.getByRole("button", { name: "Payments" }) as HTMLButtonElement).disabled).toBe(
    false,
  );
});
it("clears previous command feedback when moving to another context", async () => {
  h.command.mockRejectedValue(new Error("synthetic"));
  show();
  click("Offers and groups");
  await act(async () => click("Synthetic command"));
  expect(screen.getByRole("alert").textContent).toContain("Synthetic command failure");
  click("Payments");
  expect(screen.queryByRole("alert")).toBeNull();
});
it("uses Arabic RTL labels and separate offer/group views", () => {
  h.locale = "ar-EG";
  show();
  expect(screen.getByRole("heading", { level: 1 }).closest("[dir]")?.getAttribute("dir")).toBe(
    "rtl",
  );
  click("العروض والمجموعات");
  expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("كوبونات رصيد الأسئلة");
  click("سجل المجموعات");
  expect(screen.getByTestId("groups")).toBeTruthy();
  expect(screen.queryByTestId("offers")).toBeNull();
});
