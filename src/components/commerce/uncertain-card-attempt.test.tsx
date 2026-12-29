import React from "react";
import { render, screen, within, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { CommercialPurchases } from "@/components/billing/CommercialPurchases";
import { StripeCheckoutButtons } from "@/components/billing/StripeCheckoutButtons";
import { CardOutcomeProvider } from "@/components/commerce/CardOutcomeProvider";
import { RedeemOffer } from "@/components/commerce/RedeemOffer";
import { Route as TechnicalRoute } from "@/routes/technical.pricing";
import {
  resolveCheckoutUrl,
  resolvePortalUrl,
  type LiveCheckoutRequest,
} from "@/lib/billing/checkout-client";
import { commercialCopy } from "@/lib/billing/commercial-copy";
import { adminOfferCopy } from "@/lib/commerce/admin-offer-copy";
import { uncertainCardCopy } from "@/lib/commerce/card-outcome";
import { getKidsCheckoutCopy } from "@/lib/kids/checkout-copy";
import { getUiString } from "@/lib/locale/ui-strings";

// Item 372. Every request, account and order here is synthetic.
const live = vi.hoisted(() => ({
  user: "account-one",
  session: { continuity: 1 },
  generation: { value: 1 },
  command: vi.fn(),
  transport: vi.fn(),
}));
vi.mock("@/lib/commerce/purchase-policy", () => ({ PAID_PURCHASES_PAUSED: false }));
vi.mock("@/components/site/Navbar", () => ({ Navbar: () => null }));
vi.mock("@/components/site/Footer", () => ({ Footer: () => null }));
vi.mock("@/components/site/LearningLines", () => ({ LineIntroduction: () => null }));
vi.mock("@/lib/locale/resolve-route-head-locale", () => ({ resolveRouteHeadLocale: () => "en" }));
vi.mock("@/lib/technical-education/client", () => ({
  useTechnicalProgress: () => ({ stripe: false }),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options }),
  Link: ({
    children,
    to,
    search,
  }: React.PropsWithChildren<{ to: string; search?: { locale?: string } }>) => (
    <a href={`${to}?locale=${search?.locale ?? ""}`}>{children}</a>
  ),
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
              { area: "ai", course: "course-one", title: "Course one" },
              { area: "ai", course: "course-two", title: "Course two" },
              { area: "kids", course: "course-kids", title: "Course kids" },
            ],
            children: [
              { id: "child-one", name: "Child one" },
              { id: "child-two", name: "Child two" },
            ],
          }
        : [],
  }),
}));
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({
    user: live.user ? { id: live.user } : null,
    loading: false,
    authContinuity: live.session,
    authGeneration: live.generation,
    isAuthGenerationCurrent: (captured: object) => captured === live.generation,
  }),
}));
vi.mock("@/lib/locale/locale-context", () => ({ useLocale: () => ({ locale: "en" }) }));
vi.mock("@/lib/locale/use-locale-link-search", () => ({
  useLocaleLinkSearch: () => () => ({ locale: "en" }),
}));
vi.mock("@/lib/commerce/commerce.functions", () => ({
  commerceCommand: live.command,
  uploadCommerceReceipt: vi.fn(),
  readCommerceReceipt: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: async () => ({
        data: { session: { access_token: "synthetic-session", user: { id: live.user } } },
      }),
    },
    functions: {
      invoke: () => {
        throw new Error("Unexpected direct provider call");
      },
    },
  },
}));

const Technical = TechnicalRoute.options.component as React.ComponentType;
const w = commercialCopy("en");
const uncertain =
  "We couldn't confirm the payment outcome. Please check your order status before making another payment.";
const later = /^Your latest request was refused, and we still haven't confirmed/;
const failed =
  "We couldn't complete this payment request. If you made an earlier attempt, check its result first.";
/** The app root owns the record. Each case mounts a fresh one. */
const app = (page: React.ReactNode) => <CardOutcomeProvider>{page}</CardOutcomeProvider>;
type Reply = () => Response | Promise<Response>;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const refused = (status: number, error: string) => () => json(status, { error });
const lost: Reply = () => {
  throw new TypeError("Synthetic offline");
};
const disabled = refused(503, "STRIPE_LIVE_CHECKOUT_DISABLED");

/** Each checkout POST consumes one reply. An extra POST fails the test. */
function respond(replies: Reply[], mode: Reply = () => json(200, { mode: "live" })) {
  live.transport.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).startsWith("/api/billing/mode?") && !init?.method) return mode();
    if (init?.method !== "POST") throw new Error("Unexpected request");
    const reply = replies.shift();
    if (!reply) throw new Error("Unexpected extra checkout request");
    return reply();
  });
}
const posts = () => live.transport.mock.calls.filter(([, init]) => init?.method === "POST").length;
const notice = () => screen.queryByText(uncertain);

beforeEach(() => {
  live.user = "account-one";
  live.session = { continuity: 1 };
  live.generation = { value: 1 };
  live.transport.mockReset();
  live.command.mockReset().mockImplementation(async ({ data }) => {
    if (data.action === "methods") return [];
    throw new Error("Unexpected financial command");
  });
  vi.stubGlobal("fetch", live.transport);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// Approved wording, kept literal so that a change to it needs its own review.
it.each([
  [
    "ar-EG",
    "نتيجة شحنة سابقة لسه مش مؤكدة.",
    "محاولة الشحن دي ما اتبعتش.",
    "الطلب الأخير اترفض، ولسه فيه محاولة سابقة ما اتأكدناش من نتيجتها.",
  ],
  [
    "ar-MSA",
    "ما زالت نتيجة عملية شحن سابقة غير مؤكدة.",
    "لم تُرسل محاولة الشحن هذه.",
    "رُفض الطلب الأخير، وما زالت نتيجة محاولة سابقة غير مؤكدة.",
  ],
  [
    "ar-Gulf",
    "نتيجة شحنة سابقة للحين مو مؤكدة.",
    "هالمحاولة للشحن ما انرسلت.",
    "الطلب الأخير انرفض، وللحين ما تأكدنا من نتيجة محاولة سابقة.",
  ],
  [
    "en",
    "The result of an earlier top-up is still unconfirmed.",
    "This top-up attempt wasn’t sent.",
    "Your latest request was refused, and we still haven't confirmed the result of an earlier attempt.",
  ],
] as const)(
  "keeps the approved wording in %s",
  (locale, earlierTopup, topupNotSent, laterAttempt) => {
    expect(uncertainCardCopy(locale)).toMatchObject({ earlierTopup, topupNotSent, laterAttempt });
  },
);

describe("What each purchase reply settles", () => {
  const subscription: LiveCheckoutRequest = {
    product: "core",
    planKey: "pro",
    billingInterval: "month",
    marketCode: "EG",
  };
  const requestId = "55555555-5555-4555-8555-555555555503";
  const curriculum: LiveCheckoutRequest = {
    product: "curriculum_lifetime",
    area: "ai",
    course: "course-one",
    requestId,
    marketCode: "EG",
  };
  const topup: LiveCheckoutRequest = {
    product: "question_topup",
    walletScope: "account",
    requestId,
    marketCode: "EG",
  };
  async function checkReply(
    purchase: LiveCheckoutRequest,
    reply: Reply,
    expected: "refused" | "unknown",
  ) {
    respond([reply]);
    const failure = await resolveCheckoutUrl(purchase).catch((error: unknown) => error);
    expect(posts()).toBe(1);
    expect(failure).toMatchObject({ outcome: expected });
  }

  describe.each([subscription, curriculum, topup])("for $product", (purchase) => {
    it.each<[string, Reply]>([
      ["a lost reply", lost],
      ["LIVE_CHECKOUT_UNAVAILABLE", refused(503, "LIVE_CHECKOUT_UNAVAILABLE")],
      ["CHECKOUT_IN_PROGRESS", refused(409, "CHECKOUT_IN_PROGRESS")],
      ["CHECKOUT_INTENT_SUPERSEDED", refused(409, "CHECKOUT_INTENT_SUPERSEDED")],
      ["SUBSCRIPTION_ALREADY_MANAGED", refused(409, "SUBSCRIPTION_ALREADY_MANAGED")],
      ["a managed Kids plan", refused(409, "KIDS_SUBSCRIPTION_ALREADY_MANAGED")],
      ["a managed Academic plan", refused(409, "ACADEMIC_SUBSCRIPTION_ALREADY_MANAGED")],
      ["a managed Technical plan", refused(409, "TECHNICAL_SUBSCRIPTION_ALREADY_MANAGED")],
      ["COMMERCIAL_REQUEST_EXPIRED", refused(409, "COMMERCIAL_REQUEST_EXPIRED")],
      ["PARENT_CONSENT_REQUIRED", refused(403, "PARENT_CONSENT_REQUIRED")],
      ["a 400 without a code", () => json(400, {})],
      ["a 401 without a code", () => json(401, {})],
      ["a 403 page without a code", () => new Response("<html></html>", { status: 403 })],
      ["a 408 without a code", () => json(408, {})],
      ["a 409 without a code", () => json(409, {})],
      ["a 422 without a code", () => json(422, {})],
      ["a 429 without a code", () => json(429, {})],
      ["an unknown 403 code", refused(403, "UNKNOWN_SERVER_CODE")],
      ["a known code with another status", refused(409, "UNAUTHORIZED")],
      ["a 502 page without a code", () => new Response("<html></html>", { status: 502 })],
      ["an unknown 503 code", refused(503, "UNKNOWN_SERVER_CODE")],
      ["a 200 without a checkout link", () => json(200, {})],
      ["a 200 with a foreign link", () => json(200, { url: "https://example.test/pay" })],
    ])("leaves the result unknown after %s", async (_name, reply) => {
      await checkReply(purchase, reply, "unknown");
    });

    // The server returns each of these, with this status, before any card session.
    it.each<[string, Reply]>([
      ["INVALID_CHECKOUT_SELECTION", refused(400, "INVALID_CHECKOUT_SELECTION")],
      ["UNAUTHORIZED", refused(401, "UNAUTHORIZED")],
      ["UNTRUSTED_ORIGIN", refused(403, "UNTRUSTED_ORIGIN")],
      ["STRIPE_LIVE_CHECKOUT_DISABLED", disabled],
    ])("settles only this request after %s", async (_name, reply) => {
      await checkReply(purchase, reply, "refused");
    });

    // One-time purchases can repeat these checks after their session exists.
    it.each(["LIVE_PRICE_NOT_REGISTERED", "LIVE_PRICE_MISMATCH", "LIVE_CUSTOMER_MISMATCH"])(
      "reads %s by purchase type",
      async (code) => {
        const expected = purchase.product === "core" ? "refused" : "unknown";
        await checkReply(purchase, refused(503, code), expected);
      },
    );
  });

  const plan = { billingInterval: "month", marketCode: "EG" } as const;
  it.each<LiveCheckoutRequest>([
    { product: "kids", ...plan },
    { product: "academic", academicAssistant: false, ...plan },
    { product: "technical", ...plan },
  ])("does not read its own managed code as settled for $product", async (purchase) => {
    const code = `${purchase.product.toUpperCase()}_SUBSCRIPTION_ALREADY_MANAGED`;
    await checkReply(purchase, refused(409, code), "unknown");
  });

  it.each<[string, Reply]>([
    ["is lost", lost],
    ["says live is unavailable", () => json(200, { mode: "live_unavailable" })],
    ["advertises an obsolete environment", () => json(200, { mode: "test" })],
    ["fails", () => json(503, {})],
  ])("was not sent when the mode check %s before any purchase request", async (_name, mode) => {
    respond([], mode);
    const failure = await resolveCheckoutUrl(subscription).catch((error: unknown) => error);
    expect(posts()).toBe(0);
    expect(failure).toMatchObject({ outcome: "not_sent" });
  });

  it.each<LiveCheckoutRequest>([curriculum, topup])(
    "refuses a stale environment before sending $product or fetching a payment token",
    async (purchase) => {
      const accessToken = vi.fn(async () => "synthetic-session");
      const transport = vi.fn(async () => json(200, { mode: "test" }));
      await expect(
        resolveCheckoutUrl(purchase, { accessToken, fetch: transport }),
      ).rejects.toMatchObject({ code: "MODE_UNKNOWN", outcome: "not_sent" });
      expect(transport).toHaveBeenCalledTimes(1);
      expect(transport).toHaveBeenCalledWith("/api/billing/mode?intent=checkout", {
        cache: "no-store",
      });
      expect(accessToken).not.toHaveBeenCalled();
    },
  );

  it("rejects a stale portal mode without calling the billing provider", async () => {
    respond([], () => json(200, { mode: "test" }));
    await expect(resolvePortalUrl("core")).rejects.toMatchObject({
      code: "MODE_UNKNOWN",
      outcome: "not_sent",
    });
    expect(posts()).toBe(0);
  });

  it("never marks the subscription management request", async () => {
    respond([lost]);
    const failure = await resolvePortalUrl("core").catch((error: unknown) => error);
    expect(posts()).toBe(1);
    expect(failure).toMatchObject({ outcome: "not_sent" });
  });
});

describe("An unresolved card attempt", () => {
  async function openTechnical() {
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    const ui = within(await screen.findByRole("dialog"));
    const select = ui.getByRole("combobox") as HTMLSelectElement;
    await waitFor(() => expect(select.value).toBe("stripe"));
    return ui;
  }
  const payIn = (ui: Awaited<ReturnType<typeof openTechnical>>) =>
    fireEvent.click(ui.getByRole("button", { name: "Continue" }));
  const settled = (count: number) => waitFor(() => expect(posts()).toBe(count));

  it("offers contact beside the notice and leaves a retry possible", async () => {
    respond([lost]);
    render(app(<Technical />));
    const ui = await openTechnical();
    payIn(ui);
    expect((await ui.findByRole("alert")).textContent).toBe(uncertain);
    const contact = ui.getByRole("link", { name: /^Contact us/ });
    expect(contact.getAttribute("href")).toBe("/contact?locale=en");
    expect(ui.getByText(/without any card details/)).toBeTruthy();
    const pay = ui.getByRole("button", { name: "Continue" }) as HTMLButtonElement;
    await waitFor(() => expect(pay.disabled).toBe(false));
    expect(contact.compareDocumentPosition(pay) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("outlives a later confirmed refusal without claiming that nothing was charged", async () => {
    respond([lost, disabled]);
    render(app(<Technical />));
    const ui = await openTechnical();
    payIn(ui);
    await ui.findByText(uncertain);
    expect(ui.queryByText(later)).toBeNull();
    const pay = ui.getByRole("button", { name: "Continue" }) as HTMLButtonElement;
    await waitFor(() => expect(pay.disabled).toBe(false));
    fireEvent.click(pay);
    await settled(2);
    expect(await ui.findByText(later)).toBeTruthy();
    await waitFor(() => expect(pay.disabled).toBe(false));
    expect(ui.getAllByRole("alert").map((alert) => alert.textContent)).toEqual([uncertain]);
    expect(screen.queryByText(failed)).toBeNull();
  });

  it("outlives closing the window and choosing another duration", async () => {
    respond([lost]);
    render(app(<Technical />));
    const first = await openTechnical();
    payIn(first);
    await first.findByText(uncertain);
    const close = first.getByRole("button", { name: "Back to packages" }) as HTMLButtonElement;
    await waitFor(() => expect(close.disabled).toBe(false));
    fireEvent.click(close);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.change(screen.getByRole("combobox", { name: "Duration" }), {
      target: { value: "year" },
    });
    await openTechnical();
    expect(notice()).toBeTruthy();
    expect(posts()).toBe(1);
  });

  it("outlives leaving the page and coming back", async () => {
    respond([lost]);
    const view = render(app(<Technical />));
    payIn(await openTechnical());
    await screen.findByText(uncertain);
    view.rerender(app(<p>Another page</p>));
    expect(notice()).toBeNull();
    view.rerender(app(<Technical />));
    await openTechnical();
    expect(notice()).toBeTruthy();
    expect(posts()).toBe(1);
  });

  it("covers Pro and Pro Plus because they are one subscription", async () => {
    respond([lost]);
    const view = render(app(<StripeCheckoutButtons key="pro" plan="pro" variant="outline" />));
    const monthly = getUiString("en", "pricing.cta.payMonthly");
    fireEvent.click(screen.getByRole("button", { name: monthly }));
    const ui = within(await screen.findByRole("dialog"));
    fireEvent.click(ui.getByRole("button", { name: getKidsCheckoutCopy("en").adultOnly }));
    await ui.findByText(uncertain);
    view.rerender(app(<StripeCheckoutButtons key="plus" plan="pro_plus" variant="outline" />));
    fireEvent.click(await screen.findByRole("button", { name: monthly }));
    await screen.findByRole("dialog");
    expect(notice()).toBeTruthy();
    expect(posts()).toBe(1);
  });

  it("adds no line about a refusal when the next request was never sent", async () => {
    const modes: Reply[] = [() => json(200, { mode: "live" }), lost];
    respond([lost], () => modes.shift()!());
    render(app(<Technical />));
    const ui = await openTechnical();
    payIn(ui);
    await ui.findByText(uncertain);
    const pay = ui.getByRole("button", { name: "Continue" }) as HTMLButtonElement;
    await waitFor(() => expect(pay.disabled).toBe(false));
    fireEvent.click(pay);
    await waitFor(() => expect(modes).toEqual([]));
    await waitFor(() => expect(pay.disabled).toBe(false));
    expect(posts()).toBe(1);
    expect(ui.queryByText(later)).toBeNull();
    expect(ui.getAllByRole("alert").map((alert) => alert.textContent)).toEqual([uncertain]);
  });

  /** Each sign-in, sign-out or account change starts another uninterrupted session. */
  const switchTo = (view: ReturnType<typeof render>, user: string, page = <Technical />) => {
    live.user = user;
    live.session = { continuity: live.session.continuity + 1 };
    live.generation = { value: live.generation.value + 1 };
    view.rerender(app(page));
  };

  it("is hidden at once from another account and from a later session of the same one", async () => {
    respond([lost]);
    const view = render(app(<Technical />));
    const ui = await openTechnical();
    payIn(ui);
    await ui.findByText(uncertain);
    // A repeated sign-in event for the same session keeps the same continuity.
    view.rerender(app(<Technical />));
    expect(notice()).toBeTruthy();
    switchTo(view, "account-two");
    expect(notice()).toBeNull();
    switchTo(view, "account-one");
    expect(notice()).toBeNull();
  });

  it("is hidden at once on signing out", async () => {
    respond([lost]);
    const view = render(app(<StripeCheckoutButtons plan="pro" variant="outline" />));
    fireEvent.click(
      screen.getByRole("button", { name: getUiString("en", "pricing.cta.payMonthly") }),
    );
    const ui = within(await screen.findByRole("dialog"));
    fireEvent.click(ui.getByRole("button", { name: getKidsCheckoutCopy("en").adultOnly }));
    await ui.findByText(uncertain);
    switchTo(view, "", <StripeCheckoutButtons plan="pro" variant="outline" />);
    expect(notice()).toBeNull();
  });

  it.each<[string, string[], Reply]>([
    ["a lost reply in another account", ["account-two"], lost],
    ["a lost reply after returning to the first account", ["account-two", "account-one"], lost],
    ["a refusal in another account", ["account-two"], disabled],
  ])("ignores %s when an earlier session sent the request", async (_name, users, late) => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    respond([() => held.then(late), lost]);
    const view = render(app(<Technical />));
    const ui = await openTechnical();
    payIn(ui);
    await settled(1);
    for (const user of users) switchTo(view, user);
    release();
    const pay = ui.getByRole("button", { name: "Continue" }) as HTMLButtonElement;
    await waitFor(() => expect(pay.disabled).toBe(false));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(later)).toBeNull();
    // The new session still records its own attempt.
    fireEvent.click(pay);
    await ui.findByText(uncertain);
    expect(posts()).toBe(2);
  });

  it.each<[string, string[]]>([
    ["another account", ["account-two"]],
    ["another account and back", ["account-two", "account-one"]],
  ])("sends nothing after a change to %s during the mode check", async (_name, users) => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    respond([], () => held.then(() => json(200, { mode: "live" })));
    const view = render(app(<Technical />));
    const ui = await openTechnical();
    payIn(ui);
    await waitFor(() => expect(live.transport).toHaveBeenCalledTimes(1));
    for (const user of users) switchTo(view, user);
    release();
    const pay = ui.getByRole("button", { name: "Continue" }) as HTMLButtonElement;
    await waitFor(() => expect(pay.disabled).toBe(false));
    expect(live.transport).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("is not shared between two mounted apps", async () => {
    respond([lost]);
    const first = render(app(<Technical />));
    payIn(await openTechnical());
    await screen.findByText(uncertain);
    first.unmount();
    render(app(<Technical />));
    await openTechnical();
    expect(notice()).toBeNull();
  });

  it("belongs to one child", async () => {
    respond([lost]);
    render(app(<CommercialPurchases area="kids" />));
    fireEvent.change(screen.getByRole("combobox", { name: w.curriculum }), {
      target: { value: "course-kids" },
    });
    const chooseChild = (id: string) =>
      fireEvent.change(screen.getByRole("combobox", { name: w.child }), { target: { value: id } });
    const article = within(screen.getByRole("heading", { name: w.lifetime }).closest("article")!);
    const open = async () => {
      fireEvent.click(article.getByRole("button", { name: w.buy }));
      return within(await screen.findByRole("dialog"));
    };
    const close = async () => {
      const button = screen.getByRole("button", { name: "Back to packages" }) as HTMLButtonElement;
      await waitFor(() => expect(button.disabled).toBe(false));
      fireEvent.click(button);
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    };
    chooseChild("child-one");
    const ui = await open();
    fireEvent.click(ui.getByRole("button", { name: w.buy }));
    await ui.findByText(uncertain);
    await close();
    chooseChild("child-two");
    await open();
    expect(notice()).toBeNull();
    await close();
    chooseChild("child-one");
    await open();
    expect(notice()).toBeTruthy();
    expect(posts()).toBe(1);
  });

  it("belongs to one curriculum and does not appear on another purchase", async () => {
    respond([lost]);
    render(app(<CommercialPurchases area="ai" />));
    const course = screen.getByRole("combobox", { name: w.curriculum });
    const article = (name: string) =>
      within(screen.getByRole("heading", { name }).closest("article")!);
    const open = async (name: string) => {
      fireEvent.click(article(name).getByRole("button", { name: w.buy }));
      return within(await screen.findByRole("dialog"));
    };
    const close = async () => {
      const button = screen.getByRole("button", { name: "Back to packages" }) as HTMLButtonElement;
      await waitFor(() => expect(button.disabled).toBe(false));
      fireEvent.click(button);
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    };
    fireEvent.change(course, { target: { value: "course-one" } });
    const ui = await open(w.lifetime);
    fireEvent.click(ui.getByRole("button", { name: w.buy }));
    await ui.findByText(uncertain);
    await close();
    await open(w.topup);
    expect(notice()).toBeNull();
    await close();
    fireEvent.change(course, { target: { value: "course-two" } });
    await open(w.lifetime);
    expect(notice()).toBeNull();
    await close();
    fireEvent.change(course, { target: { value: "course-one" } });
    await open(w.lifetime);
    expect(notice()).toBeTruthy();
    expect(posts()).toBe(1);
  });

  /** Choose an offer code and review its price on the offers page. */
  async function reviewOffer() {
    live.command.mockImplementation(async ({ data }) => {
      if (data.action === "methods") return [];
      if (data.action !== "quote") throw new Error("Unexpected financial command");
      return {
        original_minor: 30900,
        final_minor: 30000,
        currency: "EGP",
        offer_kind: "discount",
        live_stripe_available: true,
      };
    });
    render(app(<RedeemOffer />));
    const code = screen.getByRole("textbox", { name: "Offer code (optional)" });
    const pay = screen.getByRole("button", { name: "Continue" }) as HTMLButtonElement;
    fireEvent.change(code, { target: { value: "LABCODE" } });
    fireEvent.click(screen.getByRole("button", { name: "Review price" }));
    await waitFor(() => expect(pay.disabled).toBe(false));
    return { code, pay };
  }

  it("does not send an offer after its package was changed and chosen again", async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    respond([], () => held.then(() => json(200, { mode: "live" })));
    const { pay } = await reviewOffer();
    const fields = pay.closest("fieldset")!;
    fireEvent.click(pay);
    await waitFor(() => expect(live.transport).toHaveBeenCalledTimes(1));
    const choose = (value: string) =>
      fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value } });
    choose("kids");
    choose("pro");
    release();
    await waitFor(() => expect(fields.disabled).toBe(false));
    expect(live.transport).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("drops the failure of an offer once another package is chosen", async () => {
    respond([disabled]);
    const { pay } = await reviewOffer();
    fireEvent.click(pay);
    expect((await screen.findByRole("alert")).textContent).toBe(failed);
    for (const pack of ["kids", "pro"]) {
      fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value: pack } });
      await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    }
  });

  it.each<[string, Reply, Reply | undefined]>([
    ["a refusal", () => json(200, { mode: "live" }), disabled],
    ["a failed mode check", lost, undefined],
  ])("does not show %s of an offer on another package", async (_name, mode, reply) => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    if (reply) respond([() => held.then(reply)], mode);
    else respond([], () => held.then(mode));
    const { pay } = await reviewOffer();
    const fields = pay.closest("fieldset")!;
    fireEvent.click(pay);
    await waitFor(() => expect(live.transport).toHaveBeenCalledTimes(reply ? 2 : 1));
    const choose = (value: string) =>
      fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value } });
    choose("kids");
    release();
    await waitFor(() => expect(fields.disabled).toBe(false));
    expect(screen.queryByRole("alert")).toBeNull();
    choose("pro");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("drops a refused offer once its code is cleared, and not back with the same code", async () => {
    respond([disabled]);
    const { code, pay } = await reviewOffer();
    fireEvent.click(pay);
    expect((await screen.findByRole("alert")).textContent).toBe(failed);
    await waitFor(() => expect(pay.disabled).toBe(false));
    fireEvent.change(code, { target: { value: "" } });
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.change(code, { target: { value: "LABCODE" } });
    expect(screen.queryByRole("alert")).toBeNull();
    // The error of a new price review is separate and still shows.
    live.command.mockRejectedValueOnce(new Error("COMMERCE_PRICE_CHANGED"));
    fireEvent.click(screen.getByRole("button", { name: "Review price" }));
    expect((await screen.findByRole("alert")).textContent).toBe(adminOfferCopy("en").priceChanged);
    expect(posts()).toBe(1);
  });

  it("drops a refusal without a code once a code is typed, and not back when it is cleared", async () => {
    respond([disabled]);
    render(app(<RedeemOffer />));
    const pay = screen.getByRole("button", { name: "Continue" }) as HTMLButtonElement;
    await waitFor(() => expect(pay.disabled).toBe(false));
    fireEvent.click(pay);
    expect((await screen.findByRole("alert")).textContent).toBe(failed);
    await waitFor(() => expect(pay.disabled).toBe(false));
    const code = screen.getByRole("textbox", { name: "Offer code (optional)" });
    for (const value of ["LABCODE", ""]) {
      fireEvent.change(code, { target: { value } });
      expect(screen.queryByRole("alert")).toBeNull();
    }
    expect(posts()).toBe(1);
  });

  it("keeps an earlier unresolved notice when the code of a refused offer changes", async () => {
    respond([lost, disabled]);
    const { code, pay } = await reviewOffer();
    fireEvent.click(pay);
    await screen.findByText(uncertain);
    await waitFor(() => expect(pay.disabled).toBe(false));
    fireEvent.click(pay);
    await settled(2);
    await waitFor(() => expect(pay.disabled).toBe(false));
    const alerts = () => screen.getAllByRole("alert").map((alert) => alert.textContent);
    expect(alerts()).toEqual([uncertain]);
    for (const value of ["", "LABCODE"]) {
      fireEvent.change(code, { target: { value } });
      expect(alerts()).toEqual([uncertain]);
    }
  });

  it("keeps the notice when an offer-code attempt is lost and the plain card is then refused", async () => {
    respond([lost, disabled]);
    const { code, pay } = await reviewOffer();
    fireEvent.click(pay);
    await screen.findByText(uncertain);
    fireEvent.change(code, { target: { value: "" } });
    await waitFor(() => expect(pay.disabled).toBe(false));
    fireEvent.click(pay);
    await settled(2);
    await waitFor(() => expect(pay.disabled).toBe(false));
    expect(screen.getAllByRole("alert").map((alert) => alert.textContent)).toEqual([uncertain]);
  });
});
