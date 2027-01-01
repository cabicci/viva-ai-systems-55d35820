// @vitest-environment node
import "@/lib/commerce/connected-month-dom";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { render, cleanup, fireEvent, within } from "@testing-library/react";
import { it, expect, vi } from "vitest";
import { LOCALE_META, SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import { getUiString } from "@/lib/locale/ui-strings";
import { commerceCopy } from "@/lib/commerce/copy";
import { commercialCopy } from "@/lib/billing/commercial-copy";
import { packageReview } from "@/lib/commerce/catalog/package-review";
import { selectPackages } from "@/lib/commerce/catalog/package-selection";
import { openDatabase } from "@/lib/commerce/connected-month-database";
import { packagePrice, type PackageDraft } from "@/lib/commerce/catalog/package-editor";
import type { PublishedOffers } from "@/lib/commerce/catalog/package-display";
import {
  publishedOffers,
  publicPriceCards,
  PUBLIC_PACKAGES_ENABLED,
} from "@/lib/commerce/catalog/package-public-prices";
import { PackageCatalogue, PublicCatalogue } from "./PackageCatalogue";
import PersonalOffers from "./PersonalOffers";
const settings = vi.hoisted(() => ({ locale: "en" as SupportedLocale, paused: true }));
vi.mock("@/lib/locale/locale-context", () => ({ useLocale: () => settings }));
vi.mock("@/lib/commerce/purchase-policy", () => ({
  PAID_PURCHASES_PAUSED: true,
  get PACKAGE_PURCHASES_PAUSED() {
    return settings.paused;
  },
}));
const accountCalls = vi.hoisted(() => ({
  confirmPackageCountry: vi.fn(),
  readPackageOffers: vi.fn(),
  reviewPackageOffers: vi.fn(),
  preparePackageOffers: vi.fn(),
}));
vi.mock("@/lib/commerce/catalog/package-offers.functions", () => accountCalls);
vi.mock("@/lib/commerce/catalog/package-recovery.functions", () => ({
  recoverPackageOrder: vi.fn(),
}));
vi.mock("@/lib/commerce/catalog/package-transfer.functions", () => ({
  submitPackageTransfer: vi.fn(),
}));
vi.mock("@/lib/commerce/catalog/package-checkout.functions", () => ({
  submitPackageCardPayment: vi.fn(),
}));
it("distinguishes a failed account read from a market with no offers and only retries on request", async () => {
  settings.locale = "en";
  const buyer = randomUUID();
  accountCalls.readPackageOffers
    .mockRejectedValueOnce(new Error("unavailable"))
    .mockResolvedValueOnce({ principal: buyer, buyerCountry: "FR", source: { rows: [] } });
  try {
    const ui = render(<PersonalOffers buyer={buyer} fallback={<span>Public prices</span>} />);
    await ui.findByText(getUiString("en", "plans.catalogue.personalFailed"));
    expect(ui.queryByRole("combobox")).toBeNull();
    expect(ui.getByText("Public prices")).toBeTruthy();
    expect(accountCalls.readPackageOffers).toHaveBeenCalledTimes(1);
    fireEvent.click(ui.getByRole("button", { name: getUiString("en", "plans.catalogue.retry") }));
    await ui.findByText(getUiString("en", "plans.catalogue.noMarketOffers"));
    expect(ui.getByText("France")).toBeTruthy();
    expect(accountCalls.confirmPackageCountry).not.toHaveBeenCalled();
    expect(accountCalls.readPackageOffers).toHaveBeenCalledTimes(2);
    expect(accountCalls.preparePackageOffers).not.toHaveBeenCalled();
    expect(ui.queryByRole("button")).toBeNull();
  } finally {
    cleanup();
    vi.clearAllMocks();
  }
});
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
    for (const name of ["editor", "selection", "public_prices"])
      await db.exec(readFileSync("drizzle/proposed/package_" + name + ".sql", "utf8"));
    const label = (locale: SupportedLocale) => ({
      name: "Plan " + locale,
      description: "Details " + locale,
    });
    const stored = { videos: true, reviews: true, monthlyQuestions: 10 };
    const draft: PackageDraft = {
      ...label("en"),
      sourceLocale: "en",
      translations: {
        "ar-EG": label("ar-EG"),
        "ar-MSA": label("ar-MSA"),
        "ar-Gulf": label("ar-Gulf"),
      },
      lines: ["ai", "technical", "academic"],
      courses: [],
      rights: stored,
      prices: [
        packagePrice("EGP", "month", "23.50"),
        packagePrice("EGP", "year", "210"),
        packagePrice("USD", "month", "8"),
      ],
    };
    const id = randomUUID(),
      childId = randomUUID();
    const child: PackageDraft = {
      ...draft,
      lines: ["kids"],
      prices: [packagePrice("EGP", "month", "19")],
      name: "Kids",
      description: "Kids content",
      sourceLocale: undefined,
      translations: undefined,
    };
    const add = async (rev: number, action: string, when: string | null, kids = false) =>
      db.query(
        "INSERT INTO billing.package_editor_events(package_id,revision,action,document,effective_at,author_id,request_id) VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7)",
        [
          kids ? childId : id,
          rev,
          action,
          JSON.stringify(kids ? child : draft),
          when,
          admin,
          randomUUID(),
        ],
      );
    const read = async () =>
      (await db.query<{ v: unknown[] }>("SELECT billing.package_catalog('EG') v")).rows[0].v;
    const prices = async () =>
      (await db.query<{ v: unknown[] }>("SELECT public.package_public_prices() v")).rows[0].v;
    expect(PUBLIC_PACKAGES_ENABLED).toBe(true);
    expect(
      (
        await db.query(
          "SELECT has_function_privilege(rolname,'public.package_public_prices()','execute') AS allowed FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role')",
        )
      ).rows,
    ).toEqual(Array(3).fill({ allowed: false }));
    await add(1, "save", null);
    expect(await prices()).toEqual([]);
    expect(await read()).toEqual([]);
    await add(2, "schedule", new Date(active.nowMs - 86400000).toISOString());
    await add(1, "save", null, true);
    await add(2, "schedule", new Date(active.nowMs - 86400000).toISOString(), true);
    const source = {
      ...active,
      rows: await read(),
      windows: [
        {
          targets: ["line:technical"],
          startsAtMs: active.nowMs - 1000,
          endsAtMs: active.nowMs + 3600000,
        },
      ],
    };
    const raw = await prices();
    expect(raw).toHaveLength(2);
    expect(raw).toEqual(
      expect.arrayContaining([
        JSON.parse(JSON.stringify(draft)),
        JSON.parse(JSON.stringify(child)),
      ]),
    );
    expect(publishedOffers([{ ...draft, packageId: id }])).toEqual([]);
    expect(
      publishedOffers([{ ...draft, prices: [{ ...draft.prices[0], currency: "USD" }] }]),
    ).toEqual([]);
    const offers = publishedOffers(raw);
    expect(offers).toHaveLength(2);
    for (const offer of offers) expect(offer.rights).toEqual({ monthlyQuestions: 10 });
    for (const locale of SUPPORTED_LOCALES) {
      settings.locale = locale;
      const cards = publicPriceCards(offers, locale);
      const ui = render(<PublicCatalogue cards={cards} />);
      const paused = getUiString(locale, "plans.catalogue.displayOnly");
      expect(ui.getByText(paused)).toBeTruthy();
      settings.paused = false;
      ui.rerender(<PublicCatalogue cards={cards} />);
      expect(ui.queryByText(paused)).toBeNull();
      settings.paused = true;
      const card = ui.getByText(label(locale).name).closest("article")!;
      expect(card.querySelectorAll("dd")).toHaveLength(3);
      expect(ui.queryByText(locale === "en" ? "Videos" : "فيديوهات")).toBeNull();
      expect(ui.queryByText(locale === "en" ? "Task reviews" : "مراجعة المهام")).toBeNull();
      expect(card.textContent).toContain("USD");
      expect(card.textContent).toContain("EGP");
      expect(card.textContent).toContain(getUiString(locale, "pricing.price.egypt"));
      expect(card.textContent).toContain(getUiString(locale, "pricing.price.international"));
      expect(ui.getByText("Kids").closest("article")?.textContent).not.toContain("USD");
      expect(ui.container.querySelectorAll("article")).toHaveLength(2);
      expect(ui.container.querySelector("form,button,a,main,time")).toBeNull();
      expect(ui.container.innerHTML).not.toContain(id);
      expect(ui.container.innerHTML).not.toContain(childId);
      cleanup();
    }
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
      expect(ui.container.querySelectorAll("dd")).toHaveLength(3);
      expect(ui.getByText("Kids")).toBeTruthy();
      const family = ui.getByText(getUiString(locale, "plans.catalogue.familyLabel"));
      expect(family.closest("article")).toBe(ui.getByText("Kids").closest("article"));
      expect(ui.container.querySelectorAll("article")).toHaveLength(2);
      expect(ui.container.textContent).not.toMatch(/[٠-٩]/);
      expect(ui.container.textContent).toContain("23.50");
      expect(ui.container.textContent).not.toContain("USD");
      if (locale === "en") expect(ui.getByText(/EGP\s*23\.50/)).toBeTruthy();
      expect(ui.container.querySelector("button,a,form")).toBeNull();
      cleanup();
    }
    await add(3, "stop", new Date(active.nowMs - 1000).toISOString(), true);
    await add(3, "stop", new Date(active.nowMs - 1000).toISOString());
    expect(await read()).toEqual([]);
    await add(4, "schedule", new Date(active.nowMs + 86400000).toISOString());
    expect(await prices()).toEqual([]);
    await db.exec(readFileSync("drizzle/proposed/package_public_prices.rollback.sql", "utf8"));
    expect(await read()).toEqual([]);
  } finally {
    settings.paused = true;
    cleanup();
    try {
      await db.exec("ROLLBACK");
    } finally {
      await db.close();
    }
  }
}, 90000);

it.each([
  { state: "paused", paused: true, methods: ["instapay"] },
  { state: "unavailable", paused: false, methods: [] },
  { state: "open", paused: false, methods: ["instapay"] },
  { state: "all transfers", paused: false, methods: ["bank", "instapay", "wallet"] },
])("reviews choices with checkout $state", async ({ paused, methods }) => {
  settings.locale = "en";
  settings.paused = paused;
  const buyer = randomUUID();
  const packageId = randomUUID();
  const draft: PackageDraft = {
    name: "Skills",
    description: "Practice",
    lines: ["ai"],
    courses: [],
    prices: [packagePrice("EGP", "month", "23.50")],
    rights: { monthlyQuestions: 0 },
  };
  const rows = [{ packageId, revision: 1, draft }];
  const source = { ...active, rows, windows: [] };
  const choice = { packageId, revision: 1, term: "month", beneficiaryId: buyer };
  const now = new Date();
  const view = packageReview(
    selectPackages(rows, [choice], {
      person: buyer,
      market: "EG",
      currency: "EGP",
      authorizedBeneficiaries: [buyer],
      nowMs: now.getTime(),
    }),
    [
      {
        package_id: packageId,
        revision: 1,
        recipient_id: buyer,
        source_line: null,
        selected_term: "month",
        existing_agreement: false,
        scope_key: "ai",
        cycle: 1,
        as_of: now,
        starts_at: now,
        ends_at: new Date(now.getTime() + 31 * 86400000),
        paused: false,
        permanent: false,
        questions: 0,
        free_delay: false,
        after_credit: false,
      },
    ],
  );
  accountCalls.readPackageOffers.mockResolvedValue({
    principal: buyer,
    buyerCountry: "EG",
    recipients: [{ id: buyer, name: "Student" }],
    snapshot: "current",
    methods,
    source,
  });
  accountCalls.reviewPackageOffers.mockResolvedValue(view);
  accountCalls.preparePackageOffers.mockResolvedValue({
    view,
    quoteId: randomUUID(),
    expiresAtMs: now.getTime() + 60000,
  });
  try {
    const ui = render(<PersonalOffers buyer={buyer} fallback={null} />);
    const plan = await ui.findByRole("article", { name: draft.name });
    expect(ui.getByText("Egypt")).toBeTruthy();
    expect(accountCalls.confirmPackageCountry).not.toHaveBeenCalled();
    const pause = getUiString("en", "plans.catalogue.paused");
    const unavailable = getUiString("en", "pricing.checkout.error");
    expect(!!ui.queryByText(pause)).toBe(paused);
    expect(!!ui.queryByText(unavailable)).toBe(!paused && !methods.length);
    fireEvent.click(within(plan).getByRole("button", { name: "Add to my choices · Monthly" }));
    await ui.findByText(getUiString("en", "plans.catalogue.ready"));
    expect(accountCalls.reviewPackageOffers).toHaveBeenCalledWith({
      data: { expectedAccountId: buyer, choices: [choice] },
    });
    const buy = { name: commercialCopy("en").buy };
    expect(accountCalls.preparePackageOffers).not.toHaveBeenCalled();
    if (paused || !methods.length) {
      expect(ui.queryByRole("button", buy)).toBeNull();
      return;
    }
    fireEvent.click(ui.getByRole("button", buy));
    const dialog = within(await ui.findByRole("dialog"));
    const method = await dialog.findByRole("radio", { name: commerceCopy("en").instapay });
    expect(dialog.getAllByRole("radio")).toHaveLength(methods.length);
    for (const code of ["bank", "wallet"] as const) {
      expect(!!dialog.queryByRole("radio", { name: commerceCopy("en")[code] })).toBe(
        methods.includes(code),
      );
    }
    expect(dialog.getByText(/Price valid until/)).toBeTruthy();
    expect(dialog.queryByText(/Order expiry/)).toBeNull();
    expect(accountCalls.preparePackageOffers).toHaveBeenCalledTimes(1);
    fireEvent.click(method);
    expect(dialog.getByText(commerceCopy("en").receiptNote)).toBeTruthy();
  } finally {
    cleanup();
    settings.paused = true;
    vi.clearAllMocks();
  }
});
