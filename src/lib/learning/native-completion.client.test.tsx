import { createElement, type PropsWithChildren } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({
  complete: vi.fn(),
  upsert: vi.fn(),
  current: vi.fn(),
  generation: {},
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("./native-completion.functions", () => ({ completeNativeLesson: mock.complete }));
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({
    user: { id: "owner" },
    loading: false,
    authGeneration: mock.generation,
    isAuthGenerationCurrent: mock.current,
  }),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: async () => ({ data: [{ lesson_id: "lesson", status: "in-progress" }], error: null }),
      }),
      upsert: mock.upsert,
    }),
  },
}));
import { useLessonProgress } from "@/lib/lesson-progress";

beforeEach(() => {
  vi.clearAllMocks();
  mock.current.mockReturnValue(true);
  mock.upsert.mockResolvedValue({ error: null });
});
function setup() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return renderHook(useLessonProgress, {
    wrapper: ({ children }: PropsWithChildren) =>
      createElement(QueryClientProvider, { client }, children),
  });
}
it("routes completion through the server with the displayed locale and captured owner", async () => {
  mock.complete.mockResolvedValue({ userId: "owner", lessonId: "lesson", status: "completed" });
  const { result } = setup();
  await waitFor(() => expect(result.current.isLoaded).toBe(true));
  await act(async () => {
    const receipt = await result.current.setStatusWithOutcome("lesson", "completed", "ar-Gulf");
    expect(receipt.kind).toBe("acknowledged");
    expect(receipt.isCurrent()).toBe(true);
  });
  expect(mock.complete).toHaveBeenCalledWith({
    data: { expectedAccountId: "owner", lessonId: "lesson", locale: "ar-Gulf" },
  });
  expect(mock.upsert).not.toHaveBeenCalled();
  await waitFor(() => expect(result.current.getStatus("lesson")).toBe("completed"));
});
it("rolls back a refused completion and never acknowledges it", async () => {
  mock.complete.mockRejectedValue(new Error("LESSON_MISSION_REQUIRED"));
  const { result } = setup();
  await waitFor(() => expect(result.current.isLoaded).toBe(true));
  await act(async () =>
    expect((await result.current.setStatusWithOutcome("lesson", "completed")).kind).toBe(
      "unconfirmed",
    ),
  );
  expect(result.current.getStatus("lesson")).toBe("in-progress");
  expect(mock.upsert).not.toHaveBeenCalled();
});
it("preserves non-completion writes and refuses a retired account context", async () => {
  const { result } = setup();
  await waitFor(() => expect(result.current.isLoaded).toBe(true));
  await act(async () => {
    await result.current.setStatusWithOutcome("lesson", "in-progress");
  });
  expect(mock.upsert).toHaveBeenCalledOnce();
  mock.current.mockReturnValue(false);
  await act(async () =>
    expect((await result.current.setStatusWithOutcome("lesson", "completed")).kind).toBe(
      "unconfirmed",
    ),
  );
  expect(mock.complete).not.toHaveBeenCalled();
});
