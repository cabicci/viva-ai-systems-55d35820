import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";
import { StationGame } from "./StationGame";

beforeEach(() => localStorage.clear());
afterEach(cleanup);

it("keeps distinct completed trials, restarts partial trials and isolates a child's saved result", () => {
  const view = render(<StationGame locale="en" scope="fixture" />);
  const button = (name: string | RegExp) => screen.getByRole("button",{name});
  const choose = (name: string) => {
    fireEvent.keyDown(button(name),{key:"Enter"});
    fireEvent.click(button(name));
  };
  choose("Star"); choose("Triangle");
  fireEvent.click(button("Restart this round"));
  choose("Star"); choose("Triangle"); choose("Circle"); choose("Star");
  fireEvent.click(button(/Switch version/));
  fireEvent.click(screen.getByLabelText(/Enlarge targets/));
  expect(button("Triangle").style.width).toBe("56px");
  fireEvent.change(screen.getByRole("combobox"),{target:{value:"sim"}});
  for (const name of ["Triangle","Circle","Star"]) {
    fireEvent.click(button(name));
  }
  expect(screen.getAllByRole("listitem")).toHaveLength(2);
  const saved = JSON.parse(localStorage.getItem("station-game:v1:fixture")!);
  expect(saved.history[0]).toMatchObject({version:"A",errors:1,inputs:["keyboard"]});
  expect(saved.history[1]).toMatchObject({version:"B",errors:0,device:"sim",inputs:["other"]});
  view.unmount();
  const restored = render(<StationGame locale="en" scope="fixture" />);
  expect(screen.getAllByRole("listitem")).toHaveLength(2);
  restored.unmount();
  render(<StationGame locale="en" scope="other-child" />);
  expect(screen.queryByRole("listitem")).toBeNull();
});
