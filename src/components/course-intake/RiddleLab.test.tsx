import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { RiddleLab } from "./RiddleLab";

const board = Array.from({ length: 8 }, (_, i) =>
  [
    "Token " + i,
    i < 4 ? "Gold" : "Blue",
    i % 4 < 2 ? "Round" : "Square",
    i % 2 ? "Star" : "Moon",
  ].join(" · "),
);
const props = {
  locale: "en" as const,
  scope: "test-child:test-version:en",
  board,
  drafts: [
    ["All request", "Draft with three facts"],
    ["Colour request", "A gold clue"],
  ],
};
beforeEach(() => localStorage.clear());
afterEach(cleanup);
function play() {
  fireEvent.click(screen.getByText("Close the editor and hand over the game"));
  expect(screen.queryByText("Dew reference card")).toBeNull();
  expect(screen.queryByRole("textbox")).toBeNull();
  for (let n = 1; n <= 3; n++) {
    fireEvent.click(screen.getByText("Reveal clue " + n));
    expect(screen.queryByText("First correct guess")).toBeNull();
    if (n === 1) fireEvent.click(screen.getByRole("button", { name: /Token 0/ }));
    fireEvent.click(screen.getByText("Record turn"));
  }
}
describe("admitted riddle playtest", () => {
  it("keeps the original round, compares a revised clue and restores only the scoped record", () => {
    const view = render(<RiddleLab {...props} />);
    play();
    fireEvent.click(screen.getByText("Return to the editor and revise a clue"));
    const first = screen.getAllByRole("group")[0];
    fireEvent.change(within(first).getByRole("textbox"), { target: { value: "Colour alone" } });
    for (const feature of ["Shape", "Symbol"])
      fireEvent.click(within(first).getByLabelText(feature));
    play();
    expect(screen.getByText("Latest round · Token 0")).toBeVisible();
    expect(screen.getByText(/Changed clues · 1/)).toBeVisible();
    const stored = JSON.parse(localStorage.getItem("moon-riddle:v1:" + props.scope)!);
    expect(stored.first.clues[0].axes).toEqual([0, 1, 2]);
    expect(stored.last.clues[0].axes).toEqual([0]);
    view.unmount();
    const second = render(<RiddleLab {...props} />);
    expect(screen.getByText("Latest round · Token 0")).toBeVisible();
    second.unmount();
    render(<RiddleLab {...props} scope="other" />);
    expect(screen.getByText("Choose the secret badge")).toBeVisible();
  });
  it("loads the selected protected reply into an editable clue and requires the author to check its features", () => {
    render(<RiddleLab {...props} />);
    fireEvent.change(screen.getByLabelText("Choose a recorded request"), {
      target: { value: "1" },
    });
    fireEvent.click(screen.getByText("Copy the draft into clue one for Dew"));
    expect(screen.getAllByRole("textbox")[0]).toHaveValue("A gold clue");
    expect(screen.getByText("Close the editor and hand over the game")).toBeDisabled();
    fireEvent.click(within(screen.getAllByRole("group")[0]).getByLabelText("Colour"));
    expect(screen.getByText("Close the editor and hand over the game")).toBeEnabled();
  });
  it("fails closed on missing protected reference rows", () => {
    render(<RiddleLab {...props} board={[]} />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
