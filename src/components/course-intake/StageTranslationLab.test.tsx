import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";
import { matchesStageQuote, StageTranslationLab } from "./StageTranslationLab";

const props = { locale: "en" as const, scope: "user:child:edition:en",
  source: ["سلمى: صباح", "زياد: التصفيق", "سلمى: القمر"],
  drafts: [["Request A", "Sun?", "Applause.", "Moon."], ["Request B", "Sunrise yet?", "She waits.", "Quick, the moon!"]] };
beforeEach(() => localStorage.clear());
afterEach(cleanup);

it("compares drafts, rehearses an edit, checks a quotation, and restores the saved performance only within its scope", () => {
  const view = render(<StageTranslationLab {...props} />);
  const play = () => fireEvent.click(screen.getByText("Show the three lines"));
  play();
  expect(within(screen.getByRole("region", { name: "Your performance" })).getByText("Applause.")).toBeVisible();
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "1" } });
  play();
  expect(within(screen.getByRole("region", { name: "Your performance" })).getByText("She waits.")).toBeVisible();
  fireEvent.change(screen.getAllByRole("textbox")[2], { target: { value: "Clap or get the moon!" } });
  expect(screen.queryByRole("region", { name: "Your performance" })).toBeNull();
  play();
  const quote = screen.getByLabelText("Quote a phrase from the Egyptian original");
  fireEvent.change(quote, { target: { value: "unknown" } });
  fireEvent.change(screen.getByLabelText(/Why did you keep/), { target: { value: "I leave the moon until last." } });
  const save = screen.getByText("Save this performance");
  expect(save).toBeDisabled();
  fireEvent.change(quote, { target: { value: "القمر" } });
  fireEvent.click(save);
  view.unmount();
  const second = render(<StageTranslationLab {...props} />);
  const record = within(screen.getByRole("region", { name: "Your saved performance" }));
  expect(record.getByText("Clap or get the moon!")).toBeVisible();
  expect(record.getByText("القمر")).toBeVisible();
  expect(record.getByText("Written for the stage")).toBeVisible();
  second.unmount();
  render(<StageTranslationLab {...props} scope="another child" />);
  expect(screen.queryByRole("region", { name: "Your saved performance" })).toBeNull();
});

it("requires both admitted translations", () => {
  render(<StageTranslationLab {...props} drafts={[]} />);
  expect(screen.queryByRole("combobox")).toBeNull();
});

it("requires whole source words and accepts vocalization and outer punctuation", () => {
  const source = ["زياد: أصلها مستنية التصفيق.", "سلمى: طب صقّف بسرعة قبل ما نحتاج القمر!"];
  for (const good of ["التصفيق", "«التَّصفيق!»", "صقف بسرعة", "القمر!"]) {
    expect(matchesStageQuote(source, good)).toBe(true);
  }
  for (const bad of ["؟", "ت", "صف", "سلمى", "التصفيق طب", "بسرعة القمر"]) {
    expect(matchesStageQuote(source, bad)).toBe(false);
  }
});
