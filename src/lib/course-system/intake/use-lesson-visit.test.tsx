import { createElement, type PropsWithChildren } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";
import type { Delivery } from "@/components/course-intake/CurriculumActivity";
const mock = vi.hoisted(() => ({ command: vi.fn(), current: vi.fn(), generation: {} }));
vi.mock("./client", () => ({ curriculumCommand: mock.command }));
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({
    user: { id: "owner" },
    loading: false,
    authGeneration: mock.generation,
    isAuthGenerationCurrent: mock.current,
  }),
}));
import { useLessonVisit } from "./use-lesson-visit";
const scope = {
  area: "technical" as const,
  course: "course",
  lesson: "lesson",
  locale: "en" as const,
};
const delivery = { version: "v1", recordId: null } as Delivery;
beforeEach(() => {
  vi.clearAllMocks();
  mock.current.mockReturnValue(true);
});
function setup(initial: Delivery | undefined) {
  const client = new QueryClient();
  client.setQueryData(["curriculum-lesson", "key", "lesson"], delivery);
  const hook = renderHook(
    ({ content }: { content: Delivery | undefined }) => useLessonVisit("key", content, scope),
    {
      initialProps: { content: initial },
      wrapper: ({ children }: PropsWithChildren) =>
        createElement(QueryClientProvider, { client }, children),
    },
  );
  return { ...hook, client };
}
it("records a displayed lesson separately and updates its record identity once", async () => {
  mock.command.mockResolvedValue({ version: "v1", recordId: "record" });
  const { client, rerender } = setup(delivery);
  await waitFor(() =>
    expect(client.getQueryData(["curriculum-lesson", "key", "lesson"])).toMatchObject({
      recordId: "record",
    }),
  );
  rerender({ content: { ...delivery } });
  expect(mock.command).toHaveBeenCalledOnce();
  expect(mock.command).toHaveBeenCalledWith("visit", {
    ...scope,
    profileId: undefined,
    version: "v1",
    expectedAccountId: "owner",
  });
});
it("does not record loading content or an admin review", () => {
  const { rerender } = setup(undefined);
  expect(mock.command).not.toHaveBeenCalled();
  rerender({ content: { ...delivery, reviewOnly: true } });
  expect(mock.command).not.toHaveBeenCalled();
});
it.each(["unmounted", "retired", "wrong-version"])(
  "ignores an obsolete visit receipt: %s",
  async (reason) => {
    let resolve!: (value: object) => void;
    mock.command.mockReturnValue(
      new Promise((done) => {
        resolve = done;
      }),
    );
    const { client, unmount } = setup(delivery);
    if (reason === "unmounted") unmount();
    if (reason === "retired") mock.current.mockReturnValue(false);
    await act(async () =>
      resolve({ version: reason === "wrong-version" ? "v2" : "v1", recordId: "record" }),
    );
    expect(client.getQueryData(["curriculum-lesson", "key", "lesson"])).toMatchObject({
      recordId: null,
    });
  },
);
