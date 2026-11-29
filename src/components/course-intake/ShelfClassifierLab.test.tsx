import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { ShelfClassifierLab } from "./ShelfClassifierLab";
import { evaluate, initialLabels, testing, transfer } from "./shelf-classifier";

describe("shelf classifier", () => {
  beforeEach(() => localStorage.clear());
  it("scores unseen raster images using training labels and preserves disjoint test images", () => {
    expect(
      evaluate(initialLabels)
        .filter((r) => r.missed)
        .map((r) => r.id),
    ).toEqual(["B2", "B3"]);
    expect(evaluate(["ring", "disk", "ring", "disk"]).filter((r) => r.missed)).toHaveLength(0);
    expect(evaluate(["disk", "ring", "disk", "ring"]).filter((r) => r.missed)).toHaveLength(4);
    expect(
      evaluate(["ring", "disk", "ring", "disk"], transfer).filter((r) => r.missed),
    ).toHaveLength(0);
    // A change to the scoring key alone must never change a prediction.
    expect(evaluate(initialLabels, [{ ...testing[0], shape: "disk" }])[0]).toMatchObject({
      predicted: "ring",
      missed: true,
    });
    expect(() => evaluate(["skip", "disk", "skip", "skip"])).toThrow();
  });
  it("trains, edits, retrains and retains the child's final result only in its own scope", () => {
    const view = render(<ShelfClassifierLab scope="child-a:edition:en" locale="en" />);
    fireEvent.click(screen.getByRole("button", { name: "Train and test" }));
    expect(
      within(screen.getByRole("region", { name: "First run" })).getByText("2 / 4"),
    ).toBeTruthy();
    fireEvent.change(screen.getByLabelText("A2", { selector: "select" }), {
      target: { value: "skip" },
    });
    expect(screen.getByRole("button", { name: "Train and test" })).toHaveProperty("disabled", true);
    fireEvent.change(screen.getByLabelText("A2", { selector: "select" }), {
      target: { value: "disk" },
    });
    fireEvent.change(screen.getByLabelText("A3", { selector: "select" }), {
      target: { value: "ring" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Train and test" }));
    expect(
      within(screen.getByRole("region", { name: "Latest run" })).getByText("1 / 4"),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Final check on two new pieces" }));
    expect(
      within(screen.getByRole("region", { name: "Final check on two new pieces" })).getByText(
        "1 / 2",
      ),
    ).toBeTruthy();
    view.unmount();
    const again = render(<ShelfClassifierLab scope="child-a:edition:en" locale="en" />);
    expect(screen.getByLabelText("A3", { selector: "select" })).toHaveProperty("disabled", true);
    again.unmount();
    render(<ShelfClassifierLab scope="child-b:edition:en" locale="en" />);
    expect(screen.queryByRole("region", { name: "First run" })).toBeNull();
  });
});
