// @vitest-environment node
import "./connected-month-dom";
import { readFileSync } from "node:fs";
import { offerCopy } from "./offer-copy";
import { purchasePauseCopy } from "@/components/commerce/purchase-pause-copy";
import type { ComponentType, ReactNode } from "react";
import { focusManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { LocaleProvider } from "@/lib/locale/locale-context";
import { getUiString } from "@/lib/locale/ui-strings";
import { getKidsCheckoutCopy } from "@/lib/kids/checkout-copy";
import { PlanPrices } from "@/components/site/PlanPrices";
import { StripeCheckoutButtons } from "@/components/billing/StripeCheckoutButtons";
import { Route as PricingRoute } from "@/routes/pricing";
import { Route as PaymentsRoute } from "@/routes/payments";
import { resolveObjectURL } from "node:buffer";
import type { Entitlement, Order, Quote } from "./contracts";
import { commerceCopy, formatAmount } from "./copy";
import { openMonth, type MonthLab } from "./connected-month-fixture";
import { verifyAfter, verifyBefore, verifyPausedMonth } from "./connected-month-access";

const transport = vi.hoisted(() => ({
  firstRelease: false,
  paused: false,
  priceError: false,
  user: "",
  search: {} as Record<string, string>,
  failures: [] as unknown[],
  rpc: vi.fn(),
  receipt: vi.fn(),
  bucket: vi.fn(),
  blocked: vi.fn(() => {
    throw new Error("Unexpected external operation");
  }),
}));

// This sale switch exists only in this isolated test module.
vi.mock("@/lib/commerce/purchase-policy", () => ({
  get PAID_PURCHASES_PAUSED() {
    return transport.paused || transport.firstRelease;
  },
  get PRO_MONTH_INSTAPAY_OPEN() {
    return transport.firstRelease;
  },
}));
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user: transport.user ? { id: transport.user } : null, loading: false }),
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/lib/auth-route-guard", () => ({
  requireAuthBeforeLoad: transport.blocked,
  AuthSessionGate: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { getSession: transport.blocked }, rpc: transport.blocked },
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { rpc: transport.receipt, storage: { from: transport.bucket } },
}));
vi.mock("@/lib/mail-dispatch.server", () => ({ dispatchImmediateMail: async () => ({}) }));
vi.mock("@/lib/billing/checkout-client", () => ({
  resolveCheckoutUrl: transport.blocked,
  loadCommercialPurchaseOptions: async () => ({ children: [], curricula: [] }),
}));
vi.mock("@/lib/commerce/access-notice.functions", () => ({
  accessNoticeCommand: async ({ data }: { data: { action: string } }) =>
    data.action === "preferences" ? { opted_in: false } : transport.blocked(),
}));
// The page consumes a server projection. The public wire remains forbidden in this test.
vi.mock("@/lib/commerce/catalog/package-public-prices.functions", () => ({
  readPublicPrices: transport.blocked,
}));
vi.mock("@/lib/commerce/catalog/package-public-prices", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./catalog/package-public-prices")>()),
  get PUBLIC_PACKAGES_ENABLED() {
    return transport.firstRelease;
  },
}));
vi.mock("@/lib/locale/resolve-route-head-locale", () => ({
  resolveRouteHeadLocale: () => "ar-EG",
}));
vi.mock("@/lib/course-system/intake/client", () => ({ curriculumCatalogue: async () => [] }));
vi.mock("@/components/site/Navbar", () => ({ Navbar: () => null }));
vi.mock("@/components/site/Footer", () => ({ Footer: () => null }));
vi.mock("@/components/dashboard/Sidebar", () => ({ Sidebar: () => null }));

// Keep commerce.functions.ts, including parseCommand, receipt validation,
// hashing and the registration-before-storage sequence. Replace only the wire.
vi.mock("@tanstack/react-start", () => ({
  useServerFn: (fn: unknown) => fn,
  // Route metadata can register a reader. Never run an SSR loader in this test.
  createIsomorphicFn: () => ({
    server: () => ({ client: () => transport.blocked }),
  }),
  createServerFn: () => ({
    middleware: () => ({
      validator: (parse: (value: unknown) => unknown) => ({
        handler:
          (handle: (request: unknown) => Promise<unknown>) =>
          async ({ data }: { data: unknown }) => {
            try {
              return await handle({
                data: parse(data),
                context: { userId: transport.user, supabase: { rpc: transport.rpc } },
              });
            } catch (error) {
              // The UI translates service failures. Preserve the original cause for Vitest.
              transport.failures.push(error);
              throw error;
            }
          },
      }),
    }),
  }),
}));

type LinkProps = { children: ReactNode; to: string; search?: Record<string, string> };
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: object) => ({
    options,
    useSearch: () => transport.search,
    useLoaderData: () =>
      transport.priceError
        ? null
        : transport.firstRelease
          ? [
              {
                name: "Family sample",
                description: "Additional offer",
                lines: ["kids"],
                courses: [],
                prices: [{ market: "EG", currency: "EGP", term: "month", amountMinor: 1900 }],
                rights: { videos: true, reviews: false, monthlyQuestions: 0 },
              },
            ]
          : [],
  }),
  useRouterState: () => undefined,
  useNavigate: () => transport.blocked,
  redirect: transport.blocked,
  isRedirect: () => false,
  Link: ({ to, search, children }: LinkProps) => (
    <a href={to + (search ? "?" + new URLSearchParams(search) : "")}>{children}</a>
  ),
}));

const Pricing = PricingRoute.options.component as ComponentType;
const Payments = PaymentsRoute.options.component as ComponentType;
type Fields = Record<string, unknown>;
type List = { orders: Order[]; entitlements: Entitlement[] };
const locale = "ar-EG";
const w = commerceCopy(locale);
const syntheticPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

function connect(lab: MonthLab) {
  transport.user = lab.user;
  transport.search = {};
  transport.failures.length = 0;
  // React Query can issue several reads at once. The fixture has one database
  // connection and uses a transaction-local role and savepoint for each call.
  let idle: Promise<void> = Promise.resolve();
  function enqueue<T>(work: () => Promise<T>) {
    const result = idle.then(work);
    idle = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
  const files = new Map<string, Uint8Array>();
  const replies: { action: string; data: Fields; result: unknown }[] = [];
  transport.rpc.mockImplementation(async (rpc, { p_action, p_data }) => {
    if (rpc !== "commerce_command") return transport.blocked();
    const result = await enqueue(() => lab.command(p_action, p_data));
    replies.push({ action: p_action, data: p_data, result });
    return { data: result, error: null };
  });
  transport.receipt.mockImplementation(async (rpc, { p_actor, p_action, p_data }) => {
    if (rpc !== "commerce_receipt" || p_actor !== lab.user) return transport.blocked();
    return { data: await enqueue(() => lab.receipt(p_action, p_data)), error: null };
  });
  transport.bucket.mockImplementation((name) => {
    if (name !== "commerce-receipts") return transport.blocked();
    return {
      async upload(
        path: string,
        bytes: Uint8Array,
        options: { upsert: boolean; contentType: string },
      ) {
        if (files.has(path) || options.upsert !== false || options.contentType !== "image/png") {
          return transport.blocked();
        }
        files.set(path, bytes.slice());
        return { error: null };
      },
      async download(path: string) {
        const bytes = files.get(path);
        if (!bytes) return transport.blocked();
        return { data: { type: "image/png", arrayBuffer: async () => bytes.slice().buffer } };
      },
    };
  });
  return { files, replies, settle: () => idle };
}

function mount(Page: ComponentType, client: QueryClient) {
  return render(
    <QueryClientProvider client={client}>
      <LocaleProvider initialLocale={locale} effectiveLocale={locale}>
        <Page />
      </LocaleProvider>
    </QueryClientProvider>,
  );
}

const compact = (text: string) => text.replace(/[\s\u200e\u200f\u061c]/g, "");
const cairoDay = (iso: string) =>
  new Date(iso).toLocaleDateString(locale, { timeZone: "Africa/Cairo" });

function receiptFile() {
  const file = new window.File([Uint8Array.from(syntheticPng)], "transfer.png", {
    type: "image/png",
  });
  // jsdom versions without File.arrayBuffer still expose the same bytes to FileReader.
  if (typeof file.arrayBuffer !== "function") {
    Object.defineProperty(file, "arrayBuffer", {
      value: () =>
        new Promise<ArrayBuffer>((resolve, reject) => {
          const reader = new window.FileReader();
          reader.onerror = () => reject(reader.error);
          reader.onload = () => resolve(reader.result as ArrayBuffer);
          reader.readAsArrayBuffer(file);
        }),
    });
  }
  return file;
}

it("keeps free code redemption reachable from pricing without opening paid checkout", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  const s = offerCopy(locale);
  const activate = purchasePauseCopy(locale).activate;
  const selection = { package: "pro_plus", market: "INTL", billing_interval: "year" };
  transport.user = "student";
  transport.paused = true;
  const calls: string[] = [];
  transport.rpc.mockImplementation(async (rpc, { p_action, p_data }) => {
    if (rpc !== "commerce_command") return transport.blocked();
    if (p_action === "my_mail_preferences") return { data: { marketing_opt_out: false } };
    calls.push(p_action);
    if (p_action === "my_list") return { data: { orders: [], entitlements: [] } };
    if (p_action === "quote") {
      if (p_data.code === "INVALID") return { error: { message: "COMMERCE_OFFER_INELIGIBLE" } };
      const free = p_data.code === "FREE";
      return {
        data: {
          original_minor: 10000,
          final_minor: free ? 0 : 9000,
          currency: "USD",
          offer_kind: free ? "complimentary" : "percent",
          live_stripe_available: false,
        },
      };
    }
    if (p_action === "create_order" && p_data.method === "admin") {
      return {
        data: {
          id: "00000000-0000-4000-8000-000000000042",
          reference: "LAB-FREE",
          review_status: "confirmed",
          final_minor: 0,
          currency: "USD",
        },
      };
    }
    return transport.blocked();
  });
  try {
    const page = mount(Pricing, client);
    const link = page.getByRole("link", { name: getUiString(locale, "pricing.cta.redeem") });
    const target = new URL(link.getAttribute("href")!, window.location.origin);
    expect(target.pathname).toBe("/payments");
    transport.search = Object.fromEntries(target.searchParams);
    expect(transport.search).toEqual({ locale });
    page.unmount();
    const orders = mount(Payments, client);
    const section = orders.getByRole("heading", { name: s.code }).closest("section")!;
    const form = within(section);
    const choose = (label: string, value: string) =>
      fireEvent.change(form.getByLabelText(label), { target: { value } });
    choose(w.package, selection.package);
    choose(s.market, selection.market);
    choose(w.interval, selection.billing_interval);
    const review = (code: string) => {
      choose(s.code, code);
      fireEvent.click(form.getByRole("button", { name: w.quote }));
    };
    review("INVALID");
    expect(await form.findByRole("alert")).toHaveTextContent(s.invalidOffer);
    expect(form.queryByRole("button", { name: activate })).toBeNull();
    review("PARTIAL");
    await waitFor(() =>
      expect(compact(section.textContent ?? "")).toContain(
        compact(formatAmount(9000, "USD", locale)),
      ),
    );
    expect(form.queryByRole("button", { name: activate })).toBeNull();
    expect(calls).not.toContain("create_order");
    review("FREE");
    const button = await form.findByRole("button", { name: activate });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(await form.findByText("LAB-FREE")).toBeVisible();
    expect(section).toHaveTextContent("تم تأكيد الطلب مجانًا");
    expect(calls.filter((a) => a !== "my_list")).toEqual([
      "quote",
      "quote",
      "quote",
      "create_order",
    ]);
    expect(transport.rpc).toHaveBeenCalledWith("commerce_command", {
      p_action: "create_order",
      p_data: expect.objectContaining({
        ...selection,
        method: "admin",
        code: "FREE",
        key: expect.any(String),
      }),
    });
    expect(transport.blocked).not.toHaveBeenCalled();
    expect(transport.receipt).not.toHaveBeenCalled();
    expect(transport.failures).toHaveLength(1);
    expect(transport.failures[0]).toMatchObject({ message: "COMMERCE_OFFER_INELIGIBLE" });
  } finally {
    cleanup();
    client.clear();
    transport.rpc.mockReset();
    transport.failures.length = 0;
    transport.paused = false;
    transport.search = {};
    transport.user = "";
  }
});

// Keep exercising the original checkout and receipt logic independently of public offers.
function ReceiptCheckout() {
  return (
    <>
      {(["pro", "pro_plus"] as const).map((plan) => (
        <article key={plan}>
          <h2>
            {getUiString(
              locale,
              plan === "pro" ? "pricing.plan.pro.name" : "pricing.plan.proPlus.name",
            )}
          </h2>
          <PlanPrices plan={plan} />
          <StripeCheckoutButtons plan={plan} variant={plan === "pro" ? "violet" : "outline"} />
        </article>
      ))}
    </>
  );
}

it.each(["ar-EG", "ar-MSA", "ar-Gulf", "en"] as const)(
  "renders only current public plans, free entry and recoverable errors in %s",
  (lang) => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: Infinity } },
    });
    const draw = () =>
      render(
        <QueryClientProvider client={client}>
          <LocaleProvider initialLocale={lang} effectiveLocale={lang}>
            <Pricing />
          </LocaleProvider>
        </QueryClientProvider>,
      );
    const check = (page: ReturnType<typeof draw>) => {
      expect(
        page.getByRole("heading", { name: getUiString(lang, "pricing.faq.title") }),
      ).toBeVisible();
      expect(page.container.textContent).not.toMatch(/\bPro(?: Plus)?\b/);
      expect(page.container.querySelector("form,table")).toBeNull();
      expect(page.container.querySelector('a[href^="/privacy"]')).not.toBeNull();
      expect(page.container.querySelector('a[href^="/terms"]')).not.toBeNull();
      const key = transport.user ? "pricing.cta.redeem" : "pricing.cta.signInForCode";
      const link = page.getByRole("link", { name: getUiString(lang, key) });
      const url = new URL(link.getAttribute("href")!, window.location.origin);
      expect(url.pathname).toBe(transport.user ? "/payments" : "/login");
      expect(Object.fromEntries(url.searchParams)).toEqual(
        transport.user ? { locale: lang } : { locale: lang, returnTo: "/pricing" },
      );
    };
    try {
      transport.user = "";
      const empty = draw();
      check(empty);
      expect(empty.getByText(getUiString(lang, "plans.catalogue.empty"))).toBeVisible();
      expect(
        empty.getByRole("link", { name: getUiString(lang, "pricing.cta.startFree") }),
      ).toHaveAttribute("href", expect.stringMatching(/^\/signup/));
      empty.unmount();
      transport.firstRelease = true;
      transport.user = "student";
      const active = draw();
      check(active);
      expect(
        active.getByRole("link", { name: getUiString(lang, "cta.myDashboard") }),
      ).toHaveAttribute("href", expect.stringMatching(/^\/dashboard/));
      const card = active.getByRole("heading", { name: "Family sample" }).closest("article")!;
      expect(card.querySelector("button,a,form")).toBeNull();
      expect(card.textContent).toContain("EGP");
      expect(active.getByText(getUiString(lang, "plans.catalogue.displayOnly"))).toBeVisible();
      active.unmount();
      transport.priceError = true;
      const failed = draw();
      check(failed);
      expect(failed.getByText(getUiString(lang, "plans.catalogue.failed"))).toBeVisible();
      expect(
        failed.getByRole("link", { name: getUiString(lang, "plans.catalogue.retry") }),
      ).toHaveAttribute("href", "/pricing?locale=" + lang);
      expect(failed.queryByText("Family sample")).toBeNull();
      expect(failed.queryByText(getUiString(lang, "plans.catalogue.empty"))).toBeNull();
    } finally {
      cleanup();
      client.clear();
      transport.user = "";
      transport.firstRelease = false;
      transport.priceError = false;
    }
  },
);

async function journey(lab: MonthLab) {
  const { replies, files, settle } = connect(lab);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, gcTime: Infinity } },
  });
  const uiCalls = (action: string) => replies.filter((entry) => entry.action === action);
  try {
    await verifyBefore(lab);
    const page = mount(ReceiptCheckout, client);
    const pro = page.getByRole("heading", {
      name: getUiString(locale, "pricing.plan.pro.name"),
      level: 2,
    });
    const plan = within(pro.closest("article")!);
    const monthLabel = getUiString(locale, "pricing.price.month");
    const priceRow = plan.getByText(
      (_, node) =>
        node?.tagName === "P" &&
        compact(node.textContent ?? "").endsWith("EGP/" + compact(monthLabel)),
    );
    expect(priceRow).toBeVisible();
    const price = priceRow.textContent!.trim().match(/^(\d+(?:\.\d+)?)\s+EGP\s*\//);
    expect(price).not.toBeNull();
    const displayedMonthly = Number(price![1]);
    const monthly = getUiString(locale, "pricing.cta.payMonthly");
    if (transport.firstRelease) {
      const paused = purchasePauseCopy(locale);
      expect(plan.getByRole("button", { name: paused.year })).toBeVisible();
      expect(page.getAllByRole("button", { name: monthly })).toHaveLength(1);
      expect(page.getByRole("button", { name: paused.month })).toBeVisible();
    }
    fireEvent.click(plan.getByRole("button", { name: monthly }));
    const dialog = within(await page.findByRole("dialog"));
    if (transport.firstRelease) {
      await waitFor(() => expect(uiCalls("methods")).toHaveLength(1));
      expect(dialog.getByText(w.instapay)).toBeVisible();
      expect(dialog.queryByRole("combobox")).toBeNull();
      expect(dialog.queryByRole("checkbox")).toBeNull();
    } else {
      const method = dialog.getByRole("combobox");
      await waitFor(() => expect(dialog.getByRole("option", { name: w.instapay })).toBeEnabled());
      fireEvent.change(method, { target: { value: "instapay" } });
      expect(method).toHaveValue("instapay");
    }
    const submit = dialog.getByRole("button", {
      name: transport.firstRelease ? "اعرض بيانات التحويل" : getKidsCheckoutCopy(locale).adultOnly,
    });
    expect(submit).toBeDisabled();
    fireEvent.click(dialog.getByRole("button", { name: w.quote }));
    await waitFor(() => expect(submit).toBeEnabled());
    expect(uiCalls("quote")).toHaveLength(1);
    const quote = uiCalls("quote")[0].result as Quote;
    expect(quote.currency).toBe("EGP");
    expect(quote.final_minor).toBeGreaterThan(0);
    expect(uiCalls("quote")[0].data).toMatchObject({
      package: "pro",
      market: "EG",
      billing_interval: "month",
      code: "",
    });
    expect
      .soft(displayedMonthly, "Pro monthly price before checkout")
      .toBe(quote.final_minor / 100);
    const amount = formatAmount(quote.final_minor, quote.currency, locale);
    const total = dialog.getByText(amount.replace(/\s+/g, " "), { selector: "fieldset strong" });
    expect(total).toBeVisible();

    fireEvent.click(submit);
    const upload = await dialog.findByLabelText(w.receipt);
    expect(uiCalls("create_order")).toHaveLength(1);
    const created = uiCalls("create_order")[0];
    const order = created.result as Order;
    expect(created.data).toEqual({
      ...uiCalls("quote")[0].data,
      package: "pro",
      market: "EG",
      billing_interval: "month",
      method: "instapay",
      key: expect.any(String),
    });
    expect(order).toMatchObject({
      user_id: lab.user,
      package: "pro",
      billing_interval: "month",
      method: "instapay",
      final_minor: quote.final_minor,
      currency: quote.currency,
      review_status: "awaiting_receipt",
    });
    const orderReference = dialog.getByText(order.reference, { selector: "bdi" });
    expect(orderReference).toBeVisible();
    expect(orderReference.textContent).toBe(order.reference);
    expect(orderReference).toHaveClass("break-all");
    expect(dialog.getByText(`${w.duration}: ${w.month}`)).toBeVisible();
    expect(dialog.getByText(`${w.amount}: ${amount}`.replace(/\s+/g, " "))).toBeVisible();
    const instructions = dialog.getByText(order.instructions_snapshot.instructions, {
      selector: "p",
    });
    expect(instructions).toBeVisible();
    expect(instructions.textContent).toBe(order.instructions_snapshot.instructions);
    expect(instructions).toHaveClass("whitespace-pre-wrap", "[overflow-wrap:anywhere]");
    expect(dialog.getByText(order.instructions_snapshot.destination)).toBeVisible();

    // Replay only the exact validated UI payload, including its original key.
    const repeated = await lab.command(created.action, created.data);
    expect(repeated).toMatchObject({ id: order.id, reference: order.reference });
    fireEvent.change(upload, { target: { files: [receiptFile()] } });
    await dialog.findByText(w.pending);
    expect(files.size).toBe(1);
    const [path] = Array.from(files.keys());
    expect(path.split("/")[0]).toBe(order.id);
    expect(Buffer.from(files.get(path)!)).toEqual(syntheticPng);
    const receiptId = path.split("/")[1];
    expect(transport.receipt.mock.calls.map(([, args]) => args.p_action)).toEqual([
      "authorize",
      "attach",
    ]);

    const link = dialog.getByRole("link", { name: w.orders }) as HTMLAnchorElement;
    const target = new URL(link.getAttribute("href")!, window.location.origin);
    expect(target.pathname).toBe("/payments");
    expect(target.searchParams.get("locale")).toBe(locale);
    expect.soft(target.searchParams.get("order"), "link to this order").toBe(order.id);
    // Use the actual link even when the order parameter was omitted. The list
    // must still identify the same order; never inject the expected order id.
    transport.search = Object.fromEntries(target.searchParams);
    page.unmount();

    // The buyer can leave the tab open while an administrator checks the
    // transfer. Exercise that return with the same order and no page reload.
    const waiting = lab.campaignEnd ? mount(Payments, client) : null;
    let readCount = 0;
    let listCount = 0;
    if (waiting) {
      const pending = (await waiting.findByText(order.reference)).closest("article")!;
      await waitFor(() => {
        expect(pending).toHaveTextContent(w.pending);
        expect(client.isFetching()).toBe(0);
      });
      expect(pending.querySelector("time")).toBeNull();
      expect(within(pending).queryByRole("link", { name: w.renew })).toBeNull();
      expect(pending).not.toHaveTextContent(w.noAutopay);
      await settle();
      readCount = uiCalls("order").length;
      listCount = uiCalls("my_list").length;
      expect(readCount).toBeGreaterThan(0);
      expect(listCount).toBeGreaterThan(0);
      focusManager.setFocused(false);
    }
    await lab.confirm(order.id);
    await lab.confirm(order.id);
    const expected = await lab.expectedDates(order.id);
    // Keep the display on the scheduled side even if the runner is slow.
    // PostgreSQL owns the actual boundaries and timers continue to run.
    if (lab.campaignEnd) {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(Date.parse(lab.campaignEnd) - 1000);
    }
    const account = waiting ?? mount(Payments, client);
    if (waiting) {
      expect(uiCalls("order")).toHaveLength(readCount);
      focusManager.setFocused(true);
      await waitFor(() => {
        expect(uiCalls("order").length).toBeGreaterThan(readCount);
        expect(uiCalls("my_list").length).toBeGreaterThan(listCount);
        const card = account.getByText(order.reference).closest("article")!;
        expect(card).toHaveTextContent(w.confirmed);
        expect(card.querySelectorAll("time[datetime]")).toHaveLength(2);
      });
    }
    const ref = await account.findByText(order.reference);
    const article = ref.closest("article")!;
    const receipt = within(article);
    await receipt.findByRole("button", { name: w.viewReceipt });
    await waitFor(() => expect(uiCalls("my_list").length).toBeGreaterThan(0));
    const list = uiCalls("my_list").slice(listCount)[0].result as List;
    const matches = list.orders.filter((row) => row.id === order.id);
    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({
      reference: order.reference,
      review_status: "confirmed",
      final_minor: quote.final_minor,
      currency: quote.currency,
    });
    const stored = uiCalls("order")
      .slice(readCount)
      .find((entry) => entry.data.id === order.id)?.result as Order;
    expect(stored).toMatchObject({
      id: order.id,
      reference: order.reference,
      user_id: lab.user,
      review_status: "confirmed",
      final_minor: quote.final_minor,
      currency: quote.currency,
      receipts: [{ id: receiptId, order_id: order.id }],
    });

    expect(compact(article.textContent!)).toContain(compact(amount));
    expect(article).toHaveTextContent(w.confirmed);
    expect(receipt.queryByLabelText(w.receipt)).toBeNull();

    const rights = list.entitlements.filter((item) => item.order_id === order.id);
    expect(rights).toHaveLength(1);
    const right = rights[0];
    expect(right).toMatchObject({ package: "pro", user_id: lab.user, revoked_at: null });
    expect(matches[0].entitlement?.id).toBe(right.id);
    if (lab.campaignEnd) {
      expect
        .soft(Date.parse(right.starts_at), "paid time starts after free access")
        .toBe(Date.parse(lab.campaignEnd));
      expect(receipt.queryByRole("link", { name: w.renew })).toBeNull();
      expect(article).not.toHaveTextContent(w.noAutopay);
    } else if (transport.firstRelease) {
      expect(receipt.getByText(w.active)).toBeVisible();
      expect(receipt.queryByRole("link", { name: w.renew })).toBeNull();
      expect(article).not.toHaveTextContent(w.noAutopay);
    } else {
      expect(receipt.getByText(w.active)).toBeVisible();
      expect(receipt.getByRole("link", { name: w.renew })).toHaveAttribute(
        "href",
        "/pricing?locale=" + locale,
      );
      expect(article).toHaveTextContent(w.noAutopay);
    }
    if (lab.campaignEnd) vi.useRealTimers();
    const times = article.querySelectorAll("time[datetime]");
    expect(times).toHaveLength(2);
    for (const [i, raw, wanted] of [
      [0, right.starts_at, expected.start],
      [1, right.ends_at, expected.end],
    ] as const) {
      expect.soft(Date.parse(raw), "calendar boundary " + i).toBe(Date.parse(wanted));
      expect
        .soft(compact(article.textContent!), "Cairo day on this receipt " + i)
        .toContain(compact(cairoDay(wanted)));
      expect.soft(Date.parse(times[i].getAttribute("datetime") ?? "")).toBe(Date.parse(wanted));
      expect(compact(times[i].textContent!)).toContain(
        compact(new Date(wanted).toLocaleTimeString(locale, { timeZone: "Africa/Cairo" })),
      );
    }
    await settle();
    const allocations = await lab.db.query<{ amount_minor: number }>(
      "SELECT amount_minor::int FROM billing.commerce_allocations WHERE order_id=$1",
      [order.id],
    );
    expect(allocations.rows).toEqual([{ amount_minor: quote.final_minor }]);
    expect(transport.blocked).not.toHaveBeenCalled();
    fireEvent.click(receipt.getByRole("button", { name: w.viewReceipt }));
    const preview = within(await account.findByRole("dialog"));
    const image = await preview.findByAltText(w.receipt);
    const url = image.getAttribute("src")!;
    expect(url).toMatch(/^blob:/);
    const displayed = resolveObjectURL(url);
    expect(displayed?.type).toBe("image/png");
    expect(Buffer.from(await displayed!.arrayBuffer())).toEqual(syntheticPng);
    expect(transport.receipt).toHaveBeenLastCalledWith("commerce_receipt", {
      p_actor: lab.user,
      p_action: "read",
      p_data: { id: receiptId },
    });
    account.unmount();
    expect(resolveObjectURL(url)).toBeUndefined();
    await lab.actor(lab.other);
    await expect(lab.command("order", { id: order.id })).rejects.toThrow(
      /COMMERCE_ORDER_FORBIDDEN/,
    );
    await lab.actor(lab.user);
    await verifyAfter(lab, order.id);
    if (lab.campaignEnd === null) {
      const adjustedEnd = await verifyPausedMonth(lab, order.id);
      const end = new Date(adjustedEnd);
      const reads = uiCalls("order").length;
      const lists = uiCalls("my_list").length;
      // Reopen the original link with a cold cache after the free window closes.
      client.clear();
      const returned = mount(Payments, client);
      const card = (await returned.findByText(order.reference)).closest("article")!;
      await waitFor(() => expect(card.querySelectorAll("time[datetime]")).toHaveLength(2));
      const freshOrder = uiCalls("order")
        .slice(reads)
        .find((entry) => entry.data.id === order.id)?.result;
      expect(freshOrder).toMatchObject({
        id: order.id,
        reference: order.reference,
        user_id: lab.user,
        review_status: "confirmed",
        final_minor: quote.final_minor,
        currency: quote.currency,
        receipts: [{ id: receiptId, order_id: order.id }],
      });
      const refreshed = uiCalls("my_list").slice(lists)[0].result as List;
      const active = refreshed.entitlements.filter((item) => item.order_id === order.id);
      expect(active).toHaveLength(1);
      expect(active[0].id).toBe(right.id);
      expect(Date.parse(active[0].ends_at)).toBe(end.getTime());
      expect(compact(card.textContent!)).toContain(compact(amount));
      expect(card).toHaveTextContent(w.confirmed);
      expect(within(card).getByText(w.active)).toBeVisible();
      expect(within(card).getByRole("button", { name: w.viewReceipt })).toBeVisible();
      const boundary = card.querySelectorAll("time[datetime]")[1];
      expect(boundary).toHaveAttribute("datetime", end.toISOString());
      expect(compact(boundary.textContent!)).toContain(compact(cairoDay(adjustedEnd)));
      expect(compact(boundary.textContent!)).toContain(
        compact(end.toLocaleTimeString(locale, { timeZone: "Africa/Cairo" })),
      );
      expect(uiCalls("create_order")).toHaveLength(1);
      expect(transport.blocked).not.toHaveBeenCalled();
      returned.unmount();
    }
  } catch (error) {
    throw transport.failures[0] ?? error;
  } finally {
    if (vi.isFakeTimers()) vi.useRealTimers();
    cleanup();
    client.clear();
    focusManager.setFocused(undefined);
    await settle();
    files.clear();
  }
  if (transport.failures.length) throw transport.failures[0];
}

it.each([false, true])(
  "connects the monthly checkout component to its confirmed receipt and access (free campaign: %s)",
  async (free) => {
    vi.clearAllMocks();
    const lab = await openMonth(free);
    try {
      await journey(lab);
    } finally {
      await lab.close();
    }
  },
  120_000,
);

it.each([false, true])(
  "checks out only Pro monthly in Egypt by InstaPay with the global pause still active (free campaign: %s)",
  async (free) => {
    vi.clearAllMocks();
    const lab = await openMonth(free);
    try {
      await lab.db.exec(readFileSync("drizzle/proposed/monthly_instapay_only.sql", "utf8"));
      transport.firstRelease = true;
      await journey(lab);
    } finally {
      transport.firstRelease = false;
      await lab.close();
    }
  },
  120_000,
);
