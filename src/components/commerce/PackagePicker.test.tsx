// @vitest-environment node
import "@/lib/commerce/connected-month-dom";
import { randomUUID } from "node:crypto";
import { StrictMode } from "react";
import { render, cleanup, fireEvent, within, act, waitFor } from "@testing-library/react";
import { afterEach, it, expect, vi } from "vitest";
import { SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import { getUiString } from "@/lib/locale/ui-strings";
import { packagePrice, type PackageDraft } from "@/lib/commerce/catalog/package-editor";
import { selectPackages, type PackageChoice } from "@/lib/commerce/catalog/package-selection";
import { packageReview, type PackageReview } from "@/lib/commerce/catalog/package-review";
import { emptyPolicy } from "@/lib/commerce/catalog/package-rates";
import { PackagePicker, type PickerProps } from "./PackagePicker";
import {
  forgetAttempt,
  rememberAttempt,
  readAttempt,
} from "@/lib/commerce/catalog/package-attempt";
import { recoverAttempt } from "@/lib/commerce/catalog/package-recovery.server";
import PersonalOffers from "./PersonalOffers";
const accountCalls = vi.hoisted(() => ({
  confirmPackageCountry: vi.fn(),
  preparePackageOffers: vi.fn(),
  recoverPackageOrder: vi.fn(),
  readPackageOffers: vi.fn(),
  reviewPackageOffers: vi.fn(),
}));
vi.mock("@/lib/commerce/catalog/package-offers.functions", () => accountCalls);
vi.mock("@/lib/commerce/catalog/package-recovery.functions", () => ({
  recoverPackageOrder: accountCalls.recoverPackageOrder,
}));
vi.mock("@/lib/commerce/catalog/package-transfer.functions", () => ({
  submitPackageTransfer: vi.fn(),
}));
vi.mock("@/lib/commerce/catalog/package-checkout.functions", () => ({
  submitPackageCardPayment: vi.fn(),
}));
const settings = vi.hoisted(() => ({ locale: "en" as SupportedLocale }));
vi.mock("@/lib/locale/locale-context", () => ({ useLocale: () => settings }));
afterEach(() => {
  cleanup();
  settings.locale = "en";
  accountCalls.readPackageOffers.mockReset();
  accountCalls.confirmPackageCountry.mockReset();
  accountCalls.reviewPackageOffers.mockReset();
  accountCalls.preparePackageOffers.mockReset();
  accountCalls.recoverPackageOrder.mockReset();
});
const user = randomUUID(),
  child = randomUUID(),
  other = randomUUID();
const recipients = [
  { id: user, name: "Account" },
  { id: child, name: "Leila" },
  { id: other, name: "Omar" },
];
const ctx = {
  person: user,
  market: "EG",
  currency: "EGP",
  authorizedBeneficiaries: [user, child, other],
  nowMs: 100,
};
function offer(name: string, lines: PackageDraft["lines"], courses: string[] = []) {
  const prices = courses.length
    ? [packagePrice("EGP", "permanent", "80")]
    : [packagePrice("EGP", "month", "10"), packagePrice("EGP", "year", "100")];
  return {
    packageId: randomUUID(),
    revision: 1,
    draft: {
      name,
      description: "Practice",
      lines,
      courses,
      prices,
      rights: { monthlyQuestions: 0 },
    },
  };
}
const first = "curriculum:technical:A",
  second = "curriculum:academic:B",
  kidsCourse = "curriculum:kids:K1";
const ai = offer("Skills", ["ai"]),
  tech = offer("Tech", ["technical"]),
  kids = offer("Family", ["kids"]),
  junior = offer("Junior", [], [kidsCourse]),
  one = offer("Workshop", [], [first]),
  two = offer("Foundation", [], [second]),
  both = offer("Combined", [], [first, second]);
const rows = [ai, tech, kids, junior, one, two, both];
const names = (name: string) => ({ en: name, "ar-MSA": name, "ar-Gulf": name, "ar-EG": name });
const source = {
  rows,
  market: "EG" as const,
  nowMs: 100,
  windows: [],
  courses: { [first]: names("Craft"), [second]: names("Study"), [kidsCourse]: names("Games") },
};
const read = (choices: PackageChoice[]) => packageReview(selectPackages(rows, choices, ctx));
const base: PickerProps = {
  source,
  principal: user,
  recipients,
  review: async (choices) => read(choices),
  snapshot: "original",
  onRetry: vi.fn(),
};
const ready = "Your choices work together.";
function mount(props: PickerProps) {
  const ui = render(
    <StrictMode>
      <PackagePicker {...props} />
    </StrictMode>,
  );
  const card = (name: string) => within(ui.getByRole("article", { name }));
  const add = (name: string, term = "Monthly") =>
    fireEvent.click(card(name).getByRole("button", { name: "Add to my choices · " + term }));
  const cart = () => within(ui.getByRole("region", { name: "My choices" }));
  return {
    ui,
    card,
    cart,
    add,
    refresh: (next: PickerProps) =>
      ui.rerender(
        <StrictMode>
          <PackagePicker {...next} />
        </StrictMode>,
      ),
  };
}
it("keeps the adult and lessons available without offering unusable child questions or changing the buyer", () => {
  const helper = offer("Questions", []);
  helper.draft.rights.monthlyQuestions = 100;
  helper.draft.prices = [packagePrice("EGP", "month", "50")];
  const props = {
    ...base,
    source: { ...source, rows: [helper, junior] },
    recipients: recipients.map((p) => ({ ...p, assistantAllowed: p.id === child })),
  };
  const { card, refresh } = mount(props);
  const pick = () => card("Questions").getByRole("combobox");
  expect(within(pick()).queryByText("Omar")).toBeNull();
  expect(within(pick()).getByText("Myself")).toBeTruthy();
  expect(within(card("Junior").getByRole("combobox")).getByText("Omar")).toBeTruthy();
  fireEvent.change(pick(), { target: { value: child } });
  refresh({ ...props, recipients, snapshot: "withdrawn" });
  expect((pick() as HTMLSelectElement).value).toBe("");
  expect(card("Questions").queryByRole("button", { name: /Add to my choices/ })).toBeNull();
  fireEvent.change(pick(), { target: { value: user } });
  expect(card("Questions").getByRole("button", { name: /Add to my choices/ })).toBeTruthy();
});
it("replaces the term, changes a child, keeps the other rows and removes exactly one choice", async () => {
  const review = vi.fn(base.review);
  const { ui, add, cart, card } = mount({ ...base, review });
  add("Skills");
  await ui.findByText(ready);
  expect(review).toHaveBeenCalledTimes(1);
  fireEvent.change(cart().getByRole("combobox", { name: "Period" }), { target: { value: "year" } });
  await ui.findByText(ready);
  expect(review).toHaveBeenLastCalledWith([
    { packageId: ai.packageId, revision: 1, term: "year", beneficiaryId: user },
  ]);
  add("Tech");
  await ui.findByText(ready);
  add("Junior", "Permanent access");
  await ui.findByText(ready);
  const childChoice = cart().getByRole("combobox", { name: "Who is this for?" });
  expect(within(childChoice).queryByText("Myself")).toBeNull();
  fireEvent.change(childChoice, { target: { value: other } });
  await ui.findByText(ready);
  expect(cart().getByRole("button", { name: "Remove Junior Omar" })).toBeTruthy();
  const option = card("Junior").getByRole("combobox");
  fireEvent.change(option, { target: { value: child } });
  add("Junior", "Permanent access");
  await ui.findByText(ready);
  expect(review.mock.calls.at(-1)?.[0].map((x) => x.beneficiaryId)).toEqual([
    user,
    user,
    other,
    child,
  ]);
  fireEvent.click(cart().getByRole("button", { name: "Remove Junior Leila" }));
  await ui.findByText(ready);
  expect(review.mock.calls.at(-1)?.[0].map((x) => x.beneficiaryId)).toEqual([user, user, other]);
  expect(ui.container.querySelector("form")).toBeNull();
});
it("keeps one family choice under the guardian across term changes and child consent changes", async () => {
  const review = vi.fn(base.review);
  const label = getUiString("en", "plans.catalogue.familyLabel");
  const { ui, add, cart, card, refresh } = mount({ ...base, review });
  expect(card("Family").getByText(label)).toBeTruthy();
  expect(card("Family").queryByRole("combobox")).toBeNull();
  add("Family");
  await ui.findByText(ready);
  const choice = { packageId: kids.packageId, revision: 1, beneficiaryId: user, term: "month" };
  expect(review).toHaveBeenLastCalledWith([choice]);
  expect(cart().getByText(label)).toBeTruthy();
  expect(cart().queryByRole("combobox", { name: "Who is this for?" })).toBeNull();
  add("Family", "Annual");
  await ui.findByText(ready);
  expect(review).toHaveBeenLastCalledWith([{ ...choice, term: "year" }]);
  expect(cart().getAllByRole("listitem")).toHaveLength(1);
  refresh({ ...base, review, recipients: recipients.slice(0, 2), snapshot: "consent" });
  expect(ui.queryByRole("region", { name: "My choices" })).toBeNull();
  add("Family");
  await ui.findByText(ready);
  expect(review).toHaveBeenLastCalledWith([choice]);
  add("Junior", "Permanent access");
  expect(await cart().findAllByText(/These choices overlap/)).toHaveLength(2);
  expect(ui.queryByText(ready)).toBeNull();
});
it("keeps a private title outside the quote and drops the path when a course is removed", async () => {
  const review = vi.fn(base.review);
  const { ui, add, cart } = mount({ ...base, review });
  add("Workshop", "Permanent access");
  await ui.findByText(ready);
  expect(ui.queryByRole("textbox")).toBeNull();
  add("Foundation", "Permanent access");
  const field = await ui.findByRole("textbox", { name: "Name your path · Myself" });
  expect(field.getAttribute("maxlength")).toBe("48");
  field.focus();
  expect(document.activeElement).toBe(field);
  fireEvent.change(field, { target: { value: "My new path" } });
  expect(cart().getByText("My new path")).toBeTruthy();
  fireEvent.change(field, { target: { value: "  " } });
  expect(cart().getByText("My own path")).toBeTruthy();
  expect(review).toHaveBeenCalledTimes(2);
  fireEvent.click(cart().getByRole("button", { name: "Remove Foundation Myself" }));
  await ui.findByText(ready);
  expect(ui.queryByRole("textbox")).toBeNull();
  fireEvent.click(cart().getByRole("button", { name: "Remove Workshop Myself" }));
  expect(ui.queryByRole("region", { name: "My choices" })).toBeNull();
  expect(review).toHaveBeenCalledTimes(3);
});
it("marks only conflicts, rejects changed offers and forgets the old account", async () => {
  const { ui, cart, add, refresh } = mount(base);
  add("Skills");
  add("Tech");
  add("Workshop", "Permanent access");
  const issue = "These choices overlap for the same person. Remove one.";
  expect(await ui.findAllByText(issue)).toHaveLength(2);
  const li = cart().getByRole("button", { name: "Remove Skills Myself" }).closest("li")!;
  expect(within(li).queryByText(issue)).toBeNull();
  fireEvent.click(cart().getByRole("button", { name: "Remove Tech Myself" }));
  await ui.findByText(ready);
  refresh({
    ...base,
    source: { ...source, rows: [{ ...ai, revision: 2 }, one] },
    snapshot: "changed",
  });
  expect(ui.queryByText(ready)).toBeNull();
  expect(ui.getByText(/This offer changed/)).toBeTruthy();
  refresh({ ...base, principal: other });
  expect(ui.queryByRole("region", { name: "My choices" })).toBeNull();
});
it("ignores late responses, permits retry and detects ownership from the service", async () => {
  let release!: (r: PackageReview) => void;
  const pending = new Promise<PackageReview>((resolve) => {
    release = resolve;
  });
  const review = vi
    .fn(base.review)
    .mockReturnValueOnce(pending)
    .mockRejectedValueOnce(new Error("offline"));
  const { ui, add, refresh, cart } = mount({ ...base, review });
  add("Workshop", "Permanent access");
  await waitFor(() => expect(review).toHaveBeenCalledTimes(1));
  add("Skills");
  fireEvent.click(await ui.findByRole("button", { name: "Try again" }));
  await ui.findByText(ready);
  await act(async () => {
    release({ ok: false, reason: "invalid_beneficiary", indices: [0] });
    await pending;
  });
  expect(ui.getByText(ready)).toBeTruthy();
  const next: PickerProps = {
    ...base,
    snapshot: "owned",
    review: async (choices) =>
      packageReview(
        selectPackages(rows, choices, ctx, {
          ...emptyPolicy,
          owned: [{ beneficiaryId: user, course: first }],
        }),
      ),
  };
  refresh(next);
  expect(ui.queryByText(ready)).toBeNull();
  expect(await cart().findByText(/Already owned/)).toBeTruthy();
  fireEvent.click(cart().getByRole("button", { name: "Remove Workshop Myself" }));
  add("Combined", "Permanent access");
  expect(await ui.findByText(/You already own part/)).toBeTruthy();
  expect(ui.queryByText(ready)).toBeNull();
});
it.each(SUPPORTED_LOCALES)(
  "shows only eligible choices and a localized path title in %s",
  async (locale) => {
    settings.locale = locale;
    const { ui, card } = mount({ ...base, recipients: recipients.slice(0, 1) });
    expect(card("Junior").queryByRole("button")).toBeNull();
    expect(card("Family").getAllByRole("button")).toHaveLength(2);
    const label = getUiString(locale, "plans.catalogue.familyLabel");
    expect(card("Family").getByText(label)).toBeTruthy();
    const btn = card("Combined").getByRole("button");
    btn.focus();
    expect(document.activeElement).toBe(btn);
    fireEvent.click(btn);
    const input = await ui.findByRole("textbox");
    expect(input.getAttribute("placeholder")).toBe(getUiString(locale, "plans.catalogue.own"));
    expect(ui.getByText(getUiString(locale, "plans.catalogue.ready"))).toBeTruthy();
  },
);

it("keeps a title only for the reviewed courses and restores keyboard focus after removal", async () => {
  const third = "curriculum:academic:C";
  const alternative = offer("Next", [], [third]);
  const catalog = [...rows, alternative];
  const review = vi.fn(async (choices: PackageChoice[]) =>
    packageReview(selectPackages(catalog, choices, ctx)),
  );
  const { ui, add, cart } = mount({
    ...base,
    source: {
      ...source,
      rows: catalog,
      courses: { ...source.courses, [third]: names("Next course") },
    },
    review,
    renderReviewed: (value) => <output data-testid="parent">{JSON.stringify(value)}</output>,
  });

  const output = () => JSON.parse(ui.getByTestId("parent").textContent!);
  add("Workshop", "Permanent access");
  add("Foundation", "Permanent access");
  const name = await ui.findByRole("textbox");
  fireEvent.change(name, { target: { value: "  First path  " } });
  expect(output().titles).toEqual([{ beneficiaryId: user, label: "First path" }]);
  expect(JSON.stringify(review.mock.calls)).not.toContain("First path");
  add("Skills");
  await ui.findByText(ready);
  expect(output().titles[0].label).toBe("First path");
  const remove = (label: string) =>
    fireEvent.click(cart().getByRole("button", { name: "Remove " + label + " Myself" }));
  remove("Foundation");
  expect(document.activeElement?.id).toBe("choices-title");
  await ui.findByText(ready);
  expect(output().titles).toEqual([]);
  add("Next", "Permanent access");
  expect(((await ui.findByRole("textbox")) as HTMLInputElement).value).toBe("");
  expect(output().titles[0].label).toBeNull();
  fireEvent.change(ui.getByRole("textbox"), { target: { value: "Second path" } });
  remove("Skills");
  remove("Next");
  remove("Workshop");
  expect(document.activeElement?.id).toBe("offer-" + one.packageId);
  expect(ui.queryByTestId("parent")).toBeNull();
  add("Workshop", "Permanent access");
  add("Next", "Permanent access");
  expect(((await ui.findByRole("textbox")) as HTMLInputElement).value).toBe("");
  expect(output().titles[0].label).toBeNull();
});

it("keeps the public view for an absent market, no offers or a failed account read", async () => {
  const readOffers = accountCalls.readPackageOffers;
  readOffers
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ principal: user, buyerCountry: "EG", source: { rows: [] } })
    .mockRejectedValueOnce(new Error("offline"));
  for (let attempt = 1; attempt <= 3; attempt++) {
    const ui = render(<PersonalOffers buyer={user} fallback={<p>Public prices</p>} />);
    await waitFor(() => expect(readOffers).toHaveBeenCalledTimes(attempt));
    expect(ui.getByText("Public prices")).toBeTruthy();
    expect(ui.queryByRole("article")).toBeNull();
    ui.unmount();
  }
  expect(accountCalls.reviewPackageOffers).not.toHaveBeenCalled();
});
const countryRequired = (suggestedCountry: string | null) => ({
  kind: "country_required",
  principal: user,
  suggestedCountry,
});
const confirmedOffers = {
  principal: user,
  buyerCountry: "EG",
  source,
  recipients,
  methods: ["instapay"],
  snapshot: "confirmed",
};

it.each(SUPPORTED_LOCALES)("waits for an explicit residence choice in %s", async (locale) => {
  settings.locale = locale;
  accountCalls.readPackageOffers.mockResolvedValueOnce(countryRequired(null));
  const ui = render(<PersonalOffers buyer={user} fallback={<p>Public prices</p>} />);
  const select = await ui.findByRole("combobox", {
    name: getUiString(locale, "plans.catalogue.countryLabel"),
  });
  expect((select as HTMLSelectElement).value).toBe("");
  expect(ui.getByText(getUiString(locale, "plans.catalogue.countryHint"))).toBeTruthy();
  const button = ui.getByRole("button", {
    name: getUiString(locale, "plans.catalogue.countryConfirm"),
  });
  expect(button.hasAttribute("disabled")).toBe(true);
  expect(ui.getByText("Public prices")).toBeTruthy();
  expect(ui.queryByRole("article")).toBeNull();
  fireEvent.change(select, { target: { value: "EG" } });
  expect(button.hasAttribute("disabled")).toBe(false);
  expect(accountCalls.confirmPackageCountry).not.toHaveBeenCalled();
  expect(accountCalls.reviewPackageOffers).not.toHaveBeenCalled();
});

it("reviews the signup suggestion, confirms once and displays the country saved in another tab", async () => {
  accountCalls.readPackageOffers
    .mockResolvedValueOnce(countryRequired("GB"))
    .mockResolvedValueOnce(confirmedOffers);
  let deliver!: (result: { principal: string; country: string }) => void;
  accountCalls.confirmPackageCountry.mockReturnValueOnce(
    new Promise((resolve) => {
      deliver = resolve;
    }),
  );
  const ui = render(<PersonalOffers buyer={user} fallback={null} />);
  const select = await ui.findByRole("combobox");
  expect((select as HTMLSelectElement).value).toBe("GB");
  expect(accountCalls.confirmPackageCountry).not.toHaveBeenCalled();
  fireEvent.change(select, { target: { value: "FR" } });
  const button = ui.getByRole("button", {
    name: getUiString("en", "plans.catalogue.countryConfirm"),
  });
  fireEvent.click(button);
  fireEvent.click(button);
  expect(accountCalls.confirmPackageCountry).toHaveBeenCalledTimes(1);
  expect(accountCalls.confirmPackageCountry).toHaveBeenCalledWith({
    data: { expectedAccountId: user, country: "FR" },
  });
  expect(accountCalls.readPackageOffers).toHaveBeenCalledTimes(1);
  expect(ui.queryByRole("article")).toBeNull();
  deliver({ principal: user, country: "EG" });
  await ui.findByRole("article", { name: "Skills" });
  expect(accountCalls.readPackageOffers).toHaveBeenCalledTimes(2);
  expect(accountCalls.readPackageOffers).toHaveBeenLastCalledWith({
    data: { expectedAccountId: user },
  });
  expect(ui.getByText("Egypt")).toBeTruthy();
  expect(ui.queryByText("France")).toBeNull();
  expect(ui.queryByLabelText(getUiString("en", "plans.catalogue.countryLabel"))).toBeNull();
});

it("rechecks the saved country after a lost response without confirming again", async () => {
  accountCalls.readPackageOffers
    .mockResolvedValueOnce(countryRequired("ZZ"))
    .mockResolvedValueOnce(confirmedOffers);
  accountCalls.confirmPackageCountry.mockRejectedValueOnce(new Error("offline"));
  const ui = render(<PersonalOffers buyer={user} fallback={null} />);
  const select = await ui.findByRole("combobox");
  expect((select as HTMLSelectElement).value).toBe("");
  fireEvent.change(select, { target: { value: "EG" } });
  fireEvent.click(ui.getByRole("button"));
  await ui.findByText(getUiString("en", "plans.catalogue.countryUnknown"));
  expect(ui.queryByRole("combobox")).toBeNull();
  expect(accountCalls.readPackageOffers).toHaveBeenCalledTimes(1);
  fireEvent.click(ui.getByRole("button", { name: getUiString("en", "plans.catalogue.retry") }));
  await ui.findByRole("article", { name: "Skills" });
  expect(accountCalls.confirmPackageCountry).toHaveBeenCalledTimes(1);
  expect(ui.getByText("Egypt")).toBeTruthy();
});

it("drops the suggested country and a late confirmation when the buyer changes", async () => {
  accountCalls.readPackageOffers
    .mockResolvedValueOnce(countryRequired("EG"))
    .mockResolvedValueOnce({
      kind: "country_required",
      principal: other,
      suggestedCountry: null,
    });
  let deliver!: (result: { principal: string; country: string }) => void;
  const pending = new Promise((resolve) => {
    deliver = resolve;
  });
  accountCalls.confirmPackageCountry.mockReturnValueOnce(pending);
  const ui = render(<PersonalOffers buyer={user} fallback={null} />);
  fireEvent.click(await ui.findByRole("button"));
  ui.rerender(<PersonalOffers buyer={other} fallback={null} />);
  const select = await ui.findByRole("combobox");
  await act(async () => {
    deliver({ principal: user, country: "EG" });
    await pending;
  });
  expect((select as HTMLSelectElement).value).toBe("");
  expect(ui.getByRole("button").hasAttribute("disabled")).toBe(true);
  expect(accountCalls.readPackageOffers).toHaveBeenCalledTimes(2);
  expect(accountCalls.readPackageOffers).toHaveBeenLastCalledWith({
    data: { expectedAccountId: other },
  });
  expect(ui.queryByRole("article")).toBeNull();
});

it("embeds the authenticated choices without a second main and discards late results on account change", async () => {
  const data = {
    source,
    principal: user,
    buyerCountry: "EG",
    recipients,
    snapshot: "first",
    methods: [],
  };
  let deliver!: (value: typeof data) => void;
  const pending = new Promise<typeof data>((resolve) => {
    deliver = resolve;
  });
  accountCalls.readPackageOffers
    .mockResolvedValueOnce(data)
    .mockImplementationOnce(() => pending)
    .mockResolvedValueOnce(null);
  accountCalls.reviewPackageOffers.mockImplementation(async ({ data }) => read(data.choices));
  const page = (buyer: string) => (
    <main>
      <h1>Prices</h1>
      <PersonalOffers key={buyer} buyer={buyer} fallback={<p>Public prices</p>} />
    </main>
  );
  const ui = render(page(user));
  const card = await ui.findByRole("article", { name: "Skills" });
  expect(ui.getAllByRole("main")).toHaveLength(1);
  expect(ui.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  fireEvent.click(within(card).getByRole("button", { name: "Add to my choices · Monthly" }));
  await ui.findByText(ready);
  expect(accountCalls.reviewPackageOffers).toHaveBeenCalledWith({
    data: {
      expectedAccountId: user,
      choices: [{ beneficiaryId: user, packageId: ai.packageId, revision: 1, term: "month" }],
    },
  });
  ui.rerender(page(other));
  expect(ui.queryByRole("article")).toBeNull();
  await waitFor(() => expect(accountCalls.readPackageOffers).toHaveBeenCalledTimes(2));
  ui.rerender(page(child));
  await act(async () => {
    deliver({ ...data, principal: other });
    await pending;
  });
  expect(ui.getByText("Public prices")).toBeTruthy();
  expect(ui.queryByRole("article")).toBeNull();
});

it.each(["market", "consent"])(
  "drops the old selection when a review loses its %s",
  async (reason) => {
    accountCalls.readPackageOffers
      .mockResolvedValueOnce({
        source,
        principal: user,
        buyerCountry: "EG",
        recipients,
        snapshot: "original",
        methods: [],
      })
      .mockResolvedValueOnce(null);
    if (reason === "market")
      accountCalls.reviewPackageOffers.mockResolvedValueOnce({ ok: true, currency: "USD" });
    else
      accountCalls.reviewPackageOffers.mockResolvedValueOnce({
        ok: false,
        reason: "invalid_beneficiary",
      });
    const ui = render(<PersonalOffers buyer={user} fallback={<p>Public prices</p>} />);
    const card = await ui.findByRole("article", { name: "Junior" });
    fireEvent.click(
      within(card).getByRole("button", { name: "Add to my choices · Permanent access" }),
    );
    await waitFor(() => expect(accountCalls.readPackageOffers).toHaveBeenCalledTimes(2));
    expect(ui.queryByRole("article")).toBeNull();
    expect(ui.queryByText(ready)).toBeNull();
    expect(accountCalls.reviewPackageOffers).toHaveBeenCalledTimes(1);
  },
);

it("retains selections through a network interruption without keeping an old price", async () => {
  accountCalls.readPackageOffers.mockResolvedValueOnce({
    source,
    principal: user,
    buyerCountry: "EG",
    recipients,
    snapshot: "original",
    methods: [],
  });
  accountCalls.reviewPackageOffers
    .mockRejectedValueOnce(new Error("offline"))
    .mockImplementationOnce(async ({ data }) => read(data.choices));
  const ui = render(<PersonalOffers buyer={user} fallback={<p>Public prices</p>} />);
  const card = await ui.findByRole("article", { name: "Skills" });
  fireEvent.click(within(card).getByRole("button", { name: "Add to my choices · Monthly" }));
  const retry = await ui.findByRole("button", { name: "Try again" });
  expect(ui.queryByText(ready)).toBeNull();
  expect(ui.queryByText("Public prices")).toBeNull();
  fireEvent.click(retry);
  await ui.findByText(ready);
  expect(accountCalls.readPackageOffers).toHaveBeenCalledTimes(1);
  expect(accountCalls.reviewPackageOffers).toHaveBeenCalledTimes(2);
  expect(accountCalls.reviewPackageOffers.mock.calls[1]).toEqual(
    accountCalls.reviewPackageOffers.mock.calls[0],
  );
});
it("scopes an unresolved order to its buyer and never stores a label, price or coupon", () => {
  sessionStorage.clear();
  try {
    const first = {
      buyer: user,
      quoteId: randomUUID(),
      requestId: randomUUID(),
      method: "bank" as const,
    };
    expect(rememberAttempt({ ...first, label: "PRIVATE" } as typeof first)).toBe(false);
    expect(rememberAttempt(first)).toBe(true);
    expect(sessionStorage.length).toBe(1);
    expect(JSON.parse(sessionStorage.getItem(sessionStorage.key(0)!)!)).toEqual(first);
    expect(readAttempt(other)).toBeNull();
    expect(rememberAttempt({ ...first, requestId: randomUUID() })).toBe(false);
    const secondBuyer = { ...first, buyer: other, requestId: randomUUID() };
    expect(rememberAttempt(secondBuyer)).toBe(true);
    expect(readAttempt(user)).toEqual(first);
    forgetAttempt(other);
    expect(readAttempt(other)).toBeNull();
    forgetAttempt(user, randomUUID());
    expect(readAttempt(user)).toEqual(first);
    forgetAttempt(user, first.requestId);
    expect(readAttempt(user)).toBeNull();
    expect(rememberAttempt({ ...first, method: "stripe" })).toBe(true);
    forgetAttempt(user);
    expect(sessionStorage.length).toBe(0);
  } finally {
    sessionStorage.clear();
  }
});

it("looks up the exact transfer even when sales are paused and never substitutes empty titles", async () => {
  const attempt = {
    buyer: user,
    method: "bank" as const,
    quoteId: randomUUID(),
    requestId: randomUUID(),
  };
  const order = randomUUID();
  const rpc = vi.fn(async () => ({ data: order, error: null }));
  expect(await recoverAttempt(other, attempt, rpc, async () => true)).toMatchObject({
    status: "unknown",
  });
  expect(rpc).not.toHaveBeenCalled();
  const checkCard = vi.fn(async () => false);
  expect(await recoverAttempt(user, attempt, rpc, checkCard)).toEqual({
    status: "order",
    order,
    url: null,
  });
  expect(checkCard).not.toHaveBeenCalled();
  expect(rpc).toHaveBeenCalledWith("package_transfer_order", {
    rail: "bank",
    quote_id: attempt.quoteId,
    request_id: attempt.requestId,
    path_titles: null,
  });
  const failed = (message: string, details?: string) =>
    recoverAttempt(
      user,
      attempt,
      async () => ({ data: null, error: { message, details } }),
      async () => false,
    );
  expect(await failed("PACKAGE_ATTEMPT_PENDING", "1800000000000")).toMatchObject({
    status: "unknown",
    until: 1800000000000,
  });
  expect(await failed("PACKAGE_ATTEMPT_PENDING", "bad")).toMatchObject({
    status: "unknown",
    until: null,
  });
  expect(await failed("COMMERCE_RETRY_CONFLICT")).toMatchObject({ status: "unknown" });
  expect(await failed("PACKAGE_ATTEMPT_CLOSED")).toEqual({ status: "closed" });
  expect(await failed("PACKAGE_ORDER_EXPIRED")).toEqual({ status: "closed" });
});
it("preserves a linked card after expiry or a missing reply and only continues on consent", async () => {
  const attempt = {
    buyer: user,
    method: "stripe" as const,
    quoteId: randomUUID(),
    requestId: randomUUID(),
  };
  const order = randomUUID();
  const redirect = vi.fn(async () => "https://checkout.stripe.com/c/pay/example");
  const row = { order, amount: 14000 };
  const lookup = vi.fn(async () => ({ data: row, error: null }));
  expect(await recoverAttempt(user, attempt, lookup, async () => true)).toEqual({
    status: "card",
    order,
  });
  expect(lookup).toHaveBeenCalledWith("package_stripe_order", {
    quote_id: attempt.quoteId,
    request_id: attempt.requestId,
    path_titles: null,
  });
  expect(await recoverAttempt(user, attempt, lookup, async () => false, redirect)).toMatchObject({
    status: "unknown",
    order,
  });
  expect(
    await recoverAttempt(
      user,
      attempt,
      async () => ({ data: { order, unresolved: true }, error: null }),
      async () => true,
      redirect,
    ),
  ).toMatchObject({ status: "unknown", order });
  expect(
    await recoverAttempt(
      user,
      attempt,
      async () => ({ data: { order }, error: null }),
      async () => true,
      redirect,
    ),
  ).toEqual({ status: "order", order, url: null });
  const pending = async () => ({ data: { order, unresolved: true, amount: 14000 }, error: null });
  const paused = vi.fn(async () => false);
  const expired = vi.fn(async () => true);
  expect(await recoverAttempt(other, attempt, pending, paused, redirect, expired)).toMatchObject({
    status: "unknown",
  });
  expect(
    await recoverAttempt(
      user,
      attempt,
      async () => ({ data: { order }, error: null }),
      async () => false,
      redirect,
      expired,
    ),
  ).toMatchObject({ status: "order" });
  expect(expired).not.toHaveBeenCalled();
  expect(await recoverAttempt(user, attempt, pending, paused, redirect, expired)).toEqual({
    status: "closed",
  });
  expect(expired).toHaveBeenCalledTimes(1);
  expect(paused).not.toHaveBeenCalled();
  expect(
    await recoverAttempt(user, attempt, pending, paused, redirect, async () => {
      throw new Error("offline");
    }),
  ).toMatchObject({ status: "unknown", order });
  expect(redirect).not.toHaveBeenCalled();
  expect(
    await recoverAttempt(
      user,
      attempt,
      lookup,
      async () => true,
      async () => {
        throw new Error("lost");
      },
    ),
  ).toMatchObject({ status: "unknown", order });
  expect(await recoverAttempt(user, attempt, lookup, async () => true, redirect)).toMatchObject({
    status: "order",
    order,
    url: "https://checkout.stripe.com/c/pay/example",
  });
  expect(redirect).toHaveBeenCalledWith(row);
});

it("never prepares another quote while the original card response is uncertain", async () => {
  sessionStorage.clear();
  try {
    const attempt = {
      buyer: user,
      quoteId: randomUUID(),
      requestId: randomUUID(),
      method: "stripe" as const,
    };
    const order = randomUUID();
    expect(rememberAttempt(attempt)).toBe(true);
    accountCalls.recoverPackageOrder
      .mockResolvedValueOnce({ status: "unknown", order, until: Date.UTC(2028, 0, 1) })
      .mockResolvedValueOnce({ status: "card", order })
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ status: "closed" });
    accountCalls.readPackageOffers.mockResolvedValueOnce(null);
    const ui = render(<PersonalOffers key={user} buyer={user} fallback={<p>Public prices</p>} />);
    expect(accountCalls.recoverPackageOrder).not.toHaveBeenCalled();
    fireEvent.click(ui.getByRole("button"));
    const notice = await ui.findByRole("alert");
    expect(notice.textContent).toContain("Price valid until");
    expect(notice.textContent).not.toContain("Order expiry");
    expect(ui.getByRole("link").getAttribute("href")).toBe("/payments?locale=en&order=" + order);
    expect(readAttempt(user)).toEqual(attempt);
    fireEvent.click(ui.getByRole("button"));
    await waitFor(() => expect(ui.getByRole("button").hasAttribute("disabled")).toBe(false));
    expect(ui.queryByRole("alert")).toBeNull();
    fireEvent.click(ui.getByRole("button"));
    await ui.findByRole("alert");
    expect(accountCalls.recoverPackageOrder.mock.calls.map(([arg]) => arg.data)).toEqual([
      { attempt, continueCard: false },
      { attempt, continueCard: false },
      { attempt, continueCard: true },
    ]);
    expect(accountCalls.readPackageOffers).not.toHaveBeenCalled();
    expect(readAttempt(user)).toEqual(attempt);
    fireEvent.click(ui.getByRole("button"));
    await waitFor(() => expect(accountCalls.readPackageOffers).toHaveBeenCalledTimes(1));
    expect(readAttempt(user)).toBeNull();
    expect(accountCalls.preparePackageOffers).not.toHaveBeenCalled();
  } finally {
    sessionStorage.clear();
  }
});
