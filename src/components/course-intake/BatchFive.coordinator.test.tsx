import React from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { LibraryDesk } from "./LibraryDesk";
import { BookRankingLab, rememberBookProject } from "./BookRankingLab";
import deskText from "./library-desk-words.json";
import rankText from "./book-labels.json";

afterEach(() => { cleanup(); localStorage.clear(); });
const locales = ["ar-EG", "ar-MSA", "ar-Gulf", "en"] as const;

for (const locale of locales) {
  it("keeps original evidence when a revised card is retrieved in " + locale, () => {
    const w = deskText[locale];
    const renderDesk = (scope: string) => render(<LibraryDesk scope={scope} locale={locale} />);
    const click = (name: string) => fireEvent.click(screen.getByRole("button", {name}));
    const first = renderDesk("family-a:child-a:v1:" + locale);
    click(w.retrieve);
    expect((screen.getByRole("textbox", {name:w.reply}) as HTMLTextAreaElement).value).toContain("C17 v1");
    click(w.save);
    fireEvent.change(screen.getAllByRole("textbox", {name:w.shelf})[0], {target:{value:"S77"}});
    click(w.apply);
    click(w.retrieve);
    expect((screen.getByRole("textbox", {name:w.reply}) as HTMLTextAreaElement).value).toContain("S77");
    click(w.save);
    first.unmount();
    const restored = renderDesk("family-a:child-a:v1:" + locale);
    const logs = screen.getAllByRole("listitem").filter(e => e.querySelector("details"));
    expect(logs).toHaveLength(2);
    expect(logs[0]).toHaveTextContent("C17 v1");
    expect(logs[0]).toHaveTextContent("N3");
    expect(logs[1]).toHaveTextContent("C17 v2");
    expect(logs[1]).toHaveTextContent("S77");
    restored.unmount();
    renderDesk("family-a:child-b:v1:" + locale);
    expect(screen.queryByRole("button", {name:w.download})).toBeNull();
  });

  it("keeps both ranked tables and the submitted prediction scoped in " + locale, () => {
    const w = rankText[locale];
    const scope = "child-a:v1:" + locale;
    rememberBookProject(scope,{weight:"w3", prediction:"synthetic before",reason:"synthetic after"});
    const first = render(<BookRankingLab scope={scope} locale={locale} />);
    const [before,after] = screen.getAllByRole("table");
    expect(within(before).getAllByRole("row")).toHaveLength(5);
    expect(within(before).getAllByRole("cell")[0]).toHaveTextContent("A (2)");
    expect(within(after).getAllByRole("cell")[0]).toHaveTextContent("B (3)");
    expect(screen.getByText("synthetic before")).toBeVisible();
    expect(screen.getByRole("button",{name:w.download})).toBeEnabled();
    first.unmount();
    render(<BookRankingLab scope={"child-b:v1:" + locale} locale={locale} />);
    expect(screen.queryAllByRole("table")).toHaveLength(0);
  });
}

