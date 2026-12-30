// @vitest-environment node
import "@/lib/commerce/connected-month-dom";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { render, cleanup, fireEvent } from "@testing-library/react";
import { it, expect, vi } from "vitest";
import { LOCALE_META, SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import { getUiString } from "@/lib/locale/ui-strings";
import { openDatabase } from "@/lib/commerce/connected-month-database";
import { packagePrice, type PackageDraft } from "@/lib/commerce/catalog/package-editor";
import type { PublishedOffers } from "@/lib/commerce/catalog/package-display";
import { PackageCatalogue } from "./PackageCatalogue";
const settings = vi.hoisted(() => ({ locale: "en" as SupportedLocale }));
vi.mock("@/lib/locale/locale-context", () => ({ useLocale: () => settings }));
const active: PublishedOffers = {
  rows: [],
  nowMs: Date.now(),
  market: "EG",
  courses: {},
  windows: null,
};
it("clears stale offers across loading, failure, retry and empty states", () => {
  settings.locale = "en";
  const retry = vi.fn();
  try {
    const ui = render(<PackageCatalogue source="loading" onRetry={retry} />);
    expect(ui.getByRole("status").textContent).toBe("Loading prices…");
    ui.rerender(<PackageCatalogue source={{ ...active, rows: [null] }} onRetry={retry} />);
    expect(ui.getByRole("alert")).toBeTruthy();
    fireEvent.click(ui.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledTimes(1);
    ui.rerender(<PackageCatalogue source={active} onRetry={retry} />);
    expect(ui.getByRole("status").textContent).toBe("No plans are available right now.");
    expect(ui.queryByRole("button")).toBeNull();
  } finally {
    cleanup();
  }
});
it("renders the current database catalogue in four languages without a purchase action", async () => {
  const admin = randomUUID();
  const db = await openDatabase(randomUUID(), admin, randomUUID());
  try {
    for (const name of ["editor", "selection"])
      await db.exec(readFileSync("drizzle/proposed/package_" + name + ".sql", "utf8"));
    const label = (locale: SupportedLocale) => ({
      name: "Plan " + locale,
      description: "Details " + locale,
    });
    const draft: PackageDraft = {
      ...label("en"),
      sourceLocale: "en",
      translations: {
        "ar-EG": label("ar-EG"),
        "ar-MSA": label("ar-MSA"),
        "ar-Gulf": label("ar-Gulf"),
      },
      lines: ["ai", "technical", "academic", "kids"],
      courses: [],
      rights: { videos: true, reviews: true, monthlyQuestions: 10 },
      prices: [
        packagePrice("EGP", "month", "23.50"),
        packagePrice("EGP", "year", "210"),
        packagePrice("USD", "month", "8"),
      ],
    };
    const id = randomUUID();
    const add = async (rev: number, action: string, when: string | null) =>
      db.query(
        "INSERT INTO billing.package_editor_events(package_id,revision,action,document,effective_at,author_id,request_id) VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7)",
        [id, rev, action, JSON.stringify(draft), when, admin, randomUUID()],
      );
    const read = async () =>
      (await db.query<{ v: unknown[] }>("SELECT billing.package_catalog('EG') v")).rows[0].v;
    await add(1, "save", null);
    expect(await read()).toEqual([]);
    await add(2, "schedule", new Date(active.nowMs - 86400000).toISOString());
    const source = {
      ...active,
      rows: await read(),
      windows: [
        {
          targets: ["line:kids"],
          startsAtMs: active.nowMs - 1000,
          endsAtMs: active.nowMs + 3600000,
        },
      ],
    };
    for (const locale of SUPPORTED_LOCALES) {
      settings.locale = locale;
      const ui = render(<PackageCatalogue source={source} onRetry={vi.fn()} />);
      expect(ui.getByRole("main").getAttribute("dir")).toBe(LOCALE_META[locale].dir);
      expect(
        ui.getByRole("heading", { name: getUiString(locale, "plans.catalogue.title") }),
      ).toBeTruthy();
      expect(ui.getByText(label(locale).name)).toBeTruthy();
      expect(ui.getByText(label(locale).description)).toBeTruthy();
      expect(ui.getByText(getUiString(locale, "plans.catalogue.partial"))).toBeTruthy();
      expect(ui.getByText(getUiString(locale, "plans.catalogue.paused"))).toBeTruthy();
      expect(ui.container.querySelectorAll("img")).toHaveLength(4);
      expect(ui.container.querySelectorAll("time")).toHaveLength(1);
      expect(ui.container.querySelectorAll("dd")).toHaveLength(2);
      expect(ui.container.textContent).not.toContain("USD");
      if (locale === "en") expect(ui.getByText(/EGP\s*23\.50/)).toBeTruthy();
      expect(ui.container.querySelector("button,a,form")).toBeNull();
      cleanup();
    }
    await add(3, "stop", new Date(active.nowMs - 1000).toISOString());
    expect(await read()).toEqual([]);
  } finally {
    cleanup();
    try {
      await db.exec("ROLLBACK");
    } finally {
      await db.close();
    }
  }
}, 90000);
