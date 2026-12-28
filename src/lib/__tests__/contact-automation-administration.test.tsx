import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  load: vi.fn(),
  withdraw: vi.fn(),
  close: vi.fn(),
  user: { id: "admin" } as { id: string } | null,
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({
    user: mocks.user,
    authGeneration: mocks.user?.id,
    authContinuity: { continuity: mocks.user?.id },
    isAuthGenerationCurrent: (captured: unknown) => captured === mocks.user?.id,
  }),
}));
vi.mock("@/lib/contact-automation-admin.functions", () => ({
  getContactAutomationAdministration: mocks.load,
  withdrawContactProcessing: mocks.withdraw,
  closeContactIntakeManually: mocks.close,
}));
import type { SupportedLocale } from "@/lib/locale/types";
import { ContactAutomationAdministration } from "@/components/communications/ContactAutomationAdministration";
const id = "22222222-2222-4222-8222-222222222222";
const snapshot = {
  ownerConfigured: true,
  total: 1,
  counts: {
    awaitingOwner: 0,
    ownerReconciliation: 1,
    retryWindowExpired: 0,
    messageWindowExpired: 0,
    intakeReconciliation: 0,
    inFlight: 0,
    withdrawn: 0,
  },
  recent: [
    {
      id,
      recipientMasked: "***@example.test",
      locale: "en",
      stream: "sales",
      createdAt: "2026-11-08T08:00:00Z",
      dueAt: "2026-11-08T08:00:00Z",
      withdrawnAt: null,
      closedAt: null,
      resolutionReference: null,
      ackState: "accepted",
      followupState: "owner_reconciliation_required",
      inFlight: false,
    },
  ],
};
const mount = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ContactAutomationAdministration locale="en" />
    </QueryClientProvider>,
  );
beforeEach(() => {
  vi.clearAllMocks();
  mocks.user = { id: "admin" };
  mocks.load.mockResolvedValue(snapshot);
  mocks.close.mockResolvedValue({ ...snapshot, recent: [] });
  mocks.withdraw.mockResolvedValue({
    ...snapshot,
    recent: [{ ...snapshot.recent[0], withdrawnAt: "2026-11-08T09:00:00Z" }],
  });
});
afterEach(cleanup);
describe("contact administration consumer", () => {
  it("shows an address reconciliation and invokes the actual withdrawal action for its request", async () => {
    mount();
    expect(await screen.findByText(/Owner address changed or missing/)).toBeVisible();
    expect(screen.getByText(/Provider accepted; delivery not confirmed/)).toBeVisible();
    expect(screen.getByText(/\*\*\*@example.test/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Record consent withdrawal" }));
    await waitFor(() =>
      expect(mocks.withdraw).toHaveBeenCalledExactlyOnceWith({ data: { requestId: id } }),
    );
    expect(await screen.findByText(/Consent withdrawal recorded/)).toBeVisible();
  });
  it("does not invent status when the protected read fails", async () => {
    mocks.load.mockRejectedValue(new Error("unavailable"));
    mount();
    expect(await screen.findByRole("alert")).toHaveTextContent("Actual status could not be loaded");
    expect(
      screen.queryByRole("button", { name: "Record consent withdrawal" }),
    ).not.toBeInTheDocument();
  });
  it("can find an older request by reference without exposing message content", async () => {
    mount();
    await screen.findByText(/Owner address changed or missing/);
    fireEvent.change(screen.getByLabelText("Contact request reference"), { target: { value: id } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await waitFor(() => expect(mocks.load).toHaveBeenCalledWith({ data: { requestId: id } }));
  });
});

describe("manual intake resolution", () => {
  it("calls the protected close action with a review reference without claiming acceptance", async () => {
    mocks.load.mockResolvedValue({
      ...snapshot,
      recent: [{ ...snapshot.recent[0], ackState: "intake_reconciliation_required" }],
    });
    mount();
    const input = await screen.findByLabelText("Review reference");
    fireEvent.change(input, { target: { value: "SUPPORT-123" } });
    fireEvent.click(
      screen.getByRole("button", {
        name: "Close for manual handling without confirming acceptance",
      }),
    );
    await waitFor(() =>
      expect(mocks.close).toHaveBeenCalledExactlyOnceWith({
        data: { requestId: id, reference: "SUPPORT-123" },
      }),
    );
  });
});

describe("a search that finds nothing", () => {
  const other = "33333333-3333-4333-8333-333333333333";
  const empty = { ...snapshot, total: 0, recent: [] };
  const nothing = "No visible request matches this search.";
  const answer = (forSearch: unknown) =>
    mocks.load.mockImplementation(({ data }: { data: { requestId?: string } }) =>
      data.requestId ? forSearch : Promise.resolve(snapshot),
    );
  const later = () => {
    let resolve!: (value: unknown) => void;
    let reject!: (error: Error) => void;
    const promise = new Promise((yes, no) => {
      resolve = yes;
      reject = no;
    });
    return { promise, resolve, reject };
  };
  const page = (locale: SupportedLocale = "en") => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const tree = (shown: SupportedLocale) => (
      <QueryClientProvider client={client}>
        <ContactAutomationAdministration locale={shown} />
      </QueryClientProvider>
    );
    const { rerender, container } = render(tree(locale));
    return { container, show: (next: SupportedLocale = locale) => rerender(tree(next)) };
  };
  const type = (value: string) =>
    fireEvent.change(screen.getByRole("textbox", { name: /Contact request reference|رقم طلب/ }), {
      target: { value },
    });
  const press = (name: RegExp) => fireEvent.click(screen.getByRole("button", { name }));
  const search = (value: string) => {
    type(value);
    press(/^(Search|بحث)$/);
  };
  const absent = () => expect(screen.queryByText(nothing)).not.toBeInTheDocument();

  it("says so once the search has finished, without the number or an account", async () => {
    answer(Promise.resolve(empty));
    const { container } = page();
    await screen.findByText(/Owner address changed or missing/);
    search(`  ${id} `);
    const message = await screen.findByText(nothing);
    expect(message).toHaveAttribute("role", "status");
    expect(message).toHaveTextContent(/^No visible request matches this search\.$/);
    expect(container.textContent).not.toContain(id);
    expect(container.textContent).not.toContain("@");
  });

  it("follows the language of the page", async () => {
    answer(Promise.resolve(empty));
    const { show } = page();
    search(id);
    await screen.findByText(nothing);
    for (const locale of ["ar-EG", "ar-MSA", "ar-Gulf"] as const) {
      show(locale);
      expect(screen.getByText("لا يوجد طلب ظاهر يطابق هذا البحث.")).toHaveAttribute(
        "role",
        "status",
      );
      absent();
    }
  });

  it("stays quiet while the answer is late", async () => {
    const wait = later();
    answer(wait.promise);
    page();
    await screen.findByText(/Owner address changed or missing/);
    search(id);
    expect(await screen.findByText("Loading…")).toBeVisible();
    absent();
    wait.resolve(empty);
    expect(await screen.findByText(nothing)).toBeVisible();
  });

  it("stays quiet when the search fails, at first or on a refresh", async () => {
    answer(Promise.reject(new Error("unavailable")));
    page();
    search(id);
    await screen.findByRole("alert");
    absent();
    answer(Promise.resolve(empty));
    press(/^Refresh$/);
    await screen.findByText(nothing);
    answer(Promise.reject(new Error("unavailable")));
    press(/^Refresh$/);
    await screen.findByRole("alert");
    absent();
  });

  it("does not trust saved data while it is refreshed", async () => {
    answer(Promise.resolve(empty));
    page();
    search(id);
    await screen.findByText(nothing);
    const wait = later();
    answer(wait.promise);
    press(/^Refresh$/);
    await waitFor(absent);
    expect(screen.getByText(/Shown \/ total/)).toHaveTextContent("0 / 0");
    wait.resolve(snapshot);
    await screen.findByText(/Owner address changed or missing/);
    absent();
  });

  it("does not trust saved data while a refresh waits for a connection", async () => {
    answer(Promise.resolve(empty));
    page();
    search(id);
    await screen.findByText(nothing);
    try {
      onlineManager.setOnline(false);
      press(/^Refresh$/);
      await waitFor(absent);
      expect(screen.getByText(/Shown \/ total/)).toHaveTextContent("0 / 0");
    } finally {
      onlineManager.setOnline(true);
    }
  });

  it("belongs to the number on screen only", async () => {
    answer(Promise.resolve(empty));
    page();
    search(id);
    await screen.findByText(nothing);
    type(other);
    absent();
    type(id);
    expect(screen.getByText(nothing)).toBeVisible();
    type("");
    absent();
  });

  it("does not carry an answer over to another search", async () => {
    const first = later();
    const second = later();
    mocks.load.mockImplementation(({ data }: { data: { requestId?: string } }) =>
      data.requestId === id
        ? first.promise
        : data.requestId === other
          ? second.promise
          : Promise.resolve(snapshot),
    );
    page();
    await screen.findByText(/Owner address changed or missing/);
    search(id);
    search(other);
    first.resolve(empty);
    await waitFor(() => expect(mocks.load).toHaveBeenCalledWith({ data: { requestId: other } }));
    await first.promise;
    expect(screen.getByText("Loading…")).toBeVisible();
    absent();
    second.resolve(empty);
    expect(await screen.findByText(nothing)).toBeVisible();
  });

  it("does not carry an answer over to another user, or to none", async () => {
    answer(Promise.resolve(empty));
    const { show } = page();
    search(id);
    await screen.findByText(nothing);
    const wait = later();
    answer(wait.promise);
    mocks.user = { id: "another-admin" };
    show();
    absent();
    search(id);
    absent();
    wait.resolve(empty);
    expect(await screen.findByText(nothing)).toBeVisible();
    mocks.user = null;
    show();
    absent();
  });

  it.each([
    ["rows", { ...snapshot, total: 1 }],
    ["rows with a zero total", { ...snapshot, total: 0 }],
    ["a total without rows", { ...empty, total: 1 }],
  ])("stays quiet with %s", async (_, result) => {
    answer(Promise.resolve(result));
    page();
    search(id);
    await waitFor(() => expect(mocks.load).toHaveBeenCalledWith({ data: { requestId: id } }));
    await screen.findByText(/Shown \/ total/);
    absent();
  });

  it("stays quiet for the general list, even an empty one", async () => {
    mocks.load.mockResolvedValue(empty);
    page();
    expect(await screen.findByText(/Shown \/ total/)).toHaveTextContent("0 / 0");
    absent();
    search(" ");
    absent();
  });
});
