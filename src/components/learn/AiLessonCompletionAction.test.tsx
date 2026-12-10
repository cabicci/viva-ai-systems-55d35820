import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { SupportedLocale } from "@/lib/locale/types";
import type { LessonProgressWriteOutcome } from "@/lib/lesson-progress";
const state = vi.hoisted(() => ({ locale: "en" as SupportedLocale }));
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user: { id: "owner" }, loading: false }),
}));
vi.mock("@/lib/locale/locale-context", () => ({ useLocale: () => ({ locale: state.locale }) }));
import { AiLessonCompletionAction } from "./AiLessonCompletionAction";
beforeEach(() => {
  state.locale = "en";
});
const receipt = (kind: LessonProgressWriteOutcome["kind"]): LessonProgressWriteOutcome => ({
  kind,
  userId: "owner",
  lessonId: "lesson",
  status: "completed",
  operationId: 1,
  isCurrent: () => true,
});
it("waits for the server acknowledgement before recording activity or navigating", async () => {
  let finish!: (value: LessonProgressWriteOutcome) => void;
  const save = vi.fn(
    () =>
      new Promise<LessonProgressWriteOutcome>((resolve) => {
        finish = resolve;
      }),
  );
  const activity = vi.fn(),
    completed = vi.fn(),
    navigate = vi.fn();
  render(
    <AiLessonCompletionAction
      progress={{ isLoaded: true, setStatusWithOutcome: save }}
      lessonId="lesson"
      actionContextKey="same"
      completeLabel="Complete"
      continueLabel="Continue"
      onRecordActivity={activity}
      onLessonCompleted={completed}
      onContinue={navigate}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  expect(save).toHaveBeenCalledWith("lesson", "completed", "en");
  expect(activity).not.toHaveBeenCalled();
  expect(navigate).not.toHaveBeenCalled();
  await act(async () => finish(receipt("unconfirmed")));
  expect(completed).not.toHaveBeenCalled();
  expect(navigate).not.toHaveBeenCalled();
});
it("retires a completion when the locale changes even if the caller reuses its context key", async () => {
  let finish!: (value: LessonProgressWriteOutcome) => void;
  const save = vi.fn(
    () =>
      new Promise<LessonProgressWriteOutcome>((resolve) => {
        finish = resolve;
      }),
  );
  const effect = vi.fn();
  const tree = () => (
    <AiLessonCompletionAction
      progress={{ isLoaded: true, setStatusWithOutcome: save }}
      lessonId="lesson"
      actionContextKey="same"
      completeLabel="Complete"
      continueLabel="Continue"
      onRecordActivity={effect}
      onLessonCompleted={effect}
      onContinue={effect}
    />
  );
  const view = render(tree());
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  state.locale = "ar-EG";
  view.rerender(tree());
  await act(async () => finish(receipt("acknowledged")));
  expect(effect).not.toHaveBeenCalled();
});
