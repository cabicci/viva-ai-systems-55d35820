import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { WeatherDesk } from "./WeatherDesk";
import copy from "./weather-words.json";

afterEach(() => { cleanup(); localStorage.clear(); });

for (const locale of Object.keys(copy) as (keyof typeof copy)[]) {
  it("preserves the observation and the two archived replies in " + locale, () => {
    const props = { locale, scope: "guardian/childA/release", examples: [["A", "gemini24"], ["B", "gemini16"]] };
    const w = copy[locale];
    let view = render(<WeatherDesk {...props} />);
    const temperature = screen.getByRole("combobox");
    expect(temperature).toHaveValue("24");
    expect(screen.getByText(/24 − 18 = 6/)).toBeVisible();
    for (const [value, delta] of [[16,-2],[18,0],[31,13]]) {
      fireEvent.change(temperature,{target:{value:String(value)}});
      expect(screen.getByText(value + " − 18 = " + delta)).toBeVisible();
      expect(screen.getByText(w.rain)).toBeVisible();
    }
    fireEvent.click(screen.getByRole("button",{name:w.after}));
    expect(screen.getByText(/gemini16/)).toBeVisible();
    view.unmount();
    view = render(<WeatherDesk {...props} />);
    expect(screen.getByRole("combobox")).toHaveValue("31");
    view.unmount();
    render(<WeatherDesk {...props} scope="guardian/childB/release" />);
    expect(screen.getByRole("combobox")).toHaveValue("24");
  });
}
