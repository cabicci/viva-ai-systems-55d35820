import React from "react";
import { render, screen, within, fireEvent, waitFor, cleanup, act } from "@testing-library/react";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { StripeCheckoutButtons } from "@/components/billing/StripeCheckoutButtons";
import { KidsCheckoutButtons } from "@/components/kids/KidsCheckoutButtons";
import { CommercialPurchases } from "@/components/billing/CommercialPurchases";
import { RedeemOffer } from "./RedeemOffer";
import { Route as AcademicRoute } from "@/routes/academic.pricing";
import { Route as TechnicalRoute } from "@/routes/technical.pricing";
import { BillingUnavailableError } from "@/lib/billing/checkout-client";
import { commercialCopy } from "@/lib/billing/commercial-copy";
import { adminOfferCopy } from "@/lib/commerce/admin-offer-copy";
import { commerceCopy } from "@/lib/commerce/copy";
const live = vi.hoisted(() => ({
  locale: "en",
  checkout: vi.fn(),
  command: vi.fn(),
  invoke: vi.fn(() => {
    throw new Error("Unexpected direct provider call");
  }),
  rpc: vi.fn(),
  session: vi.fn(),
}));
vi.mock("@/components/site/Navbar", () => ({ Navbar: () => null }));
vi.mock("@/components/site/Footer", () => ({ Footer: () => null }));
vi.mock("@/components/site/LearningLines", () => ({ LineIntroduction: () => null }));
vi.mock("@/lib/locale/resolve-route-head-locale", () => ({ resolveRouteHeadLocale: () => "en" }));
vi.mock("@/lib/academic-education/client", () => ({
  academicCatalogue: vi.fn(),
  academicCommand: vi.fn(),
}));
vi.mock("@/lib/technical-education/client", () => ({
  useTechnicalProgress: () => ({ stripe: false }),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options }),
  Link: ({ children }: React.PropsWithChildren) => <a>{children}</a>,
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: ({ queryKey }: { queryKey: unknown[] }) => ({
    isSuccess: true,
    isPending: false,
    isError: false,
    error: null,
    data:
      queryKey[0] === "commercial-purchase-options"
        ? {
            curricula: [
              { area: "kids", course: "lab-kids", title: "Lab curriculum" },
              { area: "technical", course: "furniture", title: "Unlocalized placeholder" },
            ],
            children: [{ id: "55555555-5555-4555-8555-555555555501", name: "Lab child" }],
          }
        : queryKey[0] === "academic-catalogue"
          ? [{ released: true }]
          : queryKey[0] === "added-curricula"
            ? []
            : { stripe: false },
  }),
}));
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user: { id: "55555555-5555-4555-8555-555555555502" }, loading: false }),
}));
vi.mock("@/lib/locale/locale-context", () => ({ useLocale: () => ({ locale: live.locale }) }));
vi.mock("@/lib/locale/use-ui-strings", () => ({
  useUiString: () => (key: string) =>
    ({
      "pricing.cta.payMonthly": "Pay monthly",
      "pricing.cta.payYearly": "Pay yearly",
      "pricing.plan.pro.name": "Pro",
      "pricing.plan.proPlus.name": "Pro Plus",
      "pricing.price.month": "Month",
      "pricing.price.year": "Year",
      "pricing.price.taxExclusive": "Prices exclude tax",
      "pricing.checkout.error": "Checkout failed",
    })[key] ?? key,
}));
vi.mock("@/lib/locale/use-locale-link-search", () => ({
  useLocaleLinkSearch: () => () => ({ locale: live.locale }),
}));
vi.mock("@/lib/commerce/commerce.functions", () => ({
  commerceCommand: live.command,
  uploadCommerceReceipt: vi.fn(() => {
    throw new Error("Unexpected receipt upload");
  }),
  readCommerceReceipt: vi.fn(() => {
    throw new Error("Unexpected receipt download");
  }),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: { getSession: live.session },
    rpc: live.rpc,
    functions: { invoke: live.invoke },
  },
}));
vi.mock("@/lib/billing/checkout-client", async (importOriginal) => ({
  BillingUnavailableError: (await importOriginal<typeof import("@/lib/billing/checkout-client")>())
    .BillingUnavailableError,
  resolveCheckoutUrl: live.checkout,
  billingUnavailableMessage: () => "Billing unavailable",
  resolvePortalUrl: () => {
    throw new Error("Unexpected portal");
  },
  loadCommercialPurchaseOptions: () => {
    throw new Error("Unexpected service query");
  },
}));
const Academic = AcademicRoute.options.component as React.ComponentType;
const Technical = TechnicalRoute.options.component as React.ComponentType;
const w = commercialCopy("en");
async function submit(label = "Continue") {
  const dialog = screen.getByRole("dialog");
  fireEvent.click(within(dialog).getByRole("button", { name: label }));
  return dialog;
}
async function expectVisibleError(dialog: HTMLElement) {
  await waitFor(() => expect(within(dialog).getByRole("alert").textContent).toBeTruthy());
}
function purchaseArticle(kind: "lifetime" | "topup") {
  return screen.getByRole("heading", { name: w[kind] }).closest("article")!;
}
beforeEach(() => {
  live.locale = "en";
  live.invoke.mockClear();
  live.checkout.mockReset().mockRejectedValue(new Error("Synthetic unavailable"));
  live.command.mockReset().mockImplementation(async ({ data }) => {
    if (data.action === "methods") return [];
    throw new Error("Unexpected financial command");
  });
  live.rpc.mockReset().mockResolvedValue({ data: true, error: null });
  live.session.mockReset().mockResolvedValue({
    data: { session: { user: { id: "55555555-5555-4555-8555-555555555502" } } },
  });
});
afterEach(cleanup);
describe("Actual checkout parent integration F2/F3", () => {
  for (const plan of ["pro", "pro_plus"] as const)
    it(`shows ${plan} selected monthly price and its caught error inside the dialog`, async () => {
      render(<StripeCheckoutButtons plan={plan} variant="outline" />);
      fireEvent.click(screen.getByRole("button", { name: "Pay monthly" }));
      const dialog = await screen.findByRole("dialog");
      expect(dialog.textContent).toContain(plan === "pro" ? "$6.99" : "$12.99");
      expect(dialog.textContent).toContain("Prices exclude tax");
      await submit("Continue with adult plan only");
      await expectVisibleError(dialog);
      expect(live.checkout).toHaveBeenCalledTimes(1);
    });
  it("shows Kids annual base price and guarded callback failure within the dialog", async () => {
    render(<KidsCheckoutButtons market="EG" />);
    fireEvent.click(screen.getByRole("button", { name: "Subscribe yearly" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("1,990.00");
    expect(dialog.textContent).toContain(w.family);
    await submit("Subscribe yearly");
    await expectVisibleError(dialog);
    expect(live.rpc).toHaveBeenCalledWith("kids_parent_can_manage_profiles");
    expect(live.checkout).toHaveBeenCalledTimes(1);
  });
  for (const [name, Component] of [
    ["academic", Academic],
    ["technical", Technical],
  ] as const)
    it(`shows ${name} price and ordinary caught checkout failure inside the dialog`, async () => {
      render(<Component />);
      fireEvent.click(screen.getByRole("button", { name: "Continue" }));
      const dialog = await screen.findByRole("dialog");
      expect(dialog.textContent).toContain("309.00");
      expect(dialog.textContent).toContain(w.included);
      await submit();
      await expectVisibleError(dialog);
      expect(live.checkout).toHaveBeenCalledTimes(1);
    });
  it("reviews the exact child and curriculum for a Kids lifetime purchase", async () => {
    render(<CommercialPurchases area="kids" />);
    fireEvent.change(screen.getByRole("combobox", { name: w.curriculum }), {
      target: { value: "lab-kids" },
    });
    fireEvent.change(screen.getByRole("combobox", { name: w.child }), {
      target: { value: "55555555-5555-4555-8555-555555555501" },
    });
    fireEvent.click(within(purchaseArticle("lifetime")).getByRole("button", { name: w.buy }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("Lab curriculum");
    expect(dialog.textContent).toContain("Lab child");
    expect(dialog.textContent).toContain(w.lifetimePrice);
    await submit(w.buy);
    await expectVisibleError(dialog);
  });
  it("uses the same localized technical curriculum label in selection and summary", async () => {
    render(<CommercialPurchases area="technical" />);
    fireEvent.change(screen.getByRole("combobox", { name: w.curriculum }), {
      target: { value: "furniture" },
    });
    fireEvent.click(within(purchaseArticle("lifetime")).getByRole("button", { name: w.buy }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("Carpentry and furniture making");
    expect(dialog.textContent).not.toContain("Unlocalized placeholder");
  });
  for (const area of ["ai", "kids"] as const)
    it(`names the ${area === "kids" ? "family" : "account"} top-up wallet inside checkout`, async () => {
      render(<CommercialPurchases area={area} />);
      fireEvent.click(within(purchaseArticle("topup")).getByRole("button", { name: w.buy }));
      const dialog = await screen.findByRole("dialog");
      expect(dialog.textContent).toContain(area === "kids" ? w.familyAccount : w.account);
      expect(dialog.textContent).toContain(w.topupPrice);
    });
  it("makes unknown one-time failure visible while preserving the request ID on retry", async () => {
    render(<CommercialPurchases area="ai" />);
    fireEvent.click(within(purchaseArticle("topup")).getByRole("button", { name: w.buy }));
    const dialog = await screen.findByRole("dialog");
    await submit(w.buy);
    await expectVisibleError(dialog);
    await submit(w.buy);
    await waitFor(() => expect(live.checkout).toHaveBeenCalledTimes(2));
    expect(live.checkout.mock.calls[0][0].requestId).toBe(live.checkout.mock.calls[1][0].requestId);
  });
  it("preserves the existing explicit expired-request rotation contract", async () => {
    live.checkout
      .mockRejectedValueOnce(new BillingUnavailableError("COMMERCIAL_REQUEST_EXPIRED"))
      .mockRejectedValue(new Error("Unknown result"));
    render(<CommercialPurchases area="ai" />);
    fireEvent.click(within(purchaseArticle("topup")).getByRole("button", { name: w.buy }));
    const dialog = await screen.findByRole("dialog");
    await submit(w.buy);
    await expectVisibleError(dialog);
    await submit(w.buy);
    await waitFor(() => expect(live.checkout).toHaveBeenCalledTimes(2));
    expect(live.checkout.mock.calls[0][0].requestId).not.toBe(
      live.checkout.mock.calls[1][0].requestId,
    );
  });
});

describe("Checkout error belongs to selected purchase", () => {
  it("does not carry a failure between purchase types", async () => {
    render(<CommercialPurchases area="technical" />);
    fireEvent.change(screen.getByRole("combobox", { name: w.curriculum }), {
      target: { value: "furniture" },
    });
    fireEvent.click(within(purchaseArticle("topup")).getByRole("button", { name: w.buy }));
    let dialog = await screen.findByRole("dialog");
    await submit(w.buy);
    await expectVisibleError(dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: "Back to packages" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(within(purchaseArticle("lifetime")).getByRole("button", { name: w.buy }));
    dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByRole("alert")).toBeNull();
    expect(live.checkout).toHaveBeenCalledTimes(1);
  });
  for (const [name, Component] of [
    ["academic", Academic],
    ["technical", Technical],
  ] as const)
    it(`clears the prior ${name} error for another selected period`, async () => {
      render(<Component />);
      fireEvent.click(screen.getByRole("button", { name: "Continue" }));
      let dialog = await screen.findByRole("dialog");
      await submit();
      await expectVisibleError(dialog);
      fireEvent.click(within(dialog).getByRole("button", { name: "Back to packages" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      fireEvent.change(screen.getByRole("combobox", { name: "Duration" }), {
        target: { value: "year" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Continue" }));
      dialog = await screen.findByRole("dialog");
      expect(within(dialog).queryByRole("alert")).toBeNull();
      expect(dialog.textContent).toContain("3,090.00");
      expect(live.checkout).toHaveBeenCalledTimes(1);
    });
});

describe("Leaving card checkout", () => {
  const adult = "Continue with adult plan only";
  const bank = {
    code: "bank",
    enabled: true,
    currencies: ["EGP", "USD"],
    destination: "Synthetic destination",
    instructions: "Synthetic instructions",
  };
  beforeEach(() => {
    live.checkout.mockRejectedValue(new BillingUnavailableError("LIVE_UNAVAILABLE"));
    live.command.mockImplementation(async ({ data }) => {
      if (data.action !== "methods") throw new Error("Unexpected financial command");
      return [bank];
    });
  });

  async function simulateLiveResponse(status: number, body: string, reply?: Promise<void>) {
    const { resolveCheckoutUrl } = await vi.importActual<
      typeof import("@/lib/billing/checkout-client")
    >("@/lib/billing/checkout-client");
    const transport = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (input === "/api/billing/mode?intent=checkout" && !init?.method)
        return new Response(JSON.stringify({ mode: "live" }));
      if (input !== "/api/stripe-live/checkout" || init?.method !== "POST")
        throw new Error("Unexpected request");
      if (reply) await reply;
      if (status === 0) throw new TypeError("Synthetic offline");
      return new Response(body, { status });
    });
    live.checkout.mockImplementation((selection, test) =>
      resolveCheckoutUrl(selection, test, {
        fetch: transport,
        accessToken: async () => "synthetic-session",
      }),
    );
    return transport;
  }

  async function checkSwitch(container: HTMLElement, label: string) {
    const ui = within(container);
    await ui.findByRole("option", { name: "Bank transfer" });
    const select = ui.getByRole("combobox", { name: "Payment method" }) as HTMLSelectElement;
    const choose = (value: string) => fireEvent.change(select, { target: { value } });
    const pay = () => fireEvent.click(ui.getByRole("button", { name: label }));
    expect(select.value).toBe("stripe");
    pay();
    const first = (await ui.findByRole("alert")).textContent;
    expect(first).toBeTruthy();
    await waitFor(() => expect(select.disabled).toBe(false));
    const count = live.command.mock.calls.length;
    choose("stripe");
    expect(ui.getByRole("alert").textContent).toBe(first);
    choose("bank");
    expect(select.value).toBe("bank");
    expect(ui.queryByRole("alert")).toBeNull();
    choose("stripe");
    expect(select.value).toBe("stripe");
    expect(ui.queryByRole("alert")).toBeNull();
    expect(live.command).toHaveBeenCalledTimes(count);
    expect(live.checkout).toHaveBeenCalledTimes(1);
    pay();
    expect((await ui.findByRole("alert")).textContent).toBe(first);
    expect(live.checkout).toHaveBeenCalledTimes(2);
  }

  for (const [name, element, trigger, confirm] of [
    ["adult", <StripeCheckoutButtons plan="pro" variant="outline" />, "Pay monthly", adult],
    ["kids", <KidsCheckoutButtons market="EG" />, "Subscribe yearly", "Subscribe yearly"],
    ["academic", <Academic />, "Continue", "Continue"],
    ["technical", <Technical />, "Continue", "Continue"],
  ] as const) {
    it(`clears only the previous ${name} card attempt`, async () => {
      render(element);
      fireEvent.click(screen.getByRole("button", { name: trigger }));
      await checkSwitch(await screen.findByRole("dialog"), confirm);
    });
  }

  for (const kind of ["lifetime", "topup"] as const) {
    it(`clears the ${kind} card alert without rotating its request ID`, async () => {
      render(<CommercialPurchases area="technical" />);
      fireEvent.change(screen.getByRole("combobox", { name: w.curriculum }), {
        target: { value: "furniture" },
      });
      fireEvent.click(within(purchaseArticle(kind)).getByRole("button", { name: w.buy }));
      await checkSwitch(await screen.findByRole("dialog"), w.buy);
      expect(live.checkout.mock.calls[0][0].requestId).toBe(
        live.checkout.mock.calls[1][0].requestId,
      );
    });
  }

  it("clears the inline offer card alert without changing the selection", async () => {
    const { container } = render(<RedeemOffer />);
    await checkSwitch(container, "Continue");
    expect(live.checkout.mock.calls[1][0]).toEqual(live.checkout.mock.calls[0][0]);
  });

  describe("InstaPay default and delayed card handoff", () => {
    const instapay = { ...bank, code: "instapay", currencies: ["EGP"] };
    const commands = () => live.command.mock.calls.map(([input]) => input.data.action);
    function gate() {
      let release!: () => void;
      const pending = new Promise<void>((resolve) => {
        release = resolve;
      });
      return { pending, release };
    }

    async function openCheckout(Component: React.ComponentType) {
      const view = render(<Component />);
      fireEvent.click(screen.getByRole("button", { name: "Continue" }));
      const ui = within(await screen.findByRole("dialog"));
      const select = ui.getByRole("combobox") as HTMLSelectElement;
      const pay = ui.getByRole("button", { name: "Continue" }) as HTMLButtonElement;
      return { ui, select, pay, rerender: () => view.rerender(<Component />) };
    }

    for (const [name, Component] of [
      ["academic", Academic],
      ["technical", Technical],
    ] as const) {
      it(`blocks inventory retries during an explicit ${name} card request`, async () => {
        const reply = gate();
        const transport = await simulateLiveResponse(503, "{}", reply.pending);
        live.command
          .mockRejectedValueOnce(new Error("Synthetic inventory failure"))
          .mockResolvedValueOnce([instapay]);
        const { ui, select, pay } = await openCheckout(Component);
        const retry = (await ui.findByRole("button", { name: "Try again" })) as HTMLButtonElement;
        // A failed inventory keeps the manual default. Only an explicit choice starts a card.
        expect(select.value).toBe("instapay");
        expect(pay.disabled).toBe(true);
        pay.click();
        expect(live.checkout).not.toHaveBeenCalled();
        fireEvent.change(select, { target: { value: "stripe" } });
        expect(pay.disabled).toBe(false);
        fireEvent.click(pay);
        await waitFor(() => expect(transport).toHaveBeenCalledTimes(2));
        expect(retry.disabled).toBe(true);
        retry.click();
        expect(commands()).toEqual(["methods"]);
        expect(select.value).toBe("stripe");
        expect(select.disabled).toBe(true);
        await act(async () => reply.release());
        await ui.findByText("Billing unavailable");
        expect(retry.disabled).toBe(false);
        fireEvent.click(retry);
        await ui.findByRole("option", { name: "InstaPay" });
        expect(commands()).toEqual(["methods", "methods"]);
        expect(select.value).toBe("stripe");
        expect(ui.getByRole("alert").textContent).toBe("Billing unavailable");
        expect(live.checkout).toHaveBeenCalledTimes(1);
        expect(transport).toHaveBeenCalledTimes(2);
      });

      it(`keeps the ${name} fallback card until the response before refreshing on reopen`, async () => {
        const reply = gate();
        const transport = await simulateLiveResponse(503, "{}", reply.pending);
        live.command.mockResolvedValueOnce([]).mockResolvedValueOnce([instapay]);
        const { ui, select, pay } = await openCheckout(Component);
        await waitFor(() => expect(select.value).toBe("stripe"));
        expect(ui.queryByRole("button", { name: "Try again" })).toBeNull();
        const dialog = screen.getByRole("dialog");
        const close = ui.getByRole("button", { name: "Back to packages" }) as HTMLButtonElement;
        fireEvent.click(pay);
        await waitFor(() => expect(transport).toHaveBeenCalledTimes(2));
        expect(close.disabled).toBe(true);
        close.click();
        fireEvent.keyDown(dialog, { key: "Escape" });
        fireEvent.pointerDown(document.body, { button: 0, pointerType: "mouse" });
        expect(screen.getByRole("dialog")).toBe(dialog);
        expect(select.disabled).toBe(true);
        expect(select.value).toBe("stripe");
        expect(commands()).toEqual(["methods"]);
        await act(async () => reply.release());
        expect((await ui.findByRole("alert")).textContent).toBe("Billing unavailable");
        expect(close.disabled).toBe(false);
        fireEvent.click(close);
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
        fireEvent.click(screen.getByRole("button", { name: "Continue" }));
        const next = within(await screen.findByRole("dialog"));
        await next.findByRole("option", { name: "InstaPay" });
        await waitFor(() => expect(next.queryByRole("alert")).toBeNull());
        expect((next.getByRole("combobox") as HTMLSelectElement).value).toBe("instapay");
        expect(commands()).toEqual(["methods", "methods"]);
        expect(live.checkout).toHaveBeenCalledTimes(1);
        expect(transport).toHaveBeenCalledTimes(2);
      });
    }

    for (const product of ["academic", "technical", "question_topup", "core"] as const) {
      it(`accepts only one ${product} card attempt from two clicks before rendering`, async () => {
        const reply = gate();
        const transport = await simulateLiveResponse(503, "{}", reply.pending);
        let pay: HTMLButtonElement;
        if (product === "core") {
          render(<RedeemOffer />);
          await screen.findByRole("option", { name: "Bank transfer" });
          pay = screen.getByRole("button", { name: "Continue" }) as HTMLButtonElement;
        } else if (product === "question_topup") {
          render(<CommercialPurchases area="ai" />);
          fireEvent.click(within(purchaseArticle("topup")).getByRole("button", { name: w.buy }));
          const ui = within(await screen.findByRole("dialog"));
          await ui.findByRole("option", { name: "Bank transfer" });
          pay = ui.getByRole("button", { name: w.buy }) as HTMLButtonElement;
        } else {
          const page = await openCheckout(product === "academic" ? Academic : Technical);
          await page.ui.findByRole("option", { name: "Bank transfer" });
          expect(page.select.value).toBe("stripe");
          pay = page.pay;
        }
        // Both native events must reach an enabled button in the same synchronous act.
        const enabledAtClick: boolean[] = [];
        pay.addEventListener("click", () => enabledAtClick.push(!pay.matches(":disabled")));
        act(() => {
          pay.click();
          pay.click();
        });
        expect(enabledAtClick).toEqual([true, true]);
        expect(live.checkout).toHaveBeenCalledTimes(1);
        expect(live.checkout.mock.calls[0][0]).toMatchObject({ product, marketCode: "EG" });
        expect(live.session).not.toHaveBeenCalled();
        expect(live.rpc).not.toHaveBeenCalled();
        await waitFor(() => expect(transport).toHaveBeenCalledTimes(2));
        expect(pay.disabled).toBe(true);
        const request = transport.mock.calls[1][1]!;
        expect(request.method).toBe("POST");
        expect(JSON.parse(String(request.body))).toEqual(live.checkout.mock.calls[0][0]);
        await act(async () => reply.release());
        const message = product === "question_topup" ? w.unavailable : "Billing unavailable";
        expect((await screen.findByRole("alert")).textContent).toBe(message);
        expect(pay.disabled).toBe(false);
        expect(live.checkout).toHaveBeenCalledTimes(1);
        expect(transport.mock.calls.map(([path]) => path)).toEqual([
          "/api/billing/mode?intent=checkout",
          "/api/stripe-live/checkout",
        ]);
        expect(live.invoke).not.toHaveBeenCalled();
        expect(commands()).toEqual(["methods"]);
      });
    }

    for (const [name, Component] of [
      ["academic", Academic],
      ["technical", Technical],
    ] as const) {
      it(`blocks a ${name} default submission until the manual inventory resolves`, async () => {
        const inventory = gate();
        live.command.mockReturnValueOnce(inventory.pending.then(() => [instapay]));
        const { ui, select, pay } = await openCheckout(Component);
        expect(ui.getByText("Loading payment methods…")).toBeTruthy();
        expect(select.value).toBe("instapay");
        const quote = ui.getByRole("button", { name: "Review price" }) as HTMLButtonElement;
        expect(quote.disabled).toBe(true);
        expect(pay.disabled).toBe(true);
        fireEvent.click(quote);
        fireEvent.click(pay);
        expect(commands()).toEqual(["methods"]);
        expect(live.checkout).not.toHaveBeenCalled();
        await act(async () => inventory.release());
        expect(select.value).toBe("instapay");
        expect(quote.disabled).toBe(false);
        expect(pay.disabled).toBe(true);
        expect(commands()).toEqual(["methods"]);
        expect(live.checkout).not.toHaveBeenCalled();
      });
    }

    for (const [status, body] of [
      [503, '{"error":"STRIPE_LIVE_CHECKOUT_DISABLED"}'],
      [401, "{}"],
      [403, "{}"],
    ] as const) {
      for (const first of ["inventory", "response"]) {
        it(`retains the explicit card and its ${status} error with ${first} first`, async () => {
          const inventory = gate();
          const reply = gate();
          live.command.mockReturnValueOnce(inventory.pending.then(() => [instapay]));
          const transport = await simulateLiveResponse(status, body, reply.pending);
          const { ui, select, pay, rerender } = await openCheckout(Academic);
          expect(ui.getByText("Loading payment methods…")).toBeTruthy();
          fireEvent.change(select, { target: { value: "stripe" } });
          expect(select.value).toBe("stripe");
          expect(pay.disabled).toBe(false);
          fireEvent.click(pay);
          await waitFor(() => expect(transport).toHaveBeenCalledTimes(2));
          if (first === "inventory") {
            await act(async () => inventory.release());
            expect(ui.getByRole("option", { name: "InstaPay" })).toBeTruthy();
            expect(ui.queryByRole("alert")).toBeNull();
            expect(select.value).toBe("stripe");
            expect(select.disabled).toBe(true);
            await act(async () => reply.release());
          } else {
            await act(async () => reply.release());
            expect((await ui.findByRole("alert")).textContent).toBe("Billing unavailable");
            expect(ui.getByText("Loading payment methods…")).toBeTruthy();
            await act(async () => inventory.release());
          }
          expect((await ui.findByRole("alert")).textContent).toBe("Billing unavailable");
          expect(select.value).toBe("stripe");
          expect(select.disabled).toBe(false);
          fireEvent.change(select, { target: { value: "instapay" } });
          expect(select.value).toBe("instapay");
          rerender();
          if (status === 503) expect(ui.queryByRole("alert")).toBeNull();
          else expect(ui.getByRole("alert").textContent).toBe("Billing unavailable");
          expect(commands()).toEqual(["methods"]);
          expect(pay.disabled).toBe(true);
          live.command.mockResolvedValueOnce({
            original_minor: 30900,
            final_minor: 30900,
            currency: "EGP",
          });
          fireEvent.click(ui.getByRole("button", { name: "Review price" }));
          expect(ui.queryByRole("alert")).toBeNull();
          await waitFor(() => expect(pay.disabled).toBe(false));
          live.command.mockResolvedValueOnce({
            id: "synthetic-manual",
            reference: "LAB-INSTAPAY",
            final_minor: 30900,
            currency: "EGP",
            expires_at: "2035-01-01T00:00:00Z",
            review_status: "pending",
            instructions_snapshot: instapay,
          });
          fireEvent.click(pay);
          await ui.findByText("LAB-INSTAPAY");
          expect(ui.queryByRole("alert")).toBeNull();
          expect(commands()).toEqual(["methods", "quote", "create_order"]);
          expect(live.command.mock.calls[2][0].data.data).toMatchObject({
            method: "instapay",
            package: "academic",
            market: "EG",
            billing_interval: "month",
          });
          expect(live.checkout).toHaveBeenCalledTimes(1);
          expect(transport.mock.calls.map(([path]) => path)).toEqual([
            "/api/billing/mode?intent=checkout",
            "/api/stripe-live/checkout",
          ]);
        });
      }
    }

    it("keeps the card failure separate from a later inventory error and retry", async () => {
      const inventory = gate();
      live.command.mockReturnValueOnce(
        inventory.pending.then(() => {
          throw new Error("Synthetic inventory failure");
        }),
      );
      const { ui, select, pay } = await openCheckout(Technical);
      fireEvent.change(select, { target: { value: "stripe" } });
      fireEvent.click(pay);
      await ui.findByText("Billing unavailable");
      expect(ui.getByText("Loading payment methods…")).toBeTruthy();
      await act(async () => inventory.release());
      expect(ui.getAllByRole("alert")).toHaveLength(2);
      expect(ui.getByText("Billing unavailable")).toBeTruthy();
      live.command.mockResolvedValueOnce([instapay]);
      fireEvent.click(ui.getByRole("button", { name: "Try again" }));
      await ui.findByRole("option", { name: "InstaPay" });
      expect(ui.getByRole("alert").textContent).toBe("Billing unavailable");
      expect(select.value).toBe("stripe");
      expect(commands()).toEqual(["methods", "methods"]);
      expect(live.checkout).toHaveBeenCalledTimes(1);
    });

    async function verifyLockedCheckout(success: boolean) {
      const reply = gate();
      const destination = "https://checkout.stripe.com/c/synthetic-academic";
      const assign = vi.fn();
      const deny = vi.fn(() => {
        throw new Error("Unexpected outbound request or window");
      });
      vi.stubGlobal("fetch", deny);
      vi.stubGlobal("open", deny);
      vi.stubGlobal("XMLHttpRequest", deny);
      live.command.mockResolvedValueOnce([instapay]);
      const transport = await simulateLiveResponse(
        success ? 200 : 503,
        success
          ? JSON.stringify({ url: destination })
          : '{"error":"STRIPE_LIVE_CHECKOUT_DISABLED"}',
        reply.pending,
      );
      const expected = {
        product: "academic",
        academicAssistant: false,
        billingInterval: "month",
        marketCode: "EG",
        locale: "en",
      };
      function expectSingleCardRequest() {
        expect(deny).not.toHaveBeenCalled();
        expect(live.invoke).not.toHaveBeenCalled();
        expect(live.rpc).not.toHaveBeenCalled();
        expect(commands()).toEqual(["methods"]);
        expect(live.checkout).toHaveBeenCalledTimes(1);
        expect(live.checkout.mock.calls[0][0]).toEqual(expected);
        expect(transport.mock.calls.map(([url, init]) => [url, init?.method ?? "GET"])).toEqual([
          ["/api/billing/mode?intent=checkout", "GET"],
          ["/api/stripe-live/checkout", "POST"],
        ]);
        const request = transport.mock.calls[1][1]!;
        expect(JSON.parse(String(request.body))).toEqual(expected);
        expect(request.headers).toEqual({
          "Content-Type": "application/json",
          Authorization: "Bearer synthetic-session",
        });
      }
      const { ui, select, pay } = await openCheckout(Academic);
      const manual = await ui.findByRole("option", { name: "InstaPay" });
      expect(select.value).toBe("instapay");
      fireEvent.change(select, { target: { value: "stripe" } });
      expect(pay.disabled).toBe(false);
      select.focus();
      expect(document.activeElement).toBe(select);
      pay.focus();
      expect(document.activeElement).toBe(pay);
      // The real resolver validates the origin. Never navigate the test window.
      vi.stubGlobal(
        "window",
        new Proxy(window, {
          get(target, property) {
            if (property === "location") return { assign };
            return Reflect.get(target, property, target);
          },
        }),
      );
      fireEvent.click(pay);
      await waitFor(() => expect(transport).toHaveBeenCalledTimes(2));
      expectSingleCardRequest();
      expect(assign).not.toHaveBeenCalled();
      expect(pay.disabled).toBe(true);
      expect(select.disabled).toBe(true);
      fireEvent.mouseDown(select);
      fireEvent.click(manual);
      fireEvent.mouseUp(select);
      expect(select.value).toBe("stripe");
      // jsdom ignores blur() on a disabled select. Start from a known focus target.
      const dialog = screen.getByRole("dialog");
      dialog.focus();
      expect(document.activeElement).toBe(dialog);
      select.focus();
      expect(document.activeElement).not.toBe(select);
      expect(document.activeElement).toBe(dialog);
      fireEvent.keyDown(select, { key: "ArrowDown" });
      fireEvent.keyDown(select, { key: "Enter" });
      expect(select.value).toBe("stripe");
      // jsdom does not perform native option selection. Also exercise the change guard.
      fireEvent.change(select, { target: { value: "instapay" } });
      expect(select.value).toBe("stripe");
      pay.click();
      expectSingleCardRequest();
      expect(select.disabled).toBe(true);
      expect(pay.disabled).toBe(true);
      expect(assign).not.toHaveBeenCalled();
      expect(ui.queryByRole("alert")).toBeNull();
      await act(async () => reply.release());
      expectSingleCardRequest();
      if (success) {
        expect(assign).toHaveBeenCalledTimes(1);
        expect(assign).toHaveBeenCalledWith(destination);
        expect(ui.queryByRole("alert")).toBeNull();
        expect(select.value).toBe("stripe");
        return;
      }
      expect(assign).not.toHaveBeenCalled();
      expect((await ui.findByRole("alert")).textContent).toBe("Billing unavailable");
      expect(select.value).toBe("stripe");
      expect(select.disabled).toBe(false);
      expect(pay.disabled).toBe(false);
      select.focus();
      expect(document.activeElement).toBe(select);
      expect(commands()).toEqual(["methods"]);
      expect(live.checkout).toHaveBeenCalledTimes(1);
      expect(transport.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
      fireEvent.change(select, { target: { value: "instapay" } });
      expect(select.value).toBe("instapay");
      expect(ui.queryByRole("alert")).toBeNull();
      expectSingleCardRequest();
    }

    afterEach(() => {
      vi.unstubAllGlobals();
    });
    it("locks the selected card against mouse, keyboard and duplicate submission", async () => {
      await verifyLockedCheckout(false);
    });
    it("hands off exactly one unchanged card request on success after a second click", async () => {
      await verifyLockedCheckout(true);
    });
  });

  it("rotates the expired commercial request once on retry after a round trip to bank", async () => {
    const transport = await simulateLiveResponse(409, '{"error":"COMMERCIAL_REQUEST_EXPIRED"}');
    render(<CommercialPurchases area="ai" />);
    fireEvent.click(within(purchaseArticle("topup")).getByRole("button", { name: w.buy }));
    await checkSwitch(await screen.findByRole("dialog"), w.buy);
    const [first, second] = live.checkout.mock.calls.map(([request]) => request.requestId);
    expect(first).toBeTruthy();
    expect(second).toBeTruthy();
    expect(second).not.toBe(first);
    expect(transport.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(2);
    expect(live.command).toHaveBeenCalledTimes(1);
  });

  for (const [name, Component] of [
    ["academic", Academic],
    ["technical", Technical],
  ] as const) {
    it(`clears the ${name} card failure only when the inventory restores InstaPay`, async () => {
      live.command.mockResolvedValueOnce([]).mockResolvedValueOnce([{ ...bank, code: "instapay" }]);
      render(<Component />);
      const open = async () => {
        fireEvent.click(screen.getByRole("button", { name: "Continue" }));
        return within(await screen.findByRole("dialog"));
      };
      const first = await open();
      await waitFor(() =>
        expect((first.getByRole("combobox") as HTMLSelectElement).value).toBe("stripe"),
      );
      await submit();
      expect((await first.findByRole("alert")).textContent).toBe("Billing unavailable");
      fireEvent.click(first.getByRole("button", { name: "Back to packages" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      const next = await open();
      await waitFor(() => {
        const option = next.getByRole("option", { name: "InstaPay" }) as HTMLOptionElement;
        expect(option.disabled).toBe(false);
        expect(next.queryByRole("alert")).toBeNull();
      });
      expect((next.getByRole("combobox") as HTMLSelectElement).value).toBe("instapay");
      expect(live.checkout).toHaveBeenCalledTimes(1);
      expect(live.command.mock.calls.map(([input]) => input.data.action)).toEqual([
        "methods",
        "methods",
      ]);
    });
  }

  for (const [status, body, general] of [
    [400, "{}", true],
    [401, "{}", true],
    [403, "{}", true],
    [409, "{}", true],
    [409, "<html>synthetic server text</html>", true],
    [422, "{}", true],
    [429, "{}", true],
    [503, "{}", false],
    [0, "offline", false],
    [503, '{"error":"LIVE_PRICE_MISMATCH"}', true],
    [400, '{"error":"synthetic server text"}', true],
    [401, '{"error":"synthetic server text"}', true],
    [403, '{"error":"synthetic server text"}', true],
    [409, '{"error":"synthetic server text"}', true],
    [503, '{"error":"synthetic server text"}', false],
    [503, '{"error":"UNKNOWN_SERVER_CODE"}', true],
  ] as const) {
    it(`retires the prior error for a fresh bank quote and order after ${status} ${body}`, async () => {
      const transport = await simulateLiveResponse(status, body);
      render(<StripeCheckoutButtons plan="pro" variant="outline" />);
      fireEvent.click(screen.getByRole("button", { name: "Pay monthly" }));
      const ui = within(await screen.findByRole("dialog"));
      await ui.findByRole("option", { name: "Bank transfer" });
      await submit(adult);
      expect((await ui.findByRole("alert")).textContent).toBe("Billing unavailable");
      expect(screen.queryByText(/synthetic server text/)).toBeNull();
      const select = ui.getByRole("combobox") as HTMLSelectElement;
      await waitFor(() => expect(select.disabled).toBe(false));
      fireEvent.change(select, { target: { value: "bank" } });
      expect(select.value).toBe("bank");
      const pay = ui.getByRole("button", { name: adult }) as HTMLButtonElement;
      expect(pay.disabled).toBe(true);
      fireEvent.click(pay);
      expect(!!ui.queryByRole("alert")).toBe(general);
      expect(live.command).toHaveBeenCalledTimes(1);
      live.command.mockResolvedValueOnce({
        original_minor: 699,
        final_minor: 699,
        currency: "USD",
        live_stripe_available: false,
      });
      fireEvent.click(ui.getByRole("button", { name: "Review price" }));
      expect(ui.queryByRole("alert")).toBeNull();
      await waitFor(() => expect(pay.disabled).toBe(false));
      expect(ui.queryByRole("alert")).toBeNull();
      live.command.mockResolvedValueOnce({
        id: "synthetic-order",
        reference: "LAB-BANK",
        final_minor: 699,
        currency: "USD",
        expires_at: "2035-01-01T00:00:00Z",
        review_status: "pending",
        instructions_snapshot: bank,
      });
      fireEvent.click(pay);
      await ui.findByText("LAB-BANK");
      expect(ui.getByText(bank.instructions)).toBeTruthy();
      expect(ui.queryByRole("alert")).toBeNull();
      expect(live.command.mock.calls.map(([input]) => input.data.action)).toEqual([
        "methods",
        "quote",
        "create_order",
      ]);
      expect(live.command.mock.calls[2][0].data.data).toMatchObject({
        method: "bank",
        market: "INTL",
        package: "pro",
        billing_interval: "month",
      });
      expect(transport).toHaveBeenCalledTimes(2);
      expect(live.checkout).toHaveBeenCalledTimes(1);
    });
  }

  it("replaces a general failure with the new quote error and permits retry", async () => {
    await simulateLiveResponse(409, "{}");
    render(<StripeCheckoutButtons plan="pro" variant="outline" />);
    fireEvent.click(screen.getByRole("button", { name: "Pay monthly" }));
    const ui = within(await screen.findByRole("dialog"));
    await ui.findByRole("option", { name: "Bank transfer" });
    await submit(adult);
    await ui.findByRole("alert");
    fireEvent.change(ui.getByRole("combobox"), { target: { value: "bank" } });
    expect(ui.getByRole("alert").textContent).toBe("Billing unavailable");
    const review = ui.getByRole("button", { name: "Review price" });
    const pay = ui.getByRole("button", { name: adult }) as HTMLButtonElement;
    live.command.mockRejectedValueOnce(new Error("COMMERCE_PRICE_CHANGED"));
    fireEvent.click(review);
    expect((await ui.findByRole("alert")).textContent).toBe(adminOfferCopy("en").priceChanged);
    expect(pay.disabled).toBe(true);
    live.command.mockResolvedValueOnce({ original_minor: 699, final_minor: 699, currency: "USD" });
    fireEvent.click(review);
    await waitFor(() => expect(pay.disabled).toBe(false));
    expect(ui.queryByRole("alert")).toBeNull();
    expect(live.command.mock.calls.map(([input]) => input.data.action)).toEqual([
      "methods",
      "quote",
      "quote",
    ]);
    expect(live.checkout).toHaveBeenCalledTimes(1);
  });

  it("retires a failed card attempt when a complimentary quote succeeds without switching", async () => {
    render(<StripeCheckoutButtons plan="pro" variant="outline" />);
    fireEvent.click(screen.getByRole("button", { name: "Pay monthly" }));
    const ui = within(await screen.findByRole("dialog"));
    await ui.findByRole("option", { name: "Bank transfer" });
    await submit(adult);
    await ui.findByRole("alert");
    fireEvent.change(ui.getByRole("textbox", { name: "Offer code (optional)" }), {
      target: { value: "LABFREE" },
    });
    expect(ui.getByRole("alert").textContent).toBe("Billing unavailable");
    const pay = ui.getByRole("button", { name: adult }) as HTMLButtonElement;
    expect(pay.disabled).toBe(true);
    live.command.mockResolvedValueOnce({
      original_minor: 699,
      final_minor: 0,
      currency: "USD",
      offer_kind: "complimentary",
      live_stripe_available: false,
    });
    fireEvent.click(ui.getByRole("button", { name: "Review price" }));
    await waitFor(() => expect(pay.disabled).toBe(false));
    expect(ui.queryByRole("alert")).toBeNull();
    expect((ui.getByRole("combobox") as HTMLSelectElement).value).toBe("stripe");
    live.command.mockResolvedValueOnce({
      id: "synthetic-free",
      reference: "LAB-FREE",
      final_minor: 0,
      currency: "USD",
      review_status: "confirmed",
    });
    fireEvent.click(pay);
    await ui.findByText("LAB-FREE");
    expect(screen.getByRole("dialog").textContent).toContain(commerceCopy("en").confirmed);
    expect(ui.queryByRole("alert")).toBeNull();
    expect(live.command.mock.calls.map(([input]) => input.data.action)).toEqual([
      "methods",
      "quote",
      "create_order",
    ]);
    expect(live.command.mock.calls[2][0].data.data).toMatchObject({
      method: "admin",
      code: "LABFREE",
    });
    expect(live.checkout).toHaveBeenCalledTimes(1);
  });

  it("clears a coded card failure while retaining the offer for a new manual quote", async () => {
    render(<StripeCheckoutButtons plan="pro" variant="outline" />);
    fireEvent.click(screen.getByRole("button", { name: "Pay monthly" }));
    const ui = within(await screen.findByRole("dialog"));
    await ui.findByRole("option", { name: "Bank transfer" });
    const field = ui.getByRole("textbox", { name: "Offer code (optional)" }) as HTMLInputElement;
    fireEvent.change(field, { target: { value: "LABCODE" } });
    live.command.mockResolvedValueOnce({
      original_minor: 699,
      final_minor: 600,
      currency: "USD",
      offer_kind: "discount",
      live_stripe_available: true,
    });
    fireEvent.click(ui.getByRole("button", { name: "Review price" }));
    const button = ui.getByRole("button", { name: adult }) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(false));
    fireEvent.click(button);
    expect((await ui.findByRole("alert")).textContent).toBe("Billing unavailable");
    const select = ui.getByRole("combobox") as HTMLSelectElement;
    await waitFor(() => expect(select.disabled).toBe(false));
    fireEvent.change(select, { target: { value: "bank" } });
    expect(select.value).toBe("bank");
    expect(field.value).toBe("LABCODE");
    expect(ui.queryByRole("alert")).toBeNull();
    expect(button.disabled).toBe(true);
    expect(live.checkout).toHaveBeenCalledTimes(1);
    expect(live.checkout.mock.calls[0][0].offer.code).toBe("LABCODE");
    expect(live.command.mock.calls.map(([input]) => input.data.action)).toEqual([
      "methods",
      "quote",
    ]);
  });

  for (const failure of ["session", "parent access", "UNAUTHORIZED", "LIVE_PRICE_MISMATCH"]) {
    it(`keeps a general ${failure} error after choosing a transfer`, async () => {
      const kids = failure === "parent access";
      if (kids) live.rpc.mockResolvedValue({ error: new Error("Access check failed") });
      else if (failure === "session") live.session.mockRejectedValue(new Error("Session failed"));
      else live.checkout.mockRejectedValue(new BillingUnavailableError(failure));
      render(
        kids ? (
          <KidsCheckoutButtons market="EG" />
        ) : (
          <StripeCheckoutButtons plan="pro" variant="outline" />
        ),
      );
      const name = kids ? "Subscribe monthly" : "Pay monthly";
      fireEvent.click(screen.getByRole("button", { name }));
      const ui = within(await screen.findByRole("dialog"));
      await ui.findByRole("option", { name: "Bank transfer" });
      await submit(kids ? name : adult);
      const alert = (await ui.findByRole("alert")).textContent;
      const select = ui.getByRole("combobox") as HTMLSelectElement;
      await waitFor(() => expect(select.disabled).toBe(false));
      fireEvent.change(select, { target: { value: "bank" } });
      expect(select.value).toBe("bank");
      expect(ui.getByRole("alert").textContent).toBe(alert);
      expect(live.checkout).toHaveBeenCalledTimes(kids || failure === "session" ? 0 : 1);
    });
  }
});
