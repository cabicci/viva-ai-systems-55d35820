import type { ComponentType, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  authReturnNavigation,
  parseRecoveryIntentSearch,
  recoveryRedirectUrl,
} from "@/lib/auth-return";

const state = vi.hoisted(() => ({
  pages: {} as Record<string, ComponentType>,
  search: {} as Record<string, unknown>,
  location: { state: {} as { focusHeading?: true } },
  navigate: vi.fn(),
  reset: vi.fn(),
  update: vi.fn(),
  login: vi.fn(),
  getSession: vi.fn(),
  onAuth: vi.fn(),
  stop: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: (path: string) => (options: { component: ComponentType }) => {
    state.pages[path] = options.component;
    return { ...options, useSearch: () => state.search };
  },
  useNavigate: () => state.navigate,
  useLocation: ({ select }: { select: (location: typeof state.location) => unknown }) =>
    select(state.location),
  Link: ({
    to,
    search,
    state: _historyState,
    children,
    ...props
  }: {
    to: string;
    search?: Record<string, unknown>;
    state?: unknown;
    children: ReactNode;
  }) => {
    const query = new URLSearchParams(
      Object.entries(search ?? {}).filter(([, v]) => typeof v === "string") as [string, string][],
    );
    return (
      <a href={to + "?" + query.toString()} {...props}>
        {children}
      </a>
    );
  },
}));
vi.mock("@/components/auth/AuthShell", () => ({
  AuthShell: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock("@/lib/locale/use-ui-strings", () => ({ useUiString: () => (key: string) => key }));
vi.mock("@/lib/locale/locale-context", () => ({ useLocale: () => ({ locale: "en", dir: "ltr" }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      resetPasswordForEmail: state.reset,
      updateUser: state.update,
      signInWithPassword: state.login,
      getSession: state.getSession,
      onAuthStateChange: state.onAuth,
    },
  },
}));
import "@/routes/login";
import "@/routes/forgot-password";
import "@/routes/reset-password";
const lesson = "/learn/builder/builder-m1-l1-what-is-llm";
beforeEach(() => {
  vi.clearAllMocks();
  state.search = {
    locale: "en",
    returnTo: lesson,
    email: "private@example.test",
    order: "private-order",
  };
  state.reset.mockResolvedValue({ error: null });
  state.update.mockResolvedValue({ error: null });
  state.getSession.mockResolvedValue({ data: { session: { access_token: "synthetic" } } });
  state.onAuth.mockReturnValue({ data: { subscription: { unsubscribe: state.stop } } });
});
afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});
function page(path: string) {
  const Page = state.pages[path];
  return render(<Page />);
}
it.each(["en", "ar-EG", "ar-MSA", "ar-Gulf"])(
  "carries validated %s and the exact lesson through recovery",
  (locale) => {
    const url = new URL(recoveryRedirectUrl("https://masaarat.ai", { ...state.search, locale }));
    expect(url.pathname).toBe("/reset-password");
    expect(Object.fromEntries(url.searchParams)).toEqual({ locale, returnTo: lesson });
    expect(authReturnNavigation({ ...state.search, locale })).toEqual({
      to: "/learn/$pathId/$lessonId",
      params: { pathId: "builder", lessonId: "builder-m1-l1-what-is-llm" },
      search: { locale },
      replace: true,
    });
  },
);
it.each([
  "https://evil.test",
  "//evil.test",
  "/admin",
  "/learn/builder/%2e%2e",
  lesson + "?next=evil",
  "/build-logs/extra",
])("rejects untrusted recovery destination %s", (returnTo) => {
  expect(
    parseRecoveryIntentSearch({ returnTo, locale: "invalid", email: "private@example.test" }),
  ).toEqual({ locale: undefined, returnTo: undefined, intent: undefined });
  const nav = authReturnNavigation({ returnTo, locale: "en" });
  expect(nav.to).toBe("/dashboard");
  expect(new URL(recoveryRedirectUrl("https://masaarat.ai", { returnTo })).search).toBe("");
});
it("login recovery links retain safe context without copying the invitation email", () => {
  page("/login");
  const link = screen.getByRole("link", { name: "auth.link.forgotPassword" });
  const url = new URL(link.getAttribute("href")!, "https://masaarat.ai");
  expect(Object.fromEntries(url.searchParams)).toEqual({ locale: "en", returnTo: lesson });
  expect(state.reset).not.toHaveBeenCalled();
});
it("only the explicit recovery submission calls the mocked email API and retains context on the login link", async () => {
  page("/forgot-password");
  expect(state.reset).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("auth.field.email"), {
    target: { value: "synthetic@example.test" },
  });
  fireEvent.submit(screen.getByRole("button", { name: "auth.forgot.submit" }).closest("form")!);
  await waitFor(() => expect(state.reset).toHaveBeenCalledTimes(1));
  expect(state.reset).toHaveBeenCalledWith("synthetic@example.test", {
    redirectTo: recoveryRedirectUrl(window.location.origin, state.search),
  });
  const url = new URL(
    screen.getByRole("link", { name: "auth.link.backToLogin" }).getAttribute("href")!,
    window.location.origin,
  );
  expect(Object.fromEntries(url.searchParams)).toEqual({ locale: "en", returnTo: lesson });
});
it("checks the new password before calling the recovery service", async () => {
  const { container } = page("/reset-password");
  const send = await screen.findByRole("button", { name: "auth.reset.submit" });
  const fields = container.querySelectorAll('input[type="password"]');
  expect(fields[0]).toHaveAccessibleDescription(/At least 8 characters/);
  expect(fields[1]).not.toHaveAttribute("aria-describedby");
  for (const field of fields) fireEvent.change(field, { target: { value: "MissingDigits!" } });
  fireEvent.submit(send.closest("form")!);
  expect(state.update).not.toHaveBeenCalled();
  expect(toast.error).toHaveBeenCalledWith("auth.error.weak");
});
it("returns to the shared validated lesson only after a successful mocked password update", async () => {
  const { container } = page("/reset-password");
  await screen.findByRole("button", { name: "auth.reset.submit" });
  expect(state.update).not.toHaveBeenCalled();
  const fields = container.querySelectorAll('input[type="password"]');
  for (const field of fields) fireEvent.change(field, { target: { value: "Sample-Only1!" } });
  fireEvent.submit(screen.getByRole("button", { name: "auth.reset.submit" }).closest("form")!);
  await waitFor(() =>
    expect(state.navigate).toHaveBeenCalledWith(authReturnNavigation(state.search)),
  );
  expect(state.update).toHaveBeenCalledTimes(1);
});
it("does not navigate when the mocked password update fails", async () => {
  state.update.mockResolvedValue({ error: { message: "Synthetic failure" } });
  const { container } = page("/reset-password");
  await screen.findByRole("button", { name: "auth.reset.submit" });
  for (const field of container.querySelectorAll('input[type="password"]'))
    fireEvent.change(field, { target: { value: "Sample-Only1!" } });
  fireEvent.submit(screen.getByRole("button", { name: "auth.reset.submit" }).closest("form")!);
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("auth.reset.error.failed"));
  expect(state.update).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("button", { name: "auth.reset.submit" })).toBeEnabled();
  expect(document.body).not.toHaveTextContent("Synthetic failure");
  expect(state.navigate).not.toHaveBeenCalled();
});

it.each([
  { edited: "confirmation", index: 1, final: "Sample-Only1!" },
  { edited: "new password", index: 0, final: "Other-Only2!" },
])("keeps a mismatch inline until the $edited is corrected, then updates once", async (row) => {
  const { container } = page("/reset-password");
  const send = await screen.findByRole("button", { name: "auth.reset.submit" });
  const form = send.closest("form")!;
  const fields = container.querySelectorAll<HTMLInputElement>('input[type="password"]');
  const read = () => Array.from(fields, (field) => [field.type, field.value]);
  expect(fields).toHaveLength(2);
  for (const field of fields) expect(field.getAttribute("autocomplete")).toBe("new-password");

  fireEvent.change(fields[0], { target: { value: "Sample-Only1!" } });
  fireEvent.change(fields[1], { target: { value: "Other-Only2!" } });
  fireEvent.click(screen.getByRole("button", { name: "Show new password" }));
  expect(read().map(([type]) => type)).toEqual(["text", "password"]);
  fireEvent.click(screen.getByRole("button", { name: "Show password confirmation" }));
  expect(read().map(([type]) => type)).toEqual(["text", "text"]);

  fireEvent.submit(form);
  const alert = screen.getByRole("alert");
  expect(alert.textContent).toBe("auth.reset.toast.passwordMismatch");
  expect(fields[1].getAttribute("aria-describedby")).toBe(alert.id);
  expect(fields[1].getAttribute("aria-invalid")).toBe("true");
  expect(read()).toEqual([
    ["password", "Sample-Only1!"],
    ["password", "Other-Only2!"],
  ]);
  expect(state.update).not.toHaveBeenCalled();

  // Revealing the text is not a correction.
  fireEvent.click(screen.getByRole("button", { name: "Show password confirmation" }));
  expect(fields[1].type).toBe("text");
  expect(screen.getAllByRole("alert")).toHaveLength(1);
  expect(state.update).not.toHaveBeenCalled();

  fireEvent.change(fields[row.index], { target: { value: row.final } });
  expect(screen.queryByRole("alert")).toBeNull();
  expect(fields[1].hasAttribute("aria-invalid")).toBe(false);
  expect(fields[1].hasAttribute("aria-describedby")).toBe(false);

  fireEvent.submit(form);
  await waitFor(() => expect(state.update).toHaveBeenCalledTimes(1));
  expect(state.update.mock.calls[0][0]).toEqual({ password: row.final });
  expect(read()).toEqual([
    ["password", row.final],
    ["password", row.final],
  ]);
  expect(screen.queryByRole("alert")).toBeNull();
});

const expired =
  "#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired";
const none = async () => ({ data: { session: null } });
const signedIn = async () => ({ data: { session: { access_token: "synthetic" } } });
const emit = (event: string) => act(() => state.onAuth.mock.calls[0][0](event));

it.each([
  { name: "no session", hash: "", session: none },
  { name: "a rejected session check", hash: "", session: () => Promise.reject(new Error("x")) },
  { name: "an expired link", hash: expired, session: none },
  { name: "an expired link while signed in", hash: expired, session: signedIn },
  { name: "a truncated link while signed in", hash: "#access_token=part", session: signedIn },
  { name: "a link missing its first token", hash: "#refresh_token=part", session: signedIn },
  { name: "a link with no token left", hash: "#type=recovery", session: signedIn },
])("ends the wait and offers a new link after $name", async ({ hash, session }) => {
  window.history.replaceState(null, "", "/reset-password" + hash);
  state.getSession.mockImplementation(session);
  page("/reset-password");
  expect((await screen.findByRole("alert")).textContent).toBe("auth.reset.linkFailed");
  expect(screen.queryByText("auth.reset.verifyLink")).toBeNull();
  expect(screen.queryByRole("button", { name: "auth.reset.submit" })).toBeNull();
  const link = screen.getByRole("link", { name: "auth.reset.requestNewLink" });
  const url = new URL(link.getAttribute("href")!, window.location.origin);
  expect(url.pathname).toBe("/forgot-password");
  expect(Object.fromEntries(url.searchParams)).toEqual({ locale: "en", returnTo: lesson });
  expect(state.reset).not.toHaveBeenCalled();
  expect(state.update).not.toHaveBeenCalled();
});

it("keeps waiting while the check is pending, then accepts a late recovery event", async () => {
  let finish!: (value: unknown) => void;
  state.getSession.mockReturnValue(new Promise((resolve) => (finish = resolve)));
  page("/reset-password");
  expect(screen.getByText("auth.reset.verifyLink")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
  await act(async () => finish({ data: { session: null } }));
  expect(screen.getByRole("alert")).toBeTruthy();
  emit("PASSWORD_RECOVERY");
  expect(screen.getByRole("button", { name: "auth.reset.submit" })).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
});

it("does not let a refocused signed-in tab revive an expired link", async () => {
  window.history.replaceState(null, "", "/reset-password" + expired);
  state.getSession.mockImplementation(signedIn);
  page("/reset-password");
  await screen.findByRole("alert");
  emit("SIGNED_IN");
  expect(screen.queryByRole("button", { name: "auth.reset.submit" })).toBeNull();
});

it("keeps the form when the session check fails after a recovery event", async () => {
  let fail!: (reason: Error) => void;
  state.getSession.mockReturnValue(new Promise((_, reject) => (fail = reject)));
  page("/reset-password");
  emit("PASSWORD_RECOVERY");
  await act(async () => fail(new Error("x")));
  expect(screen.getByRole("button", { name: "auth.reset.submit" })).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
});

// Real router, page frame and texts; only the auth client stays synthetic.
describe("announcement and focus", () => {
  const authChange = (event: string) => act(() => state.onAuth.mock.calls.at(-1)![0](event));
  const announced = "You can now enter your new password.";

  async function open(path: string) {
    vi.resetModules();
    for (const id of [
      "@tanstack/react-router",
      "@/components/auth/AuthShell",
      "@/lib/locale/use-ui-strings",
      "@/lib/locale/locale-context",
    ])
      vi.doUnmock(id);
    vi.doMock("@/components/locale/LanguageSelector", () => ({ LanguageSelector: () => null }));
    vi.doMock("@/lib/auth-context", () => ({
      useAuth: () => ({ user: null, session: null, loading: false, generation: 0 }),
    }));
    const { createMemoryHistory, createRootRoute, createRouter, Outlet, RouterProvider } =
      await import("@tanstack/react-router");
    const { LocaleProvider } = await import("@/lib/locale/locale-context");
    const pages = {
      "/login": (await import("@/routes/login")).Route,
      "/forgot-password": (await import("@/routes/forgot-password")).Route,
      "/reset-password": (await import("@/routes/reset-password")).Route,
    };
    vi.stubGlobal("scrollTo", vi.fn());
    const root = createRootRoute({
      component: () => (
        <LocaleProvider initialLocale="en">
          <Outlet />
        </LocaleProvider>
      ),
    });
    const children = Object.entries(pages).map(([id, route]) =>
      route.update({ id, path: id, getParentRoute: () => root } as never),
    );
    const router = createRouter({
      routeTree: root.addChildren(children as never),
      history: createMemoryHistory({ initialEntries: [path] }),
    } as never);
    await router.load();
    render(<RouterProvider router={router as never} />);
    return router;
  }
  const heading = () => screen.getByRole("heading", { level: 1 });
  const logo = () => screen.getAllByRole("link").find((a) => a.querySelector("img"))!;
  /** A browser turns Enter on a focused link into this click; jsdom does not. */
  const press = (link: HTMLElement) => {
    act(() => link.focus());
    fireEvent.click(link, { detail: 0 });
  };
  /** Every text the live region goes through, as a screen reader would be told. */
  function listen(region: HTMLElement) {
    const texts: string[] = [];
    const observer = new MutationObserver(() => texts.push(region.textContent ?? ""));
    observer.observe(region, { childList: true, characterData: true, subtree: true });
    return texts;
  }
  afterEach(() => vi.unstubAllGlobals());

  it("announces the form once in the same region; later events keep text, value and focus", async () => {
    let finish!: (value: unknown) => void;
    state.getSession.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    await open("/reset-password?locale=en");
    const region = await screen.findByRole("status");
    expect(region.textContent).toBe("Verifying your link...");
    const texts = listen(region);
    act(() => logo().focus());
    await act(async () => finish(await signedIn()));
    expect(screen.getByRole("status")).toBe(region);
    expect(texts).toEqual([announced]);
    expect(document.activeElement).toBe(logo());

    const field = document.getElementById("reset-password") as HTMLInputElement;
    act(() => field.focus());
    fireEvent.change(field, { target: { value: "Sample-Only1!" } });
    for (const event of ["PASSWORD_RECOVERY", "SIGNED_IN", "PASSWORD_RECOVERY"]) {
      authChange(event);
      await act(async () => {});
    }
    expect(texts).toEqual([announced]);
    expect(document.getElementById("reset-password")).toBe(field);
    expect(field.value).toBe("Sample-Only1!");
    expect(document.activeElement).toBe(field);
  });

  it("announces a late recovery event once while the new-link link has focus", async () => {
    state.getSession.mockImplementation(none);
    await open("/reset-password?locale=en");
    expect(await screen.findAllByRole("alert")).toHaveLength(1);
    const region = screen.getByRole("status");
    expect(region.textContent).toBe("");
    const texts = listen(region);
    const link = screen.getByRole("link", { name: "Request a new link" });
    act(() => link.focus());
    authChange("PASSWORD_RECOVERY");
    await act(async () => {});
    expect(texts).toEqual([announced]);
    expect(screen.queryByRole("alert")).toBeNull();
    // The focused link is gone with the failure. Nothing else is focused in its place.
    expect(link.isConnected).toBe(false);
    expect(document.activeElement).toBe(document.body);
    expect(document.getElementById("reset-password")).toBeTruthy();
  });

  it("moves focus to the request heading after Enter on the link, and never takes it back", async () => {
    state.getSession.mockImplementation(none);
    const router = await open("/reset-password?locale=en");
    press(await screen.findByRole("link", { name: "Request a new link" }));
    await waitFor(() => expect(document.activeElement).toBe(heading()));
    expect(router.state.location.pathname).toBe("/forgot-password");
    expect(router.state.location.href).not.toContain("focusHeading");

    act(() => logo().focus());
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "a@example.test" } });
    fireEvent.submit(screen.getByLabelText("Email").closest("form")!);
    await waitFor(() => expect(state.reset).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByLabelText("Email")).toBeNull());
    expect(document.activeElement).toBe(logo());
  });

  it("leaves focus alone when the request page is opened directly", async () => {
    await open("/forgot-password?locale=en");
    await waitFor(() => expect(heading().textContent).toBeTruthy());
    expect(document.activeElement).toBe(document.body);
  });

  it("leaves focus alone when the request page is opened from login", async () => {
    const router = await open("/login?locale=en");
    press(await screen.findByRole("link", { name: "Forgot password?" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/forgot-password"));
    await screen.findByLabelText("Email");
    expect(document.activeElement).not.toBe(heading());
  });
});

describe("safe account recovery feedback", () => {
  async function recoveryForm(flow: "reset" | "forgot") {
    const { container } = page(flow === "reset" ? "/reset-password" : "/forgot-password");
    const label = "auth." + flow + ".submit";
    const button = await screen.findByRole("button", { name: label });
    const form = button.closest("form")!;
    const fields = container.querySelectorAll<HTMLInputElement>("input");
    const value = flow === "reset" ? "Sample-Only1!" : "synthetic@example.test";
    for (const field of fields) fireEvent.change(field, { target: { value } });
    return { fields, value, button, form };
  }

  it.each([
    null,
    { code: "over_email_send_rate_limit", status: 429 },
    { status: 429 },
    { code: "user_not_found" },
  ])("keeps the same conditional inbox guidance for %j", async (detail) => {
    const { form } = await recoveryForm("forgot");
    const error = detail && { ...detail, message: "private diagnostic" };
    state.reset.mockResolvedValueOnce({ error });
    fireEvent.submit(form);
    expect(await screen.findByRole("status")).toHaveTextContent("auth.forgot.sentMessage");
    expect(document.body).not.toHaveTextContent("private diagnostic");
    expect(screen.queryByRole("button", { name: "auth.forgot.submit" })).toBeNull();
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(state.reset).toHaveBeenCalledTimes(1);
    expect(state.navigate).not.toHaveBeenCalled();
  });

  it.each([
    ["forgot", { code: "over_request_rate_limit", status: 429 }, "auth.error.rateLimit"],
    ["forgot", { status: 500 }, "auth.forgot.error.failed"],
    ["forgot", { name: "AuthRetryableFetchError" }, "auth.error.connection"],
    ["reset", { code: "same_password" }, "auth.reset.error.same"],
    ["reset", { code: "weak_password" }, "auth.error.weak"],
    ["reset", { status: 429 }, "auth.error.rateLimit"],
    ["reset", { status: 0 }, "auth.error.connection"],
  ] as ["forgot" | "reset", Record<string, unknown>, string][])(
    "handles %s %j without leaking the message",
    async (flow, detail, key) => {
      const { form, button, fields, value } = await recoveryForm(flow);
      const api = flow === "forgot" ? state.reset : state.update;
      api.mockResolvedValueOnce({ error: { ...detail, message: "private diagnostic" } });
      fireEvent.submit(form);
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(key));
      expect(toast.error).toHaveBeenCalledTimes(1);
      expect(document.body).not.toHaveTextContent("private diagnostic");
      expect(button).toBeEnabled();
      for (const field of fields) expect(field).toHaveValue(value);
      expect(toast.success).not.toHaveBeenCalled();
      expect(state.navigate).not.toHaveBeenCalled();
      expect(api).toHaveBeenCalledTimes(1);
    },
  );

  it.each(["forgot", "reset"] as ("forgot" | "reset")[])(
    "unlocks %s only for a manual retry",
    async (flow) => {
      const { form, button, fields, value } = await recoveryForm(flow);
      const api = flow === "forgot" ? state.reset : state.update;
      api.mockRejectedValueOnce(new TypeError("private diagnostic"));
      fireEvent.submit(form);
      fireEvent.submit(form);
      expect(api).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith("auth.error.connection"));
      expect(toast.error).toHaveBeenCalledTimes(1);
      expect(document.body).not.toHaveTextContent("private diagnostic");
      expect(button).toBeEnabled();
      for (const field of fields) expect(field).toHaveValue(value);
      expect(state.navigate).not.toHaveBeenCalled();
      expect(toast.success).not.toHaveBeenCalled();
      expect(api).toHaveBeenCalledTimes(1);
      fireEvent.submit(form);
      if (flow === "forgot") {
        expect(await screen.findByRole("status")).toHaveTextContent("auth.forgot.sentMessage");
        expect(api).toHaveBeenLastCalledWith(value, {
          redirectTo: recoveryRedirectUrl(window.location.origin, state.search),
        });
      } else {
        await waitFor(() =>
          expect(state.navigate).toHaveBeenCalledWith(authReturnNavigation(state.search)),
        );
      }
      expect(api).toHaveBeenCalledTimes(2);
      expect(api.mock.calls[0]).toEqual(api.mock.calls[1]);
    },
  );

  it("allows for a lost confirmation only while retrying the same password", async () => {
    const { fields, form } = await recoveryForm("reset");
    state.update
      .mockRejectedValueOnce(new TypeError("disconnected"))
      .mockResolvedValue({ error: { code: "same_password" } });
    fireEvent.submit(form);
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("auth.error.connection"));
    fireEvent.submit(form);
    await waitFor(() =>
      expect(toast.error).toHaveBeenLastCalledWith("auth.reset.error.possibleSuccess"),
    );
    for (const field of fields) fireEvent.change(field, { target: { value: "Change-Only3!" } });
    fireEvent.submit(form);
    await waitFor(() => expect(toast.error).toHaveBeenLastCalledWith("auth.reset.error.same"));
    expect(state.navigate).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it.each([
    "session_expired",
    "session_not_found",
    "otp_expired",
    "refresh_token_not_found",
    "bad_jwt",
  ])("offers the contextual recovery link for %s on submit", async (code) => {
    const { form } = await recoveryForm("reset");
    state.update.mockResolvedValueOnce({ error: { code } });
    fireEvent.submit(form);
    expect(await screen.findByRole("alert")).toHaveTextContent("auth.reset.linkFailed");
    const link = screen.getByRole("link", { name: "auth.reset.requestNewLink" });
    const url = new URL(link.getAttribute("href")!, window.location.origin);
    expect(url.pathname).toBe("/forgot-password");
    expect(Object.fromEntries(url.searchParams)).toEqual({ locale: "en", returnTo: lesson });
    expect(state.navigate).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });
});
