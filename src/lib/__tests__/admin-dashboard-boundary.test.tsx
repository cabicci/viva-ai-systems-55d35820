import type { ComponentType, ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The real admin page, role hook, ribbon, Facebook box and connections screen, over made-up answers.
 * A fresh mount without a role on the overview, failed reports and a change of administrator are in
 * admin-report-errors.test.tsx; this file is about the role changing around the answers.
 */
const mocks = vi.hoisted(() => ({
  page: null as ComponentType | null,
  tab: undefined as "connections" | undefined,
  account: "first",
  role: vi.fn(),
  session: vi.fn(),
  fetch: vi.fn(),
  overview: vi.fn(),
  activity: vi.fn(),
  insights: vi.fn(),
  users: vi.fn(),
  ribbon: vi.fn(),
  facebook: vi.fn(),
}));

vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute:
    () =>
    (options: {
      component: ComponentType;
      validateSearch: (input: Record<string, unknown>) => unknown;
    }) => {
      mocks.page = options.component;
      return { ...options, useSearch: () => options.validateSearch({ tab: mocks.tab }) };
    },
  Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
}));
vi.mock("@/lib/admin-route-guard", () => ({ requireAdminBeforeLoad: vi.fn() }));
vi.mock("@/lib/admin.functions", () => ({
  getAdminOverview: mocks.overview,
  getAdminActivity: mocks.activity,
  getAdminInsights: mocks.insights,
  listUsers: mocks.users,
}));
vi.mock("@/lib/roadmap.functions", () => ({ getRoadmapPhaseStats: mocks.ribbon }));
vi.mock("@/lib/facebook-connect.functions", () => ({ facebookConnect: mocks.facebook }));
vi.mock("@/lib/locale/locale-context", () => ({ useLocale: () => ({ locale: "en" }) }));
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({
    user: { id: mocks.account, email: `${mocks.account}@example.test` },
    loading: false,
    authGeneration: mocks.account,
    authContinuity: { continuity: 1 },
    isAuthGenerationCurrent: (generation: string) => generation === mocks.account,
  }),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: { getSession: mocks.session },
    rpc: (name: string, args?: { _user_id: string }) => {
      const now = Date.now();
      const at = (ms: number) => new Date(now + ms).toISOString();
      if (name === "has_role") return mocks.role(args?._user_id);
      if (name === "get_my_billing_access_tier")
        return Promise.resolve({ data: "free", error: null });
      if (name === "get_my_commercial_access")
        return Promise.resolve({
          data: {
            ai_lifetime_access: false,
            ai_lesson_ids: [],
            server_time: at(0),
            check_at: at(30_000),
          },
          error: null,
        });
      return Promise.resolve({ data: null, error: { message: "not part of this test" } });
    },
  },
}));
import "@/routes/admin.index";

const ROLE_KEY = "user-is-admin";
const granted = { data: true, error: null };
const denied = { data: false, error: null };
const grant = { id: "made-up-grant", client: "made-up-client", scopes: [], expiresAt: "infinity" };
const answers = {
  overview: { totalUsers: 314159, subscriptionSnapshot: null },
  activity: {
    signups: [],
    lessons: [
      { lessonId: "made-up-lesson", userId: "made-up", status: "completed", updatedAt: null },
    ],
    missions: [],
  },
  insights: {
    pathDistribution: [{ pathId: "made-up-path", activeUsers: 1, completedLessons: 1 }],
    dropOffLessons: [],
  },
  users: {
    users: [{ id: "made-up", email: "learner@example.test", lastSignInAt: null, createdAt: null }],
    page: 1,
    pageSize: 25,
    total: 1,
    hasMore: false,
  },
  ribbon: {
    currentPhase: "A",
    stats: { A: { total: 2, done: 1, in_progress: 0 } },
  },
};
type Report = keyof typeof answers;
const reports = Object.keys(answers) as Report[];
const connections = () => Response.json({ kind: "connections", grants: [grant] });

const later = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};

/** Every way in which this page can ask for something administrative. */
const requests = () =>
  [...reports.map((name) => mocks[name]), mocks.facebook, mocks.fetch].reduce(
    (sum, mock) => sum + mock.mock.calls.length,
    0,
  );
const views = {
  overview: {
    tab: undefined,
    requests: reports.length,
    shown: [
      (314159).toLocaleString("ar-EG"),
      "made-up-lesson",
      "made-up-path",
      "learner@example.test",
      /Phase A/,
      "Connect Facebook",
      "المدفوعات والمجموعات والعروض",
    ],
  },
  connections: {
    tab: "connections",
    requests: 1,
    shown: ["اتصالات مساعدك الشخصي", "made-up-client", "إلغاء الاتصال"],
  },
} as const;
type View = (typeof views)[keyof typeof views];

const clients: QueryClient[] = [];
function mount(view: View) {
  mocks.tab = view.tab;
  // The same defaults as the site, retries included.
  const client = new QueryClient();
  clients.push(client);
  const Page = mocks.page!;
  const tree = () => (
    <QueryClientProvider client={client}>
      <Page />
    </QueryClientProvider>
  );
  const { container, rerender } = render(tree());
  return {
    client,
    container,
    changeAccount: (account: string) => {
      mocks.account = account;
      rerender(tree());
    },
  };
}
/** Long enough for every automatic refresh and retry on the page. */
const wait = (ms = 150_000) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
/** Long enough for ready answers, too short for any refresh or retry. */
const settle = () => wait(100);
const recheckRole = (client: QueryClient) =>
  act(async () => {
    void client.refetchQueries({ queryKey: [ROLE_KEY] });
    await vi.advanceTimersByTimeAsync(100);
  });

const expectShown = (view: View) => {
  for (const text of view.shown) expect(screen.getByText(text)).toBeVisible();
  expect(screen.getByRole("navigation", { name: "لوحة الإدارة" })).toBeVisible();
};
/** Only the refusal and the way back, in any view. */
const expectRefused = (container: HTMLElement) => {
  expect(container.textContent).toBe("صفحة محظورةدي صفحة للأدمن بس.رجوع للوحة");
  expect(screen.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
    "/dashboard",
  ]);
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
};
const expectWaiting = (container: HTMLElement) => {
  expect(container.textContent).toBe("");
  expect(container.querySelector("a, button, input")).toBeNull();
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  mocks.account = "first";
  mocks.role.mockResolvedValue(granted);
  mocks.session.mockImplementation(async () => ({
    data: { session: { user: { id: mocks.account }, access_token: "made-up" } },
  }));
  mocks.fetch.mockImplementation(async () => connections());
  for (const name of reports) mocks[name].mockResolvedValue(answers[name]);
  vi.stubGlobal("fetch", mocks.fetch);
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe.each(Object.entries(views))("the %s view of the admin page", (_name, view) => {
  /** Holds every answer that the view asks for. */
  const hold = () => {
    const held = later<void>();
    for (const report of reports)
      mocks[report].mockImplementation(() => held.promise.then(() => answers[report]));
    mocks.fetch.mockImplementation(() => held.promise.then(connections));
    return held;
  };

  it("shows and asks for nothing until the role is known, then opens", async () => {
    const role = later<typeof granted>();
    mocks.role.mockReturnValue(role.promise);
    const { container } = mount(view);
    await wait();
    expectWaiting(container);
    expect(requests()).toBe(0);
    role.resolve(granted);
    await settle();
    expectShown(view);
    expect(requests()).toBe(view.requests);
  });

  it.each([
    ["a missing role", denied],
    ["a refused role check", { data: true, error: { message: "refused" } }],
  ])("shows the refusal only, and asks for nothing, with %s", async (_, answer) => {
    mocks.role.mockResolvedValue(answer);
    const { container } = mount(view);
    await wait();
    expectRefused(container);
    expect(requests()).toBe(0);
  });

  it("shows and asks for nothing when the role check fails", async () => {
    mocks.role.mockRejectedValue(new Error("unavailable"));
    const { container } = mount(view);
    await wait();
    expectWaiting(container);
    expect(requests()).toBe(0);
  });

  it.each(["arrives", "fails"])(
    "stays closed when the role goes away before an answer that %s",
    async (end) => {
      const held = hold();
      const { client, container } = mount(view);
      await settle();
      expect(requests()).toBe(view.requests);
      mocks.role.mockResolvedValue(denied);
      await recheckRole(client);
      expectRefused(container);
      if (end === "arrives") held.resolve();
      else held.reject(new Error("refused"));
      await wait();
      expectRefused(container);
      expect(requests()).toBe(view.requests);
    },
  );

  it("takes everything away when the role goes away, and stops refreshing", async () => {
    const { client, container } = mount(view);
    await settle();
    expectShown(view);
    const before = requests();
    mocks.role.mockResolvedValue(denied);
    await recheckRole(client);
    expectRefused(container);
    await wait();
    expectRefused(container);
    expect(requests()).toBe(before);
  });

  it("takes everything away when the role can no longer be checked", async () => {
    const { client, container } = mount(view);
    await settle();
    expectShown(view);
    const before = requests();
    mocks.role.mockRejectedValue(new Error("unavailable"));
    await recheckRole(client);
    // The check is tried three more times, over seven seconds, before it counts as failed.
    await wait(10_000);
    expectWaiting(container);
    expect(requests()).toBe(before);
    await wait();
    expectWaiting(container);
    expect(requests()).toBe(before);
  });

  it("keeps a late answer from the next account, which has no role", async () => {
    const held = hold();
    const { changeAccount, container } = mount(view);
    await settle();
    expect(requests()).toBe(view.requests);
    const next = later<typeof denied>();
    mocks.role.mockReturnValue(next.promise);
    changeAccount("second");
    expectWaiting(container);
    held.resolve();
    await wait();
    expectWaiting(container);
    next.resolve(denied);
    await wait();
    expectRefused(container);
    expect(mocks.role).toHaveBeenLastCalledWith("second");
    expect(requests()).toBe(view.requests);
  });

  it("opens again once the role is back", async () => {
    mocks.role.mockResolvedValue(denied);
    const { client, container } = mount(view);
    await settle();
    expectRefused(container);
    mocks.role.mockResolvedValue(granted);
    await recheckRole(client);
    await settle();
    expectShown(view);
    expect(requests()).toBe(view.requests);
  });
});

describe("a connection step in progress when the role goes away", () => {
  it("does not send a request that was still waiting for the session", async () => {
    const session = later<unknown>();
    mocks.session.mockReturnValue(session.promise);
    const { client, container } = mount(views.connections);
    await settle();
    mocks.role.mockResolvedValue(denied);
    await recheckRole(client);
    session.resolve({ data: { session: { user: { id: "first" }, access_token: "made-up" } } });
    await wait();
    expectRefused(container);
    expect(requests()).toBe(0);
  });

  it("does not read the list again after an answer that comes too late", async () => {
    const { client, container } = mount(views.connections);
    await settle();
    const answer = later<Response>();
    mocks.fetch.mockReturnValue(answer.promise);
    fireEvent.click(screen.getByRole("button", { name: "إلغاء الاتصال" }));
    await settle();
    expect(mocks.fetch).toHaveBeenLastCalledWith(
      "/api/mcp/consent",
      expect.objectContaining({ method: "POST" }),
    );
    expect(requests()).toBe(2);
    mocks.role.mockResolvedValue(denied);
    await recheckRole(client);
    answer.resolve(Response.json({ revoked: true }));
    await wait();
    expectRefused(container);
    expect(requests()).toBe(2);
  });
});
