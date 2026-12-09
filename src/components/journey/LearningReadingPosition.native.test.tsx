import { act, render, fireEvent, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LearningReadingPosition } from "./LearningReadingPosition";

const { command, auth } = vi.hoisted(() => ({
  command: vi.fn(),
  auth: {
    user: { id: "owner" },
    loading: false,
    authGeneration: {},
    isAuthGenerationCurrent: () => true,
  },
}));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => auth }));
vi.mock("@/lib/locale/locale-context", () => ({ useLocale: () => ({ locale: "en" }) }));
vi.mock("@/lib/learning/client", () => ({ learningCommand: command }));
vi.mock("@/lib/course-system/intake/functions", () => ({
  curriculumPosition: vi.fn(),
  readCurriculumJourney: vi.fn(),
}));

let client: QueryClient;
let resize: () => void;
let height: number;
const disconnect = vi.fn();
beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(fn: () => void) {
        resize = fn;
      }
      observe() {}
      disconnect = disconnect;
    },
  );
  vi.stubGlobal("scrollTo", vi.fn());
  height = window.innerHeight + 4000;
  Object.defineProperty(document.documentElement, "scrollHeight", {
    configurable: true,
    get: () => height,
  });
  client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(
    ["learning-records", "owner", "en"],
    [{ id: "row", area: "ai", course: "ai", subject_id: "owner" }],
  );
  client.setQueryData(["learning-position", JSON.stringify(["owner", "row", "lesson", "en"])], {
    ratio: 0.63,
  });
  command.mockResolvedValue({});
  const result = render(
    <QueryClientProvider client={client}>
      <LearningReadingPosition scope={{ area: "ai", course: "ai", lesson: "lesson" }} />
    </QueryClientProvider>,
  );
  fireEvent.click(result.getByText("Return to saved reading position"));
});
afterEach(() => {
  cleanup();
  client.clear();
  Reflect.deleteProperty(document.documentElement, "scrollHeight");
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("re-aligns when the lesson expands without overwriting the original cloud position", async () => {
  await act(() => vi.advanceTimersByTimeAsync(30));
  expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 2520, behavior: "instant" });
  height += 400;
  resize();
  expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 2772, behavior: "instant" });
  fireEvent.scroll(window);
  await act(() => vi.advanceTimersByTimeAsync(2600));
  expect(disconnect).toHaveBeenCalledOnce();
  expect(command).not.toHaveBeenCalled();
  fireEvent.scroll(window);
  await act(() => vi.advanceTimersByTimeAsync(1300));
  expect(command).toHaveBeenCalledWith(
    "save_position",
    expect.objectContaining({ recordId: "row" }),
  );
});

it.each(["wheel", "touchstart", "keydown", "pointerdown"])(
  "stops following layout on %s",
  async (name) => {
    window.dispatchEvent(new Event(name));
    resize();
    await act(() => vi.advanceTimersByTimeAsync(50));
    expect(window.scrollTo).not.toHaveBeenCalled();
    expect(disconnect).toHaveBeenCalledOnce();
  },
);

it("does not scroll a different lesson after unmount", async () => {
  cleanup();
  resize();
  await act(() => vi.advanceTimersByTimeAsync(50));
  expect(window.scrollTo).not.toHaveBeenCalled();
  expect(disconnect).toHaveBeenCalledOnce();
});
