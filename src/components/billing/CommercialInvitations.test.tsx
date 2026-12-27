import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { CommercialInvitations } from "./CommercialInvitations";
const api = vi.hoisted(() => ({ get: vi.fn(), accept: vi.fn() }));
vi.mock("@/lib/billing/commercial-invitations.functions", () => ({
  getCommercialInvitations: api.get,
  acceptCommercialInvitation: api.accept,
}));
const userId = "11111111-1111-4111-8111-111111111111";
beforeEach(() => vi.resetAllMocks());
function show() {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <CommercialInvitations userId={userId} locale="en" />
    </QueryClientProvider>,
  );
}
describe("invitation acceptance", () => {
  it("shows independent 100-question course and 300-question comprehensive invitations without a subscription", async () => {
    api.get.mockResolvedValue([
      {
        id: "single",
        scope_mode: "selected",
        grant_kind: "single_curriculum",
        monthly_questions: 100,
        catalogues: ["academic:course"],
        catalogue_details: [{ id: "academic:course", title: "Course title" }],
        duration_days: 30,
        accepted_at: null,
        ends_at: null,
      },
      {
        id: "full",
        scope_mode: "all_published",
        grant_kind: "comprehensive",
        monthly_questions: 300,
        catalogues: [],
        duration_days: null,
        accepted_at: null,
        ends_at: null,
      },
    ]);
    show();
    expect(await screen.findByText(/100 monthly questions/)).toBeInTheDocument();
    expect(screen.getByText(/300 monthly questions/)).toBeInTheDocument();
    expect(
      screen.getAllByRole("button", { name: "Accept invitation and start access" }),
    ).toHaveLength(2);
    expect(api.accept).not.toHaveBeenCalled();
  });
  it("shows exact curricula and duration without automatically starting the grant", async () => {
    api.get.mockResolvedValue([
      {
        id: "grant",
        scope_mode: "selected",
        catalogues: ["academic:course"],
        catalogue_details: [{ id: "academic:course", title: "Course title" }],
        duration_days: 30,
        accepted_at: null,
        ends_at: null,
      },
    ]);
    api.accept.mockResolvedValue({ id: "grant" });
    show();
    expect(await screen.findByText("Course title")).toBeInTheDocument();
    expect(screen.getByText("30 days from acceptance")).toBeInTheDocument();
    expect(api.accept).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Accept invitation and start access" }));
    await waitFor(() =>
      expect(api.accept).toHaveBeenCalledWith({
        data: { expectedAccountId: userId, invitationId: "grant" },
      }),
    );
  });
  it("retains failed invitations for retry", async () => {
    api.get.mockResolvedValue([
      {
        id: "grant",
        scope_mode: "all_published",
        catalogues: [],
        duration_days: null,
        accepted_at: null,
        ends_at: null,
      },
    ]);
    api.accept.mockRejectedValue(new Error("offline"));
    show();
    fireEvent.click(
      await screen.findByRole("button", { name: "Accept invitation and start access" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not accept");
  });
});

describe("invitation deadlines", () => {
  const pending = {
    id: "new",
    scope_mode: "all_published",
    catalogues: [],
    duration_days: 14,
    accepted_at: null,
    ends_at: null,
    accept_before: "2026-01-04T22:30:05.123456+00:00",
    acceptance_expired: false,
  };
  it("rechecks an open page after a failed read without accepting the invitation", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const live = { ...pending, checked_at_ms: Date.parse(pending.accept_before) - 3000 };
    api.get.mockResolvedValueOnce([live]).mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue([{ ...live, acceptance_expired: true }]);
    const view = show();
    try {
      await act(async () => { await vi.advanceTimersByTimeAsync(50); });
      expect(screen.getByRole("button", { name: /Accept invitation/ })).toBeVisible();
      await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
      expect(api.get).toHaveBeenCalledTimes(2);
      expect(screen.getByText(/Could not load invitations/)).toBeVisible();
      await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
      expect(screen.queryByRole("button", { name: /Accept invitation/ })).toBeNull();
      expect(screen.getByText(/deadline has passed/)).toBeVisible();
      expect(api.get).toHaveBeenCalledTimes(3);
      expect(api.accept).not.toHaveBeenCalled();
    } finally {
      view.unmount();
      vi.useRealTimers();
    }
  });

  it.each(["delay", "focus"])("rechecks the learner deadline on %s", async (reason) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const live = { ...pending, checked_at_ms: Date.parse(pending.accept_before) - 5000 };
    api.get.mockImplementationOnce(async () => {
      await new Promise((resolve) => setTimeout(resolve, 2500));
      return [live];
    }).mockResolvedValue([{ ...live, acceptance_expired: true }]);
    const view = show();
    try {
      await act(async () => { await vi.advanceTimersByTimeAsync(2600); });
      expect(screen.getByRole("button", { name: /Accept invitation/ })).toBeVisible();
      if (reason === "focus") {
        act(() => { window.dispatchEvent(new Event("focus")); });
      }
      await act(async () => { await vi.advanceTimersByTimeAsync(reason === "focus" ? 100 : 2500); });
      expect(screen.queryByRole("button", { name: /Accept invitation/ })).toBeNull();
      expect(screen.getByText(/deadline has passed/)).toBeVisible();
      expect(api.get).toHaveBeenCalledTimes(2);
      expect(api.accept).not.toHaveBeenCalled();
    } finally {
      view.unmount();
      vi.useRealTimers();
    }
  });

  it("ignores a pending response and its deadline after switching accounts", async () => {
    let complete!: (value: unknown) => void;
    api.get.mockImplementationOnce(() => new Promise((r) => { complete = r; }))
      .mockResolvedValue([]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const tree = (id: string) => (
      <QueryClientProvider client={client}>
        <CommercialInvitations userId={id} locale="en" />
      </QueryClientProvider>
    );
    const view = render(tree(userId));
    await waitFor(() => expect(api.get).toHaveBeenCalledOnce());
    view.rerender(tree("22222222-2222-4222-8222-222222222222"));
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
    await act(async () => {
      complete([{ ...pending, checked_at_ms: Date.parse(pending.accept_before) - 3000 }]);
    });
    expect(screen.queryByText(/14 days from acceptance/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Accept invitation/ })).toBeNull();
    expect(api.accept).not.toHaveBeenCalled();
    view.unmount();
  });

  it("uses the server decision even if the client clock disagrees", async () => {
    api.get.mockResolvedValueOnce([pending]).mockResolvedValue([
      { ...pending, acceptance_expired: true },
    ]);
    api.accept.mockRejectedValue(new Error("INVITATION_ACCEPT_FAILED"));
    show();
    expect(await screen.findByText(/Accept before.*5 January 2026.*00:30:05.*Cairo time/)).toBeVisible();
    expect(screen.getByText(/14 days from acceptance/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /Accept invitation/ }));
    expect(await screen.findByText(/deadline has passed/)).toBeVisible();
    expect(screen.queryByRole("button", { name: /Accept invitation/ })).toBeNull();
    expect(api.accept).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("keeps an old invitation usable alongside an expired one", async () => {
    api.get.mockResolvedValue([
      { ...pending, acceptance_expired: true },
      { ...pending, id: "original", accept_before: null },
    ]);
    show();
    expect(await screen.findByText(/deadline has passed/)).toBeVisible();
    expect(screen.queryByText(/Accept before/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Accept invitation/ }));
    expect(api.accept).toHaveBeenCalledWith({
      data: { invitationId: "original", expectedAccountId: userId },
    });
  });
});
