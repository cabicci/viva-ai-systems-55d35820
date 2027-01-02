import type { ComponentType, ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  owner: "admin-a",
  page: null as ComponentType | null,
  list: vi.fn(),
  download: vi.fn(),
  remove: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: ComponentType }) => {
    state.page = options.component;
    return options;
  },
  Link: () => null,
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/admin-route-guard", () => ({ requireAdminBeforeLoad: vi.fn() }));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ user: { id: state.owner } }) }));
vi.mock("@/components/AdminGate", () => ({
  AdminGate: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/dashboard/Sidebar", () => ({ Sidebar: () => null }));
vi.mock("@/components/admin/PhaseRibbon", () => ({ PhaseRibbon: () => null }));
vi.mock("@/lib/roadmap.functions", () => ({
  listRoadmapItems: async () => [],
  createRoadmapItem: vi.fn(),
  updateRoadmapItem: vi.fn(),
  deleteRoadmapItem: vi.fn(),
}));
vi.mock("@/lib/dna-report.functions", () => ({
  generateDnaReport: vi.fn(),
  listDnaReports: state.list,
  downloadDnaReport: state.download,
  deleteDnaReport: state.remove,
}));
import "@/routes/roadmap.index";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("drops the current preview and list when a different administrator opens the archive", async () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Page = state.page!;
  const view = () => (
    <QueryClientProvider client={qc}>
      <Page />
    </QueryClientProvider>
  );
  const name = "dna-report-2027-01-02-0100-b21c3bd5-7f6d-4058-bd32-d056f1a75bcb.md";
  state.list
    .mockResolvedValueOnce({ reports: [{ name, path: name }] })
    .mockResolvedValueOnce({ reports: [] });
  state.download.mockResolvedValueOnce({ markdown: "Synthetic admin report", path: name });
  const { rerender } = render(view());
  expect(await screen.findByText(name)).toBeVisible();
  expect(screen.getByText(/التقارير القديمة/)).toBeVisible();
  fireEvent.click(screen.getByTitle("فتح + تنزيل"));
  expect(await screen.findByText("Synthetic admin report")).toBeVisible();
  expect(state.download).toHaveBeenCalledWith({ data: { path: name } });

  state.owner = "admin-b";
  rerender(view());
  expect(screen.queryByText(name)).toBeNull();
  expect(screen.queryByText("Synthetic admin report")).toBeNull();
  await waitFor(() => expect(screen.getByText(/مفيش تقارير محفوظة/)).toBeVisible());
  expect(state.list).toHaveBeenCalledTimes(2);
  expect(state.remove).not.toHaveBeenCalled();
  qc.clear();
});
