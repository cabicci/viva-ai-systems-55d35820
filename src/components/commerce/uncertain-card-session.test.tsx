import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthChangeEvent, Session } from "@supabase/supabase-js";
import { QueryClient } from "@tanstack/react-query";
import { CommercialPurchases } from "@/components/billing/CommercialPurchases";
import { StripeCheckoutButtons } from "@/components/billing/StripeCheckoutButtons";
import { PaymentMethods } from "@/components/commerce/PaymentMethods";
import { RedeemOffer } from "@/components/commerce/RedeemOffer";
import { KidsCheckoutButtons } from "@/components/kids/KidsCheckoutButtons";
import { Route as RootRoute } from "@/routes/__root";
import { Route as AcademicRoute } from "@/routes/academic.pricing";
import { Route as TechnicalRoute } from "@/routes/technical.pricing";
import { commercialCopy } from "@/lib/billing/commercial-copy";
import { useCardOutcome, type CardOutcome } from "@/lib/commerce/card-outcome";
import { getKidsCheckoutCopy } from "@/lib/kids/checkout-copy";
import { getUiString } from "@/lib/locale/ui-strings";
import { resolveCheckoutUrl } from "@/lib/billing/checkout-client";

// Item 372. The app root, sign-in provider, checkout client and screens are real.
// Accounts, sign-in events, router and network are synthetic.
const live = vi.hoisted(() => ({
  root: {} as { queryClient?: unknown; journeyReadMode?: string },
  page: null as unknown,
  navigate: (_page: unknown): void => undefined,
  session: null as { access_token: string; user: { id: string } } | null,
  authEvent: (_event: string, _session: unknown): void => undefined,
  readSession: vi.fn(),
  invoke: vi.fn(),
  command: vi.fn(),
  transport: vi.fn(),
  assign: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({
  createRootRouteWithContext: () => (options: object) => ({
    options,
    useRouteContext: () => live.root,
    useLoaderData: () => ({ effectiveLocale: "en" }),
  }),
  createFileRoute: () => (options: unknown) => ({ options }),
  Outlet: () => {
    const [page, setPage] = React.useState(() => live.page as React.ReactNode);
    live.navigate = (next) => setPage(next as React.ReactNode);
    return page;
  },
  HeadContent: () => null,
  Scripts: () => null,
  Link: ({ children }: React.PropsWithChildren) => <a>{children}</a>,
}));
vi.mock("@tanstack/react-query", async (original) => ({
  ...(await original<typeof import("@tanstack/react-query")>()),
  useQuery: ({ queryKey }: { queryKey: unknown[] }) => ({
    isSuccess: true,
    isPending: false,
    isError: false,
    error: null,
    data:
      queryKey[0] === "commercial-purchase-options"
        ? { curricula: [], children: [] }
        : queryKey[0] === "academic-catalogue"
          ? [{ released: true }]
          : queryKey[0] === "added-curricula"
            ? []
            : { stripe: false },
  }),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/integrations/supabase/client", () => {
  const deviceRow = {
    select: () => deviceRow,
    eq: () => deviceRow,
    maybeSingle: async () => ({ data: null, error: null }),
  };
  const channel = { on: () => channel, subscribe: () => channel };
  return {
    supabase: {
      auth: {
        getSession: live.readSession,
        onAuthStateChange: (callback: typeof live.authEvent) => {
          live.authEvent = callback;
          return { data: { subscription: { unsubscribe: () => undefined } } };
        },
        signOut: async () => ({ error: null }),
      },
      rpc: async (name: string) => ({
        data: name === "kids_parent_can_manage_profiles" ? true : null,
        error: null,
      }),
      from: () => deviceRow,
      channel: () => channel,
      removeChannel: async () => "ok",
      functions: { invoke: live.invoke },
    },
  };
});
vi.mock("@/lib/auth-access-token-cookie", () => ({ syncAccessTokenCookie: vi.fn() }));
vi.mock("@/lib/account-welcome.functions", () => ({ requestAccountWelcome: async () => null }));
vi.mock("@/lib/error-capture", () => ({ captureError: vi.fn(), captureWarn: vi.fn() }));
vi.mock("@/lib/commerce/commerce.functions", () => ({
  commerceCommand: live.command,
  uploadCommerceReceipt: vi.fn(),
  readCommerceReceipt: vi.fn(),
}));
vi.mock("@/lib/academic-education/client", () => ({
  academicCatalogue: vi.fn(),
  academicCommand: vi.fn(),
}));
vi.mock("@/lib/technical-education/client", () => ({
  useTechnicalProgress: () => ({ stripe: false }),
}));
vi.mock("@/components/site/Navbar", () => ({ Navbar: () => null }));
vi.mock("@/components/site/Footer", () => ({ Footer: () => null }));
vi.mock("@/components/site/LearningLines", () => ({ LineIntroduction: () => null }));
vi.mock("@/components/site/CloudHydration", () => ({
  CloudHydration: () => null,
  OwnedJourneyReadBoundary: ({ children }: React.PropsWithChildren) => children,
}));
vi.mock("@/components/site/AnalyticsConsent", () => ({ AnalyticsConsentGate: () => null }));
vi.mock("@/components/site/BackToDashboard", () => ({ BackToDashboard: () => null }));
vi.mock("@/components/site/route-boundaries", () => ({
  RouteError: () => null,
  RouteNotFound: () => null,
}));
vi.mock("@/components/ui/sonner", () => ({ Toaster: () => null }));
vi.mock("@/lib/locale/locale-router-provider", () => ({
  LocaleRouterProvider: ({ children }: React.PropsWithChildren) => children,
}));
vi.mock("@/lib/locale/read-locale-runtime-inputs", () => ({ readLocaleRuntimeInputs: vi.fn() }));
vi.mock("@/lib/locale/resolve-route-head-locale", () => ({ resolveRouteHeadLocale: () => "en" }));
vi.mock("@/lib/locale/locale-context", () => ({
  useLocale: () => ({ locale: "en", dir: "ltr" }),
}));
vi.mock("@/lib/locale/use-locale-link-search", () => ({
  useLocaleLinkSearch: () => () => ({ locale: "en" }),
}));

const Root = RootRoute.options.component as React.ComponentType;
const Academic = AcademicRoute.options.component as React.ComponentType;
const Technical = TechnicalRoute.options.component as React.ComponentType;
const w = commercialCopy("en");
const uncertain =
  "We couldn't confirm the payment outcome. Please check your order status before making another payment.";
const earlier = "The result of an earlier top-up is still unconfirmed.";
const later = /^Your latest request was refused, and we still haven't confirmed/;
const notSent = "This top-up attempt wasn’t sent.";
const failed =
  "We couldn't complete this payment request. If you made an earlier attempt, check its result first.";
const destination = "https://checkout.stripe.com/c/synthetic";

type Reply = { status: number; body: unknown } | "lost";
const link: Reply = { status: 200, body: { url: destination } };
const disabled: Reply = { status: 503, body: { error: "STRIPE_LIVE_CHECKOUT_DISABLED" } };
const expired: Reply = { status: 409, body: { error: "COMMERCIAL_REQUEST_EXPIRED" } };
const respond = ({ status, body }: Exclude<Reply, "lost">) => ({
  ok: status === 200,
  status,
  json: async () => body,
});

const UID_A = "11111111-1111-4111-8111-111111111111";
const UID_B = "22222222-2222-4222-8222-222222222222";
const sessionOf = (id: string) => ({ access_token: `${id}.one.synthetic`, user: { id } });
/** Sign-in events run through the real provider. */
function emit(event: AuthChangeEvent, id: string | null) {
  live.session = id ? sessionOf(id) : null;
  act(() => live.authEvent(event, live.session as Session | null));
}

/** The checkout request waits here until the test answers it. */
let waiting: ((reply: Reply) => void)[];
const posts = () => live.transport.mock.calls.filter(([, init]) => init?.method === "POST");
const requestIds = () => posts().map(([, init]) => JSON.parse(String(init.body)).requestId);

/** Let one pending step finish with the test window's navigation replaced. */
async function finish(step: () => void) {
  const realWindow = window;
  vi.stubGlobal(
    "window",
    new Proxy(realWindow, {
      get(target, property) {
        if (property === "location") return { assign: live.assign };
        const value = Reflect.get(target, property, target);
        const method = typeof value === "function" && /^[a-z]/.test(String(property));
        return method ? value.bind(target) : value;
      },
    }),
  );
  try {
    await act(async () => {
      step();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  } finally {
    vi.stubGlobal("window", realWindow);
  }
}

/** Answer the newest pending request while `older` ones keep waiting. */
async function answer(reply: Reply, older = 0) {
  await waitFor(() => expect(waiting).toHaveLength(older + 1));
  await finish(() => waiting.pop()!(reply));
}

const waits = ["the mode check", "the session read"] as const;
/** Hold the next click at one of the waits before it can send anything. */
function holdBeforeSending(wait: (typeof waits)[number], mode: "live" | "test" = "live") {
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const reached = vi.fn(() => held);
  live.transport.mockImplementationOnce(async () => {
    if (wait === "the mode check") await reached();
    else
      live.readSession.mockImplementationOnce(async () => {
        await reached();
        return { data: { session: live.session }, error: null };
      });
    return respond({ status: 200, body: { mode } });
  });
  return {
    reached: () => waitFor(() => expect(reached).toHaveBeenCalledTimes(1)),
    release: () => finish(release),
  };
}
function expectNothingSentOrOpened() {
  expect(posts()).toEqual([]);
  expect(live.invoke).not.toHaveBeenCalled();
  expect(live.assign).not.toHaveBeenCalled();
}

async function openApp(page: React.ReactNode, journeyReadMode?: string) {
  live.root = { queryClient: new QueryClient(), journeyReadMode };
  live.page = page;
  render(<Root />);
  emit("SIGNED_IN", UID_A);
}
const navigate = (page: React.ReactNode) => act(() => live.navigate(page));

async function openWindow(trigger: string, confirm: string) {
  fireEvent.click(screen.getByRole("button", { name: trigger }));
  const ui = within(await screen.findByRole("dialog"));
  const pay = ui.getByRole("button", { name: confirm }) as HTMLButtonElement;
  await waitFor(() =>
    expect((ui.getByRole("combobox") as HTMLSelectElement).value).toBe("stripe"),
  );
  await waitFor(() => expect(pay.disabled).toBe(false));
  return pay;
}
const adult = {
  page: () => <StripeCheckoutButtons plan="pro" variant="outline" />,
  open: () =>
    openWindow(getUiString("en", "pricing.cta.payMonthly"), getKidsCheckoutCopy("en").adultOnly),
};
const kids = {
  page: () => <KidsCheckoutButtons market="EG" />,
  open: () => openWindow("Subscribe yearly", "Subscribe yearly"),
};
const academic = {
  page: () => <Academic />,
  open: () => openWindow("Continue", "Continue"),
};
const technical = {
  page: () => <Technical />,
  open: () => openWindow("Continue", "Continue"),
};
const screens = [
  ["adult", adult],
  ["kids", kids],
  ["academic", academic],
  ["technical", technical],
] as const;
const alerts = () => screen.queryAllByRole("alert").map((alert) => alert.textContent);

beforeEach(() => {
  waiting = [];
  live.session = null;
  live.assign.mockReset();
  live.readSession
    .mockReset()
    .mockImplementation(async () => ({ data: { session: live.session }, error: null }));
  live.invoke.mockReset().mockImplementation(() => {
    throw new Error("Unexpected direct provider call");
  });
  live.command.mockReset().mockImplementation(async ({ data }) => {
    if (data.action === "methods") return [];
    throw new Error("Unexpected financial command");
  });
  live.transport.mockReset().mockImplementation(async (input: unknown, init?: RequestInit) => {
    if (init?.method !== "POST") return respond({ status: 200, body: { mode: "live" } });
    if (input !== "/api/stripe-live/checkout") throw new Error("Unexpected request");
    const reply = await new Promise<Reply>((resolve) => waiting.push(resolve));
    if (reply === "lost") throw new TypeError("Synthetic offline");
    return respond(reply);
  });
  vi.stubGlobal("fetch", live.transport);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe.each(screens)("A card reply on the %s screen", (_name, checkout) => {
  it("opens the card page once when nothing has changed", async () => {
    await openApp(checkout.page());
    fireEvent.click(await checkout.open());
    await answer(link);
    expect(live.assign.mock.calls).toEqual([[destination]]);
    expect(alerts()).toEqual([]);
  });

  it.each<[string, Reply]>([
    ["a card link", link],
    ["a refusal", disabled],
    ["no reply", "lost"],
  ])("becomes a neutral notice after a repeated sign-in event and %s", async (_reply, reply) => {
    await openApp(checkout.page());
    const pay = await checkout.open();
    fireEvent.click(pay);
    await waitFor(() => expect(waiting).toHaveLength(1));
    emit("SIGNED_IN", UID_A);
    await answer(reply);
    expect(live.assign).not.toHaveBeenCalled();
    expect(alerts()).toEqual([uncertain]);
    expect(screen.queryByText(later)).toBeNull();
    expect(pay.disabled).toBe(false);
    // Another repeated event keeps the notice, because the session was never interrupted.
    emit("SIGNED_IN", UID_A);
    expect(alerts()).toEqual([uncertain]);
  });

  it.each<[string, Reply]>([
    ["a card link", link],
    ["no reply", "lost"],
  ])("is dropped after another account, the first one again and %s", async (_reply, reply) => {
    await openApp(checkout.page());
    fireEvent.click(await checkout.open());
    await waitFor(() => expect(waiting).toHaveLength(1));
    emit("SIGNED_IN", UID_B);
    emit("SIGNED_IN", UID_A);
    await answer(reply);
    expect(live.assign).not.toHaveBeenCalled();
    expect(alerts()).toEqual([]);
  });

  it("does not move a customer who has left the page", async () => {
    await openApp(checkout.page());
    fireEvent.click(await checkout.open());
    await waitFor(() => expect(waiting).toHaveLength(1));
    navigate(<p>Another page</p>);
    await answer(link);
    expect(live.assign).not.toHaveBeenCalled();
    expect(screen.getByText("Another page")).toBeTruthy();
  });
});

describe.each(screens)("Before a card request is sent on the %s screen", (_name, checkout) => {
  const changes = [
    ["another account", [UID_B]],
    ["another account and back", [UID_B, UID_A]],
  ] as const;
  const cases = waits.flatMap((wait) =>
    (["live", "test"] as const).flatMap((mode) =>
      changes.map(([change, users]) => [mode, change, wait, users] as const),
    ),
  );
  it.each(cases)("stops the %s path after %s during %s", async (mode, _change, wait, users) => {
    await openApp(checkout.page());
    const pay = await checkout.open();
    const step = holdBeforeSending(wait, mode);
    fireEvent.click(pay);
    await step.reached();
    for (const user of users) emit("SIGNED_IN", user);
    await step.release();
    expectNothingSentOrOpened();
    expect(alerts()).toEqual([]);
  });
});

describe("Before a card request is sent", () => {
  it("still makes the Test call once when nothing has changed", async () => {
    live.invoke.mockResolvedValue({ data: { url: destination }, error: null });
    await openApp(adult.page());
    const pay = await adult.open();
    const step = holdBeforeSending("the session read", "test");
    fireEvent.click(pay);
    await step.reached();
    await step.release();
    expect(live.invoke).toHaveBeenCalledTimes(1);
    expect(live.assign.mock.calls).toEqual([[destination]]);
    expect(posts()).toEqual([]);
  });

  it("keeps the checked sign-in when the account changes inside the Test library", async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const sent: string[] = [];
    // Like the installed library: read the session again, but keep a header that is already set.
    live.invoke.mockImplementation(async (_name, { headers }) => {
      await held;
      sent.push(headers?.Authorization ?? `Bearer ${live.session?.access_token}`);
      return { data: { url: destination }, error: null };
    });
    await openApp(adult.page());
    const pay = await adult.open();
    const step = holdBeforeSending("the mode check", "test");
    fireEvent.click(pay);
    await step.reached();
    await step.release();
    expect(live.invoke).toHaveBeenCalledTimes(1);
    emit("SIGNED_IN", UID_B);
    await finish(release);
    expect(sent).toEqual([`Bearer ${sessionOf(UID_A).access_token}`]);
    expect(live.invoke).toHaveBeenCalledTimes(1);
    expect(live.assign).not.toHaveBeenCalled();
    expect(alerts()).toEqual([]);
  });

  it("does not call a failed Test request unsent", async () => {
    live.invoke.mockResolvedValue({ data: null, error: new Error("Synthetic Test failure") });
    await openApp(adult.page());
    const pay = await adult.open();
    const step = holdBeforeSending("the mode check", "test");
    fireEvent.click(pay);
    await step.reached();
    await step.release();
    expect(live.invoke).toHaveBeenCalledTimes(1);
    expect(alerts()).toEqual([failed]);
    expect(screen.queryByText(notSent)).toBeNull();
  });

  it("does not use another account's session that no event has announced yet", async () => {
    await openApp(adult.page());
    const pay = await adult.open();
    const step = holdBeforeSending("the mode check");
    fireEvent.click(pay);
    await step.reached();
    live.session = sessionOf(UID_B);
    await step.release();
    expectNothingSentOrOpened();
    expect(alerts()).toEqual([]);
  });

  it("stops after a repeated sign-in event and lets the customer click again", async () => {
    await openApp(adult.page());
    const pay = await adult.open();
    const step = holdBeforeSending("the mode check");
    fireEvent.click(pay);
    await step.reached();
    emit("SIGNED_IN", UID_A);
    await step.release();
    expectNothingSentOrOpened();
    expect(alerts()).toEqual([]);
    expect(pay.disabled).toBe(false);
    fireEvent.click(pay);
    await answer(link);
    expect(live.assign.mock.calls).toEqual([[destination]]);
  });

  it("stops when the customer leaves the page", async () => {
    await openApp(adult.page());
    const pay = await adult.open();
    const step = holdBeforeSending("the mode check");
    fireEvent.click(pay);
    await step.reached();
    navigate(<p>Another page</p>);
    await step.release();
    expectNothingSentOrOpened();
  });

  it("does not open the sign-in page after signing out during the first wait", async () => {
    await openApp(adult.page());
    const pay = await adult.open();
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    live.readSession.mockImplementationOnce(async () => {
      await held;
      return { data: { session: live.session }, error: null };
    });
    fireEvent.click(pay);
    emit("SIGNED_OUT", null);
    await finish(release);
    expectNothingSentOrOpened();
  });
});

describe("The checkout that receives the reply", () => {
  const modes = ["legacy", "read-only-shadow"];
  it.each(modes)("keeps its notice across pages in %s mode", async (mode) => {
    await openApp(adult.page(), mode);
    fireEvent.click(await adult.open());
    await answer("lost");
    expect(alerts()).toEqual([uncertain]);
    navigate(<p>Another page</p>);
    expect(alerts()).toEqual([]);
    navigate(adult.page());
    await adult.open();
    expect(alerts()).toEqual([uncertain]);
  });

  it("does not open a card link for a package that is no longer selected", async () => {
    await openApp(<RedeemOffer />);
    const pay = screen.getByRole("button", { name: "Continue" }) as HTMLButtonElement;
    await waitFor(() => expect(pay.disabled).toBe(false));
    fireEvent.click(pay);
    await waitFor(() => expect(waiting).toHaveLength(1));
    fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value: "kids" } });
    await answer(link);
    expect(live.assign).not.toHaveBeenCalled();
    expect(alerts()).toEqual([]);
    expect(pay.disabled).toBe(false);
  });

  it.each(["before the request is sent", "while waiting for the link"])(
    "drops an attempt after Pro, Kids and Pro again %s",
    async (moment) => {
      await openApp(<RedeemOffer />);
      const pay = screen.getByRole("button", { name: "Continue" }) as HTMLButtonElement;
      await waitFor(() => expect(pay.disabled).toBe(false));
      const choose = (value: string) =>
        fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value } });
      const sent = moment === "while waiting for the link";
      const step = sent ? undefined : holdBeforeSending("the mode check");
      fireEvent.click(pay);
      if (step) await step.reached();
      else await waitFor(() => expect(waiting).toHaveLength(1));
      choose("kids");
      choose("pro");
      if (step) await step.release();
      else await answer(link);
      expect(posts()).toHaveLength(sent ? 1 : 0);
      expect(live.assign).not.toHaveBeenCalled();
      expect(alerts()).toEqual([]);
      expect(pay.disabled).toBe(false);
    },
  );

  it("treats a card page that fails to open as unresolved", async () => {
    live.assign.mockImplementation(() => {
      throw new Error("Synthetic navigation failure");
    });
    await openApp(adult.page());
    const pay = await adult.open();
    fireEvent.click(pay);
    await answer(link);
    expect(alerts()).toEqual([uncertain]);
    expect(screen.queryByText(later)).toBeNull();
    expect(pay.disabled).toBe(false);
  });
});

describe("A failure beside another attempt for the same purchase", () => {
  /** Leave one request waiting, then have a second one refused on a new page. */
  async function refuseSecondAttempt() {
    await openApp(adult.page());
    fireEvent.click(await adult.open());
    await waitFor(() => expect(waiting).toHaveLength(1));
    navigate(<p>Another page</p>);
    navigate(adult.page());
    fireEvent.click(await adult.open());
    await answer(disabled, 1);
    expect(alerts()).toEqual([failed]);
    expect(document.body.textContent).not.toMatch(/not charged|try again|try later|pay again/i);
  }

  it("gives way to the notice when the older request turns out unresolved", async () => {
    await refuseSecondAttempt();
    await answer("lost");
    expect(alerts()).toEqual([uncertain]);
    expect(screen.getByText(later)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/not charged|try again|try later|pay again/i);
  });

  it.each<[string, Reply]>([
    ["a card link", link],
    ["a refusal", disabled],
  ])("is not changed by %s of the older request", async (_name, reply) => {
    await refuseSecondAttempt();
    await answer(reply);
    expect(live.assign).not.toHaveBeenCalled();
    expect(alerts()).toEqual([failed]);
  });

  it("does not follow the customer into another account", async () => {
    await refuseSecondAttempt();
    emit("SIGNED_IN", UID_B);
    expect(alerts()).toEqual([]);
  });
});

describe("A failure for a package that is no longer selected", () => {
  const choose = (value: string) =>
    fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value } });
  async function payPro() {
    navigate(<RedeemOffer />);
    const pay = screen.getByRole("button", { name: "Continue" }) as HTMLButtonElement;
    await waitFor(() => expect(pay.disabled).toBe(false));
    fireEvent.click(pay);
  }

  it.each([
    ["with", [uncertain]],
    ["without", []],
  ] as const)("stays off a Kids screen %s its own notice", async (kidsNotice, expected) => {
    await openApp(kids.page());
    if (kidsNotice === "with") {
      fireEvent.click(await kids.open());
      await answer("lost");
    }
    await payPro();
    await waitFor(() => expect(waiting).toHaveLength(1));
    choose("kids");
    expect(alerts()).toEqual(expected);
    await answer(disabled);
    expect(alerts()).toEqual(expected);
    expect(screen.queryByText(later)).toBeNull();
    choose("pro");
    expect(alerts()).toEqual([]);
  });

  it("stays off the new screen when the mode check itself fails", async () => {
    await openApp(<p>First page</p>);
    let fail!: () => void;
    navigate(<RedeemOffer />);
    const pay = screen.getByRole("button", { name: "Continue" }) as HTMLButtonElement;
    await waitFor(() => expect(pay.disabled).toBe(false));
    live.transport.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          fail = () => reject(new TypeError("Synthetic offline"));
        }),
    );
    fireEvent.click(pay);
    await waitFor(() => expect(fail).toBeTruthy());
    choose("kids");
    await finish(() => fail());
    expectNothingSentOrOpened();
    expect(alerts()).toEqual([]);
    expect(pay.disabled).toBe(false);
  });

  it("keeps an unresolved Pro result for Pro only", async () => {
    await openApp(<p>First page</p>);
    await payPro();
    await waitFor(() => expect(waiting).toHaveLength(1));
    choose("kids");
    await answer("lost");
    expect(alerts()).toEqual([]);
    choose("pro");
    expect(alerts()).toEqual([uncertain]);
  });
});

describe("The active attempt", () => {
  let card: CardOutcome;
  /** A direct card path, or one with a payment window that is open or closed. */
  function Probe({ window: kind = "none" }: { window?: "none" | "open" | "closed" }) {
    card = useCardOutcome("synthetic purchase");
    if (kind === "none") return null;
    return (
      <PaymentMethods
        packageKey="pro"
        interval="month"
        market="EG"
        stripe={() => undefined}
        cardOutcome={card}
        checkout={kind === "closed" ? { title: "Closed window" } : undefined}
      >
        Continue
      </PaymentMethods>
    );
  }
  const begin = (request?: string) => {
    let attempt!: ReturnType<CardOutcome["begin"]>;
    act(() => {
      attempt = card.begin(request);
    });
    return attempt;
  };

  it("is the only one that can send, open its link or show a failure", async () => {
    await openApp(<Probe />);
    const older = begin();
    const newer = begin();
    let stop: unknown;
    expect(() => {
      try {
        older.check();
      } catch (error) {
        stop = error;
        throw error;
      }
    }).toThrow("CHECKOUT_CHANGED");
    expect(() => newer.check()).not.toThrow();
    const opened: boolean[] = [];
    await finish(() => opened.push(older.open(destination), newer.open(destination)));
    expect(opened).toEqual([false, true]);
    expect(live.assign).toHaveBeenCalledTimes(1);
    // The older attempt was stopped before sending, so its result is known.
    act(() => expect(older.fail(stop)).toBe(true));
    expect(card.showsFailure).toBe(false);
    expect(card.uncertain).toBe(false);
  });

  /** Send one request through the real client, start a newer attempt, then answer the first. */
  async function failSentRequestAfterNewer(reply: Reply) {
    await openApp(<Probe />);
    const older = begin();
    // Handled from the start, so a rejection is never left without a handler.
    const settled = resolveCheckoutUrl(
      { product: "core", planKey: "pro", billingInterval: "month", marketCode: "EG" },
      async () => {
        throw new Error("Unexpected Test call");
      },
      undefined,
      older.check,
    ).then(
      () => undefined,
      (cause: unknown) => cause,
    );
    await waitFor(() => expect(waiting).toHaveLength(1));
    expect(posts()).toHaveLength(1);
    const newer = begin();
    await answer(reply);
    const cause = await settled;
    act(() => expect(older.fail(cause)).toBe(true));
    expect(() => newer.check()).not.toThrow();
    expect(live.assign).not.toHaveBeenCalled();
    expect(posts()).toHaveLength(1);
    return cause;
  }

  it("does not show the refusal of an older request that was already sent", async () => {
    const cause = await failSentRequestAfterNewer(disabled);
    expect(cause).toMatchObject({
      code: "STRIPE_LIVE_CHECKOUT_DISABLED",
      status: 503,
      outcome: "refused",
    });
    expect(card.showsFailure).toBe(false);
    expect(card.uncertain).toBe(false);
  });

  it("keeps the notice when an older request that was already sent loses its reply", async () => {
    const cause = await failSentRequestAfterNewer("lost");
    expect(cause).toMatchObject({ code: "LIVE_NETWORK_ERROR", outcome: "unknown" });
    expect(card.showsFailure).toBe(false);
    expect(card.uncertain).toBe(true);
  });

  it.each(["none", "open"] as const)(
    "ends in the same commit that leaves its page, with %s as its window",
    async (kind) => {
      await openApp(<Probe window={kind} />);
      const attempt = begin();
      expect(() => attempt.check()).not.toThrow();
      const opened: boolean[] = [];
      /** Its layout effect runs before any passive clean-up of the page it replaces. */
      function NextPage() {
        React.useLayoutEffect(() => {
          opened.push(attempt.open(destination));
        }, []);
        return <p>Another page</p>;
      }
      await finish(() => live.navigate(<NextPage />));
      expect(opened).toEqual([false]);
      expect(live.assign).not.toHaveBeenCalled();
    },
  );

  it("does not treat a closed window as a path without one", async () => {
    await openApp(<Probe window="closed" />);
    const attempt = begin();
    expect(() => attempt.check()).toThrow("CHECKOUT_CHANGED");
  });

  it("calls a top-up unsent only with proof, for a new or a repeated order", async () => {
    await openApp(<Probe />);
    const lost = begin("order-one");
    act(() => void lost.fail({ outcome: "unknown" }));
    const sentAndFailed = begin("order-two");
    act(() => void sentAndFailed.fail(new Error("Synthetic Test failure")));
    expect(card).toMatchObject({ earlier: true, topupNotSent: false, laterRefused: false });
    const unsent = begin("order-two");
    act(() => void unsent.fail({ outcome: "not_sent" }));
    expect(card).toMatchObject({ earlier: true, uncertain: false, topupNotSent: true });
    const repeated = begin("order-one");
    act(() => void repeated.fail({ outcome: "not_sent" }));
    expect(card).toMatchObject({ uncertain: true, earlier: false, topupNotSent: true });
  });
});

it("shows no refusal line once a request after two refusals is unresolved", async () => {
  await openApp(adult.page());
  const pay = await adult.open();
  const replies: [Reply, boolean][] = [
    ["lost", false],
    [disabled, true],
    [disabled, true],
    ["lost", false],
  ];
  for (const [reply, refusalShown] of replies) {
    fireEvent.click(pay);
    await answer(reply);
    expect(alerts()).toEqual([uncertain]);
    expect(screen.queryAllByText(later)).toHaveLength(refusalShown ? 1 : 0);
  }
});

describe("Question top-up orders", () => {
  async function openTopup() {
    const article = screen.getByRole("heading", { name: w.topup }).closest("article")!;
    fireEvent.click(within(article).getByRole("button", { name: w.buy }));
    const ui = within(await screen.findByRole("dialog"));
    const pay = ui.getByRole("button", { name: w.buy }) as HTMLButtonElement;
    await waitFor(() => expect(pay.disabled).toBe(false));
    return pay;
  }

  /** Leave one order unresolved, then come back to a screen that starts another. */
  async function returnAfterLostOrder() {
    await openApp(<CommercialPurchases area="ai" />);
    fireEvent.click(await openTopup());
    await answer("lost");
    expect(alerts()).toEqual([uncertain]);
    navigate(<p>Another page</p>);
    navigate(<CommercialPurchases area="ai" />);
    const pay = await openTopup();
    expect(alerts()).toEqual([earlier]);
    expect(pay.disabled).toBe(false);
    return pay;
  }

  it("keep separate notices for an earlier order and a refused, then unresolved, new one", async () => {
    const pay = await returnAfterLostOrder();
    fireEvent.click(pay);
    await answer(disabled);
    const ids = requestIds();
    expect(new Set(ids).size).toBe(2);
    expect(alerts()).toEqual([earlier]);
    expect(screen.getByText(later)).toBeTruthy();
    fireEvent.click(pay);
    await answer("lost");
    expect(alerts()).toEqual([uncertain, earlier]);
    expect(screen.queryByText(later)).toBeNull();
    for (const id of ids) expect(document.body.textContent).not.toContain(id);
  });

  it("keep the earlier notice after a new order opens its card page", async () => {
    fireEvent.click(await returnAfterLostOrder());
    await answer(link);
    expect(live.assign.mock.calls).toEqual([[destination]]);
    expect(alerts()).toEqual([earlier]);
  });

  it("say only that a new order was not sent beside the earlier notice", async () => {
    const pay = await returnAfterLostOrder();
    live.transport.mockRejectedValueOnce(new TypeError("Synthetic offline"));
    fireEvent.click(pay);
    expect(await screen.findByText(notSent)).toBeTruthy();
    expect(alerts()).toEqual([earlier]);
    expect(posts()).toHaveLength(1);
    expect(screen.queryByText(later)).toBeNull();
    // The next click starts another attempt, so the line about this one goes.
    await waitFor(() => expect(pay.disabled).toBe(false));
    fireEvent.click(pay);
    expect(screen.queryByText(notSent)).toBeNull();
    await answer("lost");
    expect(alerts()).toEqual([uncertain, earlier]);
    expect(screen.queryByText(notSent)).toBeNull();
  });

  it("keep the neutral message for an unsent order when nothing is unresolved", async () => {
    await openApp(<CommercialPurchases area="ai" />);
    const pay = await openTopup();
    live.transport.mockRejectedValueOnce(new TypeError("Synthetic offline"));
    fireEvent.click(pay);
    await waitFor(() => expect(alerts()).toEqual([failed]));
    expect(screen.queryByText(notSent)).toBeNull();
  });

  it("keep the earlier notice when a repeated sign-in event stops a new order", async () => {
    const pay = await returnAfterLostOrder();
    const step = holdBeforeSending("the mode check");
    fireEvent.click(pay);
    await step.reached();
    emit("SIGNED_IN", UID_A);
    await step.release();
    expect(posts()).toHaveLength(1);
    expect(live.assign).not.toHaveBeenCalled();
    expect(alerts()).toEqual([earlier]);
    expect(screen.getByText(notSent)).toBeTruthy();
  });

  it.each<[string, Reply | "unsent"]>([
    ["a card link", link],
    ["a request that was not sent", "unsent"],
  ])("retire the refusal line when the next attempt starts, before %s", async (_name, next) => {
    const pay = await returnAfterLostOrder();
    fireEvent.click(pay);
    await answer(disabled);
    expect(screen.getByText(later)).toBeTruthy();
    if (next === "unsent") live.transport.mockRejectedValueOnce(new TypeError("Offline"));
    fireEvent.click(pay);
    expect(screen.queryByText(later)).toBeNull();
    if (next === "unsent") expect(await screen.findByText(notSent)).toBeTruthy();
    else await answer(next);
    expect(alerts()).toEqual([earlier]);
    expect(screen.queryByText(later)).toBeNull();
  });

  it.each<[string, Reply, string[]]>([
    ["is unresolved", "lost", [uncertain]],
    ["opened its card page", link, []],
  ])("ignore a late refusal of an older order once a newer one %s", async (_name, reply, own) => {
    // One lost order first, to prove that the late refusal clears nothing else.
    const older = await returnAfterLostOrder();
    fireEvent.click(older);
    await waitFor(() => expect(waiting).toHaveLength(1));
    navigate(<p>Another page</p>);
    navigate(<CommercialPurchases area="ai" />);
    fireEvent.click(await openTopup());
    await answer(reply, 1);
    expect(new Set(requestIds()).size).toBe(3);
    expect(alerts()).toEqual([...own, earlier]);
    await answer(disabled);
    expect(alerts()).toEqual([...own, earlier]);
    expect(screen.queryByText(later)).toBeNull();
  });

  it("keep a newer unresolved order when an older pending one is refused late", async () => {
    await openApp(<CommercialPurchases area="ai" />);
    fireEvent.click(await openTopup());
    await waitFor(() => expect(waiting).toHaveLength(1));
    navigate(<p>Another page</p>);
    navigate(<CommercialPurchases area="ai" />);
    fireEvent.click(await openTopup());
    await answer("lost", 1);
    expect(alerts()).toEqual([uncertain]);
    await answer(disabled);
    expect(alerts()).toEqual([uncertain]);
    expect(screen.queryByText(later)).toBeNull();
  });

  it("retry the same order after an ambiguous expiry", async () => {
    await openApp(<CommercialPurchases area="ai" />);
    const pay = await openTopup();
    fireEvent.click(pay);
    await answer(expired);
    expect(alerts()).toEqual([uncertain]);
    fireEvent.click(pay);
    await answer(expired);
    const [first, second] = requestIds();
    expect(first).toBeTruthy();
    expect(second).toBe(first);
    expect(alerts()).toEqual([uncertain]);
  });
});
