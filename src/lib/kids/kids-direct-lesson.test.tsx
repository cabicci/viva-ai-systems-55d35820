import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode, useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KidsLessonPage } from "../../routes/kids.$levelId.$lessonNumber";

const mock = vi.hoisted(() => ({
  refresh: vi.fn(), useKidsParentState: vi.fn(), invoke: vi.fn(),
  parseLesson: vi.fn(), parsePlayback: vi.fn(),
  getActive: vi.fn(), setActive: vi.fn(), clearActive: vi.fn(),
  isAdmin: false, actorId: "parent-1" as string | null, authLoading: false,
  freeTargets: [] as string[], campaignRpc: vi.fn(),
  authRef: { current: Object.freeze({ value: 0 }) as Readonly<{ value: number }> },
  parentLease: { current: {} },
  locale: "en",
  params: { levelId: "level-2", lessonNumber: "1" },
  parentStateRead: undefined as (() => void) | undefined,
  parentProfilesRead: undefined as (() => void) | undefined,
  functionsRead: undefined as (() => void) | undefined,
  invokeRead: undefined as (() => void) | undefined,
  parseLessonRead: undefined as (() => void) | undefined,
  parsePlaybackRead: undefined as (() => void) | undefined,
  actualBody: false, freshFunctions: false, receivers: [] as object[], bodyCalls: [] as unknown[],
  actualAssistant: false, panelInstances: 0, panelLive: 0, panelSends: 0,
  pendingAnswer: undefined as Promise<string> | undefined,
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: object) => ({ ...options, useParams: () => mock.params }),
  Link: ({ children }: { children: React.ReactNode }) => <a href="#">{children}</a>,
  notFound: () => new Error("Not found"),
}));
vi.mock("@/components/site/Navbar", () => ({ Navbar: () => null }));
vi.mock("@/components/site/Footer", () => ({ Footer: () => null }));
vi.mock("@/components/journey/JourneyVisitRecorder", () => ({ JourneyVisitRecorder: () => null }));
vi.mock("@/components/journey/KidsStepCompletion", () => ({ KidsStepCompletion: () => null }));
vi.mock("@/components/assistant/CourseLessonAssistant", async () => {
  const actual = await vi.importActual<typeof import("@/components/assistant/CourseLessonAssistant")>("@/components/assistant/CourseLessonAssistant");
  return { CourseLessonAssistant: (props: React.ComponentProps<typeof actual.CourseLessonAssistant>) =>
    mock.actualAssistant ? <actual.CourseLessonAssistant {...props} /> : null };
});
vi.mock("@/lib/course-system/contract", () => ({ inheritedCoursePlatform: () => undefined }));
vi.mock("@/lib/locale/ui-strings", () => ({ getUiString: (_locale: string, key: string) => ({
  "learn.assistant.fab": "Ask AI", "learn.assistant.fabAria": "Ask AI",
  "sidebar.assistant": "Fixture assistant", "dashboard.hint.close": "Close assistant",
} as Record<string, string>)[key] ?? key }));
vi.mock("@/components/academic-education/AcademicAssistantPanel", () => ({ AcademicAssistantPanel: () => null }));
vi.mock("@/components/assistant/AssistantPanel", () => ({ AssistantPanel: () => null }));
vi.mock("@/components/assistant/LessonAssistantAccess", () => ({ LessonAssistantAccess: () => null }));
vi.mock("lucide-react", () => ({ MessageCircle: () => null, X: () => null }));
vi.mock("@/components/assistant/CardPathAssistant", () => ({ CardPathAssistant: () => {
  const [instance] = useState(() => ++mock.panelInstances);
  const [answer, setAnswer] = useState("");
  useEffect(() => { mock.panelLive++; return () => { mock.panelLive--; }; }, []);
  return <section data-testid="fixture-conversation" data-instance={instance}>
    <button onClick={() => { mock.panelSends++; void mock.pendingAnswer?.then(setAnswer); }}>Start fixture reply</button>
    <output>{answer}</output>
  </section>;
} }));
vi.mock("@/components/kids/KidsLessonBody", async () => {
  const actual = await vi.importActual<typeof import("@/components/kids/KidsLessonBody")>("@/components/kids/KidsLessonBody");
  return {
  KidsLessonBody: (props: React.ComponentProps<typeof actual.KidsLessonBody>) => {
    mock.bodyCalls.push(props);
    if (mock.actualBody) return <actual.KidsLessonBody {...props} />;
    return <section><div>Opened protected lesson</div><output data-testid="opened-context">{JSON.stringify({
      title: props.lesson.title, profileId: props.profileId, levelId: props.levelId,
      lessonNumber: props.lessonNumber, locale: props.locale,
    })}</output></section>;
  },
}; });
vi.mock("@/lib/kids/lesson-client", () => ({
  get parseProtectedLesson() { mock.parseLessonRead?.(); return mock.parseLesson; },
  get parseProtectedPlayback() { mock.parsePlaybackRead?.(); return mock.parsePlayback; },
}));
vi.mock("@/lib/kids/parent-state", () => ({ useKidsParentState: mock.useKidsParentState }));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({
  user: mock.actorId ? { id: mock.actorId } : null, loading: mock.authLoading,
  authGeneration: mock.authRef.current,
  isAuthGenerationCurrent: (captured: object) => captured === mock.authRef.current,
}) }));
vi.mock("@/lib/entitlements", () => ({ useEntitlement: () => ({ isAdmin: mock.isAdmin, freeTargets: mock.freeTargets }) }));
vi.mock("@/integrations/supabase/client", () => {
  const make = () => ({ get invoke() { mock.invokeRead?.(); return mock.invoke; } });
  const stable = make();
  return { supabase: { rpc: mock.campaignRpc, get functions() {
    mock.functionsRead?.();
    const receiver = mock.freshFunctions ? make() : stable;
    mock.receivers.push(receiver);
    return receiver;
  } } };
});
vi.mock("@/lib/kids/active-profile", () => ({
  getActiveKidsProfile: mock.getActive, setActiveKidsProfile: mock.setActive,
  clearActiveKidsProfile: mock.clearActive,
}));
vi.mock("@/lib/locale/locale-context", () => ({
  useLocale: () => ({ locale: mock.locale, dir: mock.locale === "en" ? "ltr" : "rtl" }),
}));
vi.mock("@/lib/locale/use-locale-link-search", () => ({
  useLocaleLinkSearch: () => () => ({ locale: mock.locale }),
}));
vi.mock("@/lib/locale/locale-search", () => ({ parseLocaleSearchParam: (value: unknown) => value }));
vi.mock("@/lib/locale/resolve-route-head-locale", () => ({ resolveRouteHeadLocale: async () => "en" }));
vi.mock("@/lib/locale/build-localized-public-meta", () => ({ buildLocalizedPublicMeta: () => ({ meta: [] }) }));

type ParentFixture = { state: string; profiles: Array<{ id: string; level_id: string; display_name: string }>; refresh?: unknown };
function setParent(data: ParentFixture) {
  const lease = {};
  const generation = mock.authRef.current;
  mock.parentLease.current = lease;
  const current = () => mock.parentLease.current === lease && mock.authRef.current === generation;
  const api = {
    get state() { mock.parentStateRead?.(); return current() ? data.state : "checking"; },
    get profiles() { mock.parentProfilesRead?.(); return current() && data.state === "ready" ? data.profiles : []; },
    refresh: () => { if (current()) mock.refresh(); },
  };
  mock.useKidsParentState.mockReturnValue(api);
  return api;
}
function rotateAuth(actorId: string | null = "parent-1") {
  mock.authRef.current = Object.freeze({ value: mock.authRef.current.value + 1 });
  mock.actorId = actorId;
}
const preferenceKey = (user: string) => "masaarat:kids:active-profile:" + user;
const profile = { id: "profile-1", level_id: "level-2", display_name: "Explorer" };
function readyParent(id = profile.id) { return setParent({ state: "ready", profiles: [{ ...profile, id }] }); }
beforeEach(() => {
  for (const fn of [mock.refresh, mock.useKidsParentState, mock.invoke, mock.parseLesson,
    mock.parsePlayback, mock.getActive, mock.setActive, mock.clearActive]) fn.mockReset();
  mock.isAdmin = false; mock.actorId = "parent-1"; mock.authLoading = false;
  mock.freeTargets = []; mock.campaignRpc.mockReset(); mock.campaignRpc.mockResolvedValue({ data: true, error: null });
  mock.authRef.current = Object.freeze({ value: 0 });
  mock.parentLease.current = {}; mock.locale = "en";
  mock.parentStateRead = mock.parentProfilesRead = mock.functionsRead = mock.invokeRead = undefined;
  mock.parseLessonRead = mock.parsePlaybackRead = undefined;
  mock.actualBody = false; mock.freshFunctions = false; mock.receivers = []; mock.bodyCalls = [];
  mock.actualAssistant = false; mock.panelInstances = 0; mock.panelLive = 0; mock.panelSends = 0; mock.pendingAnswer = undefined;
  localStorage.clear();
  mock.params = { levelId: "level-2", lessonNumber: "1" };
  mock.invoke.mockResolvedValue({ data: {}, error: null });
  mock.parseLesson.mockImplementation((data: { tag?: string }, _level: string, _lesson: number, locale: string) =>
    ({ locale, title: data?.tag ?? "Protected" }));
  mock.parsePlayback.mockReturnValue("https://player.mediadelivery.net/embed/761387/test");
  mock.getActive.mockImplementation((user: string) => localStorage.getItem(preferenceKey(user)));
  mock.setActive.mockImplementation((user: string, id: string) => localStorage.setItem(preferenceKey(user), id));
  mock.clearActive.mockImplementation((user: string) => localStorage.removeItem(preferenceKey(user)));
  mock.refresh.mockImplementation(() => setParent({ state: "checking", profiles: [] }));
  setParent({ state: "ready", profiles: [] });
});
afterEach(() => cleanup());

describe("Kids assistant pointer across revalidation", () => {
  const child = { id: "synthetic-pointer-child", level_id: "level-1", display_name: "Synthetic pointer child" };
  const dialog = () => screen.queryByRole("dialog", { name: "Fixture assistant" });
  const ready = () => setParent({ state: "ready", profiles: [child] });
  // jsdom has no native pointer synthesis. Dispatch real DOM pointer-shaped
  // events to the actual launcher; never inject click into a detached target.
  function pointer(button: HTMLElement, type: string, x = 30, y = 40) {
    const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y });
    Object.defineProperties(event, { pointerId: { value: 7 }, isPrimary: { value: true } });
    fireEvent(button, event);
  }
  function release(button: HTMLElement) {
    if (!button.isConnected) { pointer(document.body, "pointerup"); return false; }
    pointer(button, "pointerup");
    fireEvent.click(button, { detail: 1 });
    return true;
  }
  async function closedChild() {
    mock.actualBody = true; mock.actualAssistant = true; mock.isAdmin = true; mock.locale = "ar-EG";
    mock.params = { levelId: "level-1", lessonNumber: "1" };
    mock.parseLesson.mockImplementation(() => ({ locale: mock.locale, title: "Pointer fixture private lesson", hints: [], quiz: [] }));
    ready(); localStorage.setItem(preferenceKey("parent-1"), child.id);
    const page = render(<KidsLessonPage />);
    await screen.findByRole("button", { name: "Ask AI" });
    fireEvent.click(screen.getByRole("button", { name: "بروفايل طفل" }));
    await screen.findByText("Pointer fixture private lesson");
    const button = await screen.findByRole("button", { name: "Ask AI" });
    let captured = false;
    Object.defineProperties(button, {
      setPointerCapture: { value: vi.fn(() => { captured = true; }) },
      hasPointerCapture: { value: () => captured },
      releasePointerCapture: { value: () => { captured = false; } },
    });
    expect(dialog()).toBeNull();
    return { page, button };
  }
  function revalidate(page: ReturnType<typeof render>) {
    setParent({ state: "checking", profiles: [] }); page.rerender(<KidsLessonPage />);
    expect(screen.getByRole("status", { name: "بنفتح الخطوة..." })).toBeInTheDocument();
    expect(screen.queryByText("Pointer fixture private lesson")).toBeNull();
    expect(dialog()).toBeNull(); expect(mock.panelLive).toBe(0);
  }
  async function replies(calls: ReturnType<typeof queuedCalls>) {
    expect(calls).toHaveLength(2);
    await settle(() => calls[0].result.resolve({ data: {}, error: null }));
    expect(dialog()).toBeNull(); expect(mock.panelLive).toBe(0);
    await settle(() => calls[1].result.resolve({ data: {}, error: null }));
    await screen.findByRole("button", { name: "Ask AI" });
  }

  it("completes the original pointer press across protected body removal", async () => {
    const { page, button } = await closedChild();
    const old = mock.bodyCalls.at(-1) as { actionContext: { isCurrent(): boolean } };
    const generation = mock.authRef.current;
    const calls = queuedCalls();
    pointer(button, "pointerdown");
    expect(button.setPointerCapture).toHaveBeenCalledWith(7);
    expect(dialog()).toBeNull(); expect(mock.panelSends).toBe(0);
    revalidate(page);
    expect(old.actionContext.isCurrent()).toBe(false);
    const completed = release(button);
    expect(dialog()).toBeNull(); expect(mock.panelLive).toBe(0); expect(mock.panelSends).toBe(0);
    ready(); page.rerender(<KidsLessonPage />);
    for (const call of calls) expect(call.body).toEqual({ profileId: child.id, levelId: "level-1", lessonNumber: 1, locale: "ar-EG" });
    await replies(calls);
    expect(dialog()).toBeInTheDocument();
    expect(completed).toBe(true);
    expect(screen.getByRole("button", { name: "Ask AI" })).toBe(button);
    expect(mock.authRef.current).toBe(generation); expect(mock.panelSends).toBe(0);
  });

  it("blocks conversation mount before the parent render commits", async () => {
    const { page, button } = await closedChild(); const calls = queuedCalls();
    pointer(button, "pointerdown");
    // Only the child launcher's state update renders here. The captured protected
    // getter is already retired, even though route props still say available.
    setParent({ state: "checking", profiles: [] });
    release(button);
    expect(dialog()).toBeNull(); expect(mock.panelLive).toBe(0); expect(mock.panelInstances).toBe(0);
    expect(mock.panelSends).toBe(0);
    page.rerender(<KidsLessonPage />);
    ready(); page.rerender(<KidsLessonPage />); await replies(calls);
    expect(dialog()).toBeInTheDocument(); expect(mock.panelInstances).toBe(1);
  });

  it.each(["drag", "cancel", "lost-capture"])("does not open after a %s during revalidation", async kind => {
    const { page, button } = await closedChild(); const calls = queuedCalls();
    pointer(button, "pointerdown"); revalidate(page);
    expect(screen.getByRole("button", { name: "Ask AI" })).toBe(button);
    if (kind === "drag") { pointer(button, "pointermove", 60, 80); pointer(button, "pointermove"); }
    else pointer(button, kind === "cancel" ? "pointercancel" : "lostpointercapture");
    release(button);
    expect(dialog()).toBeNull(); expect(mock.panelLive).toBe(0);
    ready(); page.rerender(<KidsLessonPage />); await replies(calls);
    expect(dialog()).toBeNull(); expect(mock.panelSends).toBe(0);
    // Keyboard/assistive activation remains usable after a cancelled gesture.
    fireEvent.click(screen.getByRole("button", { name: "Ask AI" }), { detail: 0 });
    expect(dialog()).toBeInTheDocument();
  });

  it("removes the old conversation while retaining only the launcher", async () => {
    const { page, button } = await closedChild();
    const pending = deferred<string>(); mock.pendingAnswer = pending.promise;
    fireEvent.click(button); const instance = screen.getByTestId("fixture-conversation").dataset.instance;
    fireEvent.click(screen.getByRole("button", { name: "Start fixture reply" }));
    expect(mock.panelSends).toBe(1);
    const calls = queuedCalls(); revalidate(page);
    expect(screen.getByRole("button", { name: "Ask AI" })).toBe(button);
    expect(screen.queryByTestId("fixture-conversation")).toBeNull();
    await settle(() => pending.resolve("RETIRED PRIVATE FIXTURE ANSWER"));
    expect(screen.queryByText("RETIRED PRIVATE FIXTURE ANSWER")).toBeNull();
    ready(); page.rerender(<KidsLessonPage />); await replies(calls);
    expect(dialog()).toBeInTheDocument();
    expect(screen.getByTestId("fixture-conversation").dataset.instance).not.toBe(instance);
    expect(screen.queryByText("RETIRED PRIVATE FIXTURE ANSWER")).toBeNull(); expect(mock.panelSends).toBe(1);
  });

  it.each(["generation", "profile", "lesson", "locale", "preview", "withdrawal", "denial"])("retires the in-flight press on %s change", async change => {
    const { page, button } = await closedChild(); const calls = queuedCalls();
    pointer(button, "pointerdown"); revalidate(page);
    if (change === "generation") rotateAuth();
    if (change === "profile") {
      const other = { ...child, id: "synthetic-other-pointer-child" };
      localStorage.setItem(preferenceKey("parent-1"), other.id); setParent({ state: "ready", profiles: [other] });
    } else if (change === "lesson") { mock.params = { levelId: "level-1", lessonNumber: "2" }; ready(); }
    else if (change === "locale") { mock.locale = "en"; ready(); }
    else if (change === "withdrawal") setParent({ state: "pending", profiles: [] });
    else if (change === "preview") fireEvent.click(screen.getByRole("button", { name: "معاينة الإدارة" }));
    else ready();
    page.rerender(<KidsLessonPage />);
    if (change === "denial") {
      expect(calls).toHaveLength(2);
      await settle(() => { calls[0].result.resolve({ data: null, error: new Error("Synthetic denial") }); calls[1].result.resolve({ data: {}, error: null }); });
    }
    expect(button.isConnected).toBe(false);
    // Even hostile late delivery to the detached node cannot revive its owner.
    pointer(button, "pointerup"); fireEvent.click(button, { detail: 1 });
    expect(dialog()).toBeNull(); expect(mock.panelLive).toBe(0);
    if (change === "withdrawal" || change === "denial") { ready(); page.rerender(<KidsLessonPage />); }
    for (const call of calls) await settle(() => call.result.resolve({ data: {}, error: null }));
    await screen.findByRole("button", { name: "Ask AI" });
    expect(dialog()).toBeNull(); expect(mock.panelSends).toBe(0);
  });
});

describe("Kids assistant click overlapping revalidation", () => {
  const child = { id: "synthetic-click-child", level_id: "level-1", display_name: "Synthetic child" };
  const dialog = () => screen.queryByRole("dialog", { name: "Fixture assistant" });
  function ready() { return setParent({ state: "ready", profiles: [child] }); }
  async function closedChild() {
    mock.actualBody = true; mock.actualAssistant = true; mock.isAdmin = true; mock.locale = "ar-EG";
    mock.params = { levelId: "level-1", lessonNumber: "1" };
    mock.parseLesson.mockImplementation(() => ({ locale: mock.locale, title: "Click fixture", hints: [], quiz: [] }));
    ready(); localStorage.setItem(preferenceKey("parent-1"), child.id);
    const page = render(<KidsLessonPage />);
    await screen.findByRole("button", { name: "Ask AI" });
    fireEvent.click(screen.getByRole("button", { name: "بروفايل طفل" }));
    const button = await screen.findByRole("button", { name: "Ask AI" });
    expect(dialog()).toBeNull();
    return { page, button };
  }

  it("captures a click after synchronous parent retirement but before the DOM unmounts", async () => {
    const { page, button } = await closedChild();
    const old = mock.bodyCalls.at(-1) as { actionContext: { isCurrent(): boolean } };
    const generation = mock.authRef.current;
    const calls = queuedCalls();
    act(() => {
      // Parent focus revalidation invalidates its captured getters immediately.
      // The old visible button's click can still be delivered before React commits.
      setParent({ state: "checking", profiles: [] });
      expect(old.actionContext.isCurrent()).toBe(false);
      fireEvent.click(button);
      page.rerender(<KidsLessonPage />);
    });
    expect(mock.authRef.current).toBe(generation);
    expect(dialog()).toBeNull(); expect(mock.panelLive).toBe(0);
    expect(screen.getByRole("status", { name: "بنفتح الخطوة..." })).toBeInTheDocument();
    ready(); page.rerender(<KidsLessonPage />);
    expect(calls).toHaveLength(2);
    for (const call of calls) expect(call.body).toEqual({ profileId: child.id, levelId: "level-1", lessonNumber: 1, locale: "ar-EG" });
    await settle(() => calls[0].result.resolve({ data: {}, error: null }));
    expect(dialog()).toBeNull();
    await settle(() => calls[1].result.resolve({ data: {}, error: null }));
    await screen.findByRole("button", { name: "Ask AI" });
    expect(screen.getByText(/Synthetic child/)).toBeInTheDocument();
    expect(dialog()).toBeInTheDocument();
    expect(mock.panelSends).toBe(0);
  });

  it.each(["request-denial", "parent-withdrawal", "preview", "generation"])("cannot revive an invalidated UI intent after %s", async change => {
    const { page, button } = await closedChild();
    const old = mock.bodyCalls.at(-1) as { actionContext: { isCurrent(): boolean }; onAssistantOpenChange(open: boolean): void };
    const calls = queuedCalls();
    act(() => {
      setParent({ state: "checking", profiles: [] });
      fireEvent.click(button);
      page.rerender(<KidsLessonPage />);
    });
    expect(old.actionContext.isCurrent()).toBe(false);
    expect(dialog()).toBeNull(); expect(mock.panelLive).toBe(0);
    if (change === "request-denial") {
      ready(); page.rerender(<KidsLessonPage />);
      expect(calls).toHaveLength(2);
      await settle(() => {
        calls[0].result.resolve({ data: null, error: new Error("Synthetic protected denial") });
        calls[1].result.resolve({ data: {}, error: null });
      });
      expect(dialog()).toBeNull();
      act(() => old.onAssistantOpenChange(true));
      setParent({ state: "checking", profiles: [] }); page.rerender(<KidsLessonPage />);
      ready(); page.rerender(<KidsLessonPage />);
    } else if (change === "parent-withdrawal") {
      setParent({ state: "pending", profiles: [] }); page.rerender(<KidsLessonPage />);
      act(() => old.onAssistantOpenChange(true));
      ready(); page.rerender(<KidsLessonPage />);
    } else if (change === "preview") {
      fireEvent.click(screen.getByRole("button", { name: "معاينة الإدارة" }));
    } else {
      rotateAuth();
      expect(old.actionContext.isCurrent()).toBe(false);
      act(() => old.onAssistantOpenChange(true));
      setParent({ state: "pending", profiles: [] }); page.rerender(<KidsLessonPage />);
    }
    const offset = change === "request-denial" ? 2 : 0;
    expect(calls).toHaveLength(offset + 2);
    // A late UI callback is not a private request capability or a new intent owner.
    act(() => old.onAssistantOpenChange(true));
    await settle(() => calls[offset].result.resolve({ data: {}, error: null }));
    expect(dialog()).toBeNull();
    await settle(() => calls[offset + 1].result.resolve({ data: {}, error: null }));
    const freshButton = await screen.findByRole("button", { name: "Ask AI" });
    expect(dialog()).toBeNull(); expect(freshButton).toHaveAttribute("aria-expanded", "false");
    expect(mock.panelSends).toBe(0);
  });
});

describe("Kids assistant window revalidation", () => {
  type BodyContext = { actionContext: { incarnation: object; isCurrent(): boolean } };
  const dialog = () => screen.queryByRole("dialog", { name: "Fixture assistant" });
  const launcher = () => screen.getByRole("button", { name: "Ask AI" });
  const latestBody = () => mock.bodyCalls.at(-1) as BodyContext;
  const profiles = () => setParent({ state: "ready", profiles: [profile,
    { ...profile, id: "profile-2", display_name: "Second fixture" }] });
  async function begin(child = false) {
    mock.actualBody = true; mock.actualAssistant = true; mock.isAdmin = true;
    mock.parseLesson.mockImplementation(() => ({ locale: mock.locale, title: "Window fixture", hints: [], quiz: [] }));
    profiles(); localStorage.setItem(preferenceKey("parent-1"), profile.id);
    const page = render(<KidsLessonPage />);
    await screen.findByRole("button", { name: "Ask AI" });
    if (child) {
      fireEvent.click(screen.getByRole("button", { name: "Child profile" }));
      await screen.findByRole("button", { name: "Ask AI" });
    }
    expect(dialog()).toBeNull();
    fireEvent.click(launcher());
    expect(dialog()).toBeInTheDocument();
    return page;
  }
  async function resolvePair(calls: ReturnType<typeof queuedCalls>) {
    expect(calls).toHaveLength(2);
    await settle(() => calls[0].result.resolve({ data: {}, error: null }));
    expect(dialog()).toBeNull();
    await settle(() => calls[1].result.resolve({ data: {}, error: null }));
    await screen.findByRole("button", { name: "Ask AI" });
  }

  it.each([false, true])("restores only the open window after successful same-context revalidation (child=%s)", async child => {
    const page = await begin(child);
    const oldBody = latestBody(), instance = screen.getByTestId("fixture-conversation").getAttribute("data-instance");
    const pending = deferred<string>(); mock.pendingAnswer = pending.promise;
    fireEvent.click(screen.getByRole("button", { name: "Start fixture reply" }));
    const calls = queuedCalls();
    if (child) {
      setParent({ state: "checking", profiles: [] }); page.rerender(<KidsLessonPage />);
      expect(dialog()).toBeNull();
      profiles(); page.rerender(<KidsLessonPage />);
    } else act(() => window.dispatchEvent(new Event("focus")));
    expect(oldBody.actionContext.isCurrent()).toBe(false);
    expect(dialog()).toBeNull(); expect(mock.panelLive).toBe(0);
    await resolvePair(calls);
    expect(dialog()).toBeInTheDocument();
    expect(screen.getByTestId("fixture-conversation").getAttribute("data-instance")).not.toBe(instance);
    expect(latestBody().actionContext.incarnation).not.toBe(oldBody.actionContext.incarnation);
    expect(mock.panelSends).toBe(1);
    await settle(() => pending.resolve("RETIRED_REPLY_MUST_NOT_RETURN"));
    expect(screen.queryByText("RETIRED_REPLY_MUST_NOT_RETURN")).toBeNull();
  });

  it("keeps an explicitly closed window closed after revalidation", async () => {
    await begin();
    fireEvent.click(screen.getByRole("button", { name: "Close assistant" }));
    expect(dialog()).toBeNull();
    const calls = queuedCalls(); act(() => window.dispatchEvent(new Event("focus")));
    await resolvePair(calls);
    expect(dialog()).toBeNull(); expect(launcher()).toHaveAttribute("aria-expanded", "false");
  });

  it("retains only open intent through transient auth checking in the same session", async () => {
    const page = await begin(), oldBody = latestBody();
    const calls = queuedCalls();
    mock.authLoading = true; page.rerender(<KidsLessonPage />);
    expect(oldBody.actionContext.isCurrent()).toBe(false);
    expect(dialog()).toBeNull(); expect(mock.panelLive).toBe(0);
    mock.authLoading = false; page.rerender(<KidsLessonPage />);
    await resolvePair(calls);
    expect(dialog()).toBeInTheDocument();
    expect(latestBody().actionContext.incarnation).not.toBe(oldBody.actionContext.incarnation);
  });

  it.each(["account", "session", "lesson", "locale", "profile", "preview"])("starts closed after changing %s", async change => {
    const page = await begin(true), oldBody = latestBody();
    if (change === "account" || change === "session") {
      rotateAuth(change === "account" ? "other-fixture-account" : "parent-1");
      setParent({ state: "pending", profiles: [] }); page.rerender(<KidsLessonPage />);
    } else if (change === "lesson") {
      mock.params = { ...mock.params, lessonNumber: "2" }; page.rerender(<KidsLessonPage />);
    } else if (change === "locale") {
      mock.locale = "ar-EG"; page.rerender(<KidsLessonPage />);
    } else if (change === "profile") {
      fireEvent.click(screen.getByRole("button", { name: "Exit child profile" }));
      fireEvent.change(screen.getByLabelText("Choose a profile for this path"), { target: { value: "profile-2" } });
    } else fireEvent.click(screen.getByRole("button", { name: "Administrator preview" }));
    await act(async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); });
    await screen.findByRole("button", { name: "Ask AI" });
    expect(oldBody.actionContext.isCurrent()).toBe(false);
    expect(dialog()).toBeNull(); expect(launcher()).toHaveAttribute("aria-expanded", "false");
    expect(mock.panelLive).toBe(0);
  });

  it("does not resurrect an older lesson's open intent after A to B to A", async () => {
    const page = await begin(true);
    mock.params = { ...mock.params, lessonNumber: "2" }; page.rerender(<KidsLessonPage />);
    await screen.findByRole("button", { name: "Ask AI" });
    mock.params = { ...mock.params, lessonNumber: "1" }; page.rerender(<KidsLessonPage />);
    await screen.findByRole("button", { name: "Ask AI" });
    expect(dialog()).toBeNull(); expect(launcher()).toHaveAttribute("aria-expanded", "false");
  });

  it("forgets open intent after protected denial even if a later read succeeds", async () => {
    await begin();
    mock.invoke.mockResolvedValue({ data: null, error: new Error("Synthetic protected denial") });
    act(() => window.dispatchEvent(new Event("focus")));
    await screen.findByText("This step is not ready. Video and content were not loaded.");
    expect(dialog()).toBeNull(); expect(mock.panelLive).toBe(0);
    mock.invoke.mockResolvedValue({ data: {}, error: null });
    act(() => window.dispatchEvent(new Event("focus")));
    await screen.findByRole("button", { name: "Ask AI" });
    expect(dialog()).toBeNull();
  });

  it("forgets open intent after parent withdrawal before restoring the same child's access", async () => {
    const page = await begin(true);
    setParent({ state: "pending", profiles: [] }); page.rerender(<KidsLessonPage />);
    expect(dialog()).toBeNull(); expect(mock.panelLive).toBe(0);
    profiles(); page.rerender(<KidsLessonPage />);
    await screen.findByRole("button", { name: "Ask AI" });
    expect(dialog()).toBeNull();
  });

  it("forgets open intent after campaign revocation and subsequent fresh validation", async () => {
    mock.freeTargets = ["kids"];
    const page = await begin(true);
    await waitFor(() => expect(mock.campaignRpc).toHaveBeenCalled());
    mock.campaignRpc.mockResolvedValue({ data: false, error: null });
    mock.freeTargets = []; page.rerender(<KidsLessonPage />);
    await waitFor(() => {
      expect(dialog()).toBeNull();
      expect(mock.panelLive).toBe(0);
    });
    mock.campaignRpc.mockResolvedValue({ data: true, error: null });
    setParent({ state: "checking", profiles: [] }); page.rerender(<KidsLessonPage />);
    profiles(); page.rerender(<KidsLessonPage />);
    await screen.findByRole("button", { name: "Ask AI" });
    expect(dialog()).toBeNull();
  });
});

describe("Kids dual-role parent context", () => {
  type BodyContext = { profileId: string; actionContext: { kind: string; isCurrent(): boolean } };
  const latestBody = () => mock.bodyCalls.at(-1) as BodyContext;
  const childButton = () => screen.getByRole("button", { name: "Child profile" });
  const previewButton = () => screen.getByRole("button", { name: "Administrator preview" });

  it("uses an explicitly chosen owned child without changing the admin role", async () => {
    mock.isAdmin = true; readyParent();
    render(<KidsLessonPage />);
    expect(await screen.findByText("Opened protected lesson")).toBeInTheDocument();
    const preview = latestBody();
    expect(preview.actionContext.kind).toBe("administrator_preview");
    fireEvent.click(childButton());
    expect(preview.actionContext.isCurrent()).toBe(false);
    fireEvent.change(screen.getByLabelText("Choose a profile for this path"), { target: { value: profile.id } });
    expect(await screen.findByText("Opened protected lesson")).toBeInTheDocument();
    expect(latestBody().profileId).toBe(profile.id);
    expect(latestBody().actionContext.kind).toBe("kids_profile");
    expect(latestBody().actionContext.isCurrent()).toBe(true);
    expect(childButton()).toHaveAttribute("aria-pressed", "true");
    expect(previewButton()).toHaveAttribute("aria-pressed", "false");
    expect(mock.isAdmin).toBe(true);
    for (const [name, options] of mock.invoke.mock.calls.slice(-2)) {
      expect(["kids-lesson-content", "kids-playback"]).toContain(name);
      expect(options.body.profileId).toBe(profile.id);
    }
  });

  it.each(["not-owned", "owned-other-level"])("refuses a forged %s child selection even for admin", async value => {
    mock.isAdmin = true;
    setParent({ state: "ready", profiles: [profile,
      { id: "owned-other-level", level_id: "level-1", display_name: "Other fixture" }] });
    if (value === "not-owned") localStorage.setItem(preferenceKey("parent-1"), value);
    render(<KidsLessonPage />);
    expect(await screen.findByText("Opened protected lesson")).toBeInTheDocument();
    fireEvent.click(childButton());
    const select = screen.getByLabelText("Choose a profile for this path");
    const key = Object.keys(select).find(name => name.startsWith("__reactProps$"))!;
    const change = (select as unknown as Record<string, { onChange(event: { target: { value: string } }): void }>)[key].onChange;
    act(() => change({ target: { value } }));
    expect(mock.invoke).toHaveBeenCalledTimes(2);
    expect(mock.setActive).not.toHaveBeenCalled();
    expect(screen.queryByText("Opened protected lesson")).toBeNull();
    expect(childButton()).toHaveAttribute("aria-pressed", "true");
    if (value === "not-owned") expect(mock.clearActive).toHaveBeenCalledWith("parent-1");
  });

  it("retires the child view on parent revalidation and removal without falling back to admin", async () => {
    mock.isAdmin = true; readyParent(); mock.getActive.mockReturnValue(profile.id);
    const page = render(<KidsLessonPage />);
    expect(await screen.findByText("Opened protected lesson")).toBeInTheDocument();
    fireEvent.click(childButton());
    expect(await screen.findByText("Opened protected lesson")).toBeInTheDocument();
    const child = latestBody();
    expect(child.actionContext.kind).toBe("kids_profile");
    setParent({ state: "checking", profiles: [] }); page.rerender(<KidsLessonPage />);
    expect(child.actionContext.isCurrent()).toBe(false);
    expect(screen.queryByText("Opened protected lesson")).toBeNull();
    setParent({ state: "ready", profiles: [] }); page.rerender(<KidsLessonPage />);
    expect(screen.getByText("No profile for this path.")).toBeInTheDocument();
    expect(mock.invoke).toHaveBeenCalledTimes(4);
    expect(childButton()).toHaveAttribute("aria-pressed", "true");
    expect(mock.isAdmin).toBe(true);
  });

  it.each(["administrator_preview", "kids_profile"])(
    "does not restart %s when switching as soon as the lesson appears",
    async (from) => {
      mock.isAdmin = true;
      readyParent();
      mock.getActive.mockReturnValue(profile.id);
      const toChild = from === "administrator_preview";
      let previous: BodyContext | undefined;
      let pending: ReturnType<typeof queuedCalls> | undefined;
      // Switch at the first DOM commit, before the previous view's effect can run.
      const observer = new MutationObserver(() => {
        if (
          !screen.queryByText("Opened protected lesson") ||
          latestBody()?.actionContext.kind !== from
        )
          return;
        observer.disconnect();
        previous = latestBody();
        pending = queuedCalls();
        fireEvent.click(toChild ? childButton() : previewButton());
      });
      observer.observe(document.body, { childList: true, subtree: true });
      try {
        render(<KidsLessonPage />);
        if (!toChild) {
          await opened();
          fireEvent.click(childButton());
        }
        await waitFor(() => expect(previous).toBeDefined());
      } finally {
        observer.disconnect();
      }

      expect(previous!.actionContext.isCurrent()).toBe(false);
      const admin = "parent-1";
      const child = profile.id;
      const requests = () =>
        mock.invoke.mock.calls.map(([name, options]) => [name, options.body.profileId]);
      const expected = (toChild ? [admin, child] : [admin, child, admin]).flatMap((id) => [
        ["kids-lesson-content", id],
        ["kids-playback", id],
      ]);
      expect(requests()).toEqual(expected);
      await pair(pending!, 0, "Fresh preview", toChild);
      if (toChild) {
        expect(
          screen.getByText("This step is not ready. Video and content were not loaded."),
        ).toBeInTheDocument();
        expect(screen.queryByText("Opened protected lesson")).toBeNull();
        expect(childButton()).toHaveAttribute("aria-pressed", "true");
        expect(requests()).toEqual(expected);
        fireEvent.click(previewButton());
        await pair(pending!, 2, "Back to preview");
        await opened("Back to preview");
        expect(latestBody().actionContext.kind).toBe("administrator_preview");
        expected.push(["kids-lesson-content", admin], ["kids-playback", admin]);
      } else {
        await opened("Fresh preview");
        expect(latestBody().actionContext.kind).toBe("administrator_preview");
      }
      expect(requests()).toEqual(expected);
    },
  );

  it("honors protected endpoint denial for an owned child without administrator retry", async () => {
    mock.isAdmin = true; readyParent(); mock.getActive.mockReturnValue(profile.id);
    render(<KidsLessonPage />);
    expect(await screen.findByText("Opened protected lesson")).toBeInTheDocument();
    mock.invoke.mockResolvedValue({ data: null, error: new Error("Synthetic protected denial") });
    fireEvent.click(childButton());
    expect(await screen.findByText("This step is not ready. Video and content were not loaded.")).toBeInTheDocument();
    expect(screen.queryByText("Opened protected lesson")).toBeNull();
    expect(mock.invoke).toHaveBeenCalledTimes(4);
    for (const [, options] of mock.invoke.mock.calls.slice(-2)) expect(options.body.profileId).toBe(profile.id);
    expect(childButton()).toHaveAttribute("aria-pressed", "true");
  });

  it("keeps preview separate and ignores its late responses after switching back to the owned child", async () => {
    mock.isAdmin = true; readyParent(); mock.getActive.mockReturnValue(profile.id);
    render(<KidsLessonPage />);
    expect(await screen.findByText("Opened protected lesson")).toBeInTheDocument();
    fireEvent.click(childButton());
    expect(await screen.findByText("Opened protected lesson")).toBeInTheDocument();
    const oldChild = latestBody();
    const calls = queuedCalls();
    fireEvent.click(previewButton());
    expect(oldChild.actionContext.isCurrent()).toBe(false);
    expect(calls).toHaveLength(2);
    expect(calls.slice(0, 2).every(call => call.body.profileId === "parent-1")).toBe(true);
    fireEvent.click(childButton());
    expect(calls).toHaveLength(4);
    expect(calls.slice(2, 4).every(call => call.body.profileId === profile.id)).toBe(true);
    await settle(() => { for (const call of calls.slice(0, 2)) call.result.resolve({ data: { tag: "Retired preview" }, error: null }); });
    expect(screen.queryByText("Opened protected lesson")).toBeNull();
    await settle(() => { for (const call of calls.slice(2, 4)) call.result.resolve({ data: { tag: "Current child" }, error: null }); });
    expect(await screen.findByText("Opened protected lesson")).toBeInTheDocument();
    expect(latestBody().profileId).toBe(profile.id);
    expect(latestBody().actionContext.kind).toBe("kids_profile");
    expect(screen.getByTestId("opened-context")).toHaveTextContent("Current child");
  });

  it("retires child intent and body context on a new authentication incarnation of the same account", async () => {
    mock.isAdmin = true; readyParent(); mock.getActive.mockReturnValue(profile.id);
    const page = render(<KidsLessonPage />);
    expect(await screen.findByText("Opened protected lesson")).toBeInTheDocument();
    fireEvent.click(childButton());
    expect(await screen.findByText("Opened protected lesson")).toBeInTheDocument();
    const child = latestBody();
    rotateAuth();
    expect(child.actionContext.isCurrent()).toBe(false);
    readyParent(); page.rerender(<KidsLessonPage />);
    expect(await screen.findByText("Opened protected lesson")).toBeInTheDocument();
    expect(latestBody().actionContext.kind).toBe("administrator_preview");
    expect(latestBody().profileId).toBe("parent-1");
  });

  it("does not use administrator privileges as parent readiness when child view is explicit", async () => {
    mock.isAdmin = true; setParent({ state: "pending", profiles: [] });
    render(<KidsLessonPage />);
    expect(await screen.findByText("Opened protected lesson")).toBeInTheDocument();
    fireEvent.click(childButton());
    expect(screen.queryByText("Opened protected lesson")).toBeNull();
    expect(screen.getByRole("link", { name: "Go to parent space" })).toBeInTheDocument();
    expect(mock.invoke).toHaveBeenCalledTimes(2);
    expect(mock.getActive).not.toHaveBeenCalled();
    expect(childButton()).toHaveAttribute("aria-pressed", "true");
  });
});


describe("campaign expiry composed with current Kids ownership", () => {
  it("retires an open delivery on campaign expiry while a separately paid family remains open", async () => {
    mock.freeTargets = ["kids"]; readyParent();
    localStorage.setItem(preferenceKey("parent-1"), profile.id);
    const page = render(<KidsLessonPage />);
    expect(await screen.findByText("Opened protected lesson")).toBeInTheDocument();
    await waitFor(() => expect(mock.campaignRpc).toHaveBeenCalledTimes(1));
    // An independently paid family still passes the authoritative SQL gate.
    mock.freeTargets = []; page.rerender(<KidsLessonPage />);
    await waitFor(() => expect(mock.campaignRpc).toHaveBeenCalledTimes(2));
    expect(screen.getByText("Opened protected lesson")).toBeInTheDocument();
    mock.freeTargets = ["kids"]; page.rerender(<KidsLessonPage />);
    await waitFor(() => expect(mock.campaignRpc).toHaveBeenCalledTimes(3));
    const context = (mock.bodyCalls.at(-1) as { actionContext: { isCurrent(): boolean } }).actionContext;
    mock.campaignRpc.mockResolvedValue({ data: false, error: null });
    mock.freeTargets = []; page.rerender(<KidsLessonPage />);
    await waitFor(() => expect(screen.queryByText("Opened protected lesson")).toBeNull());
    expect(context.isCurrent()).toBe(false);
  });
  it("ignores a campaign denial returned after the account generation is retired", async () => {
    mock.freeTargets = ["kids"]; readyParent();
    localStorage.setItem(preferenceKey("parent-1"), profile.id);
    const page = render(<KidsLessonPage />);
    expect(await screen.findByText("Opened protected lesson")).toBeInTheDocument();
    const old = deferred<{ data: boolean; error: null }>();
    mock.campaignRpc.mockReturnValueOnce(old.promise);
    mock.freeTargets = []; page.rerender(<KidsLessonPage />);
    await waitFor(() => expect(mock.campaignRpc).toHaveBeenCalledTimes(2));
    rotateAuth(); readyParent(); page.rerender(<KidsLessonPage />);
    expect(await screen.findByText("Opened protected lesson")).toBeInTheDocument();
    await act(async () => { old.resolve({ data: false, error: null }); await Promise.resolve(); });
    expect(screen.getByText("Opened protected lesson")).toBeInTheDocument();
  });
});

describe("Kids direct lesson route", () => {
  it("opens administrator lessons with the administrator account scope and clears access when the role is revoked", async () => {
    mock.isAdmin = true;
    mock.params = { levelId: "level-3", lessonNumber: "12" };
    setParent({ state: "pending", profiles: [] });
    const page = render(<KidsLessonPage />);
    expect(await screen.findByText("Opened protected lesson")).toBeInTheDocument();
    for (const name of ["kids-lesson-content", "kids-playback"])
      expect(mock.invoke).toHaveBeenCalledWith(name, {
        body: { profileId: "parent-1", levelId: "level-3", lessonNumber: 12, locale: "en" },
      });
    expect(localStorage.length).toBe(0);
    expect(screen.queryByRole("button", { name: "Exit child profile" })).not.toBeInTheDocument();
    mock.isAdmin = false;
    page.rerender(<KidsLessonPage />);
    expect(screen.queryByText("Opened protected lesson")).not.toBeInTheDocument();
  });
  it("does not expose cached administrator content when either protected request fails", async () => {
    mock.isAdmin = true;
    setParent({ state: "pending", profiles: [] });
    const page = render(<KidsLessonPage />);
    expect(await screen.findByText("Opened protected lesson")).toBeInTheDocument();
    mock.invoke.mockResolvedValue({ data: null, error: new Error("Access denied") });
    mock.params = { levelId: "level-2", lessonNumber: "12" };
    page.rerender(<KidsLessonPage />);
    expect(
      await screen.findByText("This step is not ready. Video and content were not loaded."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Opened protected lesson")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Go to parent space" })).not.toBeInTheDocument();
  });
  it("sends an approved parent without a matching profile to the separate family page", () => {
    render(<KidsLessonPage />);
    expect(screen.getByText("No profile for this path.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to parent space" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create child profile" })).not.toBeInTheDocument();
  });

  it("shows sign-in when the browser has no parent session", () => {
    setParent({ state: "signed-out", profiles: [] });
    render(<KidsLessonPage />);
    expect(screen.getByText(/Use your existing Masaarat account/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in" })).toBeInTheDocument();
    expect(
      screen.queryByText("This step is not ready. Video and content were not loaded."),
    ).not.toBeInTheDocument();
    expect(mock.invoke).not.toHaveBeenCalled();
  });

  it("keeps the chosen profile across lessons, then permits switching only after exit", async () => {
    const ready = {
      state: "ready",
      profiles: [{ id: "profile-1", level_id: "level-2", display_name: "Explorer" }],
      refresh: mock.refresh,
    };
    setParent(ready);
    const { rerender } = render(<KidsLessonPage />);
    fireEvent.change(screen.getByLabelText("Choose a profile for this path"), {
      target: { value: "profile-1" },
    });
    expect(await screen.findByText("Opened protected lesson")).toBeInTheDocument();
    expect(mock.invoke).toHaveBeenCalledTimes(2);

    mock.params = { levelId: "level-2", lessonNumber: "2" };
    rerender(<KidsLessonPage />);
    expect(await screen.findByText("Opened protected lesson")).toBeInTheDocument();
    expect(mock.invoke).toHaveBeenCalledTimes(4);
    expect(screen.queryByLabelText("Choose a profile for this path")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Exit child profile" }));
    expect(screen.getByLabelText("Choose a profile for this path")).toBeInTheDocument();
    expect(screen.queryByText("Opened protected lesson")).not.toBeInTheDocument();
  });

  it("opens the next lesson quietly while both protected requests run", async () => {
    setParent({
      state: "ready",
      profiles: [{ id: "profile-1", level_id: "level-2", display_name: "Explorer" }],
    });
    const page = render(<KidsLessonPage />);
    fireEvent.change(screen.getByLabelText("Choose a profile for this path"), {
      target: { value: "profile-1" },
    });
    expect(await screen.findByText("Opened protected lesson")).toBeInTheDocument();

    const releases: Array<(value: { data: object; error: null }) => void> = [];
    mock.invoke.mockImplementation(
      () =>
        new Promise((resolve) => {
          releases.push(resolve);
        }),
    );
    mock.params = { levelId: "level-2", lessonNumber: "2" };
    page.rerender(<KidsLessonPage />);
    expect(await screen.findByRole("status", { name: "Opening step..." })).toBeInTheDocument();
    expect(screen.queryByText(/Checking access|server grant/i)).not.toBeInTheDocument();
    expect(screen.queryByText("Opened protected lesson")).not.toBeInTheDocument();
    expect(mock.invoke).toHaveBeenCalledTimes(4);
    releases.forEach((release) => release({ data: {}, error: null }));
    expect(await screen.findByText("Opened protected lesson")).toBeInTheDocument();
  });

  it("rechecks the server grant before showing a saved profile's lesson after focus", async () => {
    const ready = {
      state: "ready",
      profiles: [{ id: "profile-1", level_id: "level-2", display_name: "Explorer" }],
      refresh: mock.refresh,
    };
    setParent(ready);
    const { rerender } = render(<KidsLessonPage />);
    fireEvent.change(screen.getByLabelText("Choose a profile for this path"), {
      target: { value: "profile-1" },
    });
    expect(await screen.findByText("Opened protected lesson")).toBeInTheDocument();

    setParent({ ...ready, state: "checking", profiles: [] });
    rerender(<KidsLessonPage />);
    expect(screen.queryByText("Opened protected lesson")).not.toBeInTheDocument();

    setParent(ready);
    rerender(<KidsLessonPage />);
    expect(await screen.findByText("Opened protected lesson")).toBeInTheDocument();
    expect(mock.invoke).toHaveBeenCalledTimes(4);
  });

  it("restores the active profile after a page remount and blocks another level until exit", async () => {
    setParent({
      state: "ready",
      profiles: [
        { id: "profile-1", level_id: "level-2", display_name: "Explorer" },
        { id: "profile-2", level_id: "level-1", display_name: "Creator" },
      ],
    });
    const page = render(<KidsLessonPage />);
    fireEvent.change(screen.getByLabelText("Choose a profile for this path"), {
      target: { value: "profile-1" },
    });
    expect(await screen.findByText("Opened protected lesson")).toBeInTheDocument();
    page.unmount();

    mock.params = { levelId: "level-1", lessonNumber: "1" };
    render(<KidsLessonPage />);
    expect(screen.getByText(/This profile is for another path/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Choose a profile for this path")).not.toBeInTheDocument();
    expect(mock.invoke).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "Exit child profile" }));
    expect(screen.getByLabelText("Choose a profile for this path")).toBeInTheDocument();
  });
  it("preserves admin scope during parent refresh and rechecks both protected endpoints on focus", async () => {
    mock.isAdmin = true;
    setParent({ state: "ready", profiles: [] });
    const page = render(<KidsLessonPage />);
    expect(await screen.findByText("Opened protected lesson")).toBeInTheDocument();
    setParent({ state: "checking", profiles: [] });
    page.rerender(<KidsLessonPage />);
    expect(screen.getByText("Opened protected lesson")).toBeInTheDocument();
    expect(mock.invoke).toHaveBeenCalledTimes(2);
    await act(async () => window.dispatchEvent(new Event("focus")));
    expect(await screen.findByText("Opened protected lesson")).toBeInTheDocument();
    expect(mock.invoke).toHaveBeenCalledTimes(4);
    mock.invoke.mockResolvedValue({ data: null, error: new Error("Access denied") });
    await act(async () => window.dispatchEvent(new Event("focus")));
    expect(
      await screen.findByText("This step is not ready. Video and content were not loaded."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Opened protected lesson")).toBeNull();
  });
});

type Reply = { data: unknown; error: unknown };
function deferred<T = Reply>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function queuedCalls() {
  const calls: Array<{ name: string; body: Record<string, unknown>; result: ReturnType<typeof deferred<Reply>> }> = [];
  mock.invoke.mockImplementation((name: string, options: { body: Record<string, unknown> }) => {
    const result = deferred();
    calls.push({ name, body: { ...options.body }, result });
    return result.promise;
  });
  return calls;
}
async function settle(work: () => void) {
  await act(async () => { work(); await Promise.resolve(); await Promise.resolve(); });
}
async function pair(calls: ReturnType<typeof queuedCalls>, offset: number, tag: string, denied = false) {
  expect(calls.length).toBeGreaterThanOrEqual(offset + 2);
  await settle(() => {
    calls[offset].result.resolve({ data: { tag }, error: denied ? new Error("synthetic denial") : null });
    calls[offset + 1].result.resolve({ data: { tag }, error: null });
  });
}
async function opened(tag?: string) {
  await screen.findByText("Opened protected lesson");
  if (tag) expect(JSON.parse(screen.getByTestId("opened-context").textContent!).title).toBe(tag);
}
function choose(id = profile.id) {
  fireEvent.change(screen.getByLabelText("Choose a profile for this path"), { target: { value: id } });
}
function savedHandler(element: Element, name: "onClick" | "onChange") {
  // Capture the callback actually installed by React on this mounted DOM control.
  const key = Object.keys(element).find((key) => key.startsWith("__reactProps$"));
  expect(key).toBeTruthy();
  const fn = (element as unknown as Record<string, Record<string, unknown>>)[key!][name];
  expect(typeof fn).toBe("function");
  return fn as (event?: unknown) => void;
}

describe("Kids route currentness", () => {
  it.each(["replace", "logout"] as const)("masks same-UUID %s before cleanup and requires fresh paired reads", async (mode) => {
    mock.isAdmin = true;
    const calls = queuedCalls();
    const page = render(<KidsLessonPage />);
    await pair(calls, 0, "old");
    await opened("old");
    rotateAuth(mode === "logout" ? null : "parent-1");
    page.rerender(<KidsLessonPage />);
    expect(screen.queryByText("Opened protected lesson")).toBeNull();
    if (mode === "logout") {
      expect(calls).toHaveLength(2);
      rotateAuth(); page.rerender(<KidsLessonPage />);
    }
    expect(calls).toHaveLength(4);
    await pair(calls, 2, "fresh");
    await opened("fresh");
  });

  it("never shows either partial response or navigation before both current validations", async () => {
    mock.isAdmin = true;
    const calls = queuedCalls();
    render(<KidsLessonPage />);
    await settle(() => calls[0].result.resolve({ data: { tag: "partial" }, error: null }));
    expect(mock.bodyCalls).toHaveLength(0);
    expect(screen.queryByRole("link", { name: "Next step" })).toBeNull();
    expect(screen.getByRole("status", { name: "Opening step..." })).toBeInTheDocument();
    await settle(() => calls[1].result.resolve({ data: {}, error: null }));
    await opened("partial");
    expect(mock.parseLesson).toHaveBeenCalledTimes(1);
    expect(mock.parsePlayback).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["content", "success", "success"], ["content", "error", "success"], ["content", "reject", "success"],
    ["playback", "success", "success"], ["playback", "error", "success"], ["playback", "reject", "success"],
    ["content", "success", "denial"], ["content", "error", "denial"], ["content", "reject", "denial"],
    ["playback", "success", "denial"], ["playback", "error", "denial"], ["playback", "reject", "denial"],
  ] as const)("ignores stale %s %s and finally after newer %s", async (leg, outcome, newer) => {
    mock.isAdmin = true;
    const calls = queuedCalls();
    const page = render(<KidsLessonPage />);
    const staleIndex = leg === "content" ? 0 : 1;
    await settle(() => calls[1 - staleIndex].result.resolve({ data: { tag: "old-other" }, error: null }));
    rotateAuth(); page.rerender(<KidsLessonPage />);
    await pair(calls, 2, "new", newer === "denial");
    if (newer === "success") await opened("new");
    else expect(await screen.findByText("This step is not ready. Video and content were not loaded.")).toBeInTheDocument();
    const parses = [mock.parseLesson.mock.calls.length, mock.parsePlayback.mock.calls.length];
    await settle(() => outcome === "reject"
      ? calls[staleIndex].result.reject(new Error("synthetic stale rejection"))
      : calls[staleIndex].result.resolve({ data: { tag: "old" }, error: outcome === "error" ? new Error("stale denied") : null }));
    expect([mock.parseLesson.mock.calls.length, mock.parsePlayback.mock.calls.length]).toEqual(parses);
    if (newer === "success") await opened("new");
    else expect(screen.queryByText("Opened protected lesson")).toBeNull();
    expect(mock.invoke).toHaveBeenCalledTimes(4);
  });

  it("old denial/finally cannot end a new request's quiet loading state", async () => {
    mock.isAdmin = true;
    const calls = queuedCalls();
    const page = render(<KidsLessonPage />);
    rotateAuth(); page.rerender(<KidsLessonPage />);
    await pair(calls, 0, "old", true);
    expect(screen.getByRole("status", { name: "Opening step..." })).toBeInTheDocument();
    expect(screen.queryByText("This step is not ready. Video and content were not loaded.")).toBeNull();
    await settle(() => calls[2].result.resolve({ data: { tag: "current" }, error: null }));
    expect(mock.bodyCalls).toHaveLength(0);
    await settle(() => calls[3].result.resolve({ data: {}, error: null }));
    await opened("current");
  });

  it.each(["auth", "parent"] as const)("a first eager invocation retiring %s prevents the second and safely observes rejection", async (boundary) => {
    readyParent();
    mock.invoke.mockImplementationOnce(() => {
      if (boundary === "auth") rotateAuth(null);
      else mock.refresh();
      return Promise.reject(new Error("synthetic already-started rejection"));
    });
    const page = render(<KidsLessonPage />);
    choose();
    await settle(() => {});
    expect(mock.invoke).toHaveBeenCalledTimes(1);
    expect(mock.parseLesson).not.toHaveBeenCalled();
    expect(mock.parsePlayback).not.toHaveBeenCalled();
    expect(mock.bodyCalls).toHaveLength(0);
    page.rerender(<KidsLessonPage />);
    expect(screen.queryByText("Opened protected lesson")).toBeNull();
  });

  it.each(["functions", "invoke"] as const)("retirement during SDK %s access prevents invocation", async (boundary) => {
    mock.isAdmin = true;
    const retire = () => rotateAuth(null);
    if (boundary === "functions") mock.functionsRead = retire;
    else mock.invokeRead = retire;
    render(<KidsLessonPage />);
    await settle(() => {});
    expect(mock.invoke).not.toHaveBeenCalled();
    expect(mock.bodyCalls).toHaveLength(0);
  });

  it("current dispatch uses each actual method receiver once without inventing a backend identity", async () => {
    mock.isAdmin = true; mock.freshFunctions = true;
    render(<KidsLessonPage />);
    await opened();
    expect(mock.invoke).toHaveBeenCalledTimes(2);
    expect(mock.invoke.mock.contexts).toEqual(mock.receivers);
    expect(mock.receivers[0]).not.toBe(mock.receivers[1]);
    expect(mock.invoke.mock.calls.map(([name]) => name)).toEqual(["kids-lesson-content", "kids-playback"]);
    for (const [, options] of mock.invoke.mock.calls) expect(options).toEqual({
      body: { profileId: "parent-1", levelId: "level-2", lessonNumber: 1, locale: "en" },
    });
  });

  it.each(["first", "second"] as const)("current synchronous %s invocation errors remain quiet and closed", async (which) => {
    mock.isAdmin = true;
    if (which === "second") mock.invoke.mockRejectedValueOnce(new Error("synthetic first eager rejection"));
    mock.invoke.mockImplementationOnce(() => { throw new Error("synthetic synchronous throw"); });
    render(<KidsLessonPage />);
    expect(await screen.findByText("This step is not ready. Video and content were not loaded.")).toBeInTheDocument();
    expect(mock.invoke).toHaveBeenCalledTimes(which === "first" ? 1 : 2);
    expect(mock.bodyCalls).toHaveLength(0);
  });

  it.each(["state", "profiles"] as const)("live parent %s getter retirement cannot start protected work", async (kind) => {
    readyParent();
    const retire = () => {
      mock.parentStateRead = mock.parentProfilesRead = undefined;
      mock.refresh();
    };
    if (kind === "state") mock.parentStateRead = retire;
    else mock.parentProfilesRead = retire;
    render(<KidsLessonPage />);
    await settle(() => {});
    expect(mock.invoke).not.toHaveBeenCalled();
    expect(mock.getActive).not.toHaveBeenCalled();
    expect(mock.bodyCalls).toHaveLength(0);
  });

  it("parent reauthorization closes existing content and requires a fresh current pair", async () => {
    readyParent();
    const calls = queuedCalls();
    const page = render(<KidsLessonPage />);
    choose(); await pair(calls, 0, "old"); await opened("old");
    mock.refresh(); page.rerender(<KidsLessonPage />);
    expect(screen.queryByText("Opened protected lesson")).toBeNull();
    expect(mock.clearActive).not.toHaveBeenCalled();
    readyParent(); page.rerender(<KidsLessonPage />);
    expect(calls).toHaveLength(4);
    await pair(calls, 2, "reauthorized"); await opened("reauthorized");
  });

  it("cosmetic parent API object replacement is not permission or a reason to replay requests", async () => {
    const api = readyParent();
    mock.useKidsParentState.mockImplementation(() => ({
      get state() { return api.state; }, get profiles() { return api.profiles; }, refresh: api.refresh,
    }));
    const page = render(<KidsLessonPage />);
    choose(); await opened();
    page.rerender(<KidsLessonPage />);
    expect(screen.getByText("Opened protected lesson")).toBeInTheDocument();
    expect(mock.invoke).toHaveBeenCalledTimes(2);
  });

  it("preview and child selectors with identical UUID bytes cannot share a result", async () => {
    mock.isAdmin = true;
    readyParent("parent-1");
    const calls = queuedCalls();
    const page = render(<KidsLessonPage />);
    await pair(calls, 0, "preview"); await opened("preview");
    mock.isAdmin = false; page.rerender(<KidsLessonPage />);
    expect(screen.queryByText("Opened protected lesson")).toBeNull();
    expect(mock.setActive).not.toHaveBeenCalled();
    choose("parent-1");
    expect(calls).toHaveLength(4);
    await pair(calls, 2, "child"); await opened("child");
    expect(mock.setActive).toHaveBeenCalledWith("parent-1", "parent-1");
    expect(screen.getByRole("button", { name: "Exit child profile" })).toBeInTheDocument();
  });

  it("exit and reselect of the same child cannot revive a pending result or saved controls", async () => {
    setParent({ state: "ready", profiles: [profile, { ...profile, id: "profile-2", display_name: "Second" }] });
    const calls = queuedCalls();
    render(<KidsLessonPage />);
    const oldSelect = savedHandler(screen.getByLabelText("Choose a profile for this path"), "onChange");
    choose();
    const oldExit = savedHandler(screen.getByRole("button", { name: "Exit child profile" }), "onClick");
    fireEvent.click(screen.getByRole("button", { name: "Exit child profile" }));
    choose();
    const clearCalls = mock.clearActive.mock.calls.length;
    act(() => { oldSelect({ target: { value: "profile-2" } }); oldExit(); });
    expect(mock.clearActive).toHaveBeenCalledTimes(clearCalls);
    expect(localStorage.getItem(preferenceKey("parent-1"))).toBe("profile-1");
    expect(calls).toHaveLength(4);
    await pair(calls, 2, "reselected"); await opened("reselected");
    await pair(calls, 0, "retired"); await opened("reselected");
  });

  it.each(["lesson", "locale"] as const)("never revives old %s A-B-A requests", async (kind) => {
    mock.isAdmin = true;
    const calls = queuedCalls();
    const page = render(<KidsLessonPage />);
    if (kind === "lesson") mock.params = { ...mock.params, lessonNumber: "2" };
    else mock.locale = "ar-EG";
    page.rerender(<KidsLessonPage />);
    if (kind === "lesson") mock.params = { ...mock.params, lessonNumber: "1" };
    else mock.locale = "en";
    page.rerender(<KidsLessonPage />);
    expect(calls).toHaveLength(6);
    await pair(calls, 4, "new-A"); await opened("new-A");
    await pair(calls, 0, "old-A"); await pair(calls, 2, "B", true);
    await opened("new-A");
    expect(JSON.parse(screen.getByTestId("opened-context").textContent!)).toMatchObject({ lessonNumber: 1, locale: "en" });
  });

  it("old admin focus and visibility callbacks cannot retire a new request", async () => {
    const win = vi.spyOn(window, "addEventListener");
    const doc = vi.spyOn(document, "addEventListener");
    mock.isAdmin = true;
    const page = render(<KidsLessonPage />);
    await opened();
    const focus = win.mock.calls.find(([name]) => name === "focus")![1] as EventListener;
    const visible = doc.mock.calls.find(([name]) => name === "visibilitychange")![1] as EventListener;
    win.mockRestore(); doc.mockRestore();
    mock.params = { ...mock.params, lessonNumber: "2" }; page.rerender(<KidsLessonPage />);
    await opened();
    act(() => { focus(new Event("focus")); visible(new Event("visibilitychange")); });
    expect(mock.invoke).toHaveBeenCalledTimes(4);
    expect(screen.getByText("Opened protected lesson")).toBeInTheDocument();
  });

  it("visibility getter retirement is checked before an admin recheck", async () => {
    mock.isAdmin = true;
    const page = render(<KidsLessonPage />); await opened();
    const visible = vi.spyOn(document, "visibilityState", "get").mockImplementationOnce(() => {
      rotateAuth(null); return "visible";
    });
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    visible.mockRestore();
    expect(mock.invoke).toHaveBeenCalledTimes(2);
    page.rerender(<KidsLessonPage />);
    expect(screen.queryByText("Opened protected lesson")).toBeNull();
  });

  it("restore helper reentrancy cannot clear a replacement context's preference", async () => {
    readyParent();
    localStorage.setItem(preferenceKey("parent-1"), "new-preference");
    mock.getActive.mockImplementationOnce(() => { rotateAuth(); return "unknown-retired"; });
    render(<KidsLessonPage />);
    expect(mock.clearActive).not.toHaveBeenCalled();
    expect(mock.invoke).not.toHaveBeenCalled();
    expect(localStorage.getItem(preferenceKey("parent-1"))).toBe("new-preference");
  });

  it.each(["save", "clear"] as const)("rechecks after %s storage helper reentrancy without dispatch or follow-up writes", async (operation) => {
    readyParent();
    render(<KidsLessonPage />);
    if (operation === "save") {
      mock.setActive.mockImplementationOnce(() => { rotateAuth(); });
      choose();
      expect(mock.invoke).not.toHaveBeenCalled();
      expect(mock.clearActive).not.toHaveBeenCalled();
    } else {
      choose(); await opened();
      mock.clearActive.mockImplementationOnce(() => {
        localStorage.setItem(preferenceKey("parent-1"), "replacement-preference");
        rotateAuth();
      });
      fireEvent.click(screen.getByRole("button", { name: "Exit child profile" }));
      expect(mock.invoke).toHaveBeenCalledTimes(2);
      expect(localStorage.getItem(preferenceKey("parent-1"))).toBe("replacement-preference");
      expect(mock.setActive).toHaveBeenCalledTimes(1);
    }
  });

  it.each(["lesson-get", "lesson-call", "playback-get", "playback-call"] as const)("parser %s reentrancy never publishes a retired pair", async (boundary) => {
    mock.isAdmin = true;
    if (boundary === "lesson-get") mock.parseLessonRead = () => rotateAuth();
    if (boundary === "playback-get") mock.parsePlaybackRead = () => rotateAuth();
    if (boundary === "lesson-call") mock.parseLesson.mockImplementationOnce(() => {
      rotateAuth(); return { locale: "en", title: "retired" };
    });
    if (boundary === "playback-call") mock.parsePlayback.mockImplementationOnce(() => {
      rotateAuth(); return "https://synthetic.invalid/retired";
    });
    const page = render(<KidsLessonPage />);
    await settle(() => {});
    expect(mock.bodyCalls).toHaveLength(0);
    if (boundary.startsWith("lesson")) expect(mock.parsePlayback).not.toHaveBeenCalled();
    page.rerender(<KidsLessonPage />);
    expect(screen.queryByText("Opened protected lesson")).toBeNull();
  });

  it.each(["lesson", "playback"] as const)("a current invalid %s parser result stays localized and closed", async (which) => {
    mock.isAdmin = true;
    if (which === "lesson") mock.parseLesson.mockReturnValueOnce(null);
    else mock.parsePlayback.mockReturnValueOnce(null);
    render(<KidsLessonPage />);
    expect(await screen.findByText("This step is not ready. Video and content were not loaded.")).toBeInTheDocument();
    expect(mock.bodyCalls).toHaveLength(0);
  });

  it("unmount/remount preserves preference while old pair and exit callbacks are inert", async () => {
    readyParent();
    const calls = queuedCalls();
    const first = render(<KidsLessonPage />); choose();
    const oldExit = savedHandler(screen.getByRole("button", { name: "Exit child profile" }), "onClick");
    first.unmount();
    render(<KidsLessonPage />);
    expect(calls).toHaveLength(4);
    act(() => oldExit());
    expect(mock.clearActive).not.toHaveBeenCalled();
    await pair(calls, 2, "remounted"); await opened("remounted");
    await pair(calls, 0, "unmounted"); await opened("remounted");
    expect(localStorage.getItem(preferenceKey("parent-1"))).toBe("profile-1");
  });

  it("root StrictMode replay isolates the first paired request without extra current dispatches", async () => {
    mock.isAdmin = true;
    const calls = queuedCalls();
    render(<KidsLessonPage />, { reactStrictMode: true });
    expect(calls).toHaveLength(4);
    await pair(calls, 0, "replayed");
    expect(mock.bodyCalls).toHaveLength(0);
    await pair(calls, 2, "current"); await opened("current");
    expect(calls).toHaveLength(4);
  });

  it("auth loading never restores or starts endpoints until fresh current parent evidence exists", async () => {
    mock.authLoading = true; readyParent();
    const page = render(<KidsLessonPage />);
    expect(mock.invoke).not.toHaveBeenCalled();
    expect(mock.getActive).not.toHaveBeenCalled();
    mock.authLoading = false; readyParent();
    page.rerender(<KidsLessonPage />);
    choose(); await opened();
    expect(mock.invoke).toHaveBeenCalledTimes(2);
  });
});


describe("Kids rejected-leg compatibility decisive", () => {
  it.each([0, 1])("decisive rejected leg %i denies while its peer stays unresolved", async (leg) => {
    mock.isAdmin = true;
    const calls = queuedCalls();
    render(<KidsLessonPage />);
    expect(calls).toHaveLength(2);
    let peerSettled = false;
    void calls[1 - leg].result.promise.then(
      () => { peerSettled = true; }, () => { peerSettled = true; },
    );
    await settle(() => calls[leg].result.reject(new Error("synthetic current rejected leg")));
    expect(peerSettled).toBe(false);
    expect(screen.queryByText("This step is not ready. Video and content were not loaded.")).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Opening step..." })).toBeNull();
    expect(screen.queryByText("Opened protected lesson")).toBeNull();
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(mock.parseLesson).not.toHaveBeenCalled();
    expect(mock.parsePlayback).not.toHaveBeenCalled();
  });
});


describe("Kids rejected-leg compatibility controls", () => {
  const unavailable = "This step is not ready. Video and content were not loaded.";
  function deniedNow() {
    expect(screen.getByText(unavailable)).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Opening step..." })).toBeNull();
    expect(screen.queryByText("Opened protected lesson")).toBeNull();
    expect(screen.queryByRole("navigation")).toBeNull();
  }
  it.each([[0, "fulfill"], [0, "reject"], [1, "fulfill"], [1, "reject"]] as const)(
    "late peer %s/%s cannot resurrect a denied current request",
    async (leg, outcome) => {
      mock.isAdmin = true;
      const calls = queuedCalls(); render(<KidsLessonPage />);
      await settle(() => calls[leg].result.reject(new Error("synthetic immediate rejection")));
      deniedNow();
      await settle(() => outcome === "reject"
        ? calls[1 - leg].result.reject(new Error("synthetic late peer rejection"))
        : calls[1 - leg].result.resolve({ data: { tag: "late peer" }, error: null }));
      deniedNow();
      expect(mock.parseLesson).not.toHaveBeenCalled();
      expect(mock.parsePlayback).not.toHaveBeenCalled();
      expect(mock.invoke).toHaveBeenCalledTimes(2);
    },
  );

  it.each([0, 1])("old rejected leg %i cannot replace fresh success while old peer remains pending", async (leg) => {
    mock.isAdmin = true;
    const calls = queuedCalls(); const page = render(<KidsLessonPage />);
    rotateAuth(); page.rerender(<KidsLessonPage />);
    await pair(calls, 2, "fresh"); await opened("fresh");
    await settle(() => calls[leg].result.reject(new Error("synthetic old rejection")));
    await opened("fresh");
    expect(mock.invoke).toHaveBeenCalledTimes(4);
    expect(screen.queryByText(unavailable)).toBeNull();
  });

  it.each([0, 1])("old rejected leg %i and finally cannot end replacement loading", async (leg) => {
    mock.isAdmin = true;
    const calls = queuedCalls(); const page = render(<KidsLessonPage />);
    rotateAuth(); page.rerender(<KidsLessonPage />);
    await settle(() => calls[leg].result.reject(new Error("synthetic retired rejection")));
    expect(screen.getByRole("status", { name: "Opening step..." })).toBeInTheDocument();
    expect(screen.queryByText(unavailable)).toBeNull();
    await pair(calls, 2, "replacement"); await opened("replacement");
  });

  it("observes a first eager promise after synchronous retirement and skips the second invocation", async () => {
    mock.isAdmin = true;
    const started = deferred();
    mock.invoke.mockImplementationOnce(() => { rotateAuth(null); return started.promise; });
    const page = render(<KidsLessonPage />);
    expect(mock.invoke).toHaveBeenCalledTimes(1);
    await settle(() => started.reject(new Error("synthetic abandoned first rejection")));
    page.rerender(<KidsLessonPage />);
    expect(screen.queryByText("Opened protected lesson")).toBeNull();
    expect(screen.queryByText(unavailable)).toBeNull();
    expect(mock.invoke).toHaveBeenCalledTimes(1);
    // Vitest unhandled-rejection detection stays enabled.
  });

  it("observes first-leg rejection after second invocation throws without an unhandled derivative", async () => {
    mock.isAdmin = true;
    const started = deferred();
    mock.invoke.mockReturnValueOnce(started.promise);
    mock.invoke.mockImplementationOnce(() => { throw new Error("synthetic second invoke throw"); });
    render(<KidsLessonPage />);
    await settle(() => {});
    deniedNow();
    await settle(() => started.reject(new Error("synthetic first rejection after throw")));
    deniedNow();
    expect(mock.invoke).toHaveBeenCalledTimes(2);
  });

  it("current paired success still needs both fulfillments and keeps receiver/dispatch-once/body", async () => {
    mock.isAdmin = true; mock.freshFunctions = true;
    const calls = queuedCalls(); render(<KidsLessonPage />);
    await settle(() => calls[0].result.resolve({ data: { tag: "current" }, error: null }));
    expect(screen.getByRole("status", { name: "Opening step..." })).toBeInTheDocument();
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(mock.bodyCalls).toHaveLength(0);
    expect(mock.parseLesson).not.toHaveBeenCalled();
    await settle(() => calls[1].result.resolve({ data: {}, error: null }));
    await opened("current");
    expect(screen.getByRole("navigation")).toBeInTheDocument();
    expect(mock.invoke).toHaveBeenCalledTimes(2);
    expect(mock.invoke.mock.contexts).toEqual(mock.receivers);
    for (const call of calls) expect(call.body).toEqual({
      profileId: "parent-1", levelId: "level-2", lessonNumber: 1, locale: "en",
    });
  });

  it.each([0, 1])("fulfilled SDK error in leg %i waits for peer as before", async (leg) => {
    mock.isAdmin = true;
    const calls = queuedCalls(); render(<KidsLessonPage />);
    await settle(() => calls[leg].result.resolve({ data: null, error: new Error("synthetic fulfilled SDK error") }));
    expect(screen.getByRole("status", { name: "Opening step..." })).toBeInTheDocument();
    expect(screen.queryByText(unavailable)).toBeNull();
    expect(mock.parseLesson).not.toHaveBeenCalled();
    await settle(() => calls[1 - leg].result.resolve({ data: {}, error: null }));
    deniedNow();
  });

  it("parser-invalid fulfillment is inspected only after the peer also fulfills", async () => {
    mock.isAdmin = true; mock.parseLesson.mockReturnValueOnce(null);
    const calls = queuedCalls(); render(<KidsLessonPage />);
    await settle(() => calls[0].result.resolve({ data: {}, error: null }));
    expect(screen.getByRole("status", { name: "Opening step..." })).toBeInTheDocument();
    expect(mock.parseLesson).not.toHaveBeenCalled();
    await settle(() => calls[1].result.resolve({ data: {}, error: null }));
    deniedNow();
    expect(mock.parseLesson).toHaveBeenCalledTimes(1);
  });

  it.each([0, 1])("late peer rejection after denial in leg %i cannot affect a fresh replacement success", async (leg) => {
    mock.isAdmin = true;
    const calls = queuedCalls(); const page = render(<KidsLessonPage />);
    await settle(() => calls[leg].result.reject(new Error("synthetic current rejection")));
    deniedNow();
    rotateAuth(); page.rerender(<KidsLessonPage />);
    await pair(calls, 2, "fresh after denial"); await opened("fresh after denial");
    await settle(() => calls[1 - leg].result.reject(new Error("synthetic late abandoned peer")));
    await opened("fresh after denial");
    expect(mock.invoke).toHaveBeenCalledTimes(4);
  });
});


describe("Kids route body action connection", () => {
  async function flush(work: () => void = () => undefined) {
    await act(async () => { work(); for (let n = 0; n < 12; n += 1) await Promise.resolve(); });
  }
  function prepare() {
    mock.actualBody = true; readyParent(); mock.getActive.mockReturnValue(profile.id);
    mock.parseLesson.mockImplementation(() => ({ locale: "en", title: "Connected lesson",
      hints: [{ question: "Connected hint?", source: "concept" }],
      quiz: [{ id: "q1", question: "Connected quiz", options: ["Yes", "No"] }],
    }));
    const hint = () => ({ data: { question: "Connected hint?", answer: "Connected answer",
      citation: { product: "kids", levelId: "level-2", lessonNumber: 1, locale: "en", sourceId: "concept" } }, error: null });
    mock.invoke.mockImplementation((name: string) => Promise.resolve(name === "kids-lesson-help" ? hint() : { data: {}, error: null }));
    return hint;
  }
  function savedClick(element: Element) {
    const key = Object.keys(element).find((name) => name.startsWith("__reactProps$"))!;
    return (element as unknown as Record<string, { onClick: () => void }>)[key].onClick;
  }
  it("RC01 actual request context remains stable, then same UUID auth replacement retires it before cleanup", async () => {
    const reply = prepare(), page = render(<KidsLessonPage />);
    const button = await screen.findByRole("button", { name: "Connected hint?" });
    const props = mock.bodyCalls.at(-1) as React.ComponentProps<typeof import("@/components/kids/KidsLessonBody").KidsLessonBody>;
    expect(props.actionContext.kind).toBe("kids_profile"); expect(props.actionContext.isCurrent()).toBe(true);
    page.rerender(<KidsLessonPage />);
    const next = mock.bodyCalls.at(-1) as typeof props;
    expect(next.actionContext.incarnation).toBe(props.actionContext.incarnation);
    const callback = savedClick(button); const pending = deferred();
    mock.invoke.mockReturnValueOnce(pending.promise); fireEvent.click(button); await flush();
    rotateAuth(); expect(props.actionContext.isCurrent()).toBe(false);
    const calls = mock.invoke.mock.calls.length; act(() => callback()); expect(mock.invoke).toHaveBeenCalledTimes(calls);
    await flush(() => pending.resolve(reply()));
    expect(screen.queryByText("Connected answer")).not.toBeInTheDocument();
    readyParent(); page.rerender(<KidsLessonPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Connected hint?" }));
    expect(await screen.findByText("Connected answer")).toBeInTheDocument();
  });
  it("RC02 actual administrator focus retirement refreshes both route reads and permits a fresh body action", async () => {
    const reply = prepare(); mock.isAdmin = true; setParent({ state: "pending", profiles: [] });
    const page = render(<KidsLessonPage />); const button = await screen.findByRole("button", { name: "Connected hint?" });
    const props = mock.bodyCalls.at(-1) as React.ComponentProps<typeof import("@/components/kids/KidsLessonBody").KidsLessonBody>;
    expect(props.actionContext.kind).toBe("administrator_preview");
    const old = deferred(); mock.invoke.mockReturnValueOnce(old.promise); fireEvent.click(button); await flush();
    const callback = savedClick(button);
    act(() => window.dispatchEvent(new Event("focus")));
    expect(props.actionContext.isCurrent()).toBe(false);
    const calls = mock.invoke.mock.calls.length; act(() => callback()); expect(mock.invoke).toHaveBeenCalledTimes(calls);
    await flush(() => old.resolve(reply()));
    expect(screen.queryByText("Connected answer")).not.toBeInTheDocument();
    const fresh = await screen.findByRole("button", { name: "Connected hint?" }); fireEvent.click(fresh);
    expect(await screen.findByText("Connected answer")).toBeInTheDocument();
    expect(mock.invoke.mock.calls.filter(([name]) => name === "kids-playback")).toHaveLength(2);
    expect(mock.invoke.mock.calls.filter(([name, options]) => name === "kids-lesson-content" && !options.body.action)).toHaveLength(2);
    page.unmount();
  });
});
