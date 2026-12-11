import { act, render, fireEvent, cleanup, screen } from "@testing-library/react";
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
    ratio: 0.37,
  });
  command.mockResolvedValue({});
  render(
    <QueryClientProvider client={client}>
      <LearningReadingPosition scope={{ area: "ai", course: "ai", lesson: "lesson" }} />
    </QueryClientProvider>,
  );
});
function restore() {
  fireEvent.click(screen.getByText("Return to saved reading position"));
}
afterEach(() => {
  cleanup();
  client.clear();
  Reflect.deleteProperty(document.documentElement, "scrollHeight");
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("re-aligns when the lesson expands without overwriting the original cloud position", async () => {
  restore();
  await act(() => vi.advanceTimersByTimeAsync(30));
  expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 1480, behavior: "instant" });
  height += 400;
  resize();
  expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 1628, behavior: "instant" });
  fireEvent.scroll(window);
  await act(() => vi.advanceTimersByTimeAsync(2600));
  expect(disconnect).not.toHaveBeenCalled();
  height += 800;
  resize();
  expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 1924, behavior: "instant" });
  expect(command.mock.calls).toEqual([["save_position", expect.objectContaining({ ratio: 0.37 })]]);
  fireEvent.scroll(window);
  await act(() => vi.advanceTimersByTimeAsync(1300));
  expect(command).toHaveBeenCalledTimes(1);
  fireEvent.wheel(window);
  expect(disconnect).toHaveBeenCalledOnce();
  fireEvent.scroll(window);
  await act(() => vi.advanceTimersByTimeAsync(1300));
  expect(command).toHaveBeenCalledTimes(2);
  expect(command).toHaveBeenCalledWith(
    "save_position",
    expect.objectContaining({ recordId: "row" }),
  );
});

it.each(["wheel", "touchstart", "keydown", "pointerdown"])(
  "stops following layout on %s",
  async (name) => {
    restore();
    window.dispatchEvent(new Event(name));
    resize();
    await act(() => vi.advanceTimersByTimeAsync(50));
    expect(window.scrollTo).not.toHaveBeenCalled();
    expect(disconnect).toHaveBeenCalledOnce();
  },
);

it("does not scroll a different lesson after unmount", async () => {
  restore();
  cleanup();
  resize();
  await act(() => vi.advanceTimersByTimeAsync(50));
  expect(window.scrollTo).not.toHaveBeenCalled();
  expect(disconnect).toHaveBeenCalledOnce();
});

it("discards a debounced scroll when the learner selects the saved place", async () => {
  fireEvent.wheel(window);
  fireEvent.scroll(window);
  restore();
  await act(() => vi.advanceTimersByTimeAsync(3000));
  expect(command.mock.calls).toEqual([["save_position", expect.objectContaining({ ratio: 0.37 })]]);
});

it.each([true, false])(
  "serializes the selected place after an older request settles (success %s)",
  async (success) => {
    let settle!: () => void;
    command.mockImplementationOnce(
      () =>
        new Promise((resolve, reject) => {
          settle = () => (success ? resolve({}) : reject(new Error("offline")));
        }),
    );
    fireEvent.wheel(window);
    fireEvent.scroll(window);
    await act(() => vi.advanceTimersByTimeAsync(1500));
    restore();
    expect(command).toHaveBeenCalledTimes(1);
    await act(async () => settle());
    expect(command.mock.calls.map(([, data]) => data.ratio)).toEqual([0, 0.37]);
    expect(localStorage.length).toBe(0);
  },
);
