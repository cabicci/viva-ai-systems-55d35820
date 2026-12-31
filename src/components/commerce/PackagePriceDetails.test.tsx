// @vitest-environment node
import "@/lib/commerce/connected-month-dom";
import { randomUUID } from "node:crypto";
import { render, cleanup, within, fireEvent, act, waitFor } from "@testing-library/react";
import { afterEach, it, expect, vi } from "vitest";
import { SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import { getUiString } from "@/lib/locale/ui-strings";
import { packagePrice, type PackageDraft } from "@/lib/commerce/catalog/package-editor";
import { selectPackages, type PackageChoice } from "@/lib/commerce/catalog/package-selection";
import {
  emptyPolicy,
  type PackagePolicy,
  type RequestedDiscount,
} from "@/lib/commerce/catalog/package-rates";
import { packageReview, type PackageReview } from "@/lib/commerce/catalog/package-review";
import { PackagePicker, type PickerProps } from "./PackagePicker";
import { PackageDates } from "./PackageDates";
import type { CatalogueLabel } from "./PackageCatalogue";
import type { PackageTiming } from "@/lib/commerce/catalog/package-calendar";
const settings = vi.hoisted(() => ({ locale: "en" as SupportedLocale }));
vi.mock("@/lib/locale/locale-context", () => ({ useLocale: () => settings }));
afterEach(() => {
  cleanup();
  settings.locale = "en";
});
const person = randomUUID();
const ctx = {
  person,
  authorizedBeneficiaries: [person],
  market: "EG",
  currency: "EGP",
  nowMs: 120,
};
function offer(name: string, lines: PackageDraft["lines"], amount: string, annual = false) {
  return {
    packageId: randomUUID(),
    revision: 1,
    draft: {
      name,
      description: "Practice",
      lines,
      courses: [],
      rights: { videos: true, reviews: false, monthlyQuestions: 0 },
      prices: [packagePrice("EGP", annual ? "year" : "month", amount)],
    },
  };
}
const first = offer("Essentials", ["ai"], "200"),
  second = offer("Study", ["academic"], "300"),
  family = offer("Junior", ["kids"], "100"),
  third = offer("Engineering", ["technical"], "900", true);
const rows = [first, second, third, family];
type Rule = PackagePolicy["rules"][number];
const bundle: Rule = {
  id: randomUUID(),
  revision: 1,
  market: "EG",
  term: "month",
  startsAtMs: 100,
  endsAtMs: 140,
  code: null,
  person: null,
  payments: 1,
  kind: "bundle",
  bps: 2000,
  packageIds: [first.packageId, second.packageId, family.packageId],
};
const coupon: Rule = { ...bundle, kind: "coupon", id: randomUUID(), code: "WELCOME", bps: 1000 };
const fullDiscount: Rule = {
  ...coupon,
  id: randomUUID(),
  person,
  code: "GIFT",
  bps: 10000,
  packageIds: [first.packageId],
};
const policy = {
  ...emptyPolicy,
  rules: [
    bundle,
    coupon,
    fullDiscount,
    { ...coupon, code: "TWICE", id: randomUUID(), payments: 2 },
  ],
};
function read(input: PackageChoice[], discount?: RequestedDiscount) {
  return packageReview(selectPackages(rows, input, ctx, policy, discount));
}
function mount(review: PickerProps["review"] = async (s, d) => read(s, d)) {
  const ui = render(
    <PackagePicker
      source={{ market: "EG", nowMs: 120, windows: [], courses: {}, rows }}
      snapshot="edition"
      principal={person}
      recipients={[{ id: person, name: "Account" }]}
      onRetry={vi.fn()}
      review={review}
      renderReviewed={() => <span data-testid="reviewed" />}
    />,
  );
  const add = (name: string) =>
    fireEvent.click(within(ui.getByRole("article", { name })).getByRole("button"));
  const basket = () =>
    within(
      ui.getByRole("region", { name: getUiString(settings.locale, "plans.catalogue.myChoices") }),
    );
  const label = getUiString(settings.locale, "plans.catalogue.couponInput");
  const open = async () => fireEvent.click(await ui.findByRole("button", { name: label }));
  const type = (code: string) =>
    fireEvent.change(basket().getByRole("textbox", { name: label }), { target: { value: code } });
  const apply = () =>
    fireEvent.click(
      basket().getByRole("button", {
        name: getUiString(settings.locale, "plans.catalogue.applyCode"),
      }),
    );
  return { ui, add, open, type, apply, basket };
}
it("applies the coupon only to the chosen group; displays exact discounts, total and renewal", async () => {
  const { ui, add, open, type, apply, basket } = mount();
  add("Study");
  add("Essentials");
  add("Engineering");
  await open();
  const select = basket().getByRole("combobox", { name: /Apply to/ });
  type("WELCOME");
  expect(basket().queryByText("Total due now")).toBeNull();
  expect(
    (
      basket().getByRole("button", {
        name: getUiString("en", "plans.catalogue.applyCode"),
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
  const monthly = within(select).getByRole("option", { name: /Monthly/ }) as HTMLOptionElement;
  fireEvent.change(select, { target: { value: monthly.value } });
  apply();
  await ui.findByText(getUiString("en", "plans.catalogue.codeSaved"));
  const readRow = (name: string) =>
    within(
      basket()
        .getByRole("button", { name: "Remove " + name + " Myself" })
        .closest("li")!,
    )
      .getAllByRole("definition")
      .map((e) => e.textContent?.replace(/[^0-9]/g, ""));
  expect(readRow("Study")).toEqual(["300", "60", "24", "216", "240"]);
  expect(readRow("Essentials")).toEqual(["200", "40", "16", "144", "160"]);
  expect(readRow("Engineering")).toEqual(["900", "900", "900"]);
  expect(basket().getByText(/EGP\s*1,260/)).toBeTruthy();
  fireEvent.click(basket().getByRole("button", { name: "Remove Engineering Myself" }));
  expect(ui.queryByTestId("reviewed")).toBeNull();
  await ui.findByText(getUiString("en", "plans.catalogue.reapply"));
  expect(basket().queryByText("Total due now")).toBeNull();
  expect((basket().getByRole("textbox") as HTMLInputElement).value).toBe("WELCOME");
  apply();
  await ui.findByText(getUiString("en", "plans.catalogue.codeSaved"));
  expect(basket().getByText(/EGP\s*360$/)).toBeTruthy();
}, 20000);
it("distinguishes the family coupon target from the guardian's own monthly plan", async () => {
  const review = vi.fn(async (s: PackageChoice[], d?: RequestedDiscount) => read(s, d));
  const { ui, add, open, type, apply, basket } = mount(review);
  add("Junior");
  add("Essentials");
  await open();
  const select = basket().getByRole("combobox", { name: /Apply to/ });
  const target = within(select).getByRole("option", {
    name: getUiString("en", "plans.catalogue.familyLabel") + " · Monthly",
  }) as HTMLOptionElement;
  expect(target.value).toBe("track/month/EG/family");
  expect(within(select).getByRole("option", { name: "Tracks and bundles · Monthly" })).toBeTruthy();
  expect(basket().getByText(/EGP\s*300$/)).toBeTruthy();
  fireEvent.change(select, { target: { value: target.value } });
  type("WELCOME");
  apply();
  await ui.findByText(getUiString("en", "plans.catalogue.codeSaved"));
  expect(review.mock.calls.at(-1)?.[1]).toEqual({ group: target.value, code: "WELCOME" });
  const row = (name: string) => within(basket().getByText(name).closest("li")!);
  expect(row("Junior").getByText(getUiString("en", "plans.catalogue.couponSaving"))).toBeTruthy();
  expect(row("Junior").getByText(/EGP\s*90$/)).toBeTruthy();
  expect(
    row("Essentials").queryByText(getUiString("en", "plans.catalogue.couponSaving")),
  ).toBeNull();
  expect(basket().getByText(/EGP\s*290$/)).toBeTruthy();
  expect(ui.getByTestId("reviewed")).toBeTruthy();
});
it("explains refusal without a silent price fallback and clears the code only on request", async () => {
  const { ui, add, open, type, apply, basket } = mount();
  add("Essentials");
  await open();
  type("EXPIRED");
  apply();
  await ui.findByText(getUiString("en", "plans.catalogue.badCode"));
  expect(ui.queryByTestId("reviewed")).toBeNull();
  expect(basket().queryByText("Total due now")).toBeNull();
  type("TWICE");
  apply();
  await ui.findByText(getUiString("en", "plans.catalogue.codeSaved"));
  expect(basket().getByText(getUiString("en", "plans.catalogue.regular"))).toBeTruthy();
  fireEvent.click(
    basket().getByRole("button", { name: getUiString("en", "plans.catalogue.clearCode") }),
  );
  await ui.findByTestId("reviewed");
  expect(ui.queryByText(getUiString("en", "plans.catalogue.codeSaved"))).toBeNull();
  expect(ui.queryByText(getUiString("en", "plans.catalogue.regular"))).toBeNull();
});
it("never shows a delayed coupon reply after the student changes the code", async () => {
  let send!: (value: PackageReview) => void;
  const deferred = new Promise<PackageReview>((resolve) => {
    send = resolve;
  });
  const review = vi.fn(async (s: PackageChoice[], d?: RequestedDiscount) =>
    d?.code === "WELCOME" ? deferred : read(s, d),
  );
  const { ui, add, open, type, apply, basket } = mount(review);
  add("Essentials");
  await open();
  type("WELCOME");
  apply();
  await waitFor(() => expect(review).toHaveBeenCalledTimes(2));
  type("NO");
  apply();
  await ui.findByText(getUiString("en", "plans.catalogue.badCode"));
  const [s, d] = review.mock.calls[1];
  await act(async () => {
    send(read(s, d));
    await deferred;
  });
  expect(basket().queryByText("Total due now")).toBeNull();
  expect(ui.queryByText(getUiString("en", "plans.catalogue.codeSaved"))).toBeNull();
});
it.each(SUPPORTED_LOCALES)(
  "shows nothing due with a full discount and no automatic renewal in %s",
  async (locale) => {
    settings.locale = locale;
    const { ui, add, open, type, apply, basket } = mount();
    add("Essentials");
    await open();
    type("GIFT");
    apply();
    await ui.findByText(getUiString(locale, "plans.catalogue.noneDue"));
    expect(basket().getByText(getUiString(locale, "plans.catalogue.noAuto"))).toBeTruthy();
    expect(ui.container.querySelector("form")).toBeNull();
    expect(basket().queryByText(getUiString(locale, "plans.catalogue.nextPrice"))).toBeNull();
  },
);

it("does not revive a previous quote when the code is erased by keyboard", async () => {
  let send!: (value: PackageReview) => void;
  const deferred = new Promise<PackageReview>((resolve) => {
    send = resolve;
  });
  const review = vi
    .fn(async (s: PackageChoice[], d?: RequestedDiscount) => read(s, d))
    .mockImplementationOnce(async (s) => read(s))
    .mockImplementationOnce(() => deferred);
  const { ui, add, open, type, basket } = mount(review);
  add("Essentials");
  await open();
  expect(ui.getByTestId("reviewed")).toBeTruthy();
  type("W");
  type("");
  await waitFor(() => expect(review).toHaveBeenCalledTimes(2));
  expect(ui.queryByTestId("reviewed")).toBeNull();
  expect(basket().queryByText("Total due now")).toBeNull();
  await act(async () => {
    send(read(review.mock.calls[1][0]));
    await deferred;
  });
  expect(ui.getByTestId("reviewed")).toBeTruthy();
  expect(basket().getByText("Total due now")).toBeTruthy();
});

it("allows choosing the target before entering a code without losing the reviewed total", async () => {
  const { ui, add, open, type, apply, basket } = mount();
  add("Essentials");
  add("Engineering");
  await open();
  const select = basket().getByRole("combobox", { name: /Apply to/ });
  const monthly = within(select).getByRole("option", { name: /Monthly/ }) as HTMLOptionElement;
  fireEvent.change(select, { target: { value: monthly.value } });
  expect(ui.getByTestId("reviewed")).toBeTruthy();
  expect(basket().getByText(/EGP\s*1,100/)).toBeTruthy();
  type("W");
  type("");
  await ui.findByTestId("reviewed");
  expect(basket().getByText(/EGP\s*1,100/)).toBeTruthy();
  type("WELCOME");
  expect(ui.queryByTestId("reviewed")).toBeNull();
  apply();
  await ui.findByText(getUiString("en", "plans.catalogue.codeSaved"));
  expect(basket().getByText(/EGP\s*1,080/)).toBeTruthy();
});

it("removes both the old dates and price when editing and identifies the chosen group", async () => {
  const review = vi.fn(async (s: PackageChoice[], d?: RequestedDiscount) => {
    const rowsForDates = s.map((c) => ({
      source_line: null,
      recipient_id: person,
      package_id: c.packageId,
      revision: 1,
      selected_term: c.term,
      existing_agreement: false,
      scope_key: c.packageId === first.packageId ? "ai" : "technical",
      cycle: 1,
      starts_at: new Date("2027-01-30T23:00:00Z"),
      ends_at: new Date(c.term === "year" ? "2028-01-30T23:00:00Z" : "2027-02-27T23:00:00Z"),
      as_of: new Date("2027-01-15T00:00:00Z"),
      after_credit: true,
      free_delay: false,
      paused: false,
      permanent: false,
      questions: 0,
    }));
    return packageReview(selectPackages(rows, s, ctx, policy, d), rowsForDates);
  });
  const { ui, add, basket, open, type, apply } = mount(review);
  add("Essentials");
  add("Engineering");
  await open();
  expect(basket().getAllByText("Estimated dates if activated now")).toHaveLength(2);
  expect(basket().getAllByText("Starts after your current term ends.")).toHaveLength(2);
  expect(basket().getAllByText(/31 Jan 2027/)).toHaveLength(2);
  expect(basket().getAllByText(/28 Feb 2027/)).toHaveLength(2);
  const select = basket().getByRole("combobox", { name: /Apply to/ });
  const monthly = within(select).getByRole("option", { name: /Monthly/ }) as HTMLOptionElement;
  fireEvent.change(select, { target: { value: monthly.value } });
  type("WELCOME");
  expect(basket().queryByText("Estimated dates if activated now")).toBeNull();
  expect(basket().queryByText("Total due now")).toBeNull();
  apply();
  await ui.findByText(getUiString("en", "plans.catalogue.codeSaved"));
  expect(review.mock.calls.at(-1)?.[1]).toEqual({ group: "track/month/EG/", code: "WELCOME" });
  expect(basket().getAllByText("Optional renewal")).toHaveLength(2);
  expect(basket().getByText(getUiString("en", "plans.catalogue.datesFirstOnly"))).toBeTruthy();
});
it.each(SUPPORTED_LOCALES)(
  "shows paused, permanent and annual rights without a made-up renewal in %s",
  (locale) => {
    settings.locale = locale;
    const t = (key: CatalogueLabel) => getUiString(locale, `plans.catalogue.${key}`);
    const start = Date.parse("2027-01-30T23:00:00Z");
    const end = Date.parse("2028-01-30T23:00:00Z");
    const base = {
      component: 0,
      starts: start,
      ends: end,
      afterCredit: false,
      freeDelay: false,
      questions: 0,
      nextCycle: null,
    };
    const annual: PackageTiming = {
      estimate: false,
      rights: [
        { ...base, status: "paused", starts: null, ends: null, freeDelay: true },
        {
          ...base,
          component: null,
          status: "active",
          questions: 20,
          nextCycle: Date.parse("2027-02-27T23:00:00Z"),
        },
      ],
      renewal: { state: "separateDates", due: null, amountMinor: null, currency: "EGP" },
    };
    const ui = render(<PackageDates timing={annual} components={["History"]} />);
    for (const key of [
      "datesActual",
      "clock",
      "datesPause",
      "datesUnknown",
      "datesOpen",
      "datesSplit",
      "datesRefill",
    ] as const)
      expect(ui.getByText(t(key))).toBeTruthy();
    expect(ui.container.querySelectorAll("time")).toHaveLength(3);
    expect(ui.queryByText(t("datesAlways"))).toBeNull();
    ui.rerender(
      <PackageDates
        timing={{
          ...annual,
          rights: [{ ...base, status: "permanent", ends: null }],
          renewal: { ...annual.renewal, state: "none" },
        }}
        components={["History"]}
      />,
    );
    expect(ui.getByText(t("datesAlways"))).toBeTruthy();
    expect(ui.container.querySelectorAll("time")).toHaveLength(1);
    ui.rerender(
      <PackageDates
        timing={{
          ...annual,
          rights: [{ ...base, status: "active" }],
          renewal: { ...annual.renewal, state: "confirmed", amountMinor: 25000, due: end },
        }}
        components={["History"]}
      />,
    );
    expect(ui.getByText(t("datesAgreed"))).toBeTruthy();
    expect(ui.getByText(/EGP/)).toBeTruthy();
    ui.rerender(
      <PackageDates
        timing={{
          ...annual,
          rights: [{ ...base, status: "active" }],
          renewal: { ...annual.renewal, state: "stopped" },
        }}
        components={["History"]}
      />,
    );
    expect(ui.getByText(t("datesStop"))).toBeTruthy();
    expect(ui.getByText(t("datesActive"))).toBeTruthy();
    expect(ui.queryByText(/EGP/)).toBeNull();
    expect(ui.container.querySelectorAll("time")).toHaveLength(2);
  },
);
