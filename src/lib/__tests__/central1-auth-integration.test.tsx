import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authListener: undefined as ((event: string, session: Session | null) => void) | undefined,
  getSession: vi.fn(),
  onAuthStateChange: vi.fn(),
  signInWithPassword: vi.fn(),
  signOut: vi.fn(),
  unsubscribe: vi.fn(),
  rpc: vi.fn(),
  from: vi.fn(),
  channel: vi.fn(),
  removeChannel: vi.fn(),
  syncCookie: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  assertLearnerSession: vi.fn(),
  assertAdminAccess: vi.fn(),
  getUser: vi.fn(),
  getAuthenticatorAssuranceLevel: vi.fn(),
  challengeAndVerify: vi.fn(),
}));
vi.mock("@/lib/admin.functions", () => ({ assertAdminAccess: mocks.assertAdminAccess }));
vi.mock("@/lib/learner-auth.functions", () => ({
  assertLearnerSession: mocks.assertLearnerSession,
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: mocks.getSession,
      getUser: mocks.getUser,
      mfa: {
        getAuthenticatorAssuranceLevel: mocks.getAuthenticatorAssuranceLevel,
        challengeAndVerify: mocks.challengeAndVerify,
      },
      onAuthStateChange: mocks.onAuthStateChange,
      signInWithPassword: mocks.signInWithPassword,
      signOut: mocks.signOut,
    },
    rpc: mocks.rpc,
    from: mocks.from,
    channel: mocks.channel,
    removeChannel: mocks.removeChannel,
  },
}));

vi.mock("@/lib/auth-access-token-cookie", () => ({
  syncAccessTokenCookie: mocks.syncCookie,
}));

vi.mock("sonner", () => ({
  toast: {
    error: mocks.toastError,
    success: mocks.toastSuccess,
  },
}));

vi.mock("@/components/auth/AuthShell", () => ({
  AuthShell: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock("@/lib/locale/use-ui-strings", () => ({
  useUiString: () => (key: string) => key,
}));
vi.mock("@/lib/locale/locale-context", () => ({
  useLocale: () => ({ locale: "en", dir: "ltr" }),
}));
vi.mock("@/components/site/Navbar", () => ({ Navbar: () => null }));
vi.mock("@/components/site/Footer", () => ({ Footer: () => null }));
vi.mock("@/components/billing/StripeCheckoutButtons", () => ({
  StripeCheckoutButtons: () => null,
}));
vi.mock("@/lib/billing/checkout-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/billing/checkout-client")>()),
  // These auth cases render the pricing page but never perform a purchase.
  loadCommercialPurchaseOptions: vi.fn(async () => ({ curricula: [], children: [] })),
}));

import { AuthProvider } from "@/lib/auth-context";
import { AuthSessionGate, requireAuthBeforeLoad } from "@/lib/auth-route-guard";
import { requireLearnerBeforeLoad } from "@/lib/learner-route-guard";
import { parseAuthIntentSearch } from "@/lib/kids/auth-intent";
import { Route as LoginFileRoute } from "@/routes/login";
import { Route as PricingFileRoute } from "@/routes/pricing";
import { Route as KidsPricing } from "@/routes/kids.pricing";
import { Route as AcademicPricing } from "@/routes/academic.pricing";
import { Route as TechnicalPricing } from "@/routes/technical.pricing";

const SESSION = {
  access_token: "header.payload.signature",
  refresh_token: "refresh-token",
  expires_in: 3600,
  token_type: "bearer",
  user: {
    id: "central1-auth-user",
    email: "learner@example.test",
    user_metadata: {},
    app_metadata: {},
    aud: "authenticated",
    created_at: "2026-09-14T00:00:00.000Z",
  },
} as unknown as Session;

const LoginComponent = LoginFileRoute.options.component;

function configureDataClients() {
  const maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null });
  const eq = vi.fn().mockReturnValue({ maybeSingle });
  const select = vi.fn().mockReturnValue({ eq });
  mocks.from.mockReturnValue({ select });
  const channel = {
    on: vi.fn(),
    subscribe: vi.fn(),
  };
  channel.on.mockReturnValue(channel);
  channel.subscribe.mockReturnValue(channel);
  mocks.channel.mockReturnValue(channel);
}

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  window.scrollTo = vi.fn();
  mocks.authListener = undefined;
  mocks.getSession.mockResolvedValue({
    data: { session: null },
    error: null,
  });
  mocks.onAuthStateChange.mockImplementation(
    (listener: (event: string, session: Session | null) => void) => {
      mocks.authListener = listener;
      return {
        data: {
          subscription: { unsubscribe: mocks.unsubscribe },
        },
      };
    },
  );
  mocks.signOut.mockResolvedValue({ error: null });
  mocks.assertLearnerSession.mockResolvedValue(null);
  mocks.assertAdminAccess.mockResolvedValue({ userId: SESSION.user.id, isAdmin: false });
  mocks.rpc.mockImplementation(async (name: string) => ({
    data:
      name === "get_my_commercial_access"
        ? {
            ai_lifetime_access: false,
            ai_lesson_ids: [],
            server_time: new Date().toISOString(),
            check_at: new Date(Date.now() + 30_000).toISOString(),
          }
        : null,
    error: null,
  }));
  mocks.removeChannel.mockResolvedValue({ error: null });
  configureDataClients();
});
afterEach(() => {
  localStorage.clear();
});

// A committed dashboard element is observable even if a redirect quickly removes it.
const dashboardMounted = vi.fn();
function trackDashboard(node: HTMLDivElement | null) {
  if (node) dashboardMounted();
}

async function renderAt(
  initialEntry: string,
  {
    guardDashboard = false,
    guardLesson = true,
  }: { guardDashboard?: boolean; guardLesson?: boolean } = {},
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  const rootRoute = createRootRoute({
    component: () => (
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <Outlet />
        </AuthProvider>
      </QueryClientProvider>
    ),
  });

  const loginRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/login",
    validateSearch: LoginFileRoute.options.validateSearch,
    component: LoginComponent,
  });

  const dashboardRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/dashboard",
    ...(guardDashboard ? { beforeLoad: requireAuthBeforeLoad } : {}),
    component: () => (
      <AuthSessionGate fallback={<div>auth-fallback</div>}>
        <div ref={trackDashboard}>protected-dashboard</div>
      </AuthSessionGate>
    ),
  });

  const history = createMemoryHistory({ initialEntries: [initialEntry] });
  const pricingRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/pricing",
    validateSearch: PricingFileRoute.options.validateSearch,
    component: PricingFileRoute.options.component,
  });
  const paymentRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/payments",
    validateSearch: (raw: Record<string, unknown>) => ({ order: String(raw.order ?? "") }),
    component: PaymentGate,
  });
  function PaymentGate() {
    const { order } = paymentRoute.useSearch();
    return (
      <AuthSessionGate loginSearch={order ? { order, paymentView: "customer" } : undefined}>
        <div>protected-payment</div>
      </AuthSessionGate>
    );
  }
  const lessonPath = "/learn/builder/builder-m1-l1-what-is-llm";
  const lessonRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: lessonPath,
    validateSearch: (raw: Record<string, unknown>) => ({ locale: String(raw.locale ?? "ar-EG") }),
    ...(guardLesson ? { beforeLoad: requireLearnerBeforeLoad } : {}),
    component: LessonGate,
  });
  function LessonGate() {
    const { locale } = lessonRoute.useSearch();
    return (
      <AuthSessionGate loginSearch={parseAuthIntentSearch({ locale, returnTo: lessonPath })}>
        <div>protected-lesson</div>
      </AuthSessionGate>
    );
  }
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      loginRoute,
      dashboardRoute,
      pricingRoute,
      paymentRoute,
      lessonRoute,
      ...(
        [
          ["/academic/pricing", AcademicPricing],
          ["/technical/pricing", TechnicalPricing],
          ["/kids/pricing", KidsPricing],
        ] as const
      ).map(([path, route]) =>
        createRoute({
          getParentRoute: () => rootRoute,
          path,
          validateSearch: route.options.validateSearch,
          beforeLoad: (ctx) => {
            const guard = route.options.beforeLoad as unknown as (input: typeof ctx) => unknown;
            guard(ctx);
          },
        }),
      ),
      ...(["/my-learning", "/ai", "/kids", "/technical"] as const).map((path) =>
        createRoute({
          getParentRoute: () => rootRoute,
          path,
          component: () => <div>line-destination</div>,
        }),
      ),
    ]),
    history,
  });

  await act(async () => {
    await router.load();
    render(<RouterProvider router={router} />);
    await Promise.resolve();
  });
  return router;
}

function fillLoginForm() {
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: "learner@example.test" },
  });
  const password = document.querySelector<HTMLInputElement>('input[type="password"]');
  expect(password).not.toBeNull();
  fireEvent.change(password!, { target: { value: "correct horse battery staple" } });
}

describe("central1 auth integration", () => {
  it("takes an enrolled admin from password to TOTP and opens administration only after verification", async () => {
    const router = await renderAt("/login?locale=en");
    const navigate = vi.spyOn(router, "navigate");
    mocks.assertAdminAccess.mockResolvedValue({
      userId: SESSION.user.id,
      isAdmin: false,
      needsVerification: true,
    });
    mocks.getUser.mockResolvedValue({
      data: {
        user: {
          ...SESSION.user,
          factors: [{ id: "enrolled-factor", factor_type: "totp", status: "verified" }],
        },
      },
      error: null,
    });
    mocks.getAuthenticatorAssuranceLevel.mockResolvedValue({
      data: { currentLevel: "aal1" },
      error: null,
    });
    mocks.signInWithPassword.mockImplementation(async () => {
      mocks.authListener?.("SIGNED_IN", SESSION);
      return { data: { user: SESSION.user, session: SESSION }, error: null };
    });
    fillLoginForm();
    fireEvent.click(screen.getByRole("button", { name: "auth.login.submit" }));
    const code = await screen.findByLabelText("Authenticator code");
    expect(router.state.location.pathname).toBe("/login");
    expect(screen.queryByLabelText("auth.field.password")).toBeNull();
    const adminNavigation = expect.objectContaining({ to: "/admin", reloadDocument: true });
    expect(navigate).not.toHaveBeenCalledWith(adminNavigation);
    mocks.challengeAndVerify.mockImplementation(async () => {
      mocks.getAuthenticatorAssuranceLevel.mockResolvedValue({
        data: { currentLevel: "aal2" },
        error: null,
      });
      return { error: null };
    });
    fireEvent.change(code, { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify code" }));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith(adminNavigation));
  });
  it.each(
    ["ar-EG", "ar-MSA", "ar-Gulf", "en"].flatMap((locale) =>
      [true, false].map((guardLesson) => ({ locale, guardLesson })),
    ),
  )(
    "preserves $locale through lesson authentication (server guard: $guardLesson)",
    async ({ locale, guardLesson }) => {
      const destination = "/learn/builder/builder-m1-l1-what-is-llm";
      const router = await renderAt(`${destination}?locale=${locale}`, { guardLesson });
      await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
      expect(router.state.location.search).toMatchObject({ locale, returnTo: destination });
      expect(screen.queryByText("protected-lesson")).not.toBeInTheDocument();
      mocks.signInWithPassword.mockImplementation(async () => {
        mocks.getSession.mockResolvedValue({ data: { session: SESSION }, error: null });
        mocks.assertLearnerSession.mockResolvedValue({ userId: SESSION.user.id });
        mocks.authListener?.("SIGNED_IN", SESSION);
        return { data: { session: SESSION, user: SESSION.user }, error: null };
      });
      fillLoginForm();
      fireEvent.click(screen.getByRole("button", { name: "auth.login.submit" }));
      await waitFor(() => expect(router.state.location.pathname).toBe(destination));
      expect(router.state.location.search).toMatchObject({ locale });
      expect(await screen.findByText("protected-lesson")).toBeInTheDocument();
    },
  );
  it.each([
    "/my-learning",
    "/ai",
    "/kids",
    "/kids/pricing",
    "/technical",
    "/technical/pricing",
    "/academic/pricing",
  ])("returns to %s with the chosen locale after login", async (destination) => {
    const router = await renderAt(`/login?returnTo=${encodeURIComponent(destination)}&locale=en`);
    mocks.signInWithPassword.mockImplementation(async () => {
      mocks.getSession.mockResolvedValue({ data: { session: SESSION }, error: null });
      mocks.authListener?.("SIGNED_IN", SESSION);
      return { data: { session: SESSION, user: SESSION.user }, error: null };
    });
    fillLoginForm();
    fireEvent.click(screen.getByRole("button", { name: "auth.login.submit" }));
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        destination.endsWith("/pricing") ? "/pricing" : destination,
      ),
    );
    expect(router.state.location.search).toMatchObject({ locale: "en" });
  });

  it("keeps the old Kids fragment on unified pricing without bouncing back", async () => {
    const router = await renderAt("/pricing?locale=ar-gulf#kids");
    expect(router.state.location.pathname).toBe("/pricing");
    expect(router.state.location.search).toMatchObject({ locale: "ar-gulf" });
  });
  it.each(["en", "ar-EG", "ar-Gulf", "ar-MSA"])(
    "preserves %s on all saved pricing links",
    async (locale) => {
      for (const path of ["/academic/pricing", "/technical/pricing", "/kids/pricing"]) {
        const router = await renderAt(path + "?locale=" + locale);
        await waitFor(() => expect(router.state.location.pathname).toBe("/pricing"));
        expect(router.state.location.search).toMatchObject({ locale });
        cleanup();
      }
    },
  );

  it("preserves an emailed payment order through the hydration gate and successful login", async () => {
    const order = "00000000-0000-4000-8000-000000000009";
    const router = await renderAt(`/payments?order=${order}`);
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    expect(router.state.location.search).toMatchObject({ order, paymentView: "customer" });
    expect(screen.queryByText("protected-payment")).not.toBeInTheDocument();
    mocks.signInWithPassword.mockImplementation(async () => {
      mocks.getSession.mockResolvedValue({ data: { session: SESSION }, error: null });
      mocks.authListener?.("SIGNED_IN", SESSION);
      return { data: { session: SESSION, user: SESSION.user }, error: null };
    });
    fillLoginForm();
    fireEvent.click(screen.getByRole("button", { name: "auth.login.submit" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/payments"));
    expect(router.state.location.search).toMatchObject({ order });
    expect(await screen.findByText("protected-payment")).toBeInTheDocument();
  });

  it("shows the supplied fallback without protected content while auth hydrates", async () => {
    mocks.getSession.mockReturnValue(new Promise(() => {}));

    await renderAt("/dashboard");

    expect(screen.getByText("auth-fallback")).toBeInTheDocument();
    expect(screen.queryByText("protected-dashboard")).not.toBeInTheDocument();
  });
  it("redirects a settled anonymous session without exposing protected content", async () => {
    const router = await renderAt("/dashboard");

    expect(screen.queryByText("protected-dashboard")).not.toBeInTheDocument();
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/login");
    });
    expect(screen.queryByText("protected-dashboard")).not.toBeInTheDocument();
  });

  it("renders protected content after AuthProvider hydrates a valid session", async () => {
    mocks.getSession.mockResolvedValue({
      data: { session: SESSION },
      error: null,
    });

    await renderAt("/dashboard");

    expect(await screen.findByText("protected-dashboard")).toBeInTheDocument();
    expect(screen.queryByText("auth-fallback")).not.toBeInTheDocument();
    expect(mocks.signOut).not.toHaveBeenCalled();
  });

  it("rechecks the session on Back and never remounts protected content after logout", async () => {
    mocks.getSession.mockResolvedValue({ data: { session: SESSION }, error: null });
    const router = await renderAt("/dashboard", { guardDashboard: true });
    await screen.findByText("protected-dashboard");
    expect(dashboardMounted).toHaveBeenCalled();

    await act(async () => {
      router.history.push("/ai");
    });
    await screen.findByText("line-destination");
    await act(async () => {
      router.history.back();
    });
    await screen.findByText("protected-dashboard");
    expect(router.state.location.pathname).toBe("/dashboard");

    await act(async () => {
      router.history.push("/ai");
    });
    await screen.findByText("line-destination");
    const empty = { data: { session: null }, error: null };
    mocks.getSession.mockResolvedValue(empty);
    await act(async () => {
      mocks.authListener!("SIGNED_OUT", null);
    });
    expect(screen.getByText("line-destination")).toBeInTheDocument();
    expect(screen.queryByText("protected-dashboard")).not.toBeInTheDocument();

    const mounts = dashboardMounted.mock.calls.length;
    const reads = mocks.getSession.mock.calls.length;
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    mocks.getSession.mockImplementationOnce(async () => {
      await pending;
      return empty;
    });

    try {
      await act(async () => {
        router.history.back();
      });
      await waitFor(() => {
        expect(router.history.location.pathname).toBe("/dashboard");
        expect(mocks.getSession.mock.calls.length).toBeGreaterThan(reads);
      });
      expect(dashboardMounted).toHaveBeenCalledTimes(mounts);
      expect(screen.queryByText("protected-dashboard")).not.toBeInTheDocument();
    } finally {
      await act(async () => {
        release();
        await pending;
      });
    }

    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    expect(await screen.findByRole("button", { name: /auth\.login\.submit/ })).toBeInTheDocument();
    expect(screen.queryByText("protected-dashboard")).not.toBeInTheDocument();
    expect(dashboardMounted).toHaveBeenCalledTimes(mounts);
  });

  it("replaces the protected page on logout and returns to the public page on Back", async () => {
    mocks.getSession.mockResolvedValue({ data: { session: SESSION }, error: null });
    const router = await renderAt("/ai", { guardDashboard: true });
    await screen.findByText("line-destination");

    await act(async () => {
      router.history.push("/dashboard");
    });
    await screen.findByText("protected-dashboard");
    expect(dashboardMounted).toHaveBeenCalled();

    const mounts = dashboardMounted.mock.calls.length;
    mocks.getSession.mockResolvedValue({ data: { session: null }, error: null });
    await act(async () => {
      mocks.authListener!("SIGNED_OUT", null);
    });
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    expect(await screen.findByRole("button", { name: /auth\.login\.submit/ })).toBeInTheDocument();
    expect(screen.queryByText("protected-dashboard")).not.toBeInTheDocument();
    await act(async () => {
      router.history.back();
    });
    await screen.findByText("line-destination");
    expect(router.state.location.pathname).toBe("/ai");
    expect(screen.queryByText("protected-dashboard")).not.toBeInTheDocument();
    expect(dashboardMounted).toHaveBeenCalledTimes(mounts);
  });

  it("keeps the signed-in session through SPA navigation to the dashboard", async () => {
    mocks.signInWithPassword.mockImplementation(async () => {
      mocks.getSession.mockResolvedValue({
        data: { session: SESSION },
        error: null,
      });
      mocks.authListener?.("SIGNED_IN", SESSION);
      return {
        data: { session: SESSION, user: SESSION.user },
        error: null,
      };
    });
    const router = await renderAt("/login", { guardDashboard: true });
    fillLoginForm();

    fireEvent.click(screen.getByRole("button", { name: /auth\.login\.submit/ }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/dashboard");
    });
    expect(await screen.findByText("protected-dashboard")).toBeInTheDocument();
    expect(mocks.getSession).toHaveBeenCalledTimes(2);
    expect(router.state.location.pathname).toBe("/dashboard");
    expect(screen.queryByText("auth-fallback")).not.toBeInTheDocument();
    expect(mocks.signOut).not.toHaveBeenCalled();
    expect(mocks.toastSuccess).toHaveBeenCalledWith("auth.login.toast.success");
  });

  it.each(["invalid_credentials", "email_not_confirmed"])(
    "keeps identical private login feedback for %s",
    async (code) => {
      const message = "Synthetic private diagnostic 98";
      const key = "auth.login.error.credentials";
      mocks.signInWithPassword.mockResolvedValue({
        data: { session: null, user: null },
        error: { code, message },
      });
      const router = await renderAt("/login");
      fillLoginForm();
      fireEvent.click(screen.getByRole("button", { name: /auth\.login\.submit/ }));

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent(key);
      expect(mocks.toastError).toHaveBeenCalledTimes(1);
      expect(mocks.toastError).toHaveBeenCalledWith(key);
      expect(document.body).not.toHaveTextContent(message);
      expect(document.body).not.toHaveTextContent(code);
      const link = screen.getByRole("link", { name: "auth.link.resetPassword" });
      expect(new URL((link as HTMLAnchorElement).href).pathname).toBe("/forgot-password");
      expect(router.state.location.pathname).toBe("/login");
      expect(screen.getByRole("button", { name: /auth\.login\.submit/ })).toBeEnabled();
      expect(screen.queryByText("protected-dashboard")).not.toBeInTheDocument();
    },
  );

  it.each([
    [{ name: "AuthRetryableFetchError", status: 0 }, "auth.login.error.connection"],
    [{ code: "over_request_rate_limit", status: 429 }, "auth.login.error.rateLimit"],
    [{ code: "unexpected_failure", message: "internal details" }, "auth.login.failedMessage"],
  ])("shows the correct category without a password-reset prompt for %j", async (error, key) => {
    mocks.signInWithPassword.mockResolvedValue({ data: { session: null }, error });
    const router = await renderAt("/login");
    fillLoginForm();
    fireEvent.click(screen.getByRole("button", { name: /auth\.login\.submit/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent(key);
    expect(mocks.toastError).toHaveBeenCalledWith(key);
    expect(screen.queryByRole("link", { name: "auth.link.resetPassword" })).not.toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/login");
    expect(screen.getByRole("button", { name: /auth\.login\.submit/ })).toBeEnabled();
  });

  it("settles a thrown network error and permits a successful retry", async () => {
    mocks.signInWithPassword.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    mocks.signInWithPassword.mockImplementationOnce(async () => {
      mocks.authListener?.("SIGNED_IN", SESSION);
      return { data: { session: SESSION, user: SESSION.user }, error: null };
    });
    const router = await renderAt("/login");
    fillLoginForm();
    fireEvent.click(screen.getByRole("button", { name: /auth\.login\.submit/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("auth.login.error.connection");
    const retry = screen.getByRole("button", { name: /auth\.login\.submit/ });
    expect(retry).toBeEnabled();
    fireEvent.click(retry);
    await waitFor(() => expect(router.state.location.pathname).toBe("/dashboard"));
    expect(mocks.signInWithPassword).toHaveBeenLastCalledWith({
      email: "learner@example.test",
      password: "correct horse battery staple",
    });
    expect(await screen.findByText("protected-dashboard")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("associates login labels and exposes password-manager autocomplete", async () => {
    await renderAt("/login");
    expect(screen.getByLabelText("auth.field.email")).toHaveAttribute("autocomplete", "username");
    expect(screen.getByLabelText("auth.field.password")).toHaveAttribute(
      "autocomplete",
      "current-password",
    );
  });

  it.each([false, true])("routes the Free CTA for authenticated=%s", async (signedIn) => {
    mocks.getSession.mockResolvedValue({
      data: { session: signedIn ? SESSION : null },
      error: null,
    });
    await renderAt("/pricing");
    for (const legal of ["privacy", "terms"]) {
      expect(await screen.findByRole("link", { name: "pricing.legal." + legal })).toHaveAttribute(
        "href",
        "/" + legal + "?locale=en",
      );
    }
    await waitFor(() =>
      expect(
        screen.getByRole("link", { name: signedIn ? "cta.myDashboard" : "pricing.cta.startFree" }),
      ).toHaveAttribute("href", signedIn ? "/dashboard?locale=en" : "/signup?locale=en"),
    );
  });
});
