// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PasswordInput } from "./PasswordInput";
import { passwordCopy } from "./password-copy";

function Fixture({ onSend }: { onSend: (first: string, second: string) => void }) {
  const [first, setFirst] = useState("Sample-1!");
  const [second, setSecond] = useState("Sample-2!");
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onSend(first, second);
      }}
    >
      <label htmlFor="first">First</label>
      <PasswordInput
        id="first"
        name="password"
        autoComplete="new-password"
        minLength={6}
        required
        value={first}
        onChange={(event) => setFirst(event.target.value)}
        showLabel="Show first"
        hideLabel="Hide first"
      />
      <label htmlFor="second">Second</label>
      <PasswordInput
        id="second"
        required
        value={second}
        onChange={(event) => setSecond(event.target.value)}
        showLabel="Show second"
        hideLabel="Hide second"
      />
      <button type="submit">Send</button>
    </form>
  );
}

function setup() {
  const onSend = vi.fn();
  render(<Fixture onSend={onSend} />);
  return {
    onSend,
    first: screen.getByLabelText<HTMLInputElement>("First"),
    second: screen.getByLabelText<HTMLInputElement>("Second"),
  };
}

afterEach(cleanup);

describe("PasswordInput", () => {
  it("starts hidden and toggles only its own field", () => {
    const { first, second, onSend } = setup();
    expect([first.type, second.type]).toEqual(["password", "password"]);

    fireEvent.click(screen.getByRole("button", { name: "Show first" }));
    expect([first.type, second.type]).toEqual(["text", "password"]);
    expect(screen.getByLabelText("First")).toBe(first);
    expect(screen.getByRole("button", { name: "Hide first" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Show second" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Hide first" }));
    expect([first.type, second.type]).toEqual(["password", "password"]);
    expect([first.value, second.value]).toEqual(["Sample-1!", "Sample-2!"]);
    expect(onSend).not.toHaveBeenCalled();
  });

  it("keeps the field attributes and disables text assistance", () => {
    const { first } = setup();
    const read = () =>
      ["id", "name", "autocomplete", "minlength", "required", "dir"].map((name) =>
        first.getAttribute(name),
      );
    const before = read();
    fireEvent.click(screen.getByRole("button", { name: "Show first" }));
    expect(read()).toEqual(before);
    expect(before).toEqual(["first", "password", "new-password", "6", "", "ltr"]);
    expect(first.getAttribute("autocapitalize")).toBe("none");
    expect(first.getAttribute("autocorrect")).toBe("off");
    expect(first.getAttribute("spellcheck")).toBe("false");
  });

  it("keeps focus and selection when the button is pressed", () => {
    const { first } = setup();
    first.focus();
    first.setSelectionRange(2, 5);
    const eye = screen.getByRole("button", { name: "Show first" });
    expect(fireEvent.mouseDown(eye)).toBe(false);
    fireEvent.click(eye);
    expect(document.activeElement).toBe(first);
    expect([first.selectionStart, first.selectionEnd]).toEqual([2, 5]);
  });

  it("keeps a backward selection in both directions of the toggle", () => {
    const { first } = setup();
    first.focus();
    first.setSelectionRange(2, 5, "backward");
    for (const name of ["Show first", "Hide first"]) {
      const eye = screen.getByRole("button", { name });
      fireEvent.mouseDown(eye);
      fireEvent.click(eye);
      expect(document.activeElement).toBe(first);
      expect([first.selectionStart, first.selectionEnd, first.selectionDirection]).toEqual([
        2,
        5,
        "backward",
      ]);
    }
  });

  it("accepts pasted or autofilled values while visible", () => {
    const { first, onSend } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Show first" }));
    fireEvent.change(first, { target: { value: "Pasted-9?" } });
    expect(first.value).toBe("Pasted-9?");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(onSend.mock.calls).toEqual([["Pasted-9?", "Sample-2!"]]);
  });

  it("hides both fields after one submission and keeps the values", () => {
    const { first, second, onSend } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Show first" }));
    fireEvent.click(screen.getByRole("button", { name: "Show second" }));
    expect([first.type, second.type]).toEqual(["text", "text"]);
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(onSend).toHaveBeenCalledTimes(1);
    expect([first.type, second.type]).toEqual(["password", "password"]);
    expect([first.value, second.value]).toEqual(["Sample-1!", "Sample-2!"]);
  });
});

it("never submits via an eye button and conceals the value on page exit", () => {
  const { first, onSend } = setup();
  const eye = screen.getByRole("button", { name: "Show first" });
  expect(eye.getAttribute("type")).toBe("button");
  expect(eye.getAttribute("aria-controls")).toBe(first.id);
  eye.focus();
  fireEvent.click(eye);
  expect(document.activeElement).toBe(eye);
  expect(first.type).toBe("text");
  act(() => {
    window.dispatchEvent(new Event("pagehide"));
  });
  expect(first.type).toBe("password");
  expect(onSend).not.toHaveBeenCalled();
});

it("exposes separate labels in all four locales without fallback", () => {
  expect(Object.keys(passwordCopy).sort()).toEqual(["ar-EG", "ar-Gulf", "ar-MSA", "en"]);
  for (const labels of Object.values(passwordCopy)) {
    expect(Object.keys(labels)).toEqual(Object.keys(passwordCopy.en));
    expect(new Set(Object.values(labels).map((s) => s.trim())).size).toBe(6);
    expect(Object.values(labels).every((s) => s.trim().length > 0)).toBe(true);
  }
});
