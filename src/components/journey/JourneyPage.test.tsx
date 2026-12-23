import { render, screen, waitFor, within, cleanup, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { beforeEach, afterEach, it, expect, vi } from "vitest";
import {
  getCurriculumLessonLabel,
  getCurriculumPathLabel,
} from "@/lib/locale-curriculum/resolve-curriculum-label";
import { JourneyPage } from "./JourneyPage";
vi.mock("./LearningRecordPanel", () => ({ LearningRecordPanel: () => <section data-testid="learning-record-panel" /> }));
const state = vi.hoisted(() => ({
  locale: "en",
  tier: "pro_plus",
  admin: false,
  aiError: false,
  technicalError: false,
  user: "parent-a",
  generation: { value: 1 },
  profiles: [] as { id: string; level_id: string; display_name: string }[],
  visits: [] as unknown[],
  rpc: vi.fn(),
  selectChild: vi.fn(),
}));
vi.mock("@/lib/course-system/intake/client", () => ({ curriculumCatalogue: async () => [] }));
vi.mock("@/lib/kids/active-profile", () => ({ setActiveKidsProfile: state.selectChild }));
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user: { id: state.user }, loading: false,
    authGeneration: state.generation,
    isAuthGenerationCurrent: (generation: unknown) => generation === state.generation }),
}));
vi.mock("@/lib/locale/locale-context", () => ({
  useLocale: () => ({ locale: state.locale, dir: state.locale === "en" ? "ltr" : "rtl" }),
}));
vi.mock("@/lib/entitlements", async (original) => ({
  ...(await original<object>()),
  useEntitlement: () => ({ tier: state.tier, isAdmin: state.admin, isLoaded: true }),
}));
vi.mock("@/lib/lesson-progress", () => ({
  useLessonProgress: () => ({
    isLoaded: true,
    isError: state.aiError,
    refetch: vi.fn(),
    getStatus: () => "not-started",
  }),
}));
vi.mock("@/lib/journey/client", () => ({
  useJourneyVisits: () => ({
    data: state.visits,
    isSuccess: true,
    isError: false,
    refetch: vi.fn(),
  }),
}));
vi.mock("@/lib/kids/parent-state", () => ({
  useKidsParentStateSource: () => ({ state: "ready", profiles: state.profiles, refresh: vi.fn() }),
}));
vi.mock("@/components/site/Navbar", () => ({ Navbar: () => null }));
vi.mock("@/components/site/Footer", () => ({ Footer: () => null }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: state.rpc } }));
vi.mock("@/lib/technical-education/client", () => ({
  technicalCompleted: (entry?: {
    read: boolean;
    quizPassed: boolean;
    practiceReviewed: boolean;
  }) =>
    entry ? Number(entry.read) + Number(entry.quizPassed) + Number(entry.practiceReviewed) : 0,
  technicalCommand: async () => {
    if (state.technicalError) throw new Error("offline");
    return {
      paid: true,
      progress: { "M01-L01": { read: true, quizPassed: true, practiceReviewed: true } },
    };
  },
}));
vi.mock("@/lib/academic-education/client", () => ({
  academicCatalogue: async () => [
    {
      id: "AC-BUS",
      title: "Academic fixture",
      lessons: [
        { id: "AC-BUS-M01-L01", title: "Academic start", introductory: true },
        { id: "AC-BUS-M01-L02", title: "Academic next", introductory: false },
      ],
    },
  ],
  academicCommand: async () => ({
    progress: { "AC-BUS-M01-L01": { read: true, quizPassed: true, practiceSubmitted: true } },
  }),
}));
function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRootRoute({ component: JourneyPage });
  const router = createRouter({ routeTree: root, history: createMemoryHistory({ initialEntries: ["/"] }) });
  const view = render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { ...view, client };
}
beforeEach(() => {
  state.generation = { value: 1 };
  state.locale = "en";
  state.tier = "pro_plus";
  state.admin = false;
  state.aiError = false;
  state.technicalError = false;
  state.profiles = [];
  state.visits = [];
  state.rpc.mockImplementation(async (name: string, args: { p_profile: string }) => ({
    data:
      name === "kids_journey"
        ? { allowed: [1, 2], completed: args.p_profile === "child-a" ? [1] : [] }
        : true,
    error: null,
  }));
});
afterEach(cleanup);
it.each(["ar-EG", "ar-MSA", "ar-Gulf", "en"] as const)(
  "renders one AI path and separate Technical and Academic progress in %s",
  async (locale) => {
    state.locale = locale;
    const { container } = setup();
    await screen.findByText("Academic fixture");
    const cards = container.querySelectorAll("[data-journey-path]");
    expect(cards).toHaveLength(3);
    expect(screen.getByRole("main").parentElement).toHaveAttribute(
      "dir",
      locale === "en" ? "ltr" : "rtl",
    );
    const percentages = { "ai:ai": 0, "technical:furniture": 1, "academic:AC-BUS": 50 };
    for (const [id, percent] of Object.entries(percentages)) {
      const card = container.querySelector<HTMLElement>('[data-journey-path="' + id + '"]')!;
      const title = within(card).getByRole("heading", { level: 3 }).textContent!;
      const bar = within(card).getByRole("progressbar");
      expect(title.trim()).not.toBe("");
      expect(bar).toHaveAttribute("aria-valuenow", String(percent));
      expect(bar).toHaveAttribute("aria-valuetext", percent + (locale === "en" ? "%" : "٪"));
      expect(bar).toHaveAccessibleName(title);
      for (const node of [card, ...card.querySelectorAll("[class]")]) {
        expect(node.className.toString()).not.toMatch(/(?:^|\s|:)text-(?:left|right)(?:\s|$)/);
      }
      if (id === "ai:ai") {
        expect(card).toHaveTextContent(getCurriculumPathLabel(locale, "intro", "title"));
        expect(card).toHaveTextContent(getCurriculumLessonLabel(locale, "intro-m1-l1-what-is-ai"));
        if (locale === "en") expect(card.textContent).not.toMatch(/[\u0600-\u06ff]/);
      }
    }
    expect(container.querySelector('[data-journey-path="ai:ai"]')).toHaveTextContent("0 / 100");
    expect(container.querySelector('[data-journey-path="technical:furniture"]')).toHaveTextContent(
      "1 / 80",
    );
    expect(container.querySelector('[data-journey-path="academic:AC-BUS"]')).toHaveTextContent(
      "1 / 2",
    );
    for (const a of container.querySelectorAll("main a[href]"))
      expect(a.getAttribute("href")).toContain(`locale=${locale}`);
    expect(container.querySelector('a[href^="/ai-assistant"]')).toBeNull();
  },
);
it("Pro excludes Builder and never resumes a formerly accessible Builder step", async () => {
  state.tier = "pro";
  state.visits = [
    {
      line: "ai",
      course_id: "ai",
      subject_id: "parent-a",
      lesson_id: "builder-m1-l1-what-is-a-system",
      visited_at: "2026-10-07T07:00:00Z",
    },
  ];
  const { container } = setup();
  await screen.findByText("Academic fixture");
  expect(container.querySelector('[data-journey-path="ai:ai"]')).toHaveTextContent("0 / 71");
  expect(screen.queryByRole("heading", { name: "Continue where you left off" })).toBeNull();
});
it("keeps both children's progress independent and selects the child before resume", async () => {
  state.profiles = [
    { id: "child-a", level_id: "level-1", display_name: "Child A" },
    { id: "child-b", level_id: "level-1", display_name: "Child B" },
  ];
  const { container } = setup();
  await waitFor(() =>
    expect(container.querySelector('[data-journey-path="kids:child-b"]')).not.toBeNull(),
  );
  expect(container.querySelector('[data-journey-path="kids:child-a"]')).toHaveTextContent("1 / 2");
  expect(container.querySelector('[data-journey-path="kids:child-b"]')).toHaveTextContent("0 / 2");
  const childB = container.querySelector('[data-journey-path="kids:child-b"]')!;
  fireEvent.click(within(childB as HTMLElement).getByRole("link", { name: "Path contents" }));
  expect(state.selectChild).toHaveBeenLastCalledWith("parent-a", "child-b");
  const childA = container.querySelector('[data-journey-path="kids:child-a"]')!;
  fireEvent.click(within(childA as HTMLElement).getByRole("link", { name: "Next step" }));
  expect(state.selectChild).toHaveBeenLastCalledWith("parent-a", "child-a");
});
it("offers all Kids admin previews without invented child progress", async () => {
  state.admin = true;
  setup();
  await screen.findByText("Academic fixture");
  expect(screen.getAllByRole("link", { name: "Admin preview" })).toHaveLength(3);
  expect(screen.queryByText("Child A")).toBeNull();
});
it("does not render zero progress when a source failed", async () => {
  state.technicalError = true;
  state.aiError = true;
  const { container } = setup();
  await screen.findByText("Academic fixture");
  expect(container.querySelector('[data-journey-path="ai:ai"]')).toBeNull();
  expect(container.querySelector('[data-journey-path="technical:furniture"]')).toBeNull();
  expect(screen.getAllByRole("alert")).toHaveLength(2);
});
it("global resume selects the most recently visited eligible adult path", async () => {
  state.visits = [
    {
      line: "academic",
      course_id: "AC-BUS",
      subject_id: "parent-a",
      lesson_id: "AC-BUS-M01-L02",
      visited_at: "2026-10-07T09:00:00Z",
    },
    {
      line: "technical",
      course_id: "furniture",
      subject_id: "parent-a",
      lesson_id: "M01-L01",
      visited_at: "2026-10-07T08:00:00Z",
    },
  ];
  setup();
  const heading = await screen.findByRole("heading", { name: "Continue where you left off" });
  expect(within(heading.closest("section")!).getByRole("link")).toHaveAttribute(
    "href",
    "/academic/learn/AC-BUS-M01-L02?locale=en",
  );
});
