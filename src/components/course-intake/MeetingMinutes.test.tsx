import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { MeetingAudio, readMinutes, storeMinutes } from "./MeetingMinutes";
afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); });
it("loads the learner asset and seeks to the locale's exact turn start", async () => {
  const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  const resolve = vi.fn(async () => "https://media.example/test.wav");
  render(<MeetingAudio locale="en" times={["00:00.000", "00:07.425"]} resolve={resolve} />);
  fireEvent.click(screen.getByRole("button", {name:/Replay turn 2/}));
  await waitFor(() => expect(play).toHaveBeenCalledOnce());
  expect(resolve).toHaveBeenCalledWith("meeting-wav");
  expect((screen.getByLabelText("Play the meeting") as HTMLAudioElement).currentTime).toBe(7.425);
});
it("keeps submitted minutes in the learner and edition scope", () => {
  storeMinutes("guardian:child:edition:en", {decision:"Saturday at eleven"});
  expect(readMinutes("other:child:edition:en")).toBeUndefined();
  expect(readMinutes("guardian:child:edition:en")?.decision).toBe("Saturday at eleven");
});
